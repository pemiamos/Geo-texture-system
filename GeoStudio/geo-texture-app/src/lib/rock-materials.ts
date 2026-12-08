import materialLibrary from "../config/rock-material-library.json";

export const rockMaterials = materialLibrary;

export type RockMaterialId = keyof typeof rockMaterials;
export const rockMapTypes = ["BaseColor", "NormalGL", "Roughness"] as const;
export type RockMapType = (typeof rockMapTypes)[number];

export function isRockMaterialId(value: unknown): value is RockMaterialId {
  return typeof value === "string" && Object.hasOwn(rockMaterials, value);
}

export function rockMaterialSource(id: RockMaterialId) {
  const { source } = rockMaterials[id];
  return typeof source === "number" ? `https://geodil.dperkins.org/h/${source}.html` : source;
}

export function rockMapExtension(id: RockMaterialId, map: RockMapType) {
  const asset: { format: string; mapFormats?: Partial<Record<RockMapType, string>> } = rockMaterials[id];
  return asset.mapFormats?.[map] ?? asset.format;
}

export function rockMapUrl(rock: RockMaterialId, map: RockMapType) {
  const asset = rockMaterials[rock];
  const path = process.env.NEXT_PUBLIC_GEOSTUDIO_STATIC === "1"
    ? `/rock-materials/${rock}/${rock}_${map}.${rockMapExtension(rock, map)}`
    : `/api/rock-material/${rock}/${map}`;
  return "revision" in asset ? `${path}?v=${asset.revision}` : path;
}

function normalizeLithology(value: string) {
  return value.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
}

const materialNames = new Map(Object.keys(rockMaterials).filter(isRockMaterialId)
  .filter(id => !("fallback" in rockMaterials[id]))
  .flatMap(id => [[rockMaterials[id].label, id], [id.toLowerCase(), id]] as const));
const exactAliases = {
  Arkose: "feldspathic sandstone",
  Limestone: "石灰岩",
  Dolomite: "dolostone",
  Tuff: "welded tuff",
  Chert: "flint",
  RockSalt: "rock salt|salt|halite|岩盐|石盐",
  Obsidian: "黑曜石",
  Pumice: "浮岩",
  Clay: "粘土",
} satisfies Partial<Record<RockMaterialId, string>>;
for (const [id, names] of Object.entries(exactAliases)) {
  if (isRockMaterialId(id)) for (const name of names.split("|")) materialNames.set(name, id);
}

