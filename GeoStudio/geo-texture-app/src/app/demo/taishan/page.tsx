"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import TerrainBlock3D, { type TerrainBlockData } from "@/components/TerrainBlock3D";
import { buildEsriImagery } from "@/lib/esri-imagery";
import { demoSectionLayers } from "@/lib/section-volume";
import elevations from "../taishan-elevation.json";

const terrain: TerrainBlockData = {
  bounds: { west: 117.092, south: 36.214, east: 117.146, north: 36.257 },
  elevations, minElevation: Math.min(...elevations.flat()), maxElevation: Math.max(...elevations.flat()),
  demAttribution: "ASTER GDEM v2 · local Taishan subset, WGS84, 185 x 173",
  geologyEvidence: "unavailable",
  layers: [...demoSectionLayers],
};

export default function TaishanAtlas() {
  const [block, setBlock] = useState(terrain);
  const [imageryStatus, setImageryStatus] = useState("正在读取卫星影像，当前显示 ASTER 高程。");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadImagery() {
      const path = "/atlas-taishan/surface.jpg";
      const cached = await fetch(path, { method: "HEAD", signal }).catch(() => undefined);
      signal.throwIfAborted();
      const local = cached?.ok && cached.headers.get("content-type")?.startsWith("image/");
      const imagery = local ? undefined : await buildEsriImagery(terrain.bounds, { width: 1536, height: 1536 }, { maxZoom: 17, signal });
      const url = local ? path : imagery?.url;
      if (signal.aborted) return;
      if (!url) {
        setImageryStatus("卫星影像暂不可用，当前显示 ASTER 高程。");
        return;
      }
      setBlock({
        ...terrain,
        esriTileProgress: imagery?.progress,
        surfaceTextures: [{ id: "esri", label: "泰山实景", url, provider: "esri", attribution: "Esri, Maxar, Earthstar Geographics, and the GIS User Community" }],
      });
      setImageryStatus("");
    }
    void loadImagery().catch(() => {
      if (!signal.aborted) setImageryStatus("卫星影像暂不可用，当前显示 ASTER 高程。");
    });
    return () => controller.abort();
  }, []);

  return <main style={{display:"grid",gridTemplateRows:"auto 1fr",height:"100dvh"}}>
    <header style={{padding:"8px 18px", background:"white", color:"#253932"}}>
      <Link href="/">返回地图</Link>　<strong>泰山 · 实景底图试色</strong>　<small>ASTER 高程 / Esri 影像 · 侧壁示意</small>　<Link href="/demo/taishan-massif">全山纯 DEM</Link>
      {imageryStatus && <p role="status">{imageryStatus}</p>}
    </header>
    <TerrainBlock3D data={block}/>
  </main>;
}
