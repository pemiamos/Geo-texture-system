"""Local relief on illustrative contacts. Matches src/lib/section-contacts.ts."""
import json
import math
from pathlib import Path


STYLE = json.loads((Path(__file__).resolve().parents[1] / "src" / "config" /
                    "section-contacts.json").read_text(encoding="utf-8"))
UINT32 = 0xffffffff


def lattice_value(x, z, boundary):
    key = ((x * 0x9e3779b1) ^ (z * 0x85ebca77) ^ (boundary * 0xc2b2ae3d)) & UINT32
    mixed = ((key ^ (key >> 16)) * 0x7feb352d) & UINT32
    return (mixed ^ (mixed >> 15)) / 0x7fffffff - 1


def contact_noise(x, z, boundary):
    i, j = math.floor(x), math.floor(z)
    fx, fz = x - i, z - j
    u = fx * fx * (3 - 2 * fx)
    v = fz * fz * (3 - 2 * fz)
    a = lattice_value(i, j, boundary) * (1 - u) + lattice_value(i + 1, j, boundary) * u
    b = lattice_value(i, j + 1, boundary) * (1 - u) + lattice_value(i + 1, j + 1, boundary) * u
    return a * (1 - v) + b * v


def section_contact_offset(depths, boundary, x, z):
    if boundary <= 0 or boundary >= len(depths) - 1:
        return 0.0
    adjacent_thickness = min(depths[boundary] - depths[boundary - 1],
                             depths[boundary + 1] - depths[boundary])
    amplitude = min(STYLE["maximumOffset"], adjacent_thickness * STYLE["adjacentThicknessFraction"])
    u, v = .8 * x + .6 * z, -.6 * x + .8 * z
    coarse = contact_noise(u / STYLE["coarseScale"], v / STYLE["coarseScale"], boundary)
    detail = contact_noise(u / STYLE["detailScale"], v / STYLE["detailScale"], boundary + 31)
    weight = STYLE["detailWeight"]
    return amplitude * (coarse * (1 - weight) + detail * weight)
