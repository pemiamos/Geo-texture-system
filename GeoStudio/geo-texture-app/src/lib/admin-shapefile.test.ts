import "./test-browser-globals";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import proj4 from "proj4";
import { readAdminShapefile } from "./admin-shapefile";

const mercator = "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs";
const wgs84 = "GEOGCS[\"WGS 84\",DATUM[\"WGS_1984\",SPHEROID[\"WGS 84\",6378137,298.257223563]],PRIMEM[\"Greenwich\",0],UNIT[\"degree\",0.0174532925199433]]";

function polygonShp(ring: number[][]) {
  const xs = ring.map(point => point[0]);
  const ys = ring.map(point => point[1]);
  const contentBytes = 44 + 8 + ring.length * 16;
  const file = Buffer.alloc(100 + 8 + contentBytes);
  file.writeInt32BE(9994, 0);
  file.writeInt32BE(file.length / 2, 24);
  file.writeInt32LE(1000, 28);
  file.writeInt32LE(5, 32);
  file.writeDoubleLE(Math.min(...xs), 36);
  file.writeDoubleLE(Math.min(...ys), 44);
  file.writeDoubleLE(Math.max(...xs), 52);
  file.writeDoubleLE(Math.max(...ys), 60);
  file.writeInt32BE(1, 100);
  file.writeInt32BE(contentBytes / 2, 104);
  let offset = 108;
  file.writeInt32LE(5, offset); offset += 4;
  file.writeDoubleLE(Math.min(...xs), offset); offset += 8;
  file.writeDoubleLE(Math.min(...ys), offset); offset += 8;
  file.writeDoubleLE(Math.max(...xs), offset); offset += 8;
  file.writeDoubleLE(Math.max(...ys), offset); offset += 8;
  file.writeInt32LE(1, offset); offset += 4;
  file.writeInt32LE(ring.length, offset); offset += 4;
  file.writeInt32LE(0, offset); offset += 4;
  for (const [x, y] of ring) {
    file.writeDoubleLE(x, offset); offset += 8;
    file.writeDoubleLE(y, offset); offset += 8;
  }
  return file;
}

function dbf(name: string, code: string) {
  const header = 32 + 64 + 1;
  const record = 1 + 40 + 12;
  const file = Buffer.alloc(header + record + 1);
  file[0] = 3;
  file.writeUInt32LE(1, 4);
  file.writeUInt16LE(header, 8);
  file.writeUInt16LE(record, 10);
  file.write("NAME", 32, "ascii");
  file[43] = "C".charCodeAt(0);
  file[48] = 40;
  file.write("ADCODE", 64, "ascii");
  file[75] = "C".charCodeAt(0);
  file[80] = 12;
  file[96] = 0x0d;
  file[header] = 0x20;
  file.write(name.padEnd(40, " "), header + 1, "ascii");
  file.write(code.padEnd(12, " "), header + 41, "ascii");
  file[header + record] = 0x1a;
  return file;
}

function archive(files: Record<string, Uint8Array>) {
  const zipped = zipSync(files);
  return new File([new Uint8Array(zipped)], "areas.zip");
}

describe("shapefile import", () => {
  it("reads a projected polygon back into WGS84 and ignores archive metadata", () => {
    const ring = [[116, 39], [116.2, 39], [116.2, 39.2], [116, 39.2], [116, 39]];
    const projected = ring.map(point => proj4("EPSG:4326", mercator).forward(point));
    const file = archive({
      "county/test.shp": polygonShp(projected),
      "county/test.dbf": dbf("Haidian", "110108"),
      "county/test.prj": new TextEncoder().encode(mercator),
      "county/test.cpg": new TextEncoder().encode("UTF-8"),
      "__MACOSX/county/._test.shp": new Uint8Array([0]),
      "notes/readme.txt": new TextEncoder().encode("skip"),
      "orphan/missing.shp": polygonShp(projected),
      "orphan/missing.dbf": dbf("Skipped", "110101"),
    });
    return readAdminShapefile(file).then(result => {
      assert.equal(result.areas.length, 1);
      assert.equal(result.areas[0].name, "Haidian");
      assert.equal(result.areas[0].code, "110108");
      assert.equal(result.areas[0].level, "县区");
      assert.ok(Math.abs(result.areas[0].bounds.west - 116) < 1e-6);
      assert.ok(Math.abs(result.areas[0].bounds.north - 39.2) < 1e-6);
      assert.equal(result.areas[0].geometry.type, "Polygon");
      assert.match(result.skipped.join(" "), /missing/);
    });
  });

  it("rejects an oversized archive and reports a zip with no shapefile", async () => {
    const huge = { size: 49 * 1024 * 1024, name: "big.zip", arrayBuffer: async () => new ArrayBuffer(0) } as File;
    await assert.rejects(() => readAdminShapefile(huge), /48 MB/);
    const empty = archive({
      "plain/test.shp": polygonShp([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]),
      "plain/test.dbf": dbf("Plain", "100000"),
      "plain/test.prj": new TextEncoder().encode(wgs84),
    });
    const imported = await readAdminShapefile(empty);
    assert.equal(imported.areas[0].level, "省级");
    await assert.rejects(() => readAdminShapefile(archive({
      "empty/readme.txt": new TextEncoder().encode("none"),
    })), /找不到 SHP/);
  });
});
