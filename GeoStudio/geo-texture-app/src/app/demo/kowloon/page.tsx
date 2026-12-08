"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import TerrainBlock3D, { type TerrainBlockData } from "@/components/TerrainBlock3D";
import { demSampling } from "@/lib/dem-processing";
import { demoSectionLayers } from "@/lib/section-volume";
import { loadSelectionVectors, waterCredit } from "@/lib/hydro-data";
import { loadSurfaceDem, sampleMesh, surfaceGrids } from "@/lib/surface-dem";

const bounds = { west: 114.182, east: 114.217, south: 22.300, north: 22.339 };

export default function Kowloon() {
  const [block, setBlock] = useState<TerrainBlockData>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([loadSurfaceDem(bounds, "kowloon", signal), loadSelectionVectors(bounds, signal, "kowloon")])
      .then(([grid, { water, urban }]) => {
        if (signal.aborted) return;
        const { rows, cols } = demSampling(bounds);
        const data: TerrainBlockData = {
          bounds, waterFeatures: water, waterSource: waterCredit, urban,
          elevations: sampleMesh(grid, rows, cols), minElevation: grid.minElevation, maxElevation: grid.maxElevation,
          demAttribution: "Mapzen Terrain Tiles · Kowloon East", geologyEvidence: "unavailable",
          layers: [...demoSectionLayers],
        };
        surfaceGrids.set(data, grid);
        setBlock(data);
      })
      .catch(() => { if (!signal.aborted) setError("九龙东样本未能读取，请刷新重试。"); });
    return () => controller.abort();
  }, []);

  return <main style={{ display: "grid", gridTemplateRows: "auto 1fr", height: "100dvh" }}>
    <header style={{ padding: "8px 18px", background: "white", color: "#253932" }}>
      <Link href="/">返回地图</Link>　<strong>九龙东 · 路网与建筑</strong>　<small>启德、九龙湾与观塘 · 侧壁示意</small>
    </header>
    {block ? <TerrainBlock3D data={block} /> : <p role="status">{error || "正在读取九龙东地形与街区…"}</p>}
  </main>;
}
