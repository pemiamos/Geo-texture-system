import Link from "next/link";
import TerrainBlock3D, { type TerrainBlockData } from "@/components/TerrainBlock3D";

const gridSize = 42;
const elevations = Array.from({ length: gridSize }, (_, row) =>
  Array.from({ length: gridSize }, (_, column) => {
    const x = (2 * column) / (gridSize - 1) - 1;
    const y = (2 * row) / (gridSize - 1) - 1;
    const radius = Math.hypot(x, y);
    const mountain = 1450 * Math.exp(-4 * radius * radius);
    const crater = 520 * Math.exp(-36 * radius * radius);
    const ridges = 90 * Math.sin(11 * x + 4 * y) * Math.cos(9 * y);
    return 900 + mountain - crater + ridges;
  }),
);
const samples = elevations.flat();

const demoTerrain: TerrainBlockData = {
  elevations,
  demAttribution: "DEM: synthetic demonstration",
  bounds: { west: 0, south: 0, east: 0.15, north: 0.12 },
  minElevation: Math.min(...samples),
  maxElevation: Math.max(...samples),
  layers: [
    { name: "表层沉积物", color: "#ac965d" },
    { name: "火山岩层", color: "#8d6254" },
    { name: "沉积岩层", color: "#d1ad79" },
    { name: "结晶基底", color: "#70667e" },
  ],
};

export default function DemoPage() {
  return (
    <main style={{ display: "grid", gridTemplateRows: "auto minmax(440px, 1fr)", height: "100dvh" }}>
      <header style={{ padding: "12px 18px", background: "#fff", color: "#182124" }}>
        <Link href="/">返回平台首页</Link>
        <h1 style={{ fontSize: "1.2rem", margin: "6px 0" }}>GeoTexture · 3D 地层预览</h1>
        <p style={{ margin: 0 }}>示意地形与岩层。拖动旋转，滚轮缩放。</p>
      </header>
      <TerrainBlock3D data={demoTerrain} />
    </main>
  );
}
