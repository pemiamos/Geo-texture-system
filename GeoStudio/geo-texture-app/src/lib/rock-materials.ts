import materialLibrary from "../config/rock-material-library.json";

export const rockMaterials = materialLibrary;

export type RockMaterialId = keyof typeof rockMaterials;
export const rockMapTypes = ["BaseColor", "NormalGL", "Roughness"] as const;

export function isRockMaterialId(value: unknown): value is RockMaterialId {
  return typeof value === "string" && Object.hasOwn(rockMaterials, value);
}

export function rockMaterialSource(id: RockMaterialId) {
  const { source } = rockMaterials[id];
  return typeof source === "number" ? `https://geodil.dperkins.org/h/${source}.html` : source;
}

export function rockMapExtension(id: RockMaterialId) {
  return rockMaterials[id].format;
}

const materialNames = new Map(Object.keys(rockMaterials).filter(isRockMaterialId)
  .filter(id => !("fallback" in rockMaterials[id]))
  .flatMap(id => [[rockMaterials[id].label, id], [id.toLowerCase(), id]] as const));

const templateNames: Record<string, RockMaterialId> = {
  "砂岩层": "Sandstone", "砂岩夹层": "Sandstone", "灰岩层": "Limestone",
  "厚层灰岩": "Limestone", "页岩层": "Shale", "花岗质侵入体": "Granite",
};
const representativeMaterials: Record<string, RockMaterialId> = {
  "白云岩": "Limestone", "白垩": "Limestone", "碳酸盐岩": "Limestone", "碳酸盐盖层": "Limestone",
  "泥岩": "Shale", "黏土岩": "Mudstone", "泥质夹层": "Shale", "粉砂岩": "LayeredRock",
  "沉积岩": "LayeredRock", "沉积岩层": "LayeredRock", "角砾岩": "Conglomerate",
  "sedimentary rock": "LayeredRock", "sedimentary rocks": "LayeredRock", "sedimentary": "LayeredRock",
  "claystone": "Mudstone", "argillite": "Mudstone",
  "花岗闪长岩": "Granite", "闪长岩": "RockFace", "火成岩": "RockFace",
  "火山岩": "RockFace", "火山岩层": "RockFace",
  "变质岩": "RockFace", "接触变质带": "RockFace",
  "砂": "Soil", "砂砾": "Soil", "黏土": "Soil",
  "第四纪覆盖层": "Soil", "松散覆盖层": "Soil", "风化壳": "Soil", "表层沉积物": "Soil",
};

export function rockMaterialForLayer(layer: { name: string; lithology?: string | null; rockMaterial?: RockMaterialId | null }) {
  const known = (layer.lithology ?? layer.name).trim().toLowerCase();
  const precise = layer.rockMaterial ?? materialNames.get(known) ??
    (layer.rockMaterial === undefined && Object.hasOwn(templateNames, layer.name)
    ? templateNames[layer.name] : null);
  if (precise && !("fallback" in rockMaterials[precise])) return { id: precise, match: "specific" } as const;

  if (Object.hasOwn(representativeMaterials, known)) {
    return { id: representativeMaterials[known], match: "representative" } as const;
  }
  // A rock name outside the library can still be reported without implying an exact visual match.
  return { id: "RockFace", match: layer.lithology ? "representative" : "unknown" } as const;
}

export function rockTextureOffset(match: ReturnType<typeof rockMaterialForLayer>["match"], index: number): [number, number] {
  // Adjacent layers may use the same source. Shift the repeat so they remain distinct.
  return match === "specific" ? [0, 0] : [(index * .37) % 1, (index * .23) % 1];
}
