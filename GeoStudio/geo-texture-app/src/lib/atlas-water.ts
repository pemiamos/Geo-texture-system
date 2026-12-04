import type { TerrainBlockData, TerrainWaterFeature } from "../components/TerrainBlock3D";
import type { Position } from "geojson";

type Bounds = TerrainBlockData["bounds"];
export const hydroPalettes = {
  estuary:{name:"珠江口 · 靛海",shore:"#73aeb7",sea:"#226980",lake:"#71aeb6",river:"#326f89",stream:"#6196a0"},
  jade:{name:"北部湾 · 青瓷",shore:"#cbe5d9",sea:"#82bdb6",lake:"#a0d0c6",river:"#468992",stream:"#73a8a6"},
  slate:{name:"鄱阳 · 烟蓝",shore:"#dbe7e4",sea:"#91afbf",lake:"#a6cbd1",river:"#527e98",stream:"#88a9b5"},
};
type WaterColors = Omit<typeof hydroPalettes.estuary, "name">;
export type WaterStyle = {sea:boolean; inland:boolean; palette:keyof typeof hydroPalettes | "custom"; customColors?: WaterColors};
export function waterColors(style: WaterStyle): WaterColors {
  return style.palette === "custom" ? style.customColors ?? hydroPalettes.estuary : hydroPalettes[style.palette];
}
type Kind = NonNullable<TerrainWaterFeature["kind"]>;
type Shapes = Record<Kind,Path2D[]>;
const shapes = new WeakMap<TerrainWaterFeature[], Shapes>();

function canvas(w:number,h:number) {
  const c=document.createElement("canvas"); c.width=w; c.height=h; return c;
}
// Paths use normalized plate coordinates. Rings stay grouped with their holes.
function getShapes(features:TerrainWaterFeature[],bounds:Bounds) {
  const cached=shapes.get(features);
  if(cached) return cached;
  const result:Shapes={ocean:[],lake:[],river:[],stream:[]};
  function path(lines:Position[][],close:boolean) {
    const p=new Path2D();
    for(const line of lines) {
      line.forEach(([lng,lat],i)=>{
        const x=(lng-bounds.west)/(bounds.east-bounds.west),y=(bounds.north-lat)/(bounds.north-bounds.south);
        if(i===0) p.moveTo(x,y); else p.lineTo(x,y);
      });
      if(close) p.closePath();
    }
    return p;
  }
  for(const f of features) {
    const g=f.geometry;
    const kind=f.kind ?? (g.type.includes("Polygon")?"lake":"river");
    if(g.type==="Polygon") result[kind].push(path(g.coordinates,true));
    if(g.type==="MultiPolygon") for(const polygon of g.coordinates) result[kind].push(path(polygon,true));
    if(g.type==="LineString") result[kind].push(path([g.coordinates],false));
    if(g.type==="MultiLineString") result[kind].push(path(g.coordinates,false));
  }
  shapes.set(features,result); return result;
}
function polygonMask(paths:Path2D[],w:number,h:number) {
  const mask=canvas(w,h),ctx=mask.getContext("2d")!;
  ctx.scale(w,h);for(const p of paths) ctx.fill(p,"evenodd");
  return mask;
}

