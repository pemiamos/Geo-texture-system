import { ShapeUtils, Vector2 } from "three";
import { fallbackBuildingHeight, type BuildingDensity, type Point, type UrbanData } from "./urban-data";
import type { prepareTerrainFootprint } from "./terrain-footprint";

export type UrbanStyle = {
  roads: boolean;
  localRoads: boolean;
  roadStrength: number;
  buildings: boolean;
  buildingDensity: BuildingDensity;
  buildingColor: string;
};

export const initialUrban: UrbanStyle = {
  roads: true, localRoads: true, roadStrength: 0.66,
  buildings: true, buildingDensity: 0.5, buildingColor: "#a6a297",
};

export type UrbanMesh = {
  kind: "roads" | "bridges" | "buildings";
  color: string;
  positions: number[];
  indices: number[];
};

const diffuseRoads = ["#9a8068", "#9a8a79", "#b6aa98"];
const roadWidths = [1.75, 1.03, 0.62];
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export function drawUrbanLayers(urban: UrbanData | undefined, style: UrbanStyle, width: number, height: number) {
  const canvas = () => Object.assign(document.createElement("canvas"), { width, height });
  const roads = canvas(), buildings = canvas();
  if (!urban) return { roads, buildings };
  const rc = roads.getContext("2d")!, bc = buildings.getContext("2d")!;
  const pen = Math.max(width, height) / 1200;
  const path = (ctx: CanvasRenderingContext2D, points: Point[]) => points.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x * width, y * height);
    else ctx.lineTo(x * width, y * height);
  });
  if (style.buildings) {
    bc.fillStyle = style.buildingColor;
    bc.globalAlpha = 0.65;
    for (const { rings } of urban.buildings) {
      bc.beginPath();
      for (const ring of rings) { path(bc, ring); bc.closePath(); }
      bc.fill("evenodd");
    }
  }
  if (style.roads) {
    rc.lineCap = "round";
    rc.lineJoin = "round";
    for (const rank of [2, 1, 0]) {
      if (rank === 2 && !style.localRoads) continue;
      for (const road of urban.roads) {
        if (road.rank !== rank) continue;
        const tunnel = road.crossing === "tunnel";
        rc.beginPath();
        path(rc, road.points);
        rc.setLineDash(tunnel ? [3 * pen, 3 * pen] : []);
        if (!tunnel && rank === 0) {
          rc.globalAlpha = style.roadStrength * 0.6;
          rc.strokeStyle = "#ede2ce";
          rc.lineWidth = (roadWidths[rank] + 1.1) * pen;
          rc.stroke();
        }
        rc.globalAlpha = style.roadStrength * (tunnel ? 0.68 : 1);
        rc.strokeStyle = diffuseRoads[rank];
        rc.lineWidth = Math.max(0.4, roadWidths[rank] * pen);
        rc.stroke();
      }
    }
  }
  return { roads, buildings };
}

type Terrain = { width: number; depth: number; baseElevation: number; elevationScale: number };

export function packBuildingMesh(mesh: UrbanMesh) {
  const encode = (buffer: ArrayBuffer) => {
    const bytes = new Uint8Array(buffer);
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 32_768) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32_768)));
    return btoa(chunks.join(""));
  };
  return {
    color: mesh.color,
    positions: encode(Float32Array.from(mesh.positions).buffer),
    indices: encode(Uint32Array.from(mesh.indices).buffer),
  };
}

