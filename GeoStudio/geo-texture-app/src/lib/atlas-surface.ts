import { drawAtlasWater, type WaterStyle } from "./atlas-water";
import { drawAtlasContours } from "./atlas-contours";
import { drawUrbanLayers, initialUrban, type UrbanStyle } from "./urban-render";
import type { TerrainBlockData } from "../components/TerrainBlock3D";
import { demExtentMeters } from "./dem-processing";

import { surfaceGrids } from "./surface-dem";

export const mountainRamps = {
  foothills: { name: "雅安 · 盆地入山", colors:["#e3e5bf","#c8d9b2","#91b79a","#528875","#426f66","#80928a","#c4c1ae","#ebe4d0"], stops:[0,.10,.22,.38,.56,.74,.91,1] },
  snowRange: { name: "荥经 · 冷谷石脊", colors:["#d4e1de","#b7cdd3","#85a6b3","#687f91","#9d9cab","#d4cfce","#f3f0e8"], stops:[0,.15,.32,.53,.70,.88,1] },
  dryRange: { name: "塔里木 · 盆缘山系", colors:["#f5e6a9","#e8d184","#cbaa63","#a1834c","#94876b","#b4ad98","#e2dece"], stops:[0,.12,.29,.46,.65,.84,1] },
  forest: { name: "湿润山林", colors: ["#97bdaa", "#749e87", "#94ab85", "#c2bd99", "#e7ddc7"] },
  loess: { name: "黄土丘陵", colors: ["#b6ae88", "#ccb78c", "#d5ae79", "#e5c494", "#f0dfbe"] },
  desert: { name: "干旱丹霞", colors: ["#d8c698", "#dfb783", "#be886d", "#b79b86", "#eddbbf"] },
  alpine: { name: "高寒冰缘", colors: ["#879c9b", "#9aa9a1", "#b3b9b1", "#cbd3d3", "#f5f7f5"] },
  plateau: { name: "高原草甸", colors: ["#7a9b8a", "#aec09a", "#c4c09a", "#b8a68e", "#e4d8bf"] },
  ink: { name: "灰岩素描", colors: ["#8e9c9e", "#a1adae", "#b8bfbc", "#d1d2ca", "#eee9dc"] },
  yaan: { name: "雅安 · 青黛山脊", colors: ["#47786c", "#6ea192", "#9fbeb0", "#b9ccbc", "#e2e6d9"] },
  qingyi: { name: "青衣江 · 松烟", colors: ["#608678", "#74988c", "#96afa6", "#aebbb4", "#d8dfd6"] },
  yingjing: { name: "荥经 · 雾蓝", colors: ["#7998aa", "#9caaba", "#afcbd8", "#d3dce2", "#f2f5f6"] },
  porcelain: { name: "山雨 · 青瓷", colors: ["#668d91", "#83a6aa", "#a9bfbc", "#cdd5ca", "#e9e8da"] },
  tarim: { name: "塔里木 · 砂金", colors: ["#b99546", "#d5b357", "#efcb6c", "#f3df93", "#f7eda3"] },
  dune: { name: "干谷 · 金砾", colors: ["#937459", "#b99b6d", "#d6bb88", "#e7ce9f", "#f4e9c9"] },
  pamir: { name: "帕米尔 · 砾岩", colors: ["#79745d", "#9d9275", "#b5aa8c", "#d1cbb5", "#eae7d8"] },
  moraine: { name: "冰碛 · 冷褐", colors: ["#686b69", "#89897e", "#aca592", "#cfc7b8", "#edebe5"] },
  changbai: { name: "长白 · 苔绿", colors: ["#5b8058", "#78a076", "#a1b481", "#bdcb9e", "#dee5cd"] },
  birch: { name: "白桦 · 秋草", colors: ["#7c9277", "#98a67f", "#b2b38c", "#cbc6a4", "#e8dfc6"] },
  ganzi: { name: "甘孜 · 云杉", colors: ["#3a5138", "#5c714e", "#8d906f", "#b3ae90", "#e0d9c7"] },
  treeline: { name: "林线 · 裸岩", colors: ["#526a5d", "#738879", "#9b9d85", "#b8aea0", "#e3e0d5"] },
  gannan: { name: "甘南 · 河谷草甸", colors: ["#718f70", "#90ab8e", "#b6c09f", "#c7c5a1", "#ded9b6"] },
  steppe: { name: "草甸 · 秋金", colors: ["#778769", "#97a47b", "#b8af7c", "#d2c396", "#e6dcb6"] },
  guizhou: { name: "贵州 · 灰岩峰林", colors: ["#657347", "#87915e", "#a6a07b", "#c2af8d", "#dad1ba"] },
  karst: { name: "喀斯特 · 青灰", colors: ["#627d70", "#81968a", "#a8b09b", "#c7c8b3", "#e4e2d5"] },
  jiangxi: { name: "江西 · 春山", colors: ["#709269", "#8fb182", "#a8c599", "#c5dbb9", "#e8f3e2"] },
  mist: { name: "江南 · 雨霁", colors: ["#749987", "#96b2a0", "#b2c9b8", "#cddaca", "#e7ece1"] },
  guangxi: { name: "广西 · 石山", colors: ["#60783e", "#85975e", "#a8b984", "#b7cc90", "#d3e3ac"] },
  bamboo: { name: "竹海 · 青竹", colors: ["#52765f", "#74977a", "#99b48e", "#bacca5", "#dce6cd"] },
  tianshui: { name: "天水 · 黄土", colors: ["#a58c63", "#baab84", "#d4c097", "#e3d4b1", "#f6ecc8"] },
  terrace: { name: "陇原 · 台塬", colors: ["#9c856d", "#b59b7e", "#c9b494", "#e0caaa", "#efe4cc"] },
  siberia: { name: "西伯利亚 · 林原", colors: ["#627a42", "#7f9a57", "#a1ac6e", "#b9b082", "#d6cfaa"] },
  tundra: { name: "苔原 · 寒霜", colors: ["#6c806e", "#8e9a82", "#a9ad95", "#c7c8b6", "#e6e6da"] },
} as const;
export type Ramp = keyof typeof mountainRamps | "custom";
export type ColorRamp = { colors: readonly string[]; stops?: readonly number[] };
export function resolveRamp(ramp: Ramp, custom?: ColorRamp): ColorRamp {
  return ramp === "custom" ? custom ?? mountainRamps.changbai : mountainRamps[ramp];
}
export function rampPositions(ramp: ColorRamp) {
  return ramp.stops ?? ramp.colors.map((_, i) => i / (ramp.colors.length - 1));
}
export function rampGradient(ramp: ColorRamp) {
  const positions = rampPositions(ramp);
  return `linear-gradient(to right in srgb, ${ramp.colors.map((color, i) => color + " " + 100 * positions[i] + "%").join(",")})`;
}
export type AtlasMode = "ramp" | "raw";
export type AtlasSettings = { water: WaterStyle; urban: UrbanStyle; ramp: Ramp; customRamp?: ColorRamp & { name?: string }; lift: number; detail: number; shade: number; landform: number; contours: boolean; azimuth: number; altitude: number; overlay: number; blend: "source-over" | "multiply" | "soft-light" | "color" | "luminosity"; soloShade: boolean; fixedRange?: [number, number]; satelliteContrast: number; satelliteSaturation: number };
export const originalSatellite = { lift: 0, detail: 1, satelliteContrast: 1, satelliteSaturation: 1 };
export const cartographicSatellite = { ...originalSatellite, lift: .65, satelliteSaturation: .85 };

