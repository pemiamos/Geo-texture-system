import type { TerrainBlockData } from "../components/TerrainBlock3D";
import { surfaceGrids } from "./surface-dem";

type Paths = { index: Path2D; minor: Path2D; step: number };
const cache = new WeakMap<TerrainBlockData, Paths>();

// Trace only crossed cell edges. Unknown cells and the clipping boundary draw no lines.
export function drawAtlasContours(ctx: CanvasRenderingContext2D, data: TerrainBlockData) {
  const grid=surfaceGrids.get(data) ?? data, z=grid.elevations;
  const h=z.length,w=z[0].length;
  let paths=cache.get(data);
  if (!paths) {
    const target=Math.max(1,(grid.maxElevation-grid.minElevation)/27);
    const decade=10**Math.floor(Math.log10(target));
    const step=([1,2,2.5,5,10].find(v=>v*decade>=target) ?? 10)*decade;
    paths={index:new Path2D(),minor:new Path2D(),step};
    const mask=grid.validDemSamples;
    for(let y=0;y<h-1;y++) for(let x=0;x<w-1;x++) {
      if(mask && !(mask[y][x] && mask[y][x+1] && mask[y+1][x] && mask[y+1][x+1])) continue;
      const a=z[y][x],b=z[y][x+1],c=z[y+1][x+1],d=z[y+1][x];
      const end=Math.max(a,b,c,d);
      for(let level=Math.floor(Math.min(a,b,c,d)/step)*step+step;level<=end;level+=step) {
        const points: number[][]=[];
        if ((a<level)!==(b<level)) points.push([x+(level-a)/(b-a),y]);
        if ((b<level)!==(c<level)) points.push([x+1,y+(level-b)/(c-b)]);
        if ((c<level)!==(d<level)) points.push([x+(level-d)/(c-d),y+1]);
        if ((d<level)!==(a<level)) points.push([x,y+(level-a)/(d-a)]);
        // Resolve ambiguous saddles using the sign of the bilinear interpolant's determinant.
        if(points.length===4 && (a-level)*(c-level)<(b-level)*(d-level)) points.push(points.shift()!);
        const pen=(Math.round(level/step)%5===0 ? paths.index : paths.minor);
        for(let k=1;k<points.length;k+=2) {pen.moveTo(points[k-1][0],points[k-1][1]);pen.lineTo(points[k][0],points[k][1]);}
      }
    }
    cache.set(data,paths);
  }
  const sx=ctx.canvas.width/(w-1),sy=ctx.canvas.height/(h-1);
  const unit=Math.max(ctx.canvas.width,ctx.canvas.height)/1500;
  ctx.save();ctx.scale(sx,sy);
  ctx.strokeStyle="rgba(44,57,48,.24)";ctx.lineWidth=unit*.85/Math.sqrt(sx*sy);ctx.stroke(paths.minor);
  ctx.strokeStyle="rgba(40,48,40,.38)";ctx.lineWidth=unit*1.35/Math.sqrt(sx*sy);ctx.stroke(paths.index);
  ctx.restore();
  return paths.step;
}
