import { polygonArea, polygonCentroid, polygonContains } from "d3";
import type { Position } from "geojson";
import type { TerrainBlockData } from "../components/TerrainBlock3D";
import { adminMapFrame, adminPolygons, type AdminArea } from "./admin-boundaries";
import { atlasCanvas, composeAtlas, initialAtlas, type AtlasSettings } from "./atlas-surface";
import { demSampling } from "./dem-processing";
import { buildEsriImagery, drawSatelliteOnDemGrid, type ImageryTileProgress } from "./esri-imagery";
import { loadSelectionVectors, waterCredit } from "./hydro-data";
import { getSelectionDem, surfaceGrids } from "./surface-dem";

type Frame = ReturnType<typeof adminMapFrame>;
export interface AdminMapAppearance extends Pick<AtlasSettings, "ramp" | "customRamp"> {
  style: "relief" | "mixed" | "satellite" | "solid";
  color: string;
}

function project([longitude, latitude]: Position, { bounds, width, height }: Frame): [number, number] {
  return [(longitude - bounds.west) / (bounds.east - bounds.west) * width,
    (bounds.north - latitude) / (bounds.north - bounds.south) * height];
}

function outline(area: AdminArea, frame: Frame) {
  if (area.geometry.type === "Point") return "";
  return adminPolygons(area.geometry).flatMap(poly => poly.map(ring => `M${ring.map(point =>
    project(point, frame).map(n => n.toFixed(2)).join(",")).join(" L")} Z`)).join(" ");
}

function labelPoint(area: AdminArea, frame: Frame) {
  if (area.geometry.type === "Point") return project(area.geometry.coordinates, frame);
  const polygons = adminPolygons(area.geometry).map(polygon => polygon.map(ring => ring.map(point => project(point, frame))));
  const [outer, ...holes] = polygons.reduce((largest, poly) => Math.abs(polygonArea(poly[0])) > Math.abs(polygonArea(largest[0])) ? poly : largest);
  const center = polygonCentroid(outer);
  const isInside = (point: [number, number]) => polygonContains(outer, point) && !holes.some(hole => polygonContains(hole, point));
  if (isInside(center)) return center;
  const corner1 = project([area.bounds.west, area.bounds.north], frame);
  const corner2 = project([area.bounds.east, area.bounds.south], frame);
  let nearest: [number, number] | undefined;
  let distance = Infinity;
  for (let row = 1; row < 18; row++) for (let col = 1; col < 18; col++) {
    const point: [number, number] = [corner1[0] + (corner2[0] - corner1[0]) * col / 18, corner1[1] + (corner2[1] - corner1[1]) * row / 18];
    const d = Math.hypot(point[0] - center[0], point[1] - center[1]);
    if (d < distance && isInside(point)) {
      nearest = point;
      distance = d;
    }
  }
  return nearest;
}

const escapeXml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export function adminBoundarySvg(area: AdminArea, children: AdminArea[], showNames: boolean, frame: Frame) {
  const { width, height } = frame;
  const outer = outline(area, frame);
  const lineWidth = Math.max(1, Math.min(width, height) * .0023);
  const fontSize = Math.max(12, Math.min(width, height) * .025);
  const names = showNames && (children.length ? children : [area]);
  const placed: { x: number; y: number; halfWidth: number }[] = [];
  const labels = names ? names.map(child => {
    const point = labelPoint(child, frame);
    if (!point) return "";
    const [x, y] = point;
    const halfWidth = Math.max(fontSize, Array.from(child.name).length * fontSize * .52);
    if (x - halfWidth < 0 || x + halfWidth > width || placed.some(label =>
      Math.abs(x - label.x) < halfWidth + label.halfWidth && Math.abs(y - label.y) < fontSize * 1.2)) return "";
    placed.push({ x, y, halfWidth });
    return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}">${escapeXml(child.name)}</text>`;
  }).join("") : "";
  const paths = children.filter(child => child.geometry.type !== "Point").map(child => `<path d="${outline(child, frame)}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<title>${escapeXml(area.name)} · 行政区划</title><desc>${escapeXml([area.source, area.layer, area.sourceLicense, area.sourceUrl].filter(Boolean).join(" / "))}</desc>
<defs><clipPath id="administrative-outline"><path d="${outer}" clip-rule="evenodd"/></clipPath></defs>
<g clip-path="url(#administrative-outline)"><g fill="none" stroke="#57736a" stroke-width="${lineWidth * .66}" stroke-linejoin="round">${paths}</g>
<g font-family="Microsoft YaHei, sans-serif" font-size="${fontSize}" fill="#19352c" stroke="#fff" stroke-width="${fontSize * .12}" paint-order="stroke" stroke-linejoin="round" text-anchor="middle">${labels}</g></g>
<path d="${outer}" fill="none" stroke="#214d3f" stroke-width="${lineWidth}" stroke-linejoin="round"/></svg>`;
}

