"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import TerrainBlock3D, {type TerrainBlockData} from "@/components/TerrainBlock3D";
import {loadSurfaceDem, sampleMesh, surfaceGrids} from "@/lib/surface-dem";
import {demSampling} from "@/lib/dem-processing";
import {demoSectionLayers} from "@/lib/section-volume";

const bounds = {west:116.93,east:117.28,south:36.13,north:36.4};

export default function TaishanMassif() {
  const [block,setBlock] = useState<TerrainBlockData>();
  const [error,setError] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    loadSurfaceDem(bounds,"taishan",controller.signal).then(grid=>{
      if(controller.signal.aborted) return;
      const {rows,cols}=demSampling(bounds);
      const data: TerrainBlockData = {bounds,elevations:sampleMesh(grid,rows,cols),
        minElevation:grid.minElevation,maxElevation:grid.maxElevation,
        demAttribution:"Mapzen Terrain Tiles · SRTM / GMTED · Taishan massif",
        geologyEvidence:"unavailable",layers:[...demoSectionLayers]};
      surfaceGrids.set(data,grid);
      setBlock(data);
    }).catch(()=>{if(!controller.signal.aborted)setError("高程样本未能读取，请刷新重试。");});
    return ()=>controller.abort();
  },[]);
  return <main style={{display:"grid",gridTemplateRows:"auto 1fr",height:"100dvh"}}>
    <header style={{padding:"8px 18px",background:"white",color:"#253932"}}>
      <Link href="/">返回地图</Link>　<strong>泰山全山 · 纯 DEM</strong>　<small>约 31 × 30 公里 · 侧壁示意</small>　<Link href="/demo/taishan">卫星叠加样本</Link>
    </header>
    {block ? <TerrainBlock3D data={block}/> : <p>{error || "正在读取泰山全山高程…"}</p>}
  </main>;
}
