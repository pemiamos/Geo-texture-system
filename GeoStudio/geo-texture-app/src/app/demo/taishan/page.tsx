import Link from "next/link";
import TerrainBlock3D, { type TerrainBlockData } from "@/components/TerrainBlock3D";
import { demoSectionLayers } from "@/lib/section-volume";
import elevations from "../taishan-elevation.json";

const terrain: TerrainBlockData = {
  bounds: { west: 117.092, south: 36.214, east: 117.146, north: 36.257 },
  elevations, minElevation: Math.min(...elevations.flat()), maxElevation: Math.max(...elevations.flat()),
  demAttribution: "ASTER GDEM v2 · local Taishan subset, WGS84, 185 x 173",
  surfaceTextures: [{ id: "taishan-esri", label: "泰山实景", url: "/atlas-taishan/surface.jpg", attribution: "Imagery: Esri World Imagery" }],
  geologyEvidence: "unavailable",
  layers: [...demoSectionLayers],
};

export default function TaishanAtlas() {
  return <main style={{display:"grid",gridTemplateRows:"auto 1fr",height:"100dvh"}}>
    <header style={{padding:"8px 18px", background:"white", color:"#253932"}}>
      <Link href="/">返回地图</Link>　<strong>泰山 · 实景底图试色</strong>　<small>ASTER 高程 / Esri 影像 · 侧壁示意</small>　<Link href="/demo/taishan-massif">全山纯 DEM</Link>
    </header>
    <TerrainBlock3D data={terrain}/>
  </main>;
}
