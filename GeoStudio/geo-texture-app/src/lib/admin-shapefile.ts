import { unzipSync } from "fflate";
import proj4 from "proj4";
import { parseDbf, parseShp } from "shpjs";
import type { Geometry, Position } from "geojson";
import { readAdminArea, type AdminArea } from "./admin-boundaries";

const expandedLimit = 128 * 1024 * 1024;

function withProjection(geometry: Geometry, project: (point: Position) => Position): Geometry {
  switch (geometry?.type) {
    case "Point": return { type: "Point", coordinates: project(geometry.coordinates) };
    case "Polygon": return { type: "Polygon", coordinates: geometry.coordinates.map(ring => ring.map(project)) };
    case "MultiPolygon": return { type: "MultiPolygon", coordinates: geometry.coordinates.map(polygon => polygon.map(ring => ring.map(project))) };
    default: return geometry;
  }
}

export async function readAdminShapefile(file: File) {
  if (file.size > 48 * 1024 * 1024) throw Error("这个 ZIP 超过 48 MB，请按省市或图层拆分后导入。");
  let expanded = 0;
  const contents = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: entry => {
    const name = entry.name.toLowerCase();
    if (name.startsWith("__macosx/") || !/\.(shp|dbf|prj|cpg)$/.test(name)) return false;
    expanded += entry.originalSize;
    if (expanded > expandedLimit) throw Error("解压后的图层超过 128 MB，请拆分后导入。");
    return true;
  } });
  const files = new Map(Object.entries(contents).map(([name, bytes]) => [name.toLowerCase().replace(/\\/g, "/"), { name, bytes }]));
  const decoder = new TextDecoder();
  const areas: AdminArea[] = [];
  const skipped: string[] = [];

  for (const [path, entry] of files) {
    if (!path.endsWith(".shp")) continue;
    const base = path.slice(0, -4);
    const layer = entry.name.replace(/\\/g, "/").split("/").at(-1)!.slice(0, -4);
    const dbf = files.get(`${base}.dbf`);
    const prj = files.get(`${base}.prj`);
    const cpg = files.get(`${base}.cpg`);
    if (!dbf || !prj) {
      skipped.push(`${layer} 缺少 ${dbf ? ".prj" : prj ? ".dbf" : ".dbf 和 .prj"}`);
      continue;
    }
    try {
      const convert = proj4(decoder.decode(prj.bytes).trim(), "EPSG:4326");
      const coordinates = (point: Position): Position => convert.forward([point[0], point[1]]);
      const shapes = parseShp(entry.bytes.slice().buffer);
      const fields = parseDbf(dbf.bytes.slice().buffer, cpg?.bytes.slice().buffer ?? new ArrayBuffer(0));
      if (shapes.length !== fields.length) throw Error("图形和属性条数不一致");
      const previousCount = areas.length;
      shapes.forEach((shape, index) => {
        const geometry = withProjection(shape, coordinates);
        const area = readAdminArea({ type: "Feature", geometry, properties: fields[index] }, index, layer, file.name);
        if (area) areas.push({ ...area, id: `${base}/${area.id}` });
      });
      if (areas.length === previousCount) skipped.push(`${layer} 无可用的面边界或点位`);
      else if (areas.length - previousCount < shapes.length) skipped.push(`${layer} 有部分记录无法作为区划显示`);
    } catch {
      skipped.push(`${layer} 无法读取，请检查坐标系和 SHP 文件是否完整`);
    }
  }
  if (!areas.length) throw Error(skipped.length ? skipped.join("；") : "ZIP 中找不到 SHP 图层。");
  return { areas, skipped };
}