export function pngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob); else reject(Error("无法导出 PNG，请重试。"));
  }, "image/png"));
}

export async function adminBoundaryPng(svg: Blob, frame: Frame) {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = atlasCanvas(frame.width, frame.height);
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return await pngBlob(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function renderAdminTerrain(area: AdminArea, frame: Frame, appearance: AdminMapAppearance, signal: AbortSignal,
  report: (progress: ImageryTileProgress) => void) {
  const { bounds, width, height } = frame;
  const { style, ramp, customRamp, color } = appearance;
  signal.throwIfAborted();
  const clipped = atlasCanvas(width, height);
  const context = clipped.getContext("2d")!;
  context.clip(new Path2D(outline(area, frame)), "evenodd");
  if (style === "solid") {
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    return { blob: await pngBlob(clipped), attribution: area.source };
  }
  if (bounds.east - bounds.west > 180 || bounds.north > 85.05 || bounds.south < -85.05) {
    throw Error("这个范围超出当前地形和影像底图支持的范围，可切换到纯色。");
  }
  const { rows, cols } = demSampling(bounds);
  const needsDem = style !== "satellite";
  const needsSatellite = style !== "relief";
  const tileSize = { width: Math.max(1, Math.round(width / 2)), height: Math.max(1, Math.round(height / 2)) };
  const [dem, hydro, imagery] = await Promise.all([
    needsDem ? getSelectionDem(bounds, rows, cols, process.env.NEXT_PUBLIC_MAPBOX_TOKEN,
      { signal, allowFlat: true, retryCoarserOnError: true }) : undefined,
    needsDem ? loadSelectionVectors(bounds, AbortSignal.any([signal, AbortSignal.timeout(8500)])).catch(() => undefined) : undefined,
    needsSatellite ? buildEsriImagery(bounds, tileSize, { minZoom: 0, maxZoom: 16, signal, report }).catch(() => undefined) : undefined,
  ]);
  signal.throwIfAborted();
  if (needsDem && !dem) throw Error("未能读取完整的高程数据。可重试，或先导出纯区划图。");
  if (!needsDem && !imagery?.url) throw Error("未能读取卫星影像。可重试，或切换到高程设色。");
  let projected: HTMLCanvasElement | null = null;
  if (imagery?.url) {
    const satellite = new Image();
    satellite.src = imagery.url;
    await satellite.decode();
    projected = atlasCanvas(width, height);
    drawSatelliteOnDemGrid(projected.getContext("2d")!, satellite, bounds, satellite.width, satellite.height);
  }

  let image: HTMLCanvasElement;
  if (dem) {
    const data: TerrainBlockData = {
      bounds, elevations: dem.elevations, minElevation: dem.stats.minElevation, maxElevation: dem.stats.maxElevation,
      layers: [], waterFeatures: hydro?.water,
    };
    surfaceGrids.set(data, dem.grid);
    image = composeAtlas(data, { ...initialAtlas, ramp, customRamp, overlay: projected ? initialAtlas.overlay : 0 },
      "ramp", projected, width, height, false).composite;
  } else {
    image = projected!;
  }
  signal.throwIfAborted();
  context.drawImage(image, 0, 0);
  const attribution = [dem?.source, hydro ? waterCredit : needsDem ? "水域资料未取得" : undefined,
    imagery?.url ? "Esri World Imagery" : needsSatellite ? "卫星影像未取得，已使用高程设色" : undefined];
  if (imagery?.progress) {
    const { total, loaded, filled } = imagery.progress;
    if (filled || total !== loaded) attribution.push(`卫星影像补齐 ${filled} 张，仍缺 ${total - loaded} 张`);
  }
  return { blob: await pngBlob(clipped), attribution: attribution.filter(Boolean).join(" · ") };
}

export function downloadAdminMap(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.replace(/[\\/:*?"<>|]/g, "_");
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
