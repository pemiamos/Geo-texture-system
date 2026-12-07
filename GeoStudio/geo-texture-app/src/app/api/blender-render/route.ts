import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getSectionThickness } from "../../../lib/section-thickness";
import { bedrockDepthSource, createSectionVolume, isBedrockDepthGrid, isSectionGround, sampleFootprintSides, sampleSectionGround, sampleSectionSides, sectionContactMode } from "../../../lib/section-volume";
import { buildTerrainCut, isTerrainFootprint, terrainGridHeight } from "../../../lib/terrain-footprint";
import { blenderDemMaxSide, demElevationRange, minimumDemReliefMeters } from "../../../lib/dem-processing";
import { isRockMaterialId, rockMaterialForLayer, rockTextureOffset } from "../../../lib/rock-materials";
import type { UrbanMesh } from "../../../lib/urban-render";

export const runtime = "nodejs";
const run = promisify(execFile);
let busy = false;
const message = (error: string, status: number) => Response.json({ error }, { status });
const bounded = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

function isUrbanMesh(value: unknown): value is UrbanMesh {
  const mesh = value as Partial<UrbanMesh> | null;
  if (!mesh || !["roads", "bridges", "buildings"].includes(mesh.kind ?? "") ||
      typeof mesh.color !== "string" || !/^#[0-9a-f]{6}$/i.test(mesh.color) ||
      !Array.isArray(mesh.positions) || mesh.positions.length > 124_000 || mesh.positions.length % 3 !== 0 ||
      !Array.isArray(mesh.indices) || mesh.indices.length > 360_000 || mesh.indices.length % 3 !== 0) return false;
  const pointCount = mesh.positions.length / 3;
  return mesh.positions.every(point => bounded(point, -256, 256)) &&
    mesh.indices.every(index => Number.isInteger(index) && index >= 0 && index < pointCount);
}

function decodeBuildingMesh(value: unknown) {
  const mesh = value as { color?: unknown; positions?: unknown; indices?: unknown } | null;
  if (!mesh || typeof mesh.color !== "string" || !/^#[0-9a-f]{6}$/i.test(mesh.color) ||
      typeof mesh.positions !== "string" || typeof mesh.indices !== "string" ||
      mesh.positions.length + mesh.indices.length > 36_000_000) return;
  const positions = Buffer.from(mesh.positions, "base64");
  const indices = Buffer.from(mesh.indices, "base64");
  if (!positions.length || !indices.length || positions.length % 12 !== 0 || indices.length % 12 !== 0) return;
  for (let i = 0; i < positions.length; i += 4) if (!bounded(positions.readFloatLE(i), -256, 256)) return;
  for (let i = 0; i < indices.length; i += 4) if (indices.readUInt32LE(i) >= positions.length / 12) return;
  return { color: mesh.color, positions, indices };
}

