import type { FeatureCollection } from "geojson";
import { readAdminArea, type AdminArea } from "./admin-boundaries";

export const adminSources = {
  cta: { name: "CTAmap v2.0 · 2026 快照", link: "https://www.shengshixian.com/pages/d35ae5/", license: "CC BY 4.0" },
  hk: { name: "香港民政事务总署", link: "https://data.gov.hk/en-data/dataset/hk-had-json1-hong-kong-administrative-boundaries", license: "DATA.GOV.HK" },
} as const;

export interface AdminLibraryRecord {
  id: string;
  name: string;
  aliases?: string;
  code: string;
  parent: string;
  chunk: string;
  level: AdminArea["level"];
}

export async function loadAdminLibraryIndex(): Promise<AdminLibraryRecord[]> {
  const response = await fetch("/admin-library/index.json");
  if (!response.ok) throw Error("内置区划目录暂时无法读取。");
  return await response.json();
}

export async function loadAdminLibraryAreas(chunk: string) {
  const response = await fetch(`/admin-library/${chunk}.geojson.gz`);
  if (!response.ok) throw Error("这批内置区划的边界暂时无法读取。");
  const body = new Uint8Array(await response.arrayBuffer());
  const raw = body[0] === 0x1f && body[1] === 0x8b ? (await import("fflate")).gunzipSync(body) : body;
  const data = JSON.parse(new TextDecoder().decode(raw)) as FeatureCollection;
  return data.features.flatMap((feature, index) => {
    const sourceKey = feature.properties?.source as keyof typeof adminSources;
    const source = adminSources[sourceKey] ?? adminSources.cta;
    const area = readAdminArea(feature, index, String(feature.properties?.level ?? "内置区划"), source.name);
    return area ? [{ ...area, id: String(feature.id), sourceUrl: source.link, sourceLicense: source.license }] : [];
  });
}
