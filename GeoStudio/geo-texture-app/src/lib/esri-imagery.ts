const tileSize = 256;
const concurrentTiles = 8;
const worldImagery = "https://server.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile";

type Bounds = { west: number; south: number; east: number; north: number };
type Tile = { x: number; y: number };
type TileDownload = { image?: ImageBitmap; retry: boolean };

export interface ImageryTileProgress {
  total: number;
  loaded: number;
  filled: number;
  stage: "loading" | "repairing" | "done";
}

export function normalizedMercatorYForTexture(lat: number) {
  const clampedLat = Math.min(Math.max(lat, -85.05112878), 85.05112878);
  return (1 - Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360)) / Math.PI) / 2;
}

export function drawSatelliteOnDemGrid(context: CanvasRenderingContext2D, image: CanvasImageSource,
  bounds: Bounds, sourceWidth: number, sourceHeight: number) {
  const { width, height } = context.canvas;
  const north = normalizedMercatorYForTexture(bounds.north);
  const south = normalizedMercatorYForTexture(bounds.south);
  if (south <= north) {
    context.drawImage(image, 0, 0, width, height);
    return;
  }
  let top = 0;
  for (let row = 0; row < height; row++) {
    const latitude = bounds.north - (bounds.north - bounds.south) * (row + 1) / height;
    const bottom = Math.min(sourceHeight, Math.max(0, (normalizedMercatorYForTexture(latitude) - north) * sourceHeight / (south - north)));
    context.drawImage(image, 0, top, sourceWidth, bottom - top, 0, row, width, 1);
    top = bottom;
  }
}

async function forEachTile<T>(items: readonly T[], signal: AbortSignal, process: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, concurrentTiles) }, async () => {
    while (!signal.aborted && next < items.length) await process(items[next++]);
  }));
}

async function downloadTile(zoom: number, { x, y }: Tile, signal: AbortSignal, retrying = false): Promise<TileDownload> {
  const span = 2 ** zoom;
  const wrappedX = ((x % span) + span) % span;
  try {
    const response = await fetch(`${worldImagery}/${zoom}/${y}/${wrappedX}?blankTile=false`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      cache: retrying ? "reload" : "default",
    });
    if (!response.ok) return { retry: response.status === 429 || response.status >= 500 };
    if (response.headers.get("blank-tile") === "true") return { retry: false };
    return { image: await createImageBitmap(await response.blob()), retry: false };
  } catch {
    return { retry: !signal.aborted };
  }
}

export async function buildEsriImagery(bounds: Bounds, size: { width: number; height: number }, options: {
  maxZoom: number;
  minZoom?: number;
  signal?: AbortSignal;
  report?: (progress: ImageryTileProgress) => void;
}) {
  const west = (bounds.west + 180) / 360;
  const east = (bounds.east + 180) / 360;
  const north = normalizedMercatorYForTexture(bounds.north);
  const south = normalizedMercatorYForTexture(bounds.south);
  const scale = Math.max(size.width / Math.max(east - west, .000001), size.height / Math.max(south - north, .000001));
  const zoom = Math.max(options.minZoom ?? 8, Math.min(options.maxZoom, Math.ceil(Math.log2(scale / tileSize))));
  const span = 2 ** zoom;
  const minX = Math.floor(west * span);
  const maxX = Math.ceil(east * span) - 1;
  const minY = Math.max(0, Math.floor(north * span));
  const maxY = Math.min(span - 1, Math.ceil(south * span) - 1);
  const mosaic = document.createElement("canvas");
  mosaic.width = Math.max(1, maxX - minX + 1) * tileSize;
  mosaic.height = Math.max(1, maxY - minY + 1) * tileSize;
  const context = mosaic.getContext("2d");
  if (!context) return;
  context.fillStyle = "#d8e0d2";
  context.fillRect(0, 0, mosaic.width, mosaic.height);

  const tiles: Tile[] = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) tiles.push({ x, y });
  }
  const selection = options.signal ?? new AbortController().signal;
  const pending = new Set(tiles);
  const retries: Tile[] = [];
  let completed = 0;
  let filled = 0;
  const progress = (stage: ImageryTileProgress["stage"]): ImageryTileProgress => ({
    total: tiles.length, loaded: tiles.length - pending.size, filled, stage,
  });
  const report = (stage: ImageryTileProgress["stage"]) => {
    if (!selection.aborted) options.report?.(progress(stage));
  };

  report("loading");
  const detailSignal = AbortSignal.any([selection, AbortSignal.timeout(16000)]);
  const readDetail = async (tile: Tile, retrying: boolean) => {
    const { image, retry } = await downloadTile(zoom, tile, detailSignal, retrying);
    if (image) {
      context.drawImage(image, (tile.x - minX) * tileSize, (tile.y - minY) * tileSize, tileSize, tileSize);
      image.close();
      pending.delete(tile);
    } else if (retry && !retrying) {
      retries.push(tile);
    }
    if (!retrying) completed++;
    if (completed === tiles.length || completed % 4 === 0 || retrying) report("loading");
  };
  await forEachTile(tiles, detailSignal, tile => readDetail(tile, false));
  await forEachTile(retries, detailSignal, tile => readDetail(tile, true));

  if (pending.size && !selection.aborted) {
    report("repairing");
    const parents = new Map<string, { tile: Tile; children: Tile[] }>();
    for (const child of pending) {
      const x = Math.floor(child.x / 2), y = Math.floor(child.y / 2);
      const key = `${x}/${y}`;
      const parent = parents.get(key);
      if (parent) parent.children.push(child);
      else parents.set(key, { tile: { x, y }, children: [child] });
    }
    const parentSignal = AbortSignal.any([selection, AbortSignal.timeout(9000)]);
    await forEachTile([...parents.values()], parentSignal, async ({ tile, children }) => {
      const { image } = await downloadTile(zoom - 1, tile, parentSignal);
      if (!image) return;
      const halfWidth = image.width / 2, halfHeight = image.height / 2;
      for (const child of children) {
        context.drawImage(image, (child.x - tile.x * 2) * halfWidth, (child.y - tile.y * 2) * halfHeight,
          halfWidth, halfHeight, (child.x - minX) * tileSize, (child.y - minY) * tileSize, tileSize, tileSize);
        pending.delete(child);
        filled++;
      }
      image.close();
      report("repairing");
    });
  }

  if (selection.aborted) return;
  report("done");
  if (pending.size === tiles.length) return { progress: progress("done") };
  const output = document.createElement("canvas");
  output.width = size.width;
  output.height = size.height;
  const outputContext = output.getContext("2d");
  if (!outputContext) return;
  outputContext.imageSmoothingQuality = "high";
  outputContext.drawImage(mosaic,
    (west * span - minX) * tileSize, (north * span - minY) * tileSize,
    Math.max(1, (east - west) * span * tileSize), Math.max(1, (south - north) * span * tileSize),
    0, 0, size.width, size.height);
  return { url: output.toDataURL("image/png"), progress: progress("done") };
}