export const woodlandSettings = { ramp: "changbai", blend: "luminosity", overlay: .46, shade: .54, azimuth: 315, altitude: 40, soloShade: false } as const;

export const initialAtlas: AtlasSettings = {
  water: { sea: true, inland: true, palette: "estuary" }, urban: initialUrban,
  ...originalSatellite, ...woodlandSettings, landform: .45, contours: false,
};
export const isAtlas = (mode: string): mode is AtlasMode => mode === "ramp" || mode === "raw";

export function atlasCanvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function rampTable(preset: ColorRamp) {
  const rgb = preset.colors.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  const stops = rampPositions(preset);
  return Array.from({ length: 256 }, (_, i) => {
    const t = i/255;
    let a=0;
    while(a<rgb.length-2 && t>stops[a+1]) a++;
    const f=(t-stops[a])/(stops[a+1]-stops[a]);
    return rgb[a].map((v,k)=>v+(rgb[a+1][k]-v)*f);
  });
}

function demLayers(data: TerrainBlockData, settings: AtlasSettings) {
  const grid = surfaceGrids.get(data) ?? data;
  const z = grid.elevations;
  const h = z.length, w = z[0].length;
  const extent = demExtentMeters(data.bounds);
  const [low, high] = settings.fixedRange ?? [grid.minElevation, grid.maxElevation];
  const table = rampTable(resolveRamp(settings.ramp, settings.customRamp));
  const color = atlasCanvas(w, h), shade = atlasCanvas(w, h);
  const cc = color.getContext("2d")!, sc = shade.getContext("2d")!;
  const ci = cc.createImageData(w,h), si = sc.createImageData(w,h);
  const az = settings.azimuth * Math.PI / 180, alt = settings.altitude * Math.PI / 180;
  const east = Math.sin(az)*Math.cos(alt), north = Math.cos(az)*Math.cos(alt), up = Math.sin(alt);
  function illumination(x: number, y: number, radius: number) {
    const l = Math.max(0, x-radius), r = Math.min(w-1, x+radius);
    const t = Math.max(0, y-radius), b = Math.min(h-1, y+radius);
    const mask = grid.validDemSamples;
    if (mask && !(mask[y][l] && mask[y][r] && mask[t][x] && mask[b][x])) return 0;
    const dx = (z[y][r]-z[y][l]) / Math.max(1,(r-l)*extent.width/(w-1));
    const dy = (z[b][x]-z[t][x]) / Math.max(1,(b-t)*extent.depth/(h-1));
    return (-east*dx + north*dy + up)/Math.sqrt(1+dx*dx+dy*dy) - up;
  }
  const cellSize = Math.sqrt((extent.width/(w-1))*(extent.depth/(h-1)));
  // Convex shoulders are lighter and incised valleys darker than their surroundings.
  // Opposite neighbours at equal distances cancel on a planar slope.
  function localRelief(x: number, y: number, r: number) {
    if (x<r || y<r || x+r>=w || y+r>=h) return 0;
    const mask=grid.validDemSamples;
    if (mask && !(mask[y][x-r] && mask[y][x+r] && mask[y-r][x] && mask[y+r][x])) return 0;
    const mean=(z[y][x-r]+z[y][x+r]+z[y-r][x]+z[y+r][x])*.25;
    return Math.tanh(5*(z[y][x]-mean)/(r*cellSize));
  }
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    if (grid.validDemSamples && !grid.validDemSamples[y][x]) continue;
    const i = (y*w+x)*4;
    const rgb = table[Math.round(255*clamp01((z[y][x]-low)/Math.max(1,high-low)))];
    ci.data.set(rgb,i); ci.data[i+3]=255;
    const s = 0.82*illumination(x,y,1) + 0.18*illumination(x,y,3)
      + settings.landform*(.23*localRelief(x,y,2)+.16*localRelief(x,y,7));
    const value = s>0 ? 255 : 29;
    si.data[i]=si.data[i+1]=si.data[i+2]=value;
    si.data[i+3]=255*settings.shade*clamp01(Math.abs(s)*(s>0?2.4:1.5));
  }
  cc.putImageData(ci,0,0); sc.putImageData(si,0,0);
  return {color,shade};
}

