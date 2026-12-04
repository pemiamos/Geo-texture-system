"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import TerrainBlock3D, {type TerrainBlockData} from "@/components/TerrainBlock3D";
import {loadSurfaceDem, sampleMesh, surfaceGrids} from "@/lib/surface-dem";
import {loadSelectionVectors, waterCredit} from "@/lib/hydro-data";
import {demSampling} from "@/lib/dem-processing";
import {demoSectionLayers} from "@/lib/section-volume";

const bounds = {west:113.32,east:113.87,south:22.02,north:22.48};

export default function PearlEstuary() {
  const [block,setBlock] = useState<TerrainBlockData>();
  const [error,setError] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    Promise.all([loadSurfaceDem(bounds,"zhuhai",controller.signal),loadSelectionVectors(bounds,controller.signal,"zhuhai")]).then(([grid,{water:waterFeatures,urban,settlements}])=>{
      if(controller.signal.aborted) return;
      const {rows,cols}=demSampling(bounds);
      const data: TerrainBlockData = {bounds,waterFeatures,waterSource:waterCredit,urban,settlements,elevations:sampleMesh(grid,rows,cols),
        minElevation:grid.minElevation,maxElevation:grid.maxElevation,
        demAttribution:"Mapzen Terrain Tiles · Pearl River estuary",
        geologyEvidence:"unavailable",layers:[...demoSectionLayers]};
      surfaceGrids.set(data,grid);
      setBlock(data);
    }).catch(()=>{if(!controller.signal.aborted)setError("高程样本未能读取，请刷新重试。");});
    return ()=>controller.abort();
  },[]);
  return <main style={{display:"grid",gridTemplateRows:"auto 1fr",height:"100dvh"}}>
    <header style={{padding:"8px 18px",background:"white",color:"#253932"}}>
      <Link href="/">返回地图</Link>　<strong>珠江口 · 河网与海洋</strong>　<small>珠海、澳门与伶仃洋 · 侧壁示意</small>　<Link href="/demo/taishan">泰山卫星样本</Link>
    </header>
    {block ? <TerrainBlock3D data={block}/> : <p>{error || "正在读取珠江口高程…"}</p>}
  </main>;
}
