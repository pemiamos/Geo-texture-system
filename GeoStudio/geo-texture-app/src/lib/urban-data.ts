import type { Position } from "geojson";
import type { DemBounds } from "./dem-processing";

export type Point = [number, number];
export type Road = { points: Point[]; rank: 0 | 1 | 2; crossing?: "bridge" | "tunnel" };
export type Building = { rings: Point[][]; height?: number; base: number };
export type UrbanData = { roads: Road[]; buildings: Building[] };
export type BuildingDensity = 0.25 | 0.5 | 0.75 | 1;
export const fallbackBuildingHeight = 5;

export function projectPoint([lng, lat]: Position, bounds: DemBounds): Point {
  return [(lng - bounds.west) / (bounds.east - bounds.west), (bounds.north - lat) / (bounds.north - bounds.south)];
}

export function clipBuildingRing(ring: Point[]): Point[] {
  let clipped = ring.slice(0, -1);
  if (clipped.some(([x, y]) => x < 0 || x > 1 || y < 0 || y > 1)) {
    for (const [axis, edge] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
      const inside = (p: Point) => edge === 0 ? p[axis] >= 0 : p[axis] <= 1;
      const points = clipped;
      clipped = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[(i + points.length - 1) % points.length], b = points[i];
        if (inside(a) !== inside(b)) {
          const t = (edge - a[axis]) / (b[axis] - a[axis]);
          const cross: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          cross[axis] = edge;
          clipped.push(cross);
        }
        if (inside(b)) clipped.push(b);
      }
    }
  }
  const clean = clipped.filter(([x, y], i) => {
    const [lastX, lastY] = clipped[(i + clipped.length - 1) % clipped.length];
    return Math.abs(x - lastX) > 1e-10 || Math.abs(y - lastY) > 1e-10;
  });
  if (clean.length < 3) return [];
  const area = clean.reduce((sum, [x, y], i) => {
    const [u, v] = clean[(i + 1) % clean.length];
    return sum + x * v - y * u;
  }, 0);
  return Math.abs(area) > 1e-14 ? [...clean, clean[0]] : [];
}

export function buildingsAtDensity(buildings: Building[], density: BuildingDensity) {
  if (density === 1 || buildings.length < 2) return buildings;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const ranked = buildings.map(building => {
    const ring = building.rings[0];
    let area = 0, x = 0, y = 0;
    for (let i = 0; i < ring.length; i++) {
      const [u, v] = ring[i];
      const [nextU, nextV] = ring[(i + 1) % ring.length];
      area += u * nextV - nextU * v;
      x += u;
      y += v;
    }
    x /= ring.length;
    y /= ring.length;
    minX = Math.min(x, minX); maxX = Math.max(x, maxX);
    minY = Math.min(y, minY); maxY = Math.max(y, maxY);
    return { building, x, y, score: Math.abs(area) * Math.sqrt(building.height ?? fallbackBuildingHeight) };
  }).sort((a, b) => b.score - a.score);

  // Take one building from each part of the city before taking a second from the same part.
  const groups = new Map<number, Building[]>();
  for (const { building, x, y } of ranked) {
    const column = Math.min(5, Math.floor(6 * (x - minX) / Math.max(1e-9, maxX - minX)));
    const row = Math.min(5, Math.floor(6 * (y - minY) / Math.max(1e-9, maxY - minY)));
    const key = row * 6 + column;
    const group = groups.get(key);
    if (group) group.push(building);
    else groups.set(key, [building]);
  }
  const chosen: Building[] = [];
  const target = Math.ceil(buildings.length * density);
  for (let i = 0; chosen.length < target; i++) {
    for (const group of groups.values()) {
      if (group[i]) chosen.push(group[i]);
      if (chosen.length === target) break;
    }
  }
  return chosen;
}

// Clip to each tile's unbuffered extent and the selected block before assembling roads.
export function clipRoad(points: Point[], min: Point, max: Point) {
  const segments: Point[][] = [];
  let previous: Point[] | undefined;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1], end = points[i];
    const delta: Point = [end[0] - start[0], end[1] - start[1]];
    let first = 0, last = 1;
    for (const axis of [0, 1] as const) {
      if (delta[axis] === 0) {
        if (start[axis] < min[axis] || start[axis] > max[axis]) last = -1;
        continue;
      }
      const a = (min[axis] - start[axis]) / delta[axis];
      const b = (max[axis] - start[axis]) / delta[axis];
      first = Math.max(first, Math.min(a, b));
      last = Math.min(last, Math.max(a, b));
    }
    if (last <= first || (delta[0] === 0 && delta[1] === 0)) {
      previous = undefined;
      continue;
    }
    const at = (t: number): Point => [start[0] + delta[0] * t, start[1] + delta[1] * t];
    if (!previous || first !== 0) {
      previous = [at(first)];
      segments.push(previous);
    }
    previous.push(at(last));
    if (last !== 1) previous = undefined;
  }
  return segments;
}
