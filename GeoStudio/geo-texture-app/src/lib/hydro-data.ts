import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { TerrainBlockData, TerrainWaterFeature } from "../components/TerrainBlock3D";
import { demExtentMeters } from "./dem-processing";
import { clipBuildingRing, clipRoad, projectPoint, type Building, type Point, type Road, type UrbanData } from "./urban-data";

type Bounds = TerrainBlockData["bounds"];
const mercatorY = (latitude: number) => (1-Math.asinh(Math.tan(latitude*Math.PI/180))/Math.PI)/2;
const longitudeX = (longitude: number) => (longitude + 180) / 360;
export const waterCredit = "OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors";
export type Settlement = { longitude: number; latitude: number; rank: number };
type TileBuilding = { id?: number; parts: Building[] };
type BuildingTile = [column: number, row: number];

async function publicTileTemplate(signal: AbortSignal) {
  const response = await fetch("https://tiles.openfreemap.org/planet", { signal });
  if (!response.ok) throw Error("公开瓦片目录不可用");
  const { tiles } = await response.json();
  if (typeof tiles?.[0] !== "string") throw Error("公开瓦片目录缺少数据地址");
  return tiles[0] as string;
}

function tilesForBounds(bounds: Bounds, zoom: number): BuildingTile[] {
  const n = 2 ** zoom;
  const tiles: BuildingTile[] = [];
  for (let x = Math.floor(longitudeX(bounds.west) * n); x <= Math.floor(longitudeX(bounds.east) * n); x++) {
    for (let y = Math.max(0, Math.floor(mercatorY(bounds.north) * n)); y <= Math.min(n - 1, Math.floor(mercatorY(bounds.south) * n)); y++) {
      tiles.push([x, y]);
    }
  }
  return tiles;
}

async function fetchVectorTile(template: string, x: number, y: number, zoom: number, signal: AbortSignal) {
  const n = 2 ** zoom;
  const url = template.replace("{z}", String(zoom)).replace("{x}", String((x % n + n) % n)).replace("{y}", String(y));
  const response = await fetch(url, { signal });
  if (response.status === 204) return undefined;
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(`公开瓦片读取失败 (${response.status})`);
  }
  return new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
}

function readBuildings(tile: VectorTile, x: number, y: number, zoom: number, bounds: Bounds) {
  const records: TileBuilding[] = [];
  const footprint = tile.layers.building;
  for (let i = 0; footprint && i < footprint.length; i++) {
    const feature = footprint.feature(i);
    if (feature.type !== 3 || feature.properties.hide_3d) continue;
    const geom = feature.toGeoJSON(x, y, zoom).geometry;
    const polygons = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
    const height = Number(feature.properties.render_height);
    const base = Number(feature.properties.render_min_height) || 0;
    const parts = polygons.flatMap(polygon => {
      const [outline, ...holes] = polygon.map(ring => clipBuildingRing(ring.map(point => projectPoint(point, bounds))));
      if (!outline?.length) return [];
      return [{ rings: [outline, ...holes.filter(ring => ring.length > 0)],
        height: height > base && height <= 1000 ? height : undefined, base: Math.max(0, base) }];
    });
    if (parts.length) records.push({ id: feature.id, parts });
  }
  return records;
}

function collectBuildings(records: TileBuilding[]) {
  const buildingIds = new Set<number>();
  return records.flatMap(({ id, parts }) => {
    if (id === undefined) return parts;
    if (buildingIds.has(id)) return [];
    buildingIds.add(id);
    return parts;
  });
}

function settledTiles(bounds: Bounds, settlements: Settlement[], zoom: number, neighbours = true) {
  const n = 2 ** zoom;
  const tiles = new Map<string, BuildingTile>();
  const left = Math.floor(longitudeX(bounds.west) * n), right = Math.floor(longitudeX(bounds.east) * n);
  const top = Math.floor(mercatorY(bounds.north) * n), bottom = Math.floor(mercatorY(bounds.south) * n);
  const add = (longitude: number, latitude: number, neighbours = false) => {
    const x = Math.floor(longitudeX(longitude) * n), y = Math.floor(mercatorY(latitude) * n);
    for (const [dx, dy] of (neighbours ? [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]] : [[0, 0]])) {
      const column = x + dx, row = y + dy;
      if (column >= left && column <= right && row >= top && row <= bottom && tiles.size < 48) tiles.set(`${column}/${row}`, [column, row]);
    }
  };
  for (const place of [...settlements].sort((a, b) => a.rank - b.rank).slice(0, 20)) add(place.longitude, place.latitude, neighbours);
  // Include a distributed sample where labels are missing from the overview tiles.
  for (const x of [0.5, 0.2, 0.8]) for (const y of [0.5, 0.2, 0.8]) {
    add(bounds.west + x * (bounds.east - bounds.west), bounds.south + y * (bounds.north - bounds.south));
  }
  return [...tiles.values()];
}