const templateNames: Record<string, RockMaterialId> = {
  "砂岩层": "Sandstone", "砂岩夹层": "Sandstone", "灰岩层": "Limestone",
  "厚层灰岩": "Limestone", "页岩层": "Shale", "花岗质侵入体": "Granite",
};
// Macrostrat names that identify a family or a subtype without its own photo.
// Each group uses a named sample that is visually related to the reported rock.
const representativeGroups = {
  Sandstone: "沉积岩|沉积岩层|sedimentary|sedimentary rock|sedimentary rocks|siliciclastic|硅质碎屑岩|greywacke|graywacke|greensand|grit|arenite|wacke|quartz arenite|litharenite|sublitharenite",
  Arkose: "subarkose",
  Siltstone: "silt|loess|metasiltstone",
  Mudstone: "黏土岩|粘土岩|claystone|argillite|mud|pelite|marl|泥灰岩",
  Shale: "泥质夹层|metapelite",
  Limestone: "碳酸盐岩|碳酸盐盖层|carbonate|carbonate rock|carbonate rocks|mixed carbonate-siliciclastic|lime mudstone|wackestone|packstone|grainstone|boundstone|floatstone|rudstone|bafflestone|bindstone|framestone|micrite|coquina|oolite|biomicrite|oomicrite|biosparite|pelmicrite|oosparite|pelsparite|intrasparite|intramicrite|encrinite|calcarenite|calcilutite|calcisiltite",
  Chalk: "calcareous ooze|diatomite",
  Travertine: "tufa|calcareous tufa",
  Chert: "chemical|siderite|ankerite|siliceous ooze|novaculite|radiolarite|porcellanite|phosphorite|ironstone|iron formation",
  EvaporiteMix: "蒸发岩|evaporite|evaporites|evaporitic|evaporite rock|evaporite rocks",
  RockSalt: "trona",
  Coal: "organic|peat|lignite|anthracite|tar|gyttja",
  Soil: "第四纪覆盖层|松散覆盖层|风化壳|表层沉积物|regolith|soil|paleosol|laterite|eluvium|bauxite|alluvium|colluvium",
  Gravel: "till|drift|diamicton",
  Conglomerate: "diamictite|tillite|metaconglomerate",
  Breccia: "cataclastic|cataclasite|fault gouge|fault breccia|pseudotachylite|volcanic breccia",
  Granite: "syenite|monzonite|quartz monzonite|monzogranite|syenogranite|aplite|pegmatite|leucogranite|granophyre|alaskite",
  Granodiorite: "tonalite|trondhjemite|charnockite",
  Diorite: "侵入岩|侵入性火成岩|侵入火成岩|深成岩|plutonic|plutonic rock|plutonic rocks|plutonic igneous|plutonic igneous rock|intrusive|intrusive rock|intrusive igneous rock|intrusive igneous|hypabyssal|foidolite|lamprophyre",
  Gabbro: "anorthosite|troctolite|norite|peridotite|pyroxenite|diabase|kimberlite|dunite|dolerite|lherzolite|harzburgite|wehrlite|websterite|orthopyroxenite|clinopyroxenite|hornblendite|metagabbro",
  Andesite: "火山岩|火山岩层|volcanic|volcanic rock|volcanic rocks|extrusive|extrusive igneous rock|extrusive igneous|dacite|trachyandesite|trachyte|phonolite|latite|mugearite|benmoreite|adakite",
  Basalt: "火成岩|igneous|igneous rock|igneous rocks|mafic|mafite|komatiite|picrite|ankaramite|basanite|hawaiite|tephrite|spilite|foidite|metabasalt|metabasite",
  Rhyolite: "rhyodacite|felsite|comendite|metarhyolite",
  Marble: "carbonatite",
  Tuff: "ash|volcanic ash|ignimbrite|tephra|agglomerate|tuffite|hyaloclastite|volcaniclastic",
  Obsidian: "volcanic glass|火山玻璃",
  Pumice: "scoria|火山渣",
  Clay: "bentonite",
  Gneiss: "变质岩|metamorphic|metamorphic rock|metamorphic rocks|metaigneous|orthogneiss|paragneiss|migmatite|mylonite|granofel|granofels|granulite|diatexite",
  Schist: "metamorphic schist|metavolcanic|eclogite|amphibolite|serpentinite|greenschist|greenstone|blueschist|phyllonite",
  Slate: "metasedimentary|phyllite|hornfels|接触变质带",
  Quartzite: "skarn|metagraywacke",
} satisfies Partial<Record<RockMaterialId, string>>;
const representativeMaterials = new Map(Object.entries(representativeGroups).flatMap(([id, names]) =>
  isRockMaterialId(id) ? names.split("|").map(name => [normalizeLithology(name), id] as const) : []));

export function rockTextureForLithology(lithology: string) {
  const key = normalizeLithology(lithology);
  const specific = materialNames.get(key);
  if (specific) return { id: specific, match: "specific" } as const;
  const representative = representativeMaterials.get(key);
  if (representative) return { id: representative, match: "representative" } as const;
}

export function rockMaterialForLayer(layer: { name: string; lithology?: string | null; lithologyType?: string; rockMaterial?: RockMaterialId | null }) {
  const named = (layer.lithology ?? layer.name).split(/[;,|\/，；]/, 1)[0];
  const resolved = rockTextureForLithology(named);
  if (resolved) return resolved;
  const assigned = layer.rockMaterial ?? (layer.rockMaterial === undefined && Object.hasOwn(templateNames, layer.name)
    ? templateNames[layer.name] : null);
  if (assigned && !("fallback" in rockMaterials[assigned])) return { id: assigned, match: "specific" } as const;
  const family = layer.lithologyType && rockTextureForLithology(layer.lithologyType);
  if (family) return { id: family.id, match: "representative" } as const;
  const reported = layer.lithology?.trim();
  const known = reported && !/^(?:unknown|unspecified|undifferentiated|unclassified|rocks?|岩性未知|岩性未确定)$/i.test(reported);
  return { id: assigned ?? "RockFace", match: known ? "unmatched" : "unknown" } as const;
}

export function rockTextureOffset(match: ReturnType<typeof rockMaterialForLayer>["match"], index: number): [number, number] {
  // Adjacent layers may use the same source. Shift the repeat so they remain distinct.
  return match === "specific" ? [0, 0] : [(index * .37) % 1, (index * .23) % 1];
}
