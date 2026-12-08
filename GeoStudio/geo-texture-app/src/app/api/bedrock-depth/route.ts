import { fromUrl } from "geotiff";
import { bedrockGridSize, isBedrockDepthGrid } from "../../../lib/section-volume";

const rasterUrl = "https://data.naturalcapitalalliance.stanford.edu/download/global/isric-soil-grids/depth_to_bedrock/isric_soil_absolute_depth_to_bedrock_250m_mm.tif";
let raster: ReturnType<typeof fromUrl> | undefined;

function openRaster() {
  return raster ??= fromUrl(rasterUrl, { allowFullFile: false }, AbortSignal.timeout(12000))
    .catch(error => {
      raster = undefined;
      throw error;
    });
}

export const runtime = "nodejs";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const coordinates = ["west", "south", "east", "north"].map(key => Number(query.get(key) ?? NaN));
  const [west, south, east, north] = coordinates;
  if (!coordinates.every(Number.isFinite) || west < -180 || east > 180 || south < -90 || north > 90 ||
    east <= west || north <= south) return Response.json({ error: "选区坐标无效" }, { status: 400 });
  if (east - west > 8 || north - south > 8 || north <= -56 || south >= 84) return Response.json({ depths: null });

  try {
    const source = await openRaster();
    const image = await source.getImage();
    if (image.getGeoKeys()?.GeographicTypeGeoKey !== 4326) throw Error("Unexpected depth raster CRS");
    const [left, bottom, right, top] = image.getBoundingBox();
    const dx = (east - west) / (bedrockGridSize - 1) / 2;
    const dy = (north - south) / (bedrockGridSize - 1) / 2;
    const nodata = image.getGDALNoData() ?? -32768;
    const samples = await source.readRasters({
      bbox: [west - dx, south - dy, east + dx, north + dy],
      width: bedrockGridSize, height: bedrockGridSize, samples: [0], interleave: true,
      fillValue: nodata, signal: AbortSignal.any([request.signal, AbortSignal.timeout(14000)]),
    });
    const depths = Array.from({ length: bedrockGridSize }, (_, row) =>
      Array.from({ length: bedrockGridSize }, (_, col) => {
        const lng = west + col * (2 * dx);
        const lat = north - row * (2 * dy);
        const value = samples[row * bedrockGridSize + col];
        return lng < left || lng > right || lat < bottom || lat > top ||
          typeof value !== "number" || value === nodata || value < 0 ? null : value / 1000;
      }));
    return Response.json({ depths: isBedrockDepthGrid(depths) ? depths : null }, {
      headers: { "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return Response.json({ depths: null }, { headers: { "Cache-Control": "no-store" } });
  }
}