export async function loadBuildingCoverage(bounds: Bounds, settlements: Settlement[], signal: AbortSignal) {
  const template = await publicTileTemplate(signal);
  const z14Span = Math.max(longitudeX(bounds.east) - longitudeX(bounds.west), mercatorY(bounds.south) - mercatorY(bounds.north)) * 2 ** 14;
  const fine = z14Span < 8 ? tilesForBounds(bounds, 14) : [];
  const regional = z14Span < 30 ? tilesForBounds(bounds, 13) : [];
  const zoom = fine.length && fine.length <= 48 ? 14 : 13;
  const partial = zoom === 13 && (!regional.length || regional.length > 96);
  const tiles = zoom === 14 ? fine : partial ? settledTiles(bounds, settlements, zoom) : regional;
  const tileIndices = new Map(tiles.map(([x, y], index) => [`${x}/${y}`, index]));
  const center = { longitude: (bounds.west + bounds.east) / 2, latitude: (bounds.south + bounds.north) / 2, rank: -1 };
  const parents = zoom === 13 ? settledTiles(bounds, [center, ...settlements], 13, false)
    .filter(([x, y]) => tileIndices.has(`${x}/${y}`)).slice(0, 4) : [];
  const children: BuildingTile[] = parents.flatMap(([x, y]) => [[2 * x, 2 * y], [2 * x + 1, 2 * y], [2 * x, 2 * y + 1], [2 * x + 1, 2 * y + 1]]);
  const [coverage, detailed] = await Promise.all([readBatch(tiles, zoom), readBatch(children, 14)]);
  // Replace complete groups so ordinary detail can contribute heights without a double layer of regional footprints.
  parents.forEach(([x, y], index) => {
    const group = children.slice(index * 4, index * 4 + 4).map((_, offset) => detailed.records[index * 4 + offset]);
    if (!group.every(tile => tile !== undefined) || !group.some(tile => tile.length)) return;
    coverage.records[tileIndices.get(`${x}/${y}`)!] = group.flat();
  });
  const buildings = collectBuildings(coverage.records.flat());
  if (!buildings.length && zoom === 13 && !signal.aborted) {
    const detail = await readBatch(settledTiles(bounds, settlements, 14), 14);
    const recovered = collectBuildings(detail.records.flat());
    if (recovered.length) return { buildings: recovered, partial: true };
    if (detail.failed || signal.aborted) throw Error("建筑瓦片读取失败");
  }
  if (!buildings.length && (coverage.failed || signal.aborted)) throw Error("建筑瓦片读取失败");
  return { buildings, partial: partial || coverage.failed > 0 || signal.aborted };

  async function readBatch(batch: BuildingTile[], level: number) {
    const records: TileBuilding[][] = [];
    let failed = 0, next = 0;
    await Promise.all(Array.from({ length: Math.min(6, batch.length) }, async () => {
      while (next < batch.length && !signal.aborted) {
        const index = next++;
        const [x, y] = batch[index];
        try {
          const tile = await fetchVectorTile(template, x, y, level, signal);
          records[index] = tile ? readBuildings(tile, x, y, level, bounds) : [];
        } catch { failed++; }
      }
    }));
    return { records, failed };
  }
}

const roadRanks: Record<string, Road["rank"]> = {
  motorway: 0, trunk: 0, primary: 0, secondary: 1, tertiary: 1, minor: 2, service: 2,
};

