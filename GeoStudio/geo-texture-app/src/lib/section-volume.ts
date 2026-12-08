import { cutPoint, terrainGridHeight, type TerrainCut } from "./terrain-footprint";

const groundSize = 17;
export const bedrockGridSize = 17;
export const bedrockDepthSource = "SoilGrids250m / Shangguan et al. (2017), via Stanford NatCap";
export const bedrockDepthSourceUrl = "https://data.isric.org/srv/api/records/f36117ea-9be5-4afd-bb7d-7a3e77bf392a";
type BedrockDepthGrid = Array<Array<number | null>>;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export const demoSectionLayers = [
  { name: "表层覆盖物（示意）", color: "#9c856b", lithology: "表层沉积物", rockBasis: "schematic" },
  { name: "基岩（示意）", color: "#655e53", rockBasis: "schematic" },
] as const;

function smoothstep(start: number, end: number, value: number) {
  const t = clamp01((value - start) / (end - start));
  return t * t * (3 - 2 * t);
}

function elevationAt(grid: number[][], u: number, v: number) {
  const x = clamp01(u) * (grid[0].length - 1);
  const z = clamp01(v) * (grid.length - 1);
  const col = Math.floor(x);
  const row = Math.floor(z);
  const fx = x - col;
  const fz = z - row;
  const nextCol = Math.min(col + 1, grid[0].length - 1);
  const north = grid[row];
  const south = grid[Math.min(row + 1, grid.length - 1)];
  return (north[col] * (1 - fx) + north[nextCol] * fx) * (1 - fz) +
    (south[col] * (1 - fx) + south[nextCol] * fx) * fz;
}

export function sampleSectionGround(elevations: number[][]) {
  return Array.from({ length: groundSize }, (_, row) =>
    Array.from({ length: groundSize }, (_, col) => elevationAt(elevations, col / (groundSize - 1), row / (groundSize - 1))));
}

export function isSectionGround(value: unknown): value is number[][] {
  return Array.isArray(value) && value.length === groundSize && value.every(row =>
    Array.isArray(row) && row.length === groundSize &&
    row.every(value => typeof value === "number" && Number.isFinite(value) && value >= -15000 && value <= 15000));
}

export function isBedrockDepthGrid(value: unknown): value is BedrockDepthGrid {
  return Array.isArray(value) && value.length === bedrockGridSize && value.every(row =>
    Array.isArray(row) && row.length === bedrockGridSize && row.every(depth => depth === null ||
      (typeof depth === "number" && Number.isFinite(depth) && depth >= 0 && depth <= 20000))) &&
    value.some(row => row.some((depth: number | null) => depth !== null));
}

function shallowDepthAt(grid: BedrockDepthGrid, u: number, v: number) {
  const x = clamp01(u) * (bedrockGridSize - 1);
  const y = clamp01(v) * (bedrockGridSize - 1);
  const col = Math.floor(x);
  const row = Math.floor(y);
  const right = Math.min(col + 1, bedrockGridSize - 1);
  const below = Math.min(row + 1, bedrockGridSize - 1);
  const a = x - col;
  const b = y - row;
  const samples = [grid[row][col], grid[row][right], grid[below][col], grid[below][right]];
  const weights = [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b];
  let weightedDepth = 0;
  let coverage = 0;
  for (let i = 0; i < samples.length; i++) {
    const depth = samples[i];
    if (depth === null) continue;
    weightedDepth += depth * weights[i];
    coverage += weights[i];
  }
  return { weightedDepth, coverage };
}

export const sectionDepthRatio = 0.18;

export interface SectionDimensions {
  width: number;
  depth: number;
  baseElevation: number;
  elevationScale: number;
  sectionTopY: number;
}

export function sampleSectionSides(elevations: number[][], volume: ReturnType<typeof createSectionVolume>) {
  const rows = elevations.length;
  const cols = elevations[0].length;
  const point = (row: number, col: number) => {
    const u = col / (cols - 1);
    const v = row / (rows - 1);
    return { u, v, heights: volume.sample(u, v, elevations[row][col]) };
  };
  return [
    Array.from({ length: cols }, (_, col) => point(0, col)),
    Array.from({ length: rows }, (_, row) => point(row, cols - 1)),
    Array.from({ length: cols }, (_, col) => point(rows - 1, cols - 1 - col)),
    Array.from({ length: rows }, (_, row) => point(rows - 1 - row, 0)),
  ];
}

export function sampleFootprintSides(elevations: number[][], volume: ReturnType<typeof createSectionVolume>, cut: TerrainCut) {
  const rows = elevations.length;
  const cols = elevations[0].length;
  const height = (index: number) => elevations[Math.floor(index / cols)][index % cols];
  return cut.rims.map(rim => {
    const points = rim.map(index => {
      const point = cutPoint(cut, rows, cols, index);
      const [u, v] = point;
      return { u, v, heights: volume.sample(u, v, terrainGridHeight(rows, cols, point, height)) };
    });
    return [...points, points[0]];
  });
}

