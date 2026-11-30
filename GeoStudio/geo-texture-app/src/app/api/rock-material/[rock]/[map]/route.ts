import { readFile } from "node:fs/promises";
import path from "node:path";
import { isRockMaterialId, rockMapExtension, rockMapTypes } from "../../../../../lib/rock-materials";

export async function GET(_request: Request, context: { params: Promise<{ rock: string; map: string }> }) {
  const { rock, map } = await context.params;
  if (!isRockMaterialId(rock) || !rockMapTypes.some(type => map === type)) {
    return new Response(null, { status: 404 });
  }
  const extension = rockMapExtension(rock);
  const file = path.join(process.cwd(), "..", "rock-material-study", "maps", rock, `${rock}_${map}.${extension}`);
  try {
    return new Response(await readFile(file), {
      headers: { "Content-Type": extension === "png" ? "image/png" : "image/jpeg", "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