export async function loadSelectionVectors(bounds: Bounds, signal: AbortSignal, localSample?: "zhuhai" | "kowloon") {
  let onlineTemplate: Promise<string> | undefined;
  const {west,east,north,south} = bounds;
  let zoom = 14;
  while(zoom>0 && Math.max((east-west)/360,mercatorY(south)-mercatorY(north))*2**zoom>4) zoom--;
  const extent = demExtentMeters(bounds);
  const longSide = Math.max(extent.width, extent.depth);
  const roadDetail = longSide <= 12_000 ? 2 : longSide <= 90_000 ? 1 : 0;
  const n=2**zoom;
  const positions = tilesForBounds(bounds, zoom);
  const localTemplate = localSample ? `/atlas-${localSample}/{z}-{x}-{y}.pbf` : undefined;
  const first = positions[0];
  const probe = localTemplate && first ? await fetch(`/atlas-${localSample}/${zoom}-${first[0]}-${first[1]}.pbf`, { method: "HEAD", signal }) : undefined;
  const hasLocalSample = probe?.ok && !probe.headers.get("content-type")?.startsWith("text/html");
  const tiles = await Promise.all(positions.map(([x, y]) => readTile(x, y)));
  const buildings = collectBuildings(tiles.flatMap(tile => tile.buildings));
  const urban: UrbanData = { roads: tiles.flatMap(tile => tile.roads), buildings };
  return { water: tiles.flatMap(tile => tile.water), urban, settlements: tiles.flatMap(tile => tile.settlements) };

  async function readTile(x: number,y: number) {
    const water: TerrainWaterFeature[] = [];
    const roads: Road[] = [];
    const settlements: Settlement[] = [];
    const localTile = hasLocalSample && localTemplate
      ? await fetchVectorTile(localTemplate, x, y, zoom, signal).catch(() => undefined)
      : undefined;
    signal.throwIfAborted();
    const tile = localTile ?? await fetchVectorTile(await (onlineTemplate ??= publicTileTemplate(signal)), x, y, zoom, signal);
    if (!tile) return { water, roads, buildings: [], settlements };
    for(const name of ["water","waterway"]) {
      const layer=tile.layers[name];
      if(!layer) continue;
      for(let i=0;i<layer.length;i++) {
        const f=layer.feature(i);
        if((name==="water" && f.type!==3) || (name==="waterway" && f.type!==2)) continue;
        const cls=String(f.properties.class);
        const kind = name==="water" ? (cls==="ocean" || cls==="sea" ? "ocean" : "lake") :
          (cls==="river" || cls==="canal" ? "river" : "stream");
        water.push({kind, source:"osm", geometry:f.toGeoJSON(x,y,zoom).geometry});
      }
    }
    const lng = (column: number) => column / n * 360 - 180;
    const lat = (row: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / n))) * 180 / Math.PI;
    const topLeft = projectPoint([lng(x), lat(y)], bounds);
    const bottomRight = projectPoint([lng(x + 1), lat(y + 1)], bounds);
    const min: Point = [Math.max(0, topLeft[0]), Math.max(0, topLeft[1])];
    const max: Point = [Math.min(1, bottomRight[0]), Math.min(1, bottomRight[1])];
    const transport = tile.layers.transportation;
    for (let i = 0; transport && i < transport.length; i++) {
      const feature = transport.feature(i);
      const rank = roadRanks[String(feature.properties.class)];
      if (feature.type !== 2 || typeof rank !== "number" || rank > roadDetail) continue;
      const tag = feature.properties.brunnel;
      const crossing = tag === "bridge" || tag === "tunnel" ? tag : undefined;
      const geom = feature.toGeoJSON(x, y, zoom).geometry;
      const lines = geom.type === "LineString" ? [geom.coordinates] : geom.type === "MultiLineString" ? geom.coordinates : [];
      for (const line of lines) {
        for (const points of clipRoad(line.map(p => projectPoint(p, bounds)), min, max)) roads.push({ points, rank, crossing });
      }
    }
    const places = tile.layers.place;
    const placeClasses = ["city", "town", "suburb", "village", "hamlet"];
    for (let i = 0; places && i < places.length; i++) {
      const place = places.feature(i);
      const rank = placeClasses.indexOf(String(place.properties.class));
      if (rank < 0 || place.type !== 1) continue;
      const geometry = place.toGeoJSON(x, y, zoom).geometry;
      if (geometry.type !== "Point") continue;
      const [longitude, latitude] = geometry.coordinates;
      const [u, v] = projectPoint([longitude, latitude], bounds);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) settlements.push({ longitude, latitude, rank });
    }
    const buildings = longSide <= 8_000 && zoom >= 14 ? readBuildings(tile, x, y, zoom, bounds) : [];
    return { water, roads, buildings, settlements };
  }
}
