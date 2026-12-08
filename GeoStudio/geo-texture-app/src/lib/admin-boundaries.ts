import type { Feature, GeoJsonProperties, MultiPolygon, Point, Polygon, Position } from "geojson";
import { demExtentMeters, type DemBounds } from "./dem-processing";

export const adminLevels = ["省级", "市级", "县区", "乡镇街道", "村社区", "未标层级"] as const;
type AdminLevel = typeof adminLevels[number];
export type AdminGeometry = Polygon | MultiPolygon | Point;
export interface AdminArea {
  id: string;
  name: string;
  aliases: string;
  code: string;
  parentCode: string;
  level: AdminLevel;
  layer: string;
  source: string;
  sourceUrl?: string;
  sourceLicense?: string;
  geometry: AdminGeometry;
  bounds: DemBounds;
}

function propertiesOf(properties: GeoJsonProperties) {
  return new Map(Object.entries(properties ?? {}).map(([key, value]) => [key.toLowerCase().replace(/[\s_\-]/g, ""), value]));
}

function property(properties: ReturnType<typeof propertiesOf>, keys: string[]) {
  for (const key of keys) {
    const value = properties.get(key);
    if ((typeof value === "number" || typeof value === "string") && String(value).trim()) return String(value).trim();
  }
  return "";
}

function readLevel(value: string, layer: string, code: string): AdminLevel {
  const exact: Record<string, AdminLevel> = {
    province: "省级", provincial: "省级", prefecture: "市级", city: "市级", district: "县区", county: "县区",
    township: "乡镇街道", town: "乡镇街道", village: "村社区", community: "村社区",
  };
  if (exact[value.toLowerCase()]) return exact[value.toLowerCase()];
  for (const label of [value, layer]) {
    if (/村|社区|\bvillages?\b/i.test(label)) return "村社区";
    if (/乡镇|街道|镇级|乡级|\btownships?\b/i.test(label)) return "乡镇街道";
    if (/县|区县|县区|\bcount(?:y|ies)\b|\bdistricts?\b/i.test(label)) return "县区";
    if (/市级|地级|\bcit(?:y|ies)\b|\bprefectures?\b/i.test(label)) return "市级";
    if (/省级|\bprovinces?\b/i.test(label)) return "省级";
  }
  if (/^\d{12}$/.test(code)) return "村社区";
  if (/^\d{9}$/.test(code)) return "乡镇街道";
  if (/^\d{6}$/.test(code)) return code.endsWith("0000") ? "省级" : code.endsWith("00") ? "市级" : "县区";
  return "未标层级";
}

function parentFromCode(code: string, level: AdminLevel) {
  if (level === "村社区" && /^\d{12}$/.test(code)) return code.slice(0, 9);
  if (level === "乡镇街道" && /^\d{9}$/.test(code)) return code.slice(0, 6);
  if (level === "县区" && /^\d{6}$/.test(code)) return `${code.slice(0, 4)}00`;
  if (level === "市级" && /^\d{6}$/.test(code)) return `${code.slice(0, 2)}0000`;
  return "";
}

export function adminPolygons(geometry: Polygon | MultiPolygon) {
  return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
}

export function readAdminArea(feature: Feature, index: number, layer: string, source: string): AdminArea | undefined {
  const geometry = feature.geometry;
  if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon" && geometry.type !== "Point")) return;
  const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  function include(position: Position) {
    if (!Array.isArray(position)) return false;
    const [x, y] = position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) return false;
    bounds.west = Math.min(bounds.west, x);
    bounds.east = Math.max(bounds.east, x);
    bounds.south = Math.min(bounds.south, y);
    bounds.north = Math.max(bounds.north, y);
    return true;
  }
  if (geometry.type === "Point") {
    if (!include(geometry.coordinates)) return;
  } else {
    const polygons = adminPolygons(geometry);
    if (!polygons.length || !polygons.every(polygon => polygon.length && polygon.every(ring => ring.length >= 4 && ring.every(include))) ||
      bounds.west >= bounds.east || bounds.south >= bounds.north) return;
  }
  const fields = propertiesOf(feature.properties);
  const code = property(fields, ["adcode", "admincode", "pac", "code", "区划代码", "行政代码", "编号", "地區號碼", "districtco", "distcode"]);
  const name = property(fields, ["中文名称", "区划名称", "名称", "地區", "namezh", "namecn", "cname", "namechi", "districtch", "distnamec", "name", "fullname", "district", "townname", "villagenam", "地名"]);
  const level = readLevel(property(fields, ["level", "adminlevel", "层级", "区划级别"]), layer, code);
  return {
    id: `${source}/${layer}/${index}`,
    name: name || code || `${layer} ${index + 1}`,
    aliases: property(fields, ["aliases", "alternative", "alternativ", "ename", "nameen", "别名"]),
    code, level, layer, source, geometry, bounds,
    parentCode: property(fields, ["parentcode", "parentid", "pcode", "parent", "上级代码", "父级代码"]) || parentFromCode(code, level),
  };
}

export function adminMapFrame(bounds: DemBounds, longSide = 3600) {
  const xPad = (bounds.east - bounds.west) * .035;
  const yPad = (bounds.north - bounds.south) * .035;
  const extent = {
    west: Math.max(-180, bounds.west - xPad), east: Math.min(180, bounds.east + xPad),
    south: Math.max(-90, bounds.south - yPad), north: Math.min(90, bounds.north + yPad),
  };
  const meters = demExtentMeters(extent);
  const scale = longSide / Math.max(meters.width, meters.depth);
  return {
    bounds: extent,
    width: Math.max(1, Math.round(meters.width * scale)),
    height: Math.max(1, Math.round(meters.depth * scale)),
  };
}
