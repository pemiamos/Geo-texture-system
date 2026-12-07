import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MultiPolygon, Polygon } from "geojson";
import {
  buildTerrainCut,
  isTerrainFootprint,
  normalizeTerrainFootprint,
  prepareTerrainFootprint,
} from "./terrain-footprint";

const bounds = { west: 0, south: 0, east: 4, north: 1 };

const split: MultiPolygon = {
  type: "MultiPolygon",
  coordinates: [
    [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
    [[[3, 0], [4, 0], [4, 1], [3, 1], [3, 0]]],
  ],
};

const withHole: Polygon = {
  type: "Polygon",
  coordinates: [
    [[0, 0], [4, 0], [4, 1], [0, 1], [0, 0]],
    [[1, 0.25], [1, 0.75], [3, 0.75], [3, 0.25], [1, 0.25]],
  ],
};

describe("terrain footprint", () => {
  it("normalizes separate polygons and keeps the gap outside", () => {
    const footprint = normalizeTerrainFootprint(split, bounds);
    assert.equal(isTerrainFootprint(footprint), true);
    const mask = prepareTerrainFootprint(footprint);
    assert.equal(mask.contains([0.125, 0.5]), true);
    assert.equal(mask.contains([0.875, 0.5]), true);
    assert.equal(mask.contains([0.5, 0.5]), false);
    assert.equal(mask.coversRing([[0.05, 0.2], [0.2, 0.2], [0.2, 0.8], [0.05, 0.8]]), true);
    assert.equal(mask.coversRing([[0.4, 0.2], [0.6, 0.2], [0.6, 0.8], [0.4, 0.8]]), false);

    const cut = buildTerrainCut(footprint, 5, 9);
    assert.equal(cut.indices.length % 3, 0);
    assert.equal(cut.rims.length, 2);
    assert.ok(cut.indices.length > 0);
  });

  it("keeps an interior hole out of the block and on its own rim", () => {
    const footprint = normalizeTerrainFootprint(withHole, bounds);
    const mask = prepareTerrainFootprint(footprint);
    assert.equal(mask.contains([0.1, 0.5]), true);
    assert.equal(mask.contains([0.5, 0.5]), false);
    const cut = buildTerrainCut(footprint, 5, 9);
    assert.equal(cut.rims.length, 2);
  });

  it("rejects a ring that cannot close", () => {
    const line: Polygon = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [0, 0]]] };
    assert.throws(() => normalizeTerrainFootprint(line, bounds), /无法封闭/);
  });
});