// Measure graphic distance to the mapped shore. The outer edge of the crop is open.
function shoreWash(mask:HTMLCanvasElement, palette:WaterColors, rendered:boolean) {
  const w=mask.width,h=mask.height,ctx=mask.getContext("2d")!;
  const img=ctx.getImageData(0,0,w,h), dist=new Float32Array(w*h);
  for(let i=0;i<dist.length;i++) dist[i]=img.data[i*4+3]<128?0:1e4;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=y*w+x;
    if(x) dist[i]=Math.min(dist[i],dist[i-1]+1);
    if(y) dist[i]=Math.min(dist[i],dist[i-w]+1);
    if(x&&y) dist[i]=Math.min(dist[i],dist[i-w-1]+1.414);
    if(y&&x+1<w) dist[i]=Math.min(dist[i],dist[i-w+1]+1.414);
  }
  for(let y=h-1;y>=0;y--) for(let x=w-1;x>=0;x--){
    const i=y*w+x;
    if(x+1<w) dist[i]=Math.min(dist[i],dist[i+1]+1);
    if(y+1<h) dist[i]=Math.min(dist[i],dist[i+w]+1);
    if(x+1<w&&y+1<h) dist[i]=Math.min(dist[i],dist[i+w+1]+1.414);
    if(x&&y+1<h) dist[i]=Math.min(dist[i],dist[i+w-1]+1.414);
  }
  const rgb=(v:string)=>[1,3,5].map(i=>parseInt(v.slice(i,i+2),16));
  const near=rgb(palette.shore),off=rgb(palette.sea),radius=Math.max(w,h)*(rendered?.045:.008);
  for(let i=0;i<dist.length;i++){
    const t=Math.exp(-dist[i]/Math.max(1,radius))*(rendered?.94:.58);
    for(let k=0;k<3;k++) img.data[i*4+k]=off[k]+(near[k]-off[k])*t;
    img.data[i*4+3]=255;
  }
  ctx.putImageData(img,0,0);
}
export function drawAtlasWater(data:TerrainBlockData,style:WaterStyle,w:number,h:number,rendered:boolean) {
  const layer=canvas(w,h),ctx=layer.getContext("2d")!;
  if(!data.waterFeatures?.length || (!style.sea && !style.inland)) return layer;
  const p=getShapes(data.waterFeatures,data.bounds),colors=waterColors(style);
  if(style.sea && p.ocean.length){
    const scale=Math.min(1,640/Math.max(w,h));
    const wash=polygonMask(p.ocean,Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
    shoreWash(wash,colors,rendered);
    ctx.drawImage(wash,0,0,w,h);
    ctx.globalCompositeOperation="destination-in";ctx.drawImage(polygonMask(p.ocean,w,h),0,0);
    ctx.globalCompositeOperation="source-over";
  }
  if(style.inland) {
    ctx.scale(w,h);ctx.fillStyle=colors.lake;
    for(const lake of p.lake) ctx.fill(lake,"evenodd");
    ctx.lineCap="round";ctx.lineJoin="round";
    const pen=Math.max(w,h)/Math.sqrt(w*h)/1200;
    for(const kind of ["stream","river"] as const) {
      const width=pen*(kind==="river"?1.7:.85);
      if(!rendered) {
        ctx.strokeStyle="rgba(238,243,226,.65)";ctx.lineWidth=width+pen*.85;
        for(const line of p[kind]) ctx.stroke(line);
      }
      ctx.strokeStyle=colors[kind];ctx.lineWidth=width;
      for(const line of p[kind]) ctx.stroke(line);
    }
  }
  return layer;
}

export function meanSeaSurface(data:TerrainBlockData) {
  if(!data.waterFeatures?.some(f=>f.kind==="ocean")) return data;
  const grid=data.elevations,w=grid[0].length,h=grid.length;
  const paths=getShapes(data.waterFeatures,data.bounds).ocean;
  // Grid samples sit at the extent endpoints, unlike a raster's pixel centres.
  const mask=canvas(w,h),ctx=mask.getContext("2d")!;
  ctx.setTransform(w-1,0,0,h-1,.5,.5);
  for(const p of paths) ctx.fill(p,"evenodd");
  const pixels=ctx.getImageData(0,0,w,h).data;
  const elevations=grid.map((row,y)=>row.map((z,x)=>pixels[(y*w+x)*4+3]>=128?0:z));
  return {...data,elevations,minElevation:Math.min(...elevations.map(row=>Math.min(...row))),
    maxElevation:Math.max(...elevations.map(row=>Math.max(...row)))};
}