export function sectionContactMode(section: { sourced: number; hasColumn: boolean; fractions: readonly number[] }, evidence?: unknown) {
  if (section.fractions.length < 2) return "single";
  if (section.sourced > 0 || section.hasColumn || evidence === "column") return "column";
  return evidence === "surface" || evidence === "regional" ? "inferred" : "schematic";
}

type ContactMode = ReturnType<typeof sectionContactMode>;

// A section is a stack of height fields over one footprint. Each sample returns
// the top, the internal contacts in order, and the base of the same material column.
export function createSectionVolume(dimensions: SectionDimensions, fractions: readonly number[], mode: ContactMode,
  ground?: number[][], bedrockDepth?: BedrockDepthGrid) {
  const { width, depth, baseElevation, elevationScale, sectionTopY } = dimensions;
  const sectionDepth = sectionDepthRatio * Math.max(width, depth);
  const bottom = sectionTopY - sectionDepth;
  const lastLayer = fractions.length - 1;
  let accumulated = 0;
  const planar = fractions.slice(0, lastLayer).map(fraction => {
    accumulated += fraction;
    return sectionTopY - accumulated * sectionDepth;
  });

  const heights = ground?.flat().sort((a, b) => a - b);
  const low = heights?.[Math.floor((heights.length - 1) * .12)] ?? 0;
  const high = heights?.[Math.floor((heights.length - 1) * .85)] ?? 0;
  const elevationSpread = high - low;
  const relief = Math.max(1, elevationSpread);
  const referenceGround = (high + low) / 2;
  const sectionRelief = elevationSpread * elevationScale;
  const columnRelief = Math.min(sectionDepth * .14, sectionRelief * .40);
  const availableDepths = bedrockDepth?.flat().filter((value): value is number => value !== null).sort((a, b) => a - b) ?? [];
  const typicalDepth = availableDepths[Math.floor(availableDepths.length / 2)];
  const nominalRockDepth = planar[0] - bottom;
  const rockFractions = planar.slice(1).map(height => (height - bottom) / nominalRockDepth);
  const thicknessVariation = Math.min(.34, sectionRelief / sectionDepth);

  return {
    bottom,
    sample(u: number, v: number, elevation: number) {
      const top = (elevation - baseElevation) * elevationScale;
      if (mode === "single" || !ground) return [top, ...planar, bottom];

      const center = elevationAt(ground, u, v);
      const west = elevationAt(ground, u - .12, v);
      const east = elevationAt(ground, u + .12, v);
      const north = elevationAt(ground, u, v - .12);
      const south = elevationAt(ground, u, v + .12);
      const surrounding = (west + east + north + south) / 4;
      const broadSurface = (2 * center + surrounding) / 3;
      const landform = (broadSurface - referenceGround) / relief;
      const localRelief = (center - surrounding) / relief;
      const shape = Math.tanh(1.7 * landform + 1.15 * localRelief);

      if (mode === "column") {
        // Regional columns constrain relative thicknesses, but do not specify
        // the geometry between locations. Bend the display gently as a stack.
        const regionalTop = Math.min(top, sectionTopY + columnRelief * shape);
        const columnTop = .78 * top + .22 * regionalTop;
        return [top, ...planar.map(height => bottom + (height - bottom) * (columnTop - bottom) / sectionDepth), bottom];
      }

      const incision = smoothstep(.02, .24, (surrounding - center) / relief);
      const slope = smoothstep(.1, .7, Math.hypot(east - west, south - north) / relief);
      // A missing thickness is illustrated as a veneer measured from the
      // actual ground, rather than as a fixed fraction below the lowest point.
      const indicativeCover = sectionDepth * Math.max(.04, Math.min(.14, .085 * (1 + .6 * incision - .4 * slope)));
      let cover = indicativeCover;
      if (bedrockDepth && typicalDepth !== undefined) {
        const { weightedDepth, coverage } = shallowDepthAt(bedrockDepth, u, v);
        const gapDepth = typicalDepth * (1 + .2 * incision - .15 * slope);
        cover = (weightedDepth + Math.max(0, 1 - coverage) * gapDepth) * elevationScale;
      }
      const rockTop = Math.max(bottom, top - cover);
      // Share the relief across the rock units, fading toward the floor. The
      // monotone depth adjustment allows variable thickness without crossings.
      const deepContacts = rockFractions.map(fraction => {
        const adjusted = fraction + thicknessVariation * shape * fraction * (1 - fraction);
        return bottom + (rockTop - bottom) * adjusted;
      });
      return [top, rockTop, ...deepContacts, bottom];
    },
  };
}
