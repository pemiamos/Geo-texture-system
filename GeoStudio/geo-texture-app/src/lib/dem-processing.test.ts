import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adjustedDemSample,
  demBrushTrend,
  demElevationRange,
  minimumDemReliefMeters,
  paintDemBrushSegment,
  processDemStroke,
} from "./dem-processing";

const extent = { width: 400, depth: 400, radius: 80 };
const stroke = [[{ u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 }]] as const;

function peakedGrid() {
  const grid = Array.from({ length: 5 }, () => Array<number>(5).fill(100));
  grid[2][2] = 200;
  return grid;
}

describe("DEM brush", () => {
  it("rejects a flat or invalid elevation grid", () => {
    assert.equal(demElevationRange([[1, 1], [1, 1]])?.relief, 0);
    assert.equal(minimumDemReliefMeters, 1);
    assert.equal(demElevationRange([[1, Number.NaN]]) , undefined);
    assert.equal(demElevationRange([[20000]]), undefined);
  });

  it("keeps brush weight inside the radius and peaks at the stroke", () => {
    const weights = new Float32Array(25);
    paintDemBrushSegment(weights, 5, 5, { ...extent, radius: 150 }, stroke[0]);
    assert.equal(weights[2 * 5 + 2], 1);
    assert.equal(weights[0], 0);
    assert.ok(weights[2 * 5 + 1] > 0 && weights[2 * 5 + 1] < 1);
  });

  it("deepens a ridge, lightens it back toward the trend, and smooths the spike", () => {
    const grid = peakedGrid();
    const trend = demBrushTrend(grid, extent);
    assert.ok(trend[2][2] > 100 && trend[2][2] < 200);

    const deepened = processDemStroke(grid, "deepen", 1, extent, [...stroke], trend);
    assert.ok(deepened.elevations[2][2] > 200);
    assert.equal(deepened.elevations[0][0], 100);
    assert.ok(deepened.affected > 0);

    const lightened = processDemStroke(grid, "lighten", 1, extent, [...stroke], trend);
    assert.ok(Math.abs(lightened.elevations[2][2] - trend[2][2]) < 1e-9);

    const smoothed = processDemStroke(grid, "smooth", 1, extent, [...stroke]);
    assert.equal(smoothed.elevations[2][2], 150);
  });

  it("leaves a cell unchanged when the brush misses it or the sample is missing", () => {
    const grid = peakedGrid();
    assert.equal(adjustedDemSample(grid, 2, 2, "deepen", 1, 0, 100), 200);
    const valid = grid.map(row => row.map(() => true));
    valid[2][2] = false;
    assert.equal(adjustedDemSample(grid, 2, 2, "smooth", 1, 1, undefined, valid), 200);
  });
});
