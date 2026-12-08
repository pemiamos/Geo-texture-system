export interface DemBounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

export type DemAdjustment = "deepen" | "lighten" | "smooth";
export type DemBrushPoint = { u: number; v: number };
export type DemBrushSegment = readonly [DemBrushPoint, DemBrushPoint];
export type DemBrushExtent = { width: number; depth: number; radius: number };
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

export function paintDemBrushSegment(
  weights: Float32Array, rows: number, cols: number, extent: DemBrushExtent,
  [start, end]: DemBrushSegment, onPaint?: (row: number, col: number, weight: number) => void,
) {
  const { width, depth, radius } = extent;
  const stepX = width / (cols - 1);
  const stepY = depth / (rows - 1);
  const ax = start.u * width;
  const ay = start.v * depth;
  const bx = end.u * width;
  const by = end.v * depth;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const left = Math.max(0, Math.ceil((Math.min(ax, bx) - radius) / stepX));
  const right = Math.min(cols - 1, Math.floor((Math.max(ax, bx) + radius) / stepX));
  const top = Math.max(0, Math.ceil((Math.min(ay, by) - radius) / stepY));
  const bottom = Math.min(rows - 1, Math.floor((Math.max(ay, by) + radius) / stepY));

  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      const px = col * stepX - ax;
      const py = row * stepY - ay;
      const t = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      const fade = 1 - Math.hypot(px - t * dx, py - t * dy) / radius;
      if (fade <= 0) continue;
      const weight = Math.fround(fade * fade * (3 - 2 * fade));
      const index = row * cols + col;
      if (weight <= weights[index]) continue;
      weights[index] = weight;
      onPaint?.(row, col, weight);
    }
  }
}

export function adjustedDemSample(
  grid: number[][], row: number, col: number, operation: DemAdjustment, strength: number,
  weight: number, trendHeight?: number, valid?: boolean[][],
) {
  const height = grid[row][col];
  if (!weight || (valid && !valid[row]?.[col])) return height;
  let offset = (height - (trendHeight ?? height)) * (operation === "deepen" ? 1 : -1);
  if (operation === "smooth") {
    const north = Math.max(0, row - 1);
    const south = Math.min(grid.length - 1, row + 1);
    const west = Math.max(0, col - 1);
    const east = Math.min(grid[row].length - 1, col + 1);
    if (valid && !(valid[north]?.[col] && valid[south]?.[col] && valid[row][west] && valid[row][east])) return height;
    offset = (grid[north][col] + grid[south][col] + grid[row][west] + grid[row][east] - 4 * height) / 8;
  }
  const delta = offset * strength * weight;
  return Math.abs(delta) < 1e-7 ? height : Math.max(-15000, Math.min(15000, height + delta));
}

export function demBrushTrend(grid: number[][], extent: DemBrushExtent, valid?: boolean[][]) {
  const rows = grid.length;
  const cols = grid[0].length;
  const stepX = Math.max(1, Math.round(extent.radius * (cols - 1) / (2 * extent.width)));
  const stepY = Math.max(1, Math.round(extent.radius * (rows - 1) / (2 * extent.depth)));
  const blurAxis = (input: number[][], horizontal: boolean, step: number) => input.map((line, row) => line.map((height, col) => {
    if (valid && !valid[row]?.[col]) return height;
    const room = horizontal ? Math.min(col, cols - 1 - col) : Math.min(row, rows - 1 - row);
    if (!room) return height;
    // Symmetric pairs preserve a steady slope, including near the edge and beside missing cells.
    let sum = height * 6;
    let total = 6;
    for (let sample = 1; sample <= 2; sample++) {
      const distance = Math.min(room, sample * step);
      const dy = horizontal ? 0 : distance;
      const dx = horizontal ? distance : 0;
      if (valid && !(valid[row - dy]?.[col - dx] && valid[row + dy]?.[col + dx])) continue;
      const weight = sample === 1 ? 4 : 1;
      sum += (input[row - dy][col - dx] + input[row + dy][col + dx]) * weight;
      total += 2 * weight;
    }
    return sum / total;
  }));
  return blurAxis(blurAxis(grid, true, stepX), false, stepY);
}

export function processDemStroke(
  grid: number[][], operation: DemAdjustment, strength: number, extent: DemBrushExtent,
  segments: DemBrushSegment[], trend?: number[][], valid?: boolean[][],
) {
  const rows = grid.length;
  const cols = grid[0].length;
  const weights = new Float32Array(rows * cols);
  for (const segment of segments) paintDemBrushSegment(weights, rows, cols, extent, segment);
  let affected = 0;
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  const elevations = grid.map((row, i) => row.map((height, j) => {
    const next = adjustedDemSample(grid, i, j, operation, strength, weights[i * cols + j], trend?.[i][j], valid);
    if (next !== height) affected += 1;
    minElevation = Math.min(minElevation, next);
    maxElevation = Math.max(maxElevation, next);
    return next;
  }));
  return { elevations, minElevation, maxElevation, affected };
}