function gradeSatellite(plate: HTMLCanvasElement, settings: AtlasSettings) {
  const ctx = plate.getContext("2d")!, {width:w,height:h}=plate;
  const image = ctx.getImageData(0,0,w,h), px=image.data;
  const lum = (p: Uint8ClampedArray,i: number) => p[i]*.2126+p[i+1]*.7152+p[i+2]*.0722;
  const histogram = new Uint32Array(256);
  let count=0;
  for(let i=0;i<px.length;i+=64) { histogram[Math.round(lum(px,i))]++; count++; }
  let q=0, total=0;
  while(q<255 && (total+=histogram[q]) < count*.15) q++;
  const lift = settings.lift*(0.07+0.17*clamp01((90-q)/90));
  // A downsampled luminance field separates fine imagery from broad landform contrast.
  const coarse=atlasCanvas(Math.max(1,Math.ceil(w/8)),Math.max(1,Math.ceil(h/8)));
  coarse.getContext("2d")!.drawImage(plate,0,0,coarse.width,coarse.height);
  const smooth=atlasCanvas(w,h).getContext("2d")!;
  smooth.drawImage(coarse,0,0,w,h);
  const blurred=smooth.getImageData(0,0,w,h).data;
  for(let i=0;i<px.length;i+=4) {
    const y=lum(px,i), local=lum(blurred,i);
    const v=clamp01((local+(y-local)*settings.detail)/255);
    const target=255*(v+lift*Math.sqrt(v)*(1-v)*2);
    for(let k=0;k<3;k++) px[i+k]=target+(px[i+k]-y);
  }
  ctx.putImageData(image,0,0);
}

