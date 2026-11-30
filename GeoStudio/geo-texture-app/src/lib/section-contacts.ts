import contactStyle from "../config/section-contacts.json";

function latticeValue(x: number, z: number, boundary: number) {
  const key = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ Math.imul(boundary, 0xc2b2ae3d);
  const mixed = Math.imul(key ^ (key >>> 16), 0x7feb352d);
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 0x7fffffff - 1;
}

function contactNoise(x: number, z: number, boundary: number) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = latticeValue(i, j, boundary) * (1 - u) + latticeValue(i + 1, j, boundary) * u;
  const b = latticeValue(i, j + 1, boundary) * (1 - u) + latticeValue(i + 1, j + 1, boundary) * u;
  return a * (1 - v) + b * v;
}

// Matches blender/section_contacts.py. Limits keep neighbouring layers from crossing.
export function sectionContactOffset(depths: readonly number[], boundary: number, x: number, z: number) {
  if (boundary <= 0 || boundary >= depths.length - 1) return 0;
  const { coarseScale, detailScale, detailWeight, maximumOffset, adjacentThicknessFraction } = contactStyle;
  const adjacentThickness = Math.min(depths[boundary] - depths[boundary - 1], depths[boundary + 1] - depths[boundary]);
  const amplitude = Math.min(maximumOffset, adjacentThickness * adjacentThicknessFraction);
  const u = .8 * x + .6 * z;
  const v = -.6 * x + .8 * z;
  const coarse = contactNoise(u / coarseScale, v / coarseScale, boundary);
  const detail = contactNoise(u / detailScale, v / detailScale, boundary + 31);
  return amplitude * (coarse * (1 - detailWeight) + detail * detailWeight);
}
