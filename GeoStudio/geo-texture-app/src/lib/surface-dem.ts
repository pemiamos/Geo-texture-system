import type { TerrainBlockData } from "../components/TerrainBlock3D";
import { demElevationRange, demExtentMeters, minimumDemReliefMeters } from "./dem-processing";

type Grid = Pick<TerrainBlockData, "elevations" | "validDemSamples" | "minElevation" | "maxElevation">;
export const surfaceGrids = new WeakMap<TerrainBlockData, Grid>();

// The relief texture samples native Terrain-RGB pixels independently of the interactive mesh.
export async function loadSurfaceDem(bounds: TerrainBlockData["bounds"], source: "mapbox" | "terrarium" | "taishan" | "zhuhai" | "kowloon", signal: AbortSignal, token?: string, coarserLevels = 0): Promise<Grid> {
  const {west,east,north,south} = bounds;
  if (north > 85.05 || south < -85.05 || east <= west || north <= south) throw Error("DEM 范围不可用");
  const merc = (lat: number) => (1 - Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2;
  // Use the finest source level whose selected footprint fits the texture budget.
  let zoom = 15;
  while (zoom > 0 && Math.max((east-west)/360,merc(south)-merc(north))*256*2**zoom > 1380) zoom--;
  zoom = Math.max(0, zoom - coarserLevels);
  const tiles = 2**zoom, size = 256*tiles;
  const x0 = (west+180)/360*size-.5, x1 = (east+180)/360*size-.5;
  const y0 = merc(north)*size-.5, y1 = merc(south)*size-.5;
  const left = Math.floor(x0/256), right = Math.floor((Math.floor(x1)+1)/256);
  const top = Math.floor(y0/256), bottom = Math.floor((Math.floor(y1)+1)/256);
  const stride = (right-left+1)*256;
  const meters = new Float32Array(stride*(bottom-top+1)*256);
  const jobs: {tx: number; ty: number}[] = [];
  for (let ty=top; ty<=bottom; ty++) for (let tx=left; tx<=right; tx++) jobs.push({tx,ty});
  const columnIndex = (x: number) => (x % tiles + tiles) % tiles;
  const rowIndex = (y: number) => Math.min(tiles - 1, Math.max(0, y));
  const localPrefix = source === "mapbox" || source === "terrarium" ? undefined : `/atlas-${source}${source === "taishan" ? "/dem" : ""}`;
  const sampleUrl = (col: number, row: number) => `${localPrefix}/${zoom}-${col}-${row}.png`;
  const probe = localPrefix ? await fetch(sampleUrl(columnIndex(left), rowIndex(top)), { method: "HEAD", signal }) : undefined;
  const hasLocalSample = probe?.ok && probe.headers.get("content-type")?.startsWith("image/");
  const readTiles = async () => {
    while (jobs.length) {
      const {tx,ty} = jobs.pop()!;
      const col = columnIndex(tx), row = rowIndex(ty);
      const url = source === "mapbox"
        ? new URL(`https://api.mapbox.com/v4/mapbox.terrain-rgb/${zoom}/${col}/${row}.pngraw`)
        : new URL(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${col}/${row}.png`);
      if (source === "mapbox" && token) url.searchParams.set("access_token",token);
      const cached = hasLocalSample ? await fetch(sampleUrl(col, row), { signal }) : undefined;
      const usable = cached?.ok && cached.headers.get("content-type")?.startsWith("image/");
      if (!usable) await cached?.body?.cancel();
      const response = usable ? cached : await fetch(url, { signal });
      if (!response.ok) throw Error("高程瓦片不可用");
      const tile = await createImageBitmap(await response.blob(),{colorSpaceConversion:"none"});
      if (tile.width !== 256 || tile.height !== 256) {
        tile.close();
        throw Error("DEM 瓦片尺寸不正确");
      }
      const canvas=document.createElement("canvas"); canvas.width=canvas.height=256;
      const ctx=canvas.getContext("2d")!;
      ctx.drawImage(tile,0,0); tile.close();
      const px=ctx.getImageData(0,0,256,256).data;
      for(let y=0;y<256;y++) {
        const offset=((ty-top)*256+y)*stride+(tx-left)*256;
        for(let x=0;x<256;x++) {
          const i=(y*256+x)*4;
          meters[offset+x]=px[i+3] !== 255 ? NaN : source === "mapbox"
            ? -10000+.1*(px[i]*65536+px[i+1]*256+px[i+2])
            : px[i]*256+px[i+1]+px[i+2]/256-32768;
        }
      }
    }
  };
  await Promise.all(Array.from({length:4},readTiles));
  const w=Math.max(2,Math.ceil(x1-x0)+1), h=Math.max(2,Math.ceil(y1-y0)+1);
  let minElevation=Infinity,maxElevation=-Infinity;
  const elevations=Array.from({length:h},(_,r)=>{
    const y=merc(north-(north-south)*r/(h-1))*size-.5-top*256;
    const row=Math.floor(y)*stride, fy=y-Math.floor(y);
    return Array.from({length:w},(_,c)=>{
      const x=x0+(x1-x0)*c/(w-1)-left*256;
      const i=row+Math.floor(x),fx=x-Math.floor(x);
      const v=(1-fy)*(meters[i]*(1-fx)+meters[i+1]*fx)+fy*(meters[i+stride]*(1-fx)+meters[i+stride+1]*fx);
      minElevation=Math.min(minElevation,v); maxElevation=Math.max(maxElevation,v);
      return v;
    });
  });
  return {elevations,minElevation,maxElevation};
}

// Match the editable mesh to the same elevations used for its shaded surface.
export function sampleMesh(grid: Pick<Grid, "elevations">, rows: number, cols: number) {
  const z = grid.elevations, lastY = z.length-1, lastX = z[0].length-1;
  return Array.from({length:rows},(_,row)=>{
    const y = row*lastY/(rows-1), top = Math.floor(y), bottom=Math.min(lastY,top+1), fy=y-top;
    return Array.from({length:cols},(_,col)=>{
      const x=col*lastX/(cols-1),left=Math.floor(x),right=Math.min(lastX,left+1),fx=x-left;
      return Math.round(10*((1-fy)*(z[top][left]*(1-fx)+z[top][right]*fx)+fy*(z[bottom][left]*(1-fx)+z[bottom][right]*fx)))/10;
    });
  });
}

function hasDeepPixelPits(grid: Grid, bounds: TerrainBlockData["bounds"]) {
  if (grid.minElevation > -250) return false;
  const { elevations } = grid;
  const rows = elevations.length, cols = elevations[0].length;
  const { width, depth } = demExtentMeters(bounds);
  const xJump = Math.max(250, 8 * width / (cols - 1));
  const yJump = Math.max(250, 8 * depth / (rows - 1));
  // A narrow downward spike with a rebound on both sides warrants retrying the
  // original source at a coarser level. Broad bathymetric relief is preserved.
  return elevations.some((row, y) => row.some((height, x) => height < -250 && (
    (x >= 2 && x + 2 < cols && Math.min(row[x - 2], row[x + 2]) - height > xJump) ||
    (y >= 2 && y + 2 < rows && Math.min(elevations[y - 2][x], elevations[y + 2][x]) - height > yJump)
  )));
}

export async function getSelectionDem(bounds: TerrainBlockData["bounds"], rows: number, cols: number, token?: string,
  options?: { signal?: AbortSignal; allowFlat?: boolean; retryCoarserOnError?: boolean }) {
  const sources = [
    ...(token ? [{ kind: "mapbox", label: "Mapbox Terrain-RGB", timeout: 10000 } as const] : []),
    { kind: "terrarium", label: "Mapzen Terrain Tiles", timeout: 16000 } as const,
  ];
  for (const source of sources) {
    options?.signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(source.timeout);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let tileReadFailed = false;
    for (const coarserLevels of [0, 1, 2]) {
      try {
        const grid = await loadSurfaceDem(bounds, source.kind, signal, token, coarserLevels);
        if (hasDeepPixelPits(grid, bounds)) continue;
        const elevations = sampleMesh(grid, rows, cols);
        const stats = demElevationRange(elevations);
        if (Number.isFinite(grid.minElevation) && Number.isFinite(grid.maxElevation) &&
            stats && (options?.allowFlat || stats.relief >= minimumDemReliefMeters)) {
          const reason = tileReadFailed ? "原瓦片缺失或未能读取" : "原瓦片有高程异常";
          const label = coarserLevels ? `${source.label}（${reason}，已回退至较低分辨率）` : source.label;
          return { grid, elevations, stats, source: label };
        }
        break;
      } catch {
        options?.signal?.throwIfAborted();
        if (!options?.retryCoarserOnError || signal.aborted) break;
        tileReadFailed = true;
      }
    }
  }
  return undefined;
}
