import { ShapeUtils, Vector2 } from "three";
import type { MultiPolygon, Polygon } from "geojson";
import type { DemBounds } from "./dem-processing";

export type FootprintPoint = [number, number];
export type TerrainFootprint = FootprintPoint[][][];
type Edge = [FootprintPoint, FootprintPoint];
export type TerrainCut = { extra: FootprintPoint[]; indices: number[]; rims: number[][] };

const epsilon = 1e-8;
const cross = (a: FootprintPoint, b: FootprintPoint, c: FootprintPoint) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const equal = (a: FootprintPoint, b: FootprintPoint) => Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12;

export function normalizeTerrainFootprint(geometry: Polygon | MultiPolygon, { west, south, east, north }: DemBounds): TerrainFootprint {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map(polygon => polygon.map((ring, index) => {
    const normalized: FootprintPoint[] = [];
    for (const [longitude, latitude] of ring) {
      const point: FootprintPoint = [(longitude - west) / (east - west), (north - latitude) / (north - south)];
      if (!normalized.length || !equal(point, normalized[normalized.length - 1])) normalized.push(point);
    }
    if (normalized.length > 1 && equal(normalized[0], normalized[normalized.length - 1])) normalized.pop();
    const origin = normalized[0];
    const area = normalized.slice(1, -1).reduce((sum, point, i) => sum + cross(origin, point, normalized[i + 2]), 0);
    if (normalized.length < 3 || Math.abs(area) < 1e-18) throw Error("区界中有无法封闭的面，请核对边界数据。");
    if ((area > 0) !== (index === 0)) normalized.reverse();
    return normalized;
  }));
}

export function isTerrainFootprint(value: unknown): value is TerrainFootprint {
  let count = 0;
  return Array.isArray(value) && value.length > 0 && value.every(polygon => Array.isArray(polygon) && polygon.length > 0 &&
    polygon.every(ring => Array.isArray(ring) && ring.length >= 3 && (count += ring.length) <= 500_000 && ring.every(point =>
      Array.isArray(point) && point.length === 2 && point.every(value => typeof value === "number" && value >= 0 && value <= 1))));
}

// Use the same grid diagonal as the standard rectangular terrain.
export function terrainGridHeight(rows: number, cols: number, [u, v]: FootprintPoint, height: (index: number) => number) {
  const gx = u * (cols - 1);
  const gy = v * (rows - 1);
  const col = Math.min(Math.floor(gx), cols - 2);
  const row = Math.min(Math.floor(gy), rows - 2);
  const x = gx - col;
  const y = gy - row;
  const index = row * cols + col;
  const east = height(index + 1);
  const south = height(index + cols);
  return x + y <= 1
    ? height(index) * (1 - x - y) + east * x + south * y
    : height(index + cols + 1) * (x + y - 1) + east * (1 - y) + south * (1 - x);
}

function clip(points: FootprintPoint[], axis: 0 | 1 | 2, limit: number, side: 1 | -1): FootprintPoint[] {
  const distance = (p: FootprintPoint) => ((axis === 2 ? p[0] + p[1] : p[axis]) - limit) * side;
  const result: FootprintPoint[] = [];
  if (!points.length) return result;
  let previous = points[points.length - 1];
  let before = distance(previous);
  for (const point of points) {
    const after = distance(point);
    if ((before >= 0) !== (after >= 0)) {
      const t = before / (before - after);
      result.push([previous[0] + (point[0] - previous[0]) * t, previous[1] + (point[1] - previous[1]) * t]);
    }
    if (after >= 0) result.push(point);
    previous = point;
    before = after;
  }
  return result;
}

function splitEdge(a: FootprintPoint, b: FootprintPoint) {
  const cuts = [0];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [start, delta] of [[a[0], dx], [a[1], dy], [a[0] + a[1], dx + dy]]) {
    if (Math.abs(delta) < epsilon) continue;
    for (let line = Math.floor(Math.min(start, start + delta)) + 1; line < Math.max(start, start + delta); line++) {
      const t = (line - start) / delta;
      if (t > 1e-12 && t < 1 - 1e-12) cuts.push(t);
    }
  }
  cuts.sort((l, r) => l - r);
  return cuts.filter((t, i) => i === 0 || t - cuts[i - 1] > 1e-12).map((t): FootprintPoint => [a[0] + t * dx, a[1] + t * dy]);
}