function adjustSatellite(plate: HTMLCanvasElement, contrast: number, saturation: number) {
  if (contrast === 1 && saturation === 1) return;
  const context = plate.getContext("2d")!;
  const image = context.getImageData(0, 0, plate.width, plate.height);
  const pixels = image.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const lightness = pixels[i] * .2126 + pixels[i + 1] * .7152 + pixels[i + 2] * .0722;
    for (let channel = 0; channel < 3; channel++) {
      const adjusted = lightness + (pixels[i + channel] - lightness) * saturation;
      pixels[i + channel] = 128 + (adjusted - 128) * contrast;
    }
  }
  context.putImageData(image, 0, 0);
}

export function applySatelliteColor(plate: HTMLCanvasElement, settings: AtlasSettings) {
  if (settings.lift !== 0 || settings.detail !== 1) gradeSatellite(plate, settings);
  adjustSatellite(plate, settings.satelliteContrast, settings.satelliteSaturation);
}

export function composeAtlas(data: TerrainBlockData, settings: AtlasSettings, mode: AtlasMode,
  projected: HTMLCanvasElement | null, width: number, height: number, rendered:boolean, urbanData = data.urban) {
  const base = atlasCanvas(width,height), shadow = atlasCanvas(width,height);
  const urban = !rendered
    ? drawUrbanLayers(urbanData, settings.urban, width, height)
    : { roads: shadow, buildings: shadow };
  const b = base.getContext("2d")!;
  if (projected) applySatelliteColor(projected, settings);
  if (mode === "raw" && projected) {
    b.drawImage(projected,0,0,width,height);
    const composite = atlasCanvas(width, height);
    const ctx = composite.getContext("2d")!;
    ctx.drawImage(base, 0, 0);
    if (!rendered) {
      ctx.drawImage(urban.buildings, 0, 0);
      ctx.drawImage(urban.roads, 0, 0);
    }
    return {base,shadow,water:shadow,composite,...urban};
  }
  const {color,shade} = demLayers(data,settings);
  b.drawImage(color,0,0,width,height);
  if (projected && settings.overlay > 0) {
    b.globalAlpha = settings.overlay;
    b.globalCompositeOperation = settings.blend;
    b.drawImage(projected,0,0,width,height);
  }
  b.globalCompositeOperation="source-over"; b.globalAlpha=1;
  if (settings.contours) drawAtlasContours(b,data);
  shadow.getContext("2d")!.drawImage(shade,0,0,width,height);
  const composite = atlasCanvas(width,height), ctx = composite.getContext("2d")!;
  if (settings.soloShade) {
    ctx.fillStyle="#a9a9a9";
    ctx.fillRect(0,0,width,height);
  } else {
    ctx.drawImage(base,0,0);
  }
  ctx.drawImage(shadow,0,0);
  const water=drawAtlasWater(data,settings.water,width,height,rendered);
  if (!settings.soloShade) {
    ctx.drawImage(water, 0, 0);
    if (!rendered && mode !== "raw") {
      ctx.drawImage(urban.buildings, 0, 0);
      ctx.drawImage(urban.roads, 0, 0);
    }
  }
  return {base,shadow,water,composite,...urban};
}