export function buildUrbanMeshes(urban: UrbanData | undefined, style: UrbanStyle, elevations: number[][], land: Terrain, meters: number,
  mask?: ReturnType<typeof prepareTerrainFootprint>) {
  if (!urban) return [];
  const meshes: UrbanMesh[] = [
    { kind: "roads", color: diffuseRoads[0], positions: [], indices: [] },
    { kind: "bridges", color: diffuseRoads[0], positions: [], indices: [] },
    { kind: "buildings", color: style.buildingColor, positions: [], indices: [] },
  ];
  const [roads, bridges, buildings] = meshes;
  const rows = elevations.length, cols = elevations[0].length;
  const height = (u: number, v: number) => {
    const x = clamp01(u) * (cols - 1), y = clamp01(v) * (rows - 1);
    const i = Math.min(cols - 2, Math.floor(x)), j = Math.min(rows - 2, Math.floor(y));
    const fx = x - i, fy = y - j;
    const a = elevations[j][i], b = elevations[j][i + 1], c = elevations[j + 1][i], d = elevations[j + 1][i + 1];
    const z = fx + fy <= 1 ? a + fx * (b - a) + fy * (c - a) : d + (1 - fx) * (c - d) + (1 - fy) * (b - d);
    return (z - land.baseElevation) * land.elevationScale;
  };
  const metersToModel = Math.max(land.width, land.depth) / meters;
  const vertex = (mesh: UrbanMesh, u: number, v: number, z: number) => {
    mesh.positions.push((clamp01(u) - 0.5) * land.width, z, (clamp01(v) - 0.5) * land.depth);
  };

  if (style.roads && style.roadStrength > 0) {
    const sorted = [...urban.roads].sort((a, b) => a.rank - b.rank);
    for (const road of sorted) {
      if (road.crossing === "tunnel" || (road.rank === 2 && !style.localRoads)) continue;
      const isBridge = road.crossing === "bridge";
      const mesh = isBridge ? bridges : roads;
      if (mesh.positions.length >= 90_000) continue;
      const begin = road.points[0], end = road.points.at(-1)!;
      const deck = Math.max(height(...begin), height(...end)) + Math.max(0.005, 4 * metersToModel);
      const offset = Math.max(land.width, land.depth) * roadWidths[road.rank] / 2600 * style.roadStrength;
      for (let i = 1; i < road.points.length && mesh.positions.length < 90_000; i++) {
        const [u, v] = road.points[i - 1], [x, y] = road.points[i];
        const dx = (x - u) * land.width, dy = (y - v) * land.depth;
        const length = Math.hypot(dx, dy);
        if (length < 1e-8) continue;
        const nx = -dy * offset / (length * land.width), ny = dx * offset / (length * land.depth);
        const steps = isBridge ? 1 : Math.ceil(Math.max(1, Math.abs(x - u) * cols, Math.abs(y - v) * rows) * 1.5);
        const start = mesh.positions.length / 3;
        for (let j = 0; j <= steps; j++) {
          const t = j / steps, px = u + (x - u) * t, py = v + (y - v) * t;
          for (const sign of [-1, 1]) {
            const ax = px + nx * sign, ay = py + ny * sign;
            vertex(mesh, ax, ay, isBridge ? Math.max(deck, height(ax, ay) + 0.004) : height(ax, ay) + 0.004);
          }
          if (j > 0) {
            const k = start + 2 * (j - 1);
            if (mask && !mask.coversRing([k, k + 1, k + 3, k + 2].map((index): Point =>
              [mesh.positions[index * 3] / land.width + .5, mesh.positions[index * 3 + 2] / land.depth + .5]))) continue;
            mesh.indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
          }
        }
      }
    }
  }

  if (style.buildings) {
    const toModel = metersToModel * 0.7;
    for (const building of urban.buildings) {
      if (mask && !mask.coversRing(building.rings[0]?.slice(0, -1) ?? [])) continue;
      const vectors = building.rings.map(ring => ring.slice(0, -1).map(([x, y]) => new Vector2(x, y)));
      const [outer, ...inner] = vectors;
      const roof = ShapeUtils.triangulateShape(outer, inner);
      if (!roof.length) continue;
      const anchor = new Vector2();
      outer.forEach(point => anchor.add(point));
      anchor.divideScalar(outer.length);
      const ground = height(anchor.x, anchor.y);
      const raisedBase = building.height ? building.base : 0;
      const top = ground + (building.height ?? fallbackBuildingHeight) * toModel;
      const start = buildings.positions.length / 3;
      let side = start;
      for (const ring of vectors) {
        for (const { x, y } of ring) {
          vertex(buildings, x, y, top);
          vertex(buildings, x, y, raisedBase > 0 ? ground + raisedBase * toModel : Math.min(ground, height(x, y)) - 0.002);
        }
        for (let j = 0; j < ring.length; j++) {
          const a = side + 2 * j, b = side + 2 * ((j + 1) % ring.length);
          buildings.indices.push(a, b, a + 1, b, b + 1, a + 1);
        }
        side += ring.length * 2;
      }
      const points = vectors.flat();
      for (const [a, b, c] of roof) {
        const cross = (points[b].x - points[a].x) * (points[c].y - points[a].y) - (points[b].y - points[a].y) * (points[c].x - points[a].x);
        buildings.indices.push(start + a * 2, start + (cross < 0 ? b : c) * 2, start + (cross < 0 ? c : b) * 2);
      }
    }
  }
  return meshes.filter(mesh => mesh.indices.length > 0);
}
