export interface DemBounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

export type DemAdjustment = "deepen" | "lighten" | "smooth";
export const minimumDemReliefMeters = 1;
export const blenderDemMaxSide = 512;

export function demElevationRange(grid: number[][]) {
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (const row of grid) {
    for (const elevation of row) {
      if (!Number.isFinite(elevation) || elevation < -15000 || elevation > 15000) return undefined;
      minElevation = Math.min(minElevation, elevation);
      maxElevation = Math.max(maxElevation, elevation);
    }
  }
  if (!Number.isFinite(minElevation)) return undefined;
  return { minElevation, maxElevation, relief: maxElevation - minElevation };
}

export function demExtentMeters(bounds: DemBounds) {
  const midLatitude = (bounds.north + bounds.south) / 2;
  return {
    width: Math.max(1, (bounds.east - bounds.west) * 111_320 * Math.cos(midLatitude * Math.PI / 180)),
    depth: Math.max(1, (bounds.north - bounds.south) * 111_320),
  };
}

export function demSampling(bounds: DemBounds, targetSpacing = 30) {
  const { width, depth } = demExtentMeters(bounds);
  const spacing = Math.max(targetSpacing, Math.max(width, depth) / 255);
  return { cols: Math.min(256, Math.ceil(width / spacing) + 1), rows: Math.min(256, Math.ceil(depth / spacing) + 1) };
}

export function demSamplingLabel(bounds: DemBounds, rows: number, cols: number) {
  const { width, depth } = demExtentMeters(bounds);
  return `${cols}x${rows}, ~${(width / (cols - 1)).toFixed(0)} x ${(depth / (rows - 1)).toFixed(0)} m grid`;
}

function averageDemNeighbors(grid: number[][], valid?: boolean[][]) {
  return grid.map((row, i) => row.map((height, j) => {
    const north = Math.max(0, i - 1);
    const south = Math.min(grid.length - 1, i + 1);
    const west = Math.max(0, j - 1);
    const east = Math.min(row.length - 1, j + 1);
    if (valid && !(valid[i][j] && valid[north][j] && valid[south][j] && valid[i][west] && valid[i][east])) {
      return height;
    }
    return (4 * height + grid[north][j] + grid[south][j] + row[west] + row[east]) / 8;
  }));
}

export function processDem(
  grid: number[][], operation: DemAdjustment, strength: number, baseElevation: number, valid?: boolean[][],
) {
  const neighbors = operation === "smooth" ? averageDemNeighbors(grid, valid) : undefined;
  const heightFactor = operation === "deepen" ? strength : -strength;
  let affected = 0;
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  const elevations = grid.map((row, i) => row.map((height, j) => {
    const delta = valid && !valid[i][j] ? 0 : neighbors
      ? (neighbors[i][j] - height) * strength
      : (height - baseElevation) * heightFactor;
    const next = Math.abs(delta) < 1e-8 ? height : Math.max(-15000, Math.min(15000, height + delta));
    if (next !== height) affected += 1;
    minElevation = Math.min(minElevation, next);
    maxElevation = Math.max(maxElevation, next);
    return next;
  }));
  return { elevations, minElevation, maxElevation, affected };
}