export function buildTerrainCut(footprint: TerrainFootprint, rows: number, cols: number): TerrainCut {
  const extra: FootprintPoint[] = [];
  const indices: number[] = [];
  const rims: number[][] = [];
  const keys = new Map<string, number>();
  function vertex([x, y]: FootprintPoint) {
    const col = Math.round(x);
    const row = Math.round(y);
    if (Math.abs(x - col) < epsilon && Math.abs(y - row) < epsilon) return row * cols + col;
    const key = `${Math.round(x / epsilon)},${Math.round(y / epsilon)}`;
    const previous = keys.get(key);
    if (previous !== undefined) return previous;
    const index = rows * cols + extra.length;
    keys.set(key, index);
    extra.push([Math.max(0, Math.min(1, x / (cols - 1))), Math.max(0, Math.min(1, y / (rows - 1)))]);
    return index;
  }
  function emit(points: FootprintPoint[]) {
    for (let i = 1; i < points.length - 1; i++) {
      const area = cross(points[0], points[i], points[i + 1]);
      if (Math.abs(area) < 1e-14) continue;
      const a = vertex(points[0]);
      const b = vertex(points[i]);
      const c = vertex(points[i + 1]);
      if (a !== b && a !== c && b !== c) indices.push(a, area < 0 ? b : c, area < 0 ? c : b);
    }
  }
  for (const polygon of footprint) {
    const rings = polygon.map(ring => ring.map(([u, v]): FootprintPoint => [u * (cols - 1), v * (rows - 1)]));
    const [outline, ...holes] = rings.map(ring => ring.map(([x, y]) => new Vector2(x, y)));
    const coordinates = rings.flat();
    // Split the boundary triangulation at DEM cells, keeping the original height planes.
    for (const face of ShapeUtils.triangulateShape(outline, holes)) {
      const triangle = face.map(index => coordinates[index]);
      const top = Math.max(0, Math.floor(Math.min(...triangle.map(p => p[1]))));
      const bottom = Math.min(rows - 2, Math.ceil(Math.max(...triangle.map(p => p[1]))) - 1);
      for (let row = top; row <= bottom; row++) {
        const strip = clip(clip(triangle, 1, row, 1), 1, row + 1, -1);
        if (strip.length < 3) continue;
        const left = Math.max(0, Math.floor(Math.min(...strip.map(p => p[0]))));
        const right = Math.min(cols - 2, Math.ceil(Math.max(...strip.map(p => p[0]))) - 1);
        for (let col = left; col <= right; col++) {
          const cell = clip(clip(strip, 0, col, 1), 0, col + 1, -1);
          emit(clip(cell, 2, col + row + 1, -1));
          emit(clip(cell, 2, col + row + 1, 1));
        }
      }
    }
    for (const ring of rings) {
      const rim = ring.flatMap((point, i) => splitEdge(point, ring[(i + 1) % ring.length]).map(vertex));
      const distinct = rim.filter((index, i) => index !== rim[(i + rim.length - 1) % rim.length]);
      if (distinct.length >= 3) rims.push(distinct);
    }
  }
  if (!indices.length || !rims.length) throw Error("这个区界无法生成闭合地块，请核对面边界。");
  return { extra, indices, rims };
}

export function cutPoint(cut: TerrainCut, rows: number, cols: number, index: number): FootprintPoint {
  return index < rows * cols ? [index % cols / (cols - 1), Math.floor(index / cols) / (rows - 1)] : cut.extra[index - rows * cols];
}

export function footprintEdges(footprint: TerrainFootprint) {
  return footprint.flatMap(polygon => polygon.flatMap(ring =>
    ring.map((point, i): Edge => [point, ring[(i + 1) % ring.length]])));
}

function rangeOverlaps(a: number, b: number, c: number, d: number) {
  return Math.min(a, b) <= Math.max(c, d) && Math.min(c, d) <= Math.max(a, b);
}

function intersects(a: FootprintPoint, b: FootprintPoint, c: FootprintPoint, d: FootprintPoint) {
  return rangeOverlaps(a[0], b[0], c[0], d[0]) && rangeOverlaps(a[1], b[1], c[1], d[1]) &&
    cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0;
}

function crossesRay([x, y]: FootprintPoint, [a, b]: Edge) {
  return (a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
}

export function prepareTerrainFootprint(footprint: TerrainFootprint) {
  const bins = Array.from({ length: 128 }, (): Edge[] => []);
  const bucket = (y: number) => Math.min(bins.length - 1, Math.max(0, Math.floor(y * bins.length)));
  for (const edge of footprintEdges(footprint)) {
    const top = bucket(Math.min(edge[0][1], edge[1][1]));
    const bottom = bucket(Math.max(edge[0][1], edge[1][1]));
    for (let i = top; i <= bottom; i++) bins[i].push(edge);
  }
  const contains = (point: FootprintPoint) => point[0] >= 0 && point[0] <= 1 && point[1] >= 0 && point[1] <= 1 &&
    bins[bucket(point[1])].reduce((inside, edge) => crossesRay(point, edge) ? !inside : inside, false);
  return {
    contains,
    coversRing(ring: FootprintPoint[]) {
      if (!ring.length || !ring.every(contains)) return false;
      const top = Math.min(...ring.map(p => p[1]));
      const bottom = Math.max(...ring.map(p => p[1]));
      const left = Math.min(...ring.map(p => p[0]));
      const right = Math.max(...ring.map(p => p[0]));
      const edges = ring.map((point, i): Edge => [point, ring[(i + 1) % ring.length]]);
      for (let i = bucket(top); i <= bucket(bottom); i++) {
        for (const [a, b] of bins[i]) {
          if (!rangeOverlaps(left, right, a[0], b[0]) || !rangeOverlaps(top, bottom, a[1], b[1])) continue;
          if (edges.some(([c, d]) => intersects(a, b, c, d)) ||
            edges.reduce((inside, edge) => crossesRay(a, edge) ? !inside : inside, false)) return false;
        }
      }
      return true;
    },
  };
}