export async function POST(req: Request) {
  const binary = process.env.BLENDER_PATH;
  const host = req.headers.get("host") ?? "";
  if (!binary || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
      req.headers.get("origin") !== "http://" + host) {
    return message("请在已配置 Blender 的本机站点使用此功能", 403);
  }
  if (!req.headers.get("content-type")?.startsWith("application/json")) return message("需要 JSON 地块数据", 415);
  if (!bounded(Number(req.headers.get("content-length")), 1, 58_000_000)) return message("地块数据量超出范围，请缩小选区或降低建筑密度", 413);
  if (busy) return message("Blender 正在渲染另一张图，请稍后再试", 429);
  busy = true;
  let dir: string | undefined;
  try {
    const job = await req.json().catch(() => null);
    const grid = job?.elevations;
    const cols = grid?.[0]?.length;
    const d = job?.dimensions;
    const lighting = job?.lighting;
    const previewCamera = job?.previewCamera;
    const position = previewCamera?.position;
    const orientation = previewCamera?.orientation;
    if (previewCamera !== undefined && (
      !Array.isArray(position) || position.length !== 3 || !position.every(n => bounded(n, -256, 256)) ||
      !Array.isArray(orientation) || orientation.length !== 4 || !orientation.every(n => bounded(n, -1, 1)) ||
      !bounded(Math.hypot(...orientation), .999, 1.001) ||
      !bounded(previewCamera?.verticalFov, 1, 179) || !bounded(previewCamera?.aspect, .05, 20)
    )) return message("当前预览的相机参数有误，请调整视角后重试", 400);
    if (lighting !== undefined && (
      !bounded(lighting?.azimuth, 0, 359) ||
      !bounded(lighting?.altitude, 5, 85) ||
      !bounded(lighting?.energy, 0, 6) ||
      !bounded(lighting?.ambient, 0, 2) ||
      !bounded(lighting?.softness, 0.1, 20)
    )) return message("灯光参数超出范围", 400);
    if (!Array.isArray(grid) || !bounded(grid.length, 2, blenderDemMaxSide) || !bounded(cols, 2, blenderDemMaxSide) ||
        !grid.every(row => Array.isArray(row) && row.length === cols && row.every(z => bounded(z, -15000, 15000))) ||
        !bounded(d?.width, .001, 32) || !bounded(d?.depth, .001, 32) || !bounded(d?.elevationScale, 0, 100) ||
        (d.baseElevation !== undefined && !bounded(d.baseElevation, -15000, 15000)) ||
        !Array.isArray(job.view) || job.view.length !== 3 || !job.view.every((n: unknown) => bounded(n,-1,1)) ||
        Math.hypot(...job.view) < .1 || !Array.isArray(job.layers) || !bounded(job.layers.length, 1, 40) ||
        !job.layers.every((l: {name?: unknown; color?: unknown} | null) => typeof l?.name === "string" &&
          l.name.length <= 400 && typeof l.color === "string" && /^#[0-9a-f]{6}$/i.test(l.color))) {
      return message("当前地块数据有误，请重新框选", 400);
    }
    const stats = demElevationRange(grid);
    if (!stats || stats.relief < minimumDemReliefMeters - 1e-8 || stats.relief * d.elevationScale < .001) {
      return message("DEM 缺少可辨起伏，已停止出图。请重新框选或撤销过度减淡。", 422);
    }
    const urbanMeshes = job.urbanMeshes === undefined ? [] : job.urbanMeshes;
    if (!Array.isArray(urbanMeshes) || urbanMeshes.length > 3 || !urbanMeshes.every(isUrbanMesh)) {
      return message("路网或建筑模型数据超出范围", 400);
    }
    const demGrayMode = job.demGrayMode === true;
    const buildingMesh = job.buildingMesh === undefined || demGrayMode ? undefined : decodeBuildingMesh(job.buildingMesh);
    if (job.buildingMesh !== undefined && !demGrayMode && (!buildingMesh || urbanMeshes.some(mesh => mesh.kind === "buildings"))) {
      return message("建筑模型数据有误或超出范围，请缩小选区或降低建筑密度", 400);
    }
    dir = await mkdtemp(path.join(tmpdir(), "geostudio-"));
    if (buildingMesh) await Promise.all([
      writeFile(path.join(dir, "building-vertices.f32"), buildingMesh.positions),
      writeFile(path.join(dir, "building-indices.u32"), buildingMesh.indices),
    ]);
    let surfaceFile: string | undefined;
    if (job.surface && !demGrayMode) {
      const match = typeof job.surface === "string" && job.surface.length <= 12_000_000
        ? /^data:image\/(png|jpeg);base64,/.exec(job.surface) : null;
      if (!match) return message("无效的地表贴图", 400);
      const png = match[1] === "png";
      const surfaceBytes = Buffer.from(job.surface.slice(match[0].length), "base64");
      const signature = png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216];
      if (!signature.every((byte, i) => surfaceBytes[i] === byte)) return message("无效的地表贴图", 400);
      surfaceFile = png ? "surface.png" : "surface.jpg";
      await writeFile(path.join(dir, surfaceFile), surfaceBytes);
    }
    const rockTexturesEnabled = job.rockTexturesEnabled !== false;
    const layers = job.layers.map((layer: { name: string; lithology?: unknown; lithologyType?: unknown; rockMaterial?: unknown; rockBasis?: unknown }, index: number) => {
      const finish = rockMaterialForLayer({
        name: layer.name,
        lithology: typeof layer.lithology === "string" ? layer.lithology : null,
        lithologyType: typeof layer.lithologyType === "string" ? layer.lithologyType : undefined,
        rockMaterial: layer.rockMaterial === undefined
          ? undefined : isRockMaterialId(layer.rockMaterial) ? layer.rockMaterial : null,
      });
      return {
        ...layer,
        rockMaterial: rockTexturesEnabled ? finish.id : null,
        rockMaterialMatch: rockTexturesEnabled ? finish.match : null,
        rockTextureOffset: rockTextureOffset(finish.match, index),
        rockBasis: typeof layer.rockBasis === "string" ? layer.rockBasis : null,
      };
    });
    const section = getSectionThickness(layers);
    const contactMode = sectionContactMode(section, job.geologyEvidence);
    const baseElevation = d.baseElevation ?? stats.minElevation;
    const sectionTopY = Math.min(0, (stats.minElevation - baseElevation) * d.elevationScale,
      bounded(d.sectionTopY, -3000000, 0) ? d.sectionTopY : 0);
    const dimensions = { width: d.width, depth: d.depth, elevationScale: d.elevationScale, baseElevation, sectionTopY };
    const ground = contactMode !== "single"
      ? isSectionGround(job.sectionGround) ? job.sectionGround : sampleSectionGround(grid)
      : undefined;
    const canUseBedrockDepth = contactMode === "inferred" || contactMode === "schematic";
    const bedrock = canUseBedrockDepth && isBedrockDepthGrid(job.sectionBedrock) ? job.sectionBedrock : undefined;
    const volume = createSectionVolume(dimensions, section.fractions, contactMode, ground, bedrock);
    let cut: ReturnType<typeof buildTerrainCut> | undefined;
    if (job.footprint !== undefined) {
      if (!isTerrainFootprint(job.footprint)) return message("区划边界数据有误，请重新选择区划。", 400);
      try { cut = buildTerrainCut(job.footprint, grid.length, cols); }
      catch { return message("区划边界无法生成闭合地块。", 422); }
    }
    const sectionColumns = (cut ? sampleFootprintSides(grid, volume, cut) : sampleSectionSides(grid, volume))
      .flatMap(side => side.slice(0, -1).map(point => point.heights));
    const footprintMesh = cut && {
      ...cut, bottom: volume.bottom,
      heights: cut.extra.map(point => terrainGridHeight(grid.length, cols, point, i => grid[Math.floor(i / cols)][i % cols])),
    };
    const geologyNote = section.sourced > 0
      ? `Geology: Macrostrat regional thickness ratios (${section.sourced}/${job.layers.length} layers)${section.sourced < job.layers.length ? "; missing thicknesses shown as placeholders" : ""}`
      : `Geology: schematic thickness${section.hasColumn || job.geologyEvidence === "column"
        ? " (regional units: Macrostrat)"
        : job.geologyEvidence === "surface" ? " (four-layer interpretation, based on Macrostrat surface geology)"
          : job.geologyEvidence === "regional" ? " (Taishan regional references, CGS; subsurface order inferred)"
            : job.geologyEvidence === "unavailable" ? ` (${job.layers.length} schematic layers, no usable geology records)` : ""}`;
    const surfaceNote = typeof job.attribution === "string" ? job.attribution.slice(0, 300) : "";
    const editNote = job.terrainEdited === true ? "DEM locally processed for illustration" : "";
    const contactNote = {
      inferred: "Section: terrain-guided cover thickness and schematic contacts",
      schematic: "Section: terrain-guided cover and schematic contacts; no local subsurface data",
      column: "Section: terrain-guided schematic contacts, regional stratigraphic sequence",
      single: "Section: one geological unit shown",
    }[contactMode];
    const attribution = [
      [geologyNote, bedrock ? "Shallow contact: 250 m depth-to-bedrock prediction; data gaps and deep contacts schematic" : contactNote].join(" | "),
      bedrock ? bedrockDepthSource : "",
      [`Terrain mesh: ${cols}x${grid.length}`, editNote, demGrayMode ? "DEM gray relief (no satellite imagery)" : ""].filter(Boolean).join(" | "),
      cut ? `Footprint: administrative boundary${typeof job.footprintSource === "string" ? ` · ${job.footprintSource.slice(0, 200)}` : ""}` : "",
      surfaceNote,
      (urbanMeshes.length || buildingMesh) && !demGrayMode && !surfaceNote.includes("OpenStreetMap contributors")
        ? "Urban layers: OpenFreeMap / OpenMapTiles / OpenStreetMap contributors" : "",
      buildingMesh ? "Buildings: OSM footprints; unknown heights shown as 5 m" :
        urbanMeshes.some(mesh => mesh.kind === "buildings") && !demGrayMode ? "Buildings: mapped footprints and derived heights" : "",
      urbanMeshes.some(mesh => mesh.kind === "bridges") && !demGrayMode ? "Bridge deck heights: schematic" : "",
    ].filter(Boolean).join("\n");
    await writeFile(path.join(dir, "terrain.json"), JSON.stringify({
      elevations: grid, dimensions, sectionColumns, footprintMesh, layers, view: job.view, previewCamera, surfaceFile, attribution, rockTexturesEnabled, demGrayMode,
      atlasSurface: job.atlasSurface === true && !demGrayMode,
      urbanMeshes: demGrayMode ? [] : urbanMeshes,
      buildingMeshColor: buildingMesh?.color,
      lighting: lighting && {
        azimuth: lighting.azimuth,
        altitude: lighting.altitude,
        energy: lighting.energy,
        ambient: lighting.ambient,
        softness: lighting.softness,
      },
    }));
    const script = path.join(process.cwd(), "blender", "render_block.py");
    const threads = previewCamera ? Math.min(availableParallelism(), 12) : 4;
    const { stdout } = await run(binary, ["--background", "--factory-startup", "--disable-autoexec", "-t", String(threads),
      "--python-exit-code", "1", "--python", script, "--", dir],
      { timeout: 600_000, windowsHide: true, maxBuffer: 4_000_000 });
    const backend = stdout.includes("GeoStudio Cycles GPU failed") ? "CPU fallback" :
      stdout.match(/GeoStudio Cycles backend: ([A-Z]+)/)?.[1];
    if (backend) console.info("GeoStudio Blender finished with", backend);
    const png = await readFile(path.join(dir, "render.png"));
    return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  } catch (error) {
    const e = error as {code?: string; stderr?: string; stdout?: string};
    console.error("Blender render failed", e.code, (e.stderr || e.stdout || "").slice(-1800));
    return message("Blender 渲染失败，请检查本机 Blender 配置和服务日志", 500);
  } finally {
    try { if (dir) await rm(dir, { recursive: true, force: true }); } finally { busy = false; }
  }
}
