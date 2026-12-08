import { readFile } from "node:fs/promises";
import path from "node:path";
import { isRockMaterialId, rockMapExtension, rockMapTypes } from "../../../../../lib/rock-materials";

export async function GET(_request: Request, context: { params: Promise<{ rock: string; map: string }> }) {
  const { rock, map } = await context.params;
  const mapType = rockMapTypes.find(type => type === map);
  if (!isRockMaterialId(rock) || !mapType) {
    return new Response(null, { status: 404 });
  }
  const extension = rockMapExtension(rock, mapType);
  const file = path.join(process.cwd(), "..", "rock-material-study", "maps", rock, `${rock}_${mapType}.${extension}`);
  try {
    return new Response(await readFile(file), {
      headers: { "Content-Type": extension === "jpg" ? "image/jpeg" : `image/${extension}`, "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
