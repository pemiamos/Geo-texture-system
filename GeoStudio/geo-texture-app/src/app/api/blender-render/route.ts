import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getSectionThickness } from "../../../lib/section-thickness";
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
  if (!bounded(Number(req.headers.get("content-length")), 1, 44_000_000)) return message("地块数据量超出范围，请缩小选区或降低建筑密度", 413);
  if (busy) return message("Blender 正在渲染另一张图，请稍后再试", 429);
  busy = true;
  let dir: string | undefined;
  try {
    const job = await req.json().catch(() => null);
    const grid = job?.elevations;
    const cols = grid?.[0]?.length;
    const d = job?.dimensions;
    const lighting = job?.lighting;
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
    if (job.surface && !demGrayMode) {
      if (typeof job.surface !== "string" || !job.surface.startsWith("data:image/jpeg;base64,")) return message("无效的地表贴图", 400);
      const jpg = Buffer.from(job.surface.slice(23), "base64");
      if (jpg[0] !== 255 || jpg[1] !== 216) return message("无效的地表贴图", 400);
      await writeFile(path.join(dir, "surface.jpg"), jpg);
    }
    const rockTexturesEnabled = job.rockTexturesEnabled !== false;
    const layers = job.layers.map((layer: { name: string; lithology?: unknown; rockMaterial?: unknown; rockBasis?: unknown }, index: number) => {
      const finish = rockMaterialForLayer({
        name: layer.name,
        lithology: typeof layer.lithology === "string" ? layer.lithology : null,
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
    const geologyNote = section.sourced > 0
      ? `Geology: Macrostrat regional thickness ratios (${section.sourced}/${job.layers.length} layers)${section.sourced < job.layers.length ? "; missing thicknesses shown as placeholders" : ""}`
      : `Geology: schematic thickness${section.hasColumn || job.geologyEvidence === "column"
        ? " (regional units: Macrostrat)"
        : job.geologyEvidence === "surface" ? " (four-layer interpretation, based on Macrostrat surface geology)"
          : job.geologyEvidence === "regional" ? " (Taishan regional references, CGS; subsurface order inferred)"
            : job.geologyEvidence === "unavailable" ? ` (${job.layers.length} schematic layers, no usable geology records)` : ""}`;
    const surfaceNote = typeof job.attribution === "string" ? job.attribution.slice(0, 300) : "";
    const editNote = job.terrainEdited === true ? "DEM locally processed for illustration" : "";
    const attribution = [
      [geologyNote, section.sourced === 0 && layers.length > 1
        ? "Section contacts: illustrative relief; subsurface shape unmeasured"
        : "Section contacts: schematic planar layout"].join(" | "),
      [`Terrain mesh: ${cols}x${grid.length}`, editNote, demGrayMode ? "DEM gray relief (no satellite imagery)" : ""].filter(Boolean).join(" | "),
      surfaceNote,
      (urbanMeshes.length || buildingMesh) && !demGrayMode && !surfaceNote.includes("OpenStreetMap contributors")
        ? "Urban layers: OpenFreeMap / OpenMapTiles / OpenStreetMap contributors" : "",
      buildingMesh ? "Buildings: OSM footprints; unknown heights shown as 5 m" :
        urbanMeshes.some(mesh => mesh.kind === "buildings") && !demGrayMode ? "Buildings: mapped footprints and derived heights" : "",
      urbanMeshes.some(mesh => mesh.kind === "bridges") && !demGrayMode ? "Bridge deck heights: schematic" : "",
    ].filter(Boolean).join("\n");
    await writeFile(path.join(dir, "terrain.json"), JSON.stringify({
      elevations: grid, dimensions: d, layers, view: job.view, attribution, rockTexturesEnabled, demGrayMode,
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
      geologyEvidence: typeof job.geologyEvidence === "string" ? job.geologyEvidence : undefined,
      layerFractions: section.sourced > 0 ? section.fractions : undefined,
    }));
    const script = path.join(process.cwd(), "blender", "render_block.py");
    await run(binary, ["--background", "--factory-startup", "--disable-autoexec", "-t", "4",
      "--python-exit-code", "1", "--python", script, "--", dir],
      { timeout: 420_000, windowsHide: true, maxBuffer: 4_000_000 });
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
