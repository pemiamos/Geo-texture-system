"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GripHorizontal, RotateCcw } from "lucide-react";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Geometry } from "geojson";
import { contours } from "d3";
import sectionMaterial from "../config/section-material.json";
import { bedrockDepthSourceUrl, createSectionVolume, isBedrockDepthGrid, sampleFootprintSides, sampleSectionGround, sampleSectionSides, sectionContactMode, type SectionDimensions } from "../lib/section-volume";
import { prepareTerrainFootprint, terrainGridHeight, type TerrainCut, type TerrainFootprint } from "../lib/terrain-footprint";
import { getSectionThickness, type ThicknessRange } from "../lib/section-thickness";
import { rockMapTypes, rockMapUrl, rockMaterialForLayer, rockMaterials, rockMaterialSource, rockTextureOffset, type RockMaterialId } from "../lib/rock-materials";
import { taishanRegionalSource } from "../lib/geology-sources";
import { adjustedDemSample, blenderDemMaxSide, demBrushTrend, demElevationRange, demExtentMeters, minimumDemReliefMeters,
  paintDemBrushSegment, processDemStroke, type DemAdjustment, type DemBrushExtent, type DemBrushSegment,
  type DemBrushPoint } from "../lib/dem-processing";
import { sampleMesh, surfaceGrids } from "../lib/surface-dem";
import { buildEsriImagery, drawSatelliteOnDemGrid, normalizedMercatorYForTexture, type ImageryTileProgress } from "../lib/esri-imagery";
import { hydroPalettes, waterColors, meanSeaSurface, type WaterStyle } from "../lib/atlas-water";
import { loadBuildingCoverage, type Settlement } from "../lib/hydro-data";
import { buildingsAtDensity, type BuildingDensity, type UrbanData } from "../lib/urban-data";
import { buildUrbanMeshes, initialUrban, packBuildingMesh, type UrbanStyle } from "../lib/urban-render";
import { composeAtlas, initialAtlas, applySatelliteColor, cartographicSatellite, originalSatellite, woodlandSettings, isAtlas, atlasCanvas, type AtlasSettings, type AtlasMode } from "../lib/atlas-surface";
import MountainRampPicker from "./MountainRampPicker";
import { usePanelPosition } from "./usePanelPosition";
import DemProcessingPanel, { type DemBrushSettings } from "./DemProcessingPanel";
import styles from "./MapSelector.module.css";

export interface TerrainLayer {
  name: string;
  color: string;
  textureFile?: string;
  lithology?: string | null;
  lithologyType?: string;
  rockBasis?: "name" | "surface" | "inferred" | "schematic";
  rockMaterial?: RockMaterialId | null;
  macrostratThickness?: ThicknessRange;
}

export interface SurfaceTextureOption {
  id: string;
  label: string;
  url: string;
  attribution?: string;
  provider?: "esri" | "mapbox";
}

export interface TerrainWaterFeature {
  kind?: "ocean" | "lake" | "river" | "stream";
  geometry: Geometry;
  source?: "osm";
}

export interface TerrainBlockData {
  elevations: number[][];
  footprint?: TerrainFootprint;
  footprintSource?: string;
  terrainCut?: TerrainCut;
  validDemSamples?: boolean[][];
  demAttribution?: string;
  bounds: {
    west: number;
    south: number;
    east: number;
    north: number;
  };
  minElevation: number;
  maxElevation: number;
  layers: TerrainLayer[];
  geologyEvidence?: "column" | "surface" | "regional" | "unavailable";
  geologyLocation?: { lat: number; lng: number; nearby?: boolean };
  surfaceLithology?: string;
  surfaceTextureUrl?: string;
  surfaceTextureLabel?: string;
  surfaceAttribution?: string;
  surfaceTextures?: SurfaceTextureOption[];
  esriTileProgress?: ImageryTileProgress;
  gridBaseTexture?: SurfaceTextureOption;
  waterFeatures?: TerrainWaterFeature[];
  waterSource?: string;
  urban?: UrbanData;
  settlements?: Settlement[];
}

interface TerrainBlock3DProps {
  data: TerrainBlockData;
  onReturnToMap?: () => void;
}

interface TerrainDimensions extends SectionDimensions {
  reliefHeight: number;
}

interface DemBrushStroke {
  pointer: number;
  terrain: THREE.Mesh<THREE.BufferGeometry>;
  surface: THREE.Mesh<THREE.BufferGeometry>;
  extent: DemBrushExtent;
  mode: DemAdjustment;
  strength: number;
  weights: Float32Array;
  segments: DemBrushSegment[];
  trend?: number[][];
  previewTrend?: number[][];
  lastPoint?: DemBrushPoint;
}

type BrushPointer = Pick<PointerEvent, "clientX" | "clientY">;

interface SurfaceTextureSettings {
  atlas: AtlasSettings;
  contrast: number;
  saturation: number;
  renderMode: SurfaceRenderMode;
  gridLineColor: string;
  gridFillColor: string;
  gridPatchColor: string;
  contourLineColor: string;
  contourLabelScale: number;
  contourBasemap: "hypso" | "map";
  waterColor: string;
  waterOpacity: number;
  facetSize: number;
  verticalExaggeration: number;
}


type ExportQuality = "normal" | "publication";
const imageFormats = {
  png: { label: "PNG", mime: "image/png" },
  jpg: { label: "JPG", mime: "image/jpeg" },
  webp: { label: "WebP", mime: "image/webp" },
} as const;
type ImageFormat = keyof typeof imageFormats;
const terrainEffects = [
  { mode: "ramp", label: "DEM 色带", requiresImage: false },
  { mode: "grid", label: "网格", requiresImage: true },
  { mode: "contour", label: "等高线", requiresImage: false },
  { mode: "hybrid", label: "网格混合", requiresImage: true },
] as const;
type SurfaceRenderMode = AtlasMode | (typeof terrainEffects)[number]["mode"];

const demPresets: readonly {
  id: string;
  label: string;
  settings: Partial<AtlasSettings> & Pick<AtlasSettings, "overlay">;
}[] = [
  {
    id: "woodland", label: "林地晕渲",
    settings: woodlandSettings,
  },
  {
    id: "bare-rock", label: "裸岩晕渲",
    settings: { ramp: "pamir", blend: "soft-light", overlay: .55, shade: .63, azimuth: 300, altitude: 34, soloShade: false },
  },
  {
    id: "dem", label: "纯 DEM 精绘",
    settings: { overlay: 0, shade: .59, landform: .62, contours: true, azimuth: 315, altitude: 40, soloShade: false },
  },
];

const maxPlanSize = 16;
const staticSite = process.env.NEXT_PUBLIC_GEOSTUDIO_STATIC === "1";


const defaultTerrainVerticalExaggeration = 2.2;
const maxTerrainReliefHeight = 14;
const minVisibleTerrainReliefHeight = maxPlanSize * 0.04;
const bottomPlateThickness = 0.18;

const normalExportWidth = 3600;
const publicationExportWidth = 6000;
const normalExportTextureMaxSize = 2048;
const normalExportTextureMinSize = 1024;
const exportTextureMaxSize = 4096;
const exportTextureMinSize = 1536;
const mapboxStaticImageMaxSize = 1280;
const defaultSatelliteTextureContrast = 1.2;
const defaultSatelliteTextureSaturation = 1.38;
const satelliteTextureBrightness = 1.04;
const defaultGridLineColor = "#7fbe73";
const defaultGridFillColor = "#f5fbef";
const defaultGridPatchColor = "#70b967";
const defaultContourLineColor = "#6e4a2a";
const defaultContourLabelScale = 1;
const defaultContourBasemap: "hypso" | "map" = "hypso";

// 等高线"真实地图"底图：Mapbox 静态图（基于 OSM 数据，CORS 安全）。
// 样式可在 .env.local 用 NEXT_PUBLIC_CONTOUR_MAP_STYLE 配置（形如 "用户名/clxxxx"）；
// 未配置时回退到下面的默认样式。需"只显示地理信息"时，在 Mapbox Studio 隐藏 label/road/admin 图层。
const contourMapStyle =
  process.env.NEXT_PUBLIC_CONTOUR_MAP_STYLE || "bag326/clux05hbo003101q18bsm2am7";
function buildOutdoorsBasemapUrl(bounds: TerrainBlockData["bounds"], token: string) {
  const { width, height } = getSurfaceTextureSize(bounds, mapboxStaticImageMaxSize);
  const bbox = `[${bounds.west},${bounds.south},${bounds.east},${bounds.north}]`;
  const params = new URLSearchParams({ access_token: token });
  return `https://api.mapbox.com/styles/v1/${contourMapStyle}/static/${bbox}/${width}x${height}@2x?${params.toString()}`;
}
const defaultWaterColor = "#60b96b";
const defaultWaterOpacity = 0.72;
const defaultFacetSize = 18;
const lightingPresets = [
  { label: "地形侧光", azimuth: 315, altitude: 32, energy: 2, ambient: 0.32, softness: 3 },
  { label: "制图柔光", azimuth: 315, altitude: 45, energy: 1.8, ambient: 0.45, softness: 6 },
  { label: "低角度光", azimuth: 255, altitude: 20, energy: 2.3, ambient: 0.24, softness: 2 },
];
type TerrainLighting = Omit<(typeof lightingPresets)[number], "label">;

const lightingFields = [
  { key: "azimuth", label: "主光方位", min: 0, max: 359, step: 1, unit: "°" },
  { key: "altitude", label: "主光高度", min: 5, max: 85, step: 1, unit: "°" },
  { key: "energy", label: "主光强度", min: 0, max: 6, step: 0.1, unit: "" },
  { key: "ambient", label: "环境补光", min: 0, max: 2, step: 0.01, unit: "" },
  { key: "softness", label: "阴影柔度（Blender）", min: 0.1, max: 20, step: 0.1, unit: "°" },
] as const;

const cameraPresets = [
  { label: "俯视", azimuth: 180, altitude: 90 },
  { label: "斜俯视", azimuth: 145, altitude: 55 },
  { label: "地块剖面", azimuth: 145, altitude: 30 },
];

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function directionFromAngles(azimuth: number, altitude: number) {
  const horizontal = THREE.MathUtils.degToRad(azimuth);
  const elevation = THREE.MathUtils.degToRad(altitude);
  return new THREE.Vector3(
    Math.sin(horizontal) * Math.cos(elevation),
    Math.sin(elevation),
    -Math.cos(horizontal) * Math.cos(elevation),
  );
}

function getTerrainDimensions(data: TerrainBlockData, verticalExaggeration: number, reference = data): TerrainDimensions {
  const { width: widthMeters, depth: depthMeters } = demExtentMeters(data.bounds);
  const scale = maxPlanSize / Math.max(widthMeters, depthMeters);
  const elevationRange = Math.max(reference.maxElevation - reference.minElevation, 0);
  const baseRelief = clamp(elevationRange * scale * defaultTerrainVerticalExaggeration,
    minVisibleTerrainReliefHeight, Math.min(maxTerrainReliefHeight, defaultTerrainVerticalExaggeration * 2.4));
  const elevationScale = elevationRange > 0
    ? (baseRelief / elevationRange) * (verticalExaggeration / defaultTerrainVerticalExaggeration)
    : 0;
  const sectionTopY = Math.min(0, (data.minElevation - reference.minElevation) * elevationScale);

  return {
    width: Math.max(0.001, widthMeters * scale),
    depth: Math.max(0.001, depthMeters * scale),
    elevationScale,
    baseElevation: reference.minElevation,
    reliefHeight: Math.max(0, (data.maxElevation - reference.minElevation) * elevationScale),
    sectionTopY,
  };
}

function normalizedElevation(dimensions: TerrainDimensions, elevation: number) {
  return (elevation - dimensions.baseElevation) * dimensions.elevationScale;
}

function terrainPointAtPointer(pointer: BrushPointer, rect: DOMRect, camera: THREE.PerspectiveCamera, mesh: THREE.Mesh): DemBrushPoint | undefined {
  const { clientX, clientY } = pointer;
  if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right ||
    clientY < rect.top || clientY > rect.bottom) return;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1,
    1 - (clientY - rect.top) / rect.height * 2), camera);
  const uv = ray.intersectObject(mesh, false)[0]?.uv;
  if (uv) return { u: clamp(uv.x, 0, 1), v: 1 - clamp(uv.y, 0, 1) };
}

function brushOutlinePath(
  point: DemBrushPoint, extent: DemBrushExtent, rect: DOMRect, camera: THREE.PerspectiveCamera,
  mesh: THREE.Mesh<THREE.BufferGeometry>, rows: number, cols: number,
) {
  const { width, depth, radius } = extent;
  const positions = mesh.geometry.attributes.position;
  const projected = new THREE.Vector3();
  const outline: string[] = [];
  const steps = 64;
  for (let i = 0; i < steps; i++) {
    const angle = i / steps * 2 * Math.PI;
    const u = clamp(point.u + Math.cos(angle) * radius / width, 0, 1);
    const v = clamp(point.v + Math.sin(angle) * radius / depth, 0, 1);
    const y = terrainGridHeight(rows, cols, [u, v], index => positions.getY(index));
    projected.set((u - .5) * width, y, (v - .5) * depth).project(camera);
    outline.push(`${((projected.x + 1) * rect.width / 2).toFixed(1)},${((1 - projected.y) * rect.height / 2).toFixed(1)}`);
  }
  return `M${outline.join(" L")} Z`;
}

function elevationRatio(data: TerrainBlockData, elevation: number) {
  const range = Math.max(data.maxElevation - data.minElevation, 1);
  return (elevation - data.minElevation) / range;
}

function fitPreviewAspect(camera: THREE.PerspectiveCamera, width: number, height: number) {
  camera.aspect = width / height;
  camera.zoom = 0.88 * Math.min(1, camera.aspect / (4 / 3));
  camera.updateProjectionMatrix();
}

function loadRockMap(loader: THREE.TextureLoader, rock: RockMaterialId, map: (typeof rockMapTypes)[number], onLoad: () => void, onError: () => void) {
  const texture = loader.load(rockMapUrl(rock, map), onLoad, undefined, onError);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  if (map === "BaseColor") texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

type RockPreview = {
  material: THREE.MeshStandardMaterial;
  color: string;
  maps: [THREE.Texture, THREE.Texture, THREE.Texture];
  // 同一岩性共用。任一贴图读取失败时为 false，剖面回到图层纯色。
  available: { current: boolean };
};

function createRockPreviewMaterial(color: string) {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.9,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  material.normalScale.setScalar(sectionMaterial.normalStrength);
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <map_fragment>", `#include <map_fragment>
        #ifdef USE_MAP
          float rockLight = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb *= 1.0 - ${sectionMaterial.highlightStrength} * smoothstep(0.18, 0.72, rockLight);
        #endif`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        #ifdef USE_ROUGHNESSMAP
          roughnessFactor = max(roughnessFactor, ${sectionMaterial.minimumRoughness});
        #endif`);
  };
  return material;
}

function applyRockPreview({ material, color, maps, available }: RockPreview, requested: boolean) {
  const enabled = requested && available.current;
  material.color.set(enabled ? "#ffffff" : color);
  [material.map, material.normalMap, material.roughnessMap] = enabled ? maps : [null, null, null];
  material.roughness = enabled ? 1 : .9;
  material.needsUpdate = true;
}

function configureSurfaceTexture(texture: THREE.Texture, maxAnisotropy: number) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.anisotropy = Math.min(maxAnisotropy, 8);
}

function getSurfaceTextureSize(bounds: TerrainBlockData["bounds"], maxSize: number) {
  const xSpan = Math.max(Math.abs(((bounds.east - bounds.west) * Math.PI) / 180), 0.000001);
  const ySpan = Math.max(
    Math.abs(normalizedMercatorYForTexture(bounds.south) - normalizedMercatorYForTexture(bounds.north)) * Math.PI * 2,
    0.000001,
  );
  const aspect = xSpan / ySpan;

  if (aspect >= 1) {
    return {
      width: maxSize,
      height: Math.round(clamp(maxSize / aspect, 256, maxSize)),
    };
  }

  return {
    width: Math.round(clamp(maxSize * aspect, 256, maxSize)),
    height: maxSize,
  };
}

function buildMapboxExportTextureUrl(option: SurfaceTextureOption, bounds: TerrainBlockData["bounds"], maxTextureSize: number) {
  const url = new URL(option.url);
  const styleMatch = url.pathname.match(/\/styles\/v1\/([^/]+\/[^/]+)\/static\//);
  const stylePath = styleMatch?.[1];
  const token = url.searchParams.get("access_token");
  if (!stylePath || !token) return option.url;

  const { width, height } = getSurfaceTextureSize(bounds, Math.min(Math.ceil(maxTextureSize / 2), mapboxStaticImageMaxSize));
  const bbox = `[${bounds.west},${bounds.south},${bounds.east},${bounds.north}]`;
  const params = new URLSearchParams({ access_token: token });

  return `https://api.mapbox.com/styles/v1/${stylePath}/static/${bbox}/${width}x${height}@2x?${params.toString()}`;
}

async function buildExportSurfaceTextureUrl(
  option: SurfaceTextureOption,
  bounds: TerrainBlockData["bounds"],
  exportWidth: number,
  exportHeight: number,
  textureMinSize: number,
  textureMaxSize: number,
  preview?: ImageryTileProgress,
) {
  const requestedMaxSize = clamp(
    Math.ceil(Math.max(exportWidth, exportHeight) * 0.75),
    textureMinSize,
    textureMaxSize,
  );

  if (option.provider === "esri" || option.id === "esri") {
    const imagery = await buildEsriImagery(bounds, getSurfaceTextureSize(bounds, requestedMaxSize), { maxZoom: 17 });
    if (!imagery?.url || (preview?.total && preview.loaded / preview.total > imagery.progress.loaded / imagery.progress.total)) {
      return option.url;
    }
    return imagery.url;
  }

  if (option.provider === "mapbox" || option.id === "mapbox") {
    return buildMapboxExportTextureUrl(option, bounds, requestedMaxSize);
  }

  return option.url;
}

function loadThreeTexture(url: string) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(url, resolve, undefined, reject);
  });
}

function encodeExportImage(canvas: HTMLCanvasElement, format: ImageFormat) {
  if (format === "jpg") {
    const context = canvas.getContext("2d")!;
    context.save();
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.restore();
  }
  const { mime, label } = imageFormats[format];
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.type === mime) resolve(blob);
      else reject(new Error(`当前浏览器无法导出 ${label}，请试用 PNG。`));
    }, mime, .95);
  });
}

async function formatBlenderImage(png: Blob, format: ImageFormat) {
  if (format === "png") return png;
  const bitmap = await createImageBitmap(png);
  try {
    const canvas = atlasCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return await encodeExportImage(canvas, format);
  } finally {
    bitmap.close();
  }
}

function composeExportCanvas(sourceCanvas: HTMLCanvasElement, data: TerrainBlockData, activeSurfaceTexture?: SurfaceTextureOption) {
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = sourceCanvas.width;
  outputCanvas.height = sourceCanvas.height;
  const context = outputCanvas.getContext("2d");
  if (!context) return sourceCanvas;

  context.drawImage(sourceCanvas, 0, 0);
  drawExportLegend(outputCanvas, data, activeSurfaceTexture);
  return outputCanvas;
}

function getExportLegendItems(data: TerrainBlockData, activeSurfaceTexture?: SurfaceTextureOption) {
  return [
    ...(activeSurfaceTexture ? [{
      color: "#69784a",
      label: `地表卫星贴图 · ${activeSurfaceTexture.label}`,
    }] : []),
    ...data.layers.map((layer) => ({
      color: layer.color,
      label: layer.name,
    })),
  ];
}

function drawRoundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + safeRadius, y);
  context.lineTo(x + width - safeRadius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  context.lineTo(x + width, y + height - safeRadius);
  context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  context.lineTo(x + safeRadius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  context.lineTo(x, y + safeRadius);
  context.quadraticCurveTo(x, y, x + safeRadius, y);
  context.closePath();
}

function drawExportLegend(canvas: HTMLCanvasElement, data: TerrainBlockData, activeSurfaceTexture?: SurfaceTextureOption) {
  const context = canvas.getContext("2d");
  if (!context) return;

  const items = getExportLegendItems(data, activeSurfaceTexture);
  if (!items.length) return;

  const scale = Math.max(canvas.width / 1600, 1);
  const paddingX = 18 * scale;
  const paddingY = 13 * scale;
  const gap = 15 * scale;
  const swatchSize = 18 * scale;
  const radius = 10 * scale;
  const margin = 30 * scale;
  const fontSize = 22 * scale;
  const borderWidth = Math.max(1, 1.2 * scale);

  context.save();
  context.font = `700 ${fontSize}px Arial, sans-serif`;
  const itemWidths = items.map((item) => swatchSize + 8 * scale + context.measureText(item.label).width);
  const contentWidth = itemWidths.reduce((sum, width) => sum + width, 0) + gap * Math.max(items.length - 1, 0);
  const boxWidth = contentWidth + paddingX * 2;
  const boxHeight = Math.max(swatchSize, fontSize) + paddingY * 2;
  const x = margin;
  const y = canvas.height - margin - boxHeight;

  context.fillStyle = "rgba(255, 255, 255, 0.86)";
  context.strokeStyle = "rgba(15, 23, 42, 0.16)";
  context.lineWidth = borderWidth;
  drawRoundedRect(context, x, y, boxWidth, boxHeight, radius);
  context.fill();
  context.stroke();

  let cursorX = x + paddingX;
  const centerY = y + boxHeight / 2;
  items.forEach((item, index) => {
    const swatchY = centerY - swatchSize / 2;
    context.fillStyle = item.color;
    drawRoundedRect(context, cursorX, swatchY, swatchSize, swatchSize, 3 * scale);
    context.fill();
    context.strokeStyle = "rgba(15, 23, 42, 0.22)";
    context.lineWidth = borderWidth;
    context.stroke();

    context.fillStyle = "#17202a";
    context.textBaseline = "middle";
    context.fillText(item.label, cursorX + swatchSize + 8 * scale, centerY + 0.5 * scale);
    cursorX += itemWidths[index] + gap;
  });

  context.restore();
}

function parseHexColor(hex: string) {
  const normalized = hex.replace("#", "");
  const value = normalized.length === 3
    ? normalized.split("").map((char) => char + char).join("")
    : normalized.padEnd(6, "0").slice(0, 6);

  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ] as const;
}

function mixChannel(a: number, b: number, amount: number) {
  return a + (b - a) * amount;
}

function getLuma(pixels: Uint8ClampedArray, index: number) {
  return pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722;
}

function blendPixel(pixels: Uint8ClampedArray, index: number, color: readonly number[], opacity: number) {
  pixels[index] = clamp(mixChannel(pixels[index], color[0], opacity), 0, 255);
  pixels[index + 1] = clamp(mixChannel(pixels[index + 1], color[1], opacity), 0, 255);
  pixels[index + 2] = clamp(mixChannel(pixels[index + 2], color[2], opacity), 0, 255);
}

function getElevationAtGrid(data: TerrainBlockData, row: number, col: number) {
  const rows = data.elevations.length;
  const cols = data.elevations[0]?.length ?? 0;
  const safeRow = clamp(Math.round(row), 0, rows - 1);
  const safeCol = clamp(Math.round(col), 0, cols - 1);
  return data.elevations[safeRow]?.[safeCol] ?? data.minElevation;
}

function getTerrainGridField(data: TerrainBlockData, xRatio: number, yRatio: number) {
  const rows = data.elevations.length;
  const cols = data.elevations[0]?.length ?? 0;
  if (rows < 2 || cols < 2) return { angle: 0, slope: 0 };

  const row = yRatio * (rows - 1);
  const col = xRatio * (cols - 1);
  const left = getElevationAtGrid(data, row, col - 1);
  const right = getElevationAtGrid(data, row, col + 1);
  const up = getElevationAtGrid(data, row - 1, col);
  const down = getElevationAtGrid(data, row + 1, col);
  const range = Math.max(data.maxElevation - data.minElevation, 1);
  const dx = (right - left) / range;
  const dy = (down - up) / range;
  const slope = clamp(Math.hypot(dx, dy) * 3.6, 0, 1);
  const angle = Math.atan2(dy, dx) + Math.PI / 2;

  return { angle, slope };
}

function getElevationRatioAt(data: TerrainBlockData, xRatio: number, yRatio: number) {
  const rows = data.elevations.length;
  const cols = data.elevations[0]?.length ?? 0;
  if (rows < 1 || cols < 1) return 0;

  const elevation = getElevationAtGrid(data, yRatio * (rows - 1), xRatio * (cols - 1));
  return clamp((elevation - data.minElevation) / Math.max(data.maxElevation - data.minElevation, 1), 0, 1);
}

function getWaterScore(red: number, green: number, blue: number, luma: number) {
  const cyanRiver = clamp((blue * 0.72 + green * 0.92 - red * 1.28 - 44) / 116, 0, 1);
  const brightMapWater = clamp((green + blue - red * 1.52 - 126) / 118, 0, 1);
  const blueWater = clamp((blue * 1.12 - red * 1.16 + green * 0.24 - 32) / 108, 0, 1);
  const darkWater = clamp((128 - luma) / 92, 0, 1) * clamp((blue + green - red * 1.68 - 18) / 116, 0, 1);
  return clamp(Math.max(cyanRiver, brightMapWater, blueWater, darkWater), 0, 1);
}

function isLngLatPosition(value: unknown): value is [number, number, ...number[]] {
  return Array.isArray(value) && typeof value[0] === "number" && typeof value[1] === "number";
}

function projectLngLatToTexture(
  position: [number, number, ...number[]],
  bounds: TerrainBlockData["bounds"],
  width: number,
  height: number,
) {
  const xRatio = (position[0] - bounds.west) / Math.max(bounds.east - bounds.west, 0.000001);
  const yRatio = (bounds.north - position[1]) / Math.max(bounds.north - bounds.south, 0.000001);

  return {
    x: xRatio * width,
    y: yRatio * height,
  };
}

function drawLineStringToTexture(
  context: CanvasRenderingContext2D,
  coordinates: unknown,
  data: TerrainBlockData,
  width: number,
  height: number,
) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return;

  coordinates.forEach((position, index) => {
    if (!isLngLatPosition(position)) return;
    const point = projectLngLatToTexture(position, data.bounds, width, height);
    if (index === 0) {
      context.moveTo(point.x, point.y);
    } else {
      context.lineTo(point.x, point.y);
    }
  });
}

function drawPolygonToTexture(
  context: CanvasRenderingContext2D,
  coordinates: unknown,
  data: TerrainBlockData,
  width: number,
  height: number,
) {
  if (!Array.isArray(coordinates)) return;

  coordinates.forEach((ring) => {
    if (!Array.isArray(ring) || ring.length < 3) return;
    ring.forEach((position, index) => {
      if (!isLngLatPosition(position)) return;
      const point = projectLngLatToTexture(position, data.bounds, width, height);
      if (index === 0) {
        context.moveTo(point.x, point.y);
      } else {
        context.lineTo(point.x, point.y);
      }
    });
    context.closePath();
  });
}

function drawWaterFeatures(
  context: CanvasRenderingContext2D,
  data: TerrainBlockData,
  width: number,
  height: number,
  color: string,
  opacity: number,
) {
  if (!data.waterFeatures?.length) return;

  context.save();
  context.globalAlpha = opacity;
  context.fillStyle = color;
  context.strokeStyle = color;
  context.lineWidth = clamp(Math.min(width, height) * 0.0038, 1.2, 6);
  context.lineCap = "round";
  context.lineJoin = "round";

  data.waterFeatures.forEach((feature) => {
    const { geometry } = feature;
    context.beginPath();

    if (geometry.type === "Polygon") {
      drawPolygonToTexture(context, geometry.coordinates, data, width, height);
      context.fill("evenodd");
      return;
    }

    if (geometry.type === "MultiPolygon") {
      geometry.coordinates.forEach((polygon) => drawPolygonToTexture(context, polygon, data, width, height));
      context.fill("evenodd");
      return;
    }

    if (geometry.type === "LineString") {
      drawLineStringToTexture(context, geometry.coordinates, data, width, height);
      context.stroke();
      return;
    }

    if (geometry.type === "MultiLineString") {
      geometry.coordinates.forEach((line) => drawLineStringToTexture(context, line, data, width, height));
      context.stroke();
    }
  });

  context.restore();
}

function drawDetectedWaterOverlay(
  context: CanvasRenderingContext2D,
  sourcePixels: Uint8ClampedArray,
  width: number,
  height: number,
  color: string,
  opacity: number,
  strength = 0.45,
) {
  const imageData = context.getImageData(0, 0, width, height);
  const pixels = imageData.data;
  const waterColor = parseHexColor(color);

  for (let index = 0; index < pixels.length; index += 4) {
    const red = sourcePixels[index];
    const green = sourcePixels[index + 1];
    const blue = sourcePixels[index + 2];
    const luma = getLuma(sourcePixels, index);
    const waterScore = getWaterScore(red, green, blue, luma);
    if (waterScore <= 0.2) continue;

    const waterOpacity = clamp((waterScore - 0.2) / 0.8, 0, 1) * opacity * strength;
    blendPixel(pixels, index, waterColor, waterOpacity);
  }

  context.putImageData(imageData, 0, 0);
}

function drawTerrainFacets(
  context: CanvasRenderingContext2D,
  data: TerrainBlockData,
  width: number,
  height: number,
  settings: SurfaceTextureSettings,
) {
  const lineColor = settings.gridLineColor;
  const fillColor = settings.gridFillColor;
  const patchColor = settings.gridPatchColor;
  const exaggerationRatio = clamp(settings.verticalExaggeration / defaultTerrainVerticalExaggeration, 0.45, 2.2);
  const step = clamp(settings.facetSize * (1.08 - exaggerationRatio * 0.08), 8, 42);
  const cols = Math.ceil(width / step) + 2;
  const rows = Math.ceil(height / step) + 2;
  const originX = -step;
  const originY = -step;
  const fillOpacity = settings.renderMode === "grid" ? 0.34 : 0.08;
  const patchOpacityBase = settings.renderMode === "grid" ? 0.24 : 0.1;
  const strokeOpacityBase = settings.renderMode === "grid" ? 0.62 : 0.36;

  const pointAt = (row: number, col: number) => {
    const baseX = originX + col * step;
    const baseY = originY + row * step;
    const xRatio = clamp(baseX / Math.max(width, 1), 0, 1);
    const yRatio = clamp(baseY / Math.max(height, 1), 0, 1);
    const terrainField = getTerrainGridField(data, xRatio, yRatio);
    const elevationRatio = getElevationRatioAt(data, xRatio, yRatio);
    const contourAngle = terrainField.angle;
    const slopeAngle = contourAngle - Math.PI / 2;
    const band = Math.sin(elevationRatio * Math.PI * (7.5 + exaggerationRatio * 3.2) + col * 0.18);
    const terrace = Math.sin((baseX * Math.cos(contourAngle) + baseY * Math.sin(contourAngle)) / Math.max(step * 2.15, 1));
    const terrainCompression = terrainField.slope * step * (0.45 + exaggerationRatio * 0.48);
    const contourShift = (band * 0.42 + terrace * 0.3) * terrainCompression;
    const slopeShift = Math.sin(elevationRatio * Math.PI * 5.5 + row * 0.22) * terrainField.slope * step * 0.32 * exaggerationRatio;
    const microJitter = (
      Math.sin(row * 12.9898 + col * 78.233) +
      Math.cos(row * 37.719 + col * 19.17)
    ) * step * 0.025 * (1 + terrainField.slope);

    return {
      x:
        baseX +
        Math.cos(contourAngle) * contourShift +
        Math.cos(slopeAngle) * slopeShift +
        microJitter,
      y:
        baseY +
        Math.sin(contourAngle) * contourShift +
        Math.sin(slopeAngle) * slopeShift +
        microJitter * 0.45,
    };
  };

  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";

  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const p00 = pointAt(row, col);
      const p10 = pointAt(row, col + 1);
      const p11 = pointAt(row + 1, col + 1);
      const p01 = pointAt(row + 1, col);
      const centerXRatio = clamp((p00.x + p10.x + p11.x + p01.x) / 4 / Math.max(width, 1), 0, 1);
      const centerYRatio = clamp((p00.y + p10.y + p11.y + p01.y) / 4 / Math.max(height, 1), 0, 1);
      const terrainField = getTerrainGridField(data, centerXRatio, centerYRatio);
      const elevationRatio = getElevationRatioAt(data, centerXRatio, centerYRatio);
      const bandStrength = Math.abs(Math.sin(elevationRatio * Math.PI * (8 + exaggerationRatio * 3)));
      const patchOpacity = patchOpacityBase * (0.22 + elevationRatio * 0.24 + terrainField.slope * 0.72 + bandStrength * 0.28) * exaggerationRatio;
      const strokeOpacity = clamp(strokeOpacityBase * (0.58 + terrainField.slope * 1.05 + bandStrength * 0.32) * exaggerationRatio, 0.16, 0.9);

      context.beginPath();
      context.moveTo(p00.x, p00.y);
      context.lineTo(p10.x, p10.y);
      context.lineTo(p11.x, p11.y);
      context.lineTo(p01.x, p01.y);
      context.closePath();

      if (fillOpacity > 0) {
        context.globalAlpha = fillOpacity;
        context.fillStyle = fillColor;
        context.fill();
      }

      context.globalAlpha = clamp(patchOpacity, 0, 0.42);
      context.fillStyle = patchColor;
      context.fill();

      context.globalAlpha = strokeOpacity;
      context.strokeStyle = lineColor;
      context.lineWidth = clamp(0.55 + (terrainField.slope * 0.92 + bandStrength * 0.24) * exaggerationRatio, 0.55, 1.9);
      context.stroke();
    }
  }

  context.restore();
}

// 把原始 DEM 双线性上采样并做几次轻度盒滤波，得到更密、更平滑的高程场，
// 这样 marching squares 提取出的等高线密度更高、线条更圆滑。
function buildSmoothElevationField(
  elev: number[][],
  rows: number,
  cols: number,
  fill: number,
) {
  const sample = (r: number, c: number) => {
    const rowArr = elev[r];
    return rowArr && rowArr[c] != null ? rowArr[c] : fill;
  };
  // 上采样倍率：小地块多放大、大地块少放大，最终边长控制在 ~140–260 之间
  const factor = clamp(Math.round(190 / Math.max(rows, cols)), 2, 6);
  const w = (cols - 1) * factor + 1;
  const h = (rows - 1) * factor + 1;
  let field = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = y / factor;
    const r0 = Math.floor(gy);
    const r1 = Math.min(r0 + 1, rows - 1);
    const fy = gy - r0;
    for (let x = 0; x < w; x++) {
      const gx = x / factor;
      const c0 = Math.floor(gx);
      const c1 = Math.min(c0 + 1, cols - 1);
      const fx = gx - c0;
      const v00 = sample(r0, c0);
      const v01 = sample(r0, c1);
      const v10 = sample(r1, c0);
      const v11 = sample(r1, c1);
      field[y * w + x] =
        v00 * (1 - fx) * (1 - fy) +
        v01 * fx * (1 - fy) +
        v10 * (1 - fx) * fy +
        v11 * fx * fy;
    }
  }
  // 3x3 盒滤波 2 趟，平滑掉锯齿
  const blur = (src: Float32Array) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = y + dy;
            const nx = x + dx;
            if (ny < 0 || ny >= h || nx < 0 || nx >= w) continue;
            sum += src[ny * w + nx];
            n++;
          }
        }
        out[y * w + x] = sum / n;
      }
    }
    return out;
  };
  field = blur(blur(field));
  return { values: Array.from(field), w, h, factor };
}

// 选一个"整数好看"的等高距，并随地块高差自动决定线条数量（高差越大线越多）。
function chooseContourStep(span: number, targetLines: number) {
  const rough = span / Math.max(targetLines, 1);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-6))));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough);
  return step ?? 10 * mag;
}

function strokeSmoothRing(
  context: CanvasRenderingContext2D,
  ring: number[][],
  sx: number,
  sy: number,
) {
  const n = ring.length;
  if (n < 2) return;
  context.moveTo(ring[0][0] * sx, ring[0][1] * sy);
  if (n < 3) {
    context.lineTo(ring[1][0] * sx, ring[1][1] * sy);
    return;
  }
  // 经过各顶点的中点画二次贝塞尔，进一步圆滑折线
  for (let i = 1; i < n - 1; i++) {
    const cx = ring[i][0] * sx;
    const cy = ring[i][1] * sy;
    const mx = ((ring[i][0] + ring[i + 1][0]) / 2) * sx;
    const my = ((ring[i][1] + ring[i + 1][1]) / 2) * sy;
    context.quadraticCurveTo(cx, cy, mx, my);
  }
  context.lineTo(ring[n - 1][0] * sx, ring[n - 1][1] * sy);
}

// 高程设色（仿 Mapbox outdoors）：低地绿 → 黄绿 → 黄褐 → 棕。
function hypsometricColor(ratio: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [156, 191, 134]],
    [0.3, [196, 207, 148]],
    [0.55, [216, 194, 148]],
    [0.78, [194, 154, 107]],
    [1.0, [181, 137, 95]],
  ];
  let lo = stops[0];
  let hi = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (ratio >= stops[i][0] && ratio <= stops[i + 1][0]) {
      lo = stops[i];
      hi = stops[i + 1];
      break;
    }
  }
  const t = (ratio - lo[0]) / Math.max(hi[0] - lo[0], 1e-6);
  return [
    lo[1][0] + (hi[1][0] - lo[1][0]) * t,
    lo[1][1] + (hi[1][1] - lo[1][1]) * t,
    lo[1][2] + (hi[1][2] - lo[1][2]) * t,
  ];
}

// 等高线模式的地形底图：高程设色 + 山体阴影（取代纯白底），观感接近上方 Mapbox 地图。
// 关键：先在 DEM 原始分辨率上着色，再用 canvas 双线性平滑放大到贴图尺寸，
// 避免直接逐像素采样粗 DEM 产生的"马赛克"块状。
function drawHypsometricBasemap(
  context: CanvasRenderingContext2D,
  data: TerrainBlockData,
  width: number,
  height: number,
  settings: SurfaceTextureSettings,
) {
  const rows = data.elevations.length;
  const cols = data.elevations[0]?.length ?? 0;
  if (rows < 2 || cols < 2) {
    context.fillStyle = "#cfd8c2";
    context.fillRect(0, 0, width, height);
    return;
  }
  const small = document.createElement("canvas");
  small.width = cols;
  small.height = rows;
  const sctx = small.getContext("2d");
  if (!sctx) {
    context.fillStyle = "#cfd8c2";
    context.fillRect(0, 0, width, height);
    return;
  }
  const img = sctx.createImageData(cols, rows);
  const px = img.data;
  const range = Math.max(data.maxElevation - data.minElevation, 1);
  const lx = -0.707; // 光照来自左上
  const ly = -0.707;
  const elev = data.elevations;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const z = elev[r]?.[c] ?? data.minElevation;
      const ratio = clamp((z - data.minElevation) / range, 0, 1);
      let [cr, cg, cb] = hypsometricColor(ratio);
      // 山体阴影：用相邻格高差求坡度与坡向
      const zL = elev[r]?.[c - 1] ?? z;
      const zR = elev[r]?.[c + 1] ?? z;
      const zU = elev[r - 1]?.[c] ?? z;
      const zD = elev[r + 1]?.[c] ?? z;
      const dzdx = zR - zL;
      const dzdy = zD - zU;
      const slope = clamp((Math.hypot(dzdx, dzdy) / range) * 3.5, 0, 1);
      const ga = Math.atan2(dzdy, dzdx);
      const shade = clamp(1 + 0.7 * slope * (Math.cos(ga) * lx + Math.sin(ga) * ly), 0.5, 1.45);
      cr *= shade;
      cg *= shade;
      cb *= shade;
      // 沿用饱和度/对比度滑块
      const luma = cr * 0.2126 + cg * 0.7152 + cb * 0.0722;
      cr = luma + (cr - luma) * settings.saturation;
      cg = luma + (cg - luma) * settings.saturation;
      cb = luma + (cb - luma) * settings.saturation;
      cr = (cr - 128) * settings.contrast + 128;
      cg = (cg - 128) * settings.contrast + 128;
      cb = (cb - 128) * settings.contrast + 128;
      const i = (r * cols + c) * 4;
      px[i] = clamp(cr, 0, 255);
      px[i + 1] = clamp(cg, 0, 255);
      px[i + 2] = clamp(cb, 0, 255);
      px[i + 3] = 255;
    }
  }
  sctx.putImageData(img, 0, 0);
  // 双线性平滑放大，消除块状
  context.save();
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(small, 0, 0, cols, rows, 0, 0, width, height);
  context.restore();
}

// 沿计曲线放置高程标注：文字顺着等高线方向旋转，底下铺一小块底色形成"断白"，
// 与地形图规范一致（计曲线标高程，标注处线条断开）。
function labelContourRing(
  context: CanvasRenderingContext2D,
  ringPx: number[][],
  value: number,
  fontPx: number,
  lineColor: string,
  bgColor: string,
  placed: number[][],
  minDist: number,
  spacing: number,
) {
  const n = ringPx.length;
  if (n < 2) return;
  const cum = [0];
  let total = 0;
  for (let i = 1; i < n; i++) {
    total += Math.hypot(ringPx[i][0] - ringPx[i - 1][0], ringPx[i][1] - ringPx[i - 1][1]);
    cum.push(total);
  }
  if (total < spacing * 0.6) return; // 线太短，不标注
  const count = Math.max(1, Math.round(total / spacing));
  const text = `${Math.round(value)}`;
  for (let k = 0; k < count; k++) {
    const target = (total * (k + 0.5)) / count;
    let i = 1;
    while (i < n && cum[i] < target) i++;
    if (i >= n) i = n - 1;
    const t = (target - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-6);
    const x = ringPx[i - 1][0] + (ringPx[i][0] - ringPx[i - 1][0]) * t;
    const y = ringPx[i - 1][1] + (ringPx[i][1] - ringPx[i - 1][1]) * t;
    if (placed.some((p) => Math.hypot(p[0] - x, p[1] - y) < minDist)) continue;
    let ang = Math.atan2(ringPx[i][1] - ringPx[i - 1][1], ringPx[i][0] - ringPx[i - 1][0]);
    if (ang > Math.PI / 2) ang -= Math.PI;
    if (ang < -Math.PI / 2) ang += Math.PI;
    context.save();
    context.translate(x, y);
    context.rotate(ang);
    context.globalAlpha = 1;
    context.font = `600 ${fontPx}px 'Inter', 'PingFang SC', sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    // 背景透明：不画白色底板，改用细微描边保证在地形底图上可读
    context.lineJoin = "round";
    context.lineWidth = Math.max(2, fontPx * 0.16);
    context.strokeStyle = bgColor;
    context.strokeText(text, 0, 0);
    context.fillStyle = lineColor;
    context.fillText(text, 0, 0);
    context.restore();
    placed.push([x, y]);
  }
}

function drawContourLines(
  context: CanvasRenderingContext2D,
  data: TerrainBlockData,
  width: number,
  height: number,
  settings: SurfaceTextureSettings,
) {
  const elev = data.elevations;
  if (!elev || elev.length < 2 || !elev[0] || elev[0].length < 2) return;
  const rows = elev.length;
  const cols = elev[0].length;
  const minE = data.minElevation;
  const maxE = data.maxElevation;
  const span = maxE - minE;
  if (!(span > 0)) return;

  // 上采样 + 平滑，得到更密更圆滑的高程场
  const grid = buildSmoothElevationField(elev, rows, cols, minE);

  // 自动密度：随高差选取整数等高距（目标 ~30 条首曲线）
  const step = chooseContourStep(span, 30);
  const thresholds: number[] = [];
  for (let t = Math.ceil(minE / step) * step; t < maxE; t += step) {
    thresholds.push(t);
  }
  if (thresholds.length === 0) return;

  let lines: Array<{ value: number; coordinates: number[][][][] }>;
  try {
    lines = contours().size([grid.w, grid.h]).smooth(true).thresholds(thresholds)(
      grid.values,
    ) as unknown as Array<{ value: number; coordinates: number[][][][] }>;
  } catch {
    return;
  }

  const sx = width / grid.w;
  const sy = height / grid.h;

  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";
  context.strokeStyle = settings.contourLineColor;

  for (const line of lines) {
    // 每 5 条画一根加粗"计曲线"，其余为普通"首曲线"
    const isIndex = Math.round(line.value / step) % 5 === 0;
    context.lineWidth = isIndex ? 1.8 : 0.85;
    context.globalAlpha = isIndex ? 0.96 : 0.62;
    context.beginPath();
    for (const polygon of line.coordinates) {
      for (const ring of polygon) {
        strokeSmoothRing(context, ring, sx, sy);
      }
    }
    context.stroke();
  }

  // 第二趟：在计曲线上标注海拔高程（每 5 条），字号受滑块控制
  const fontPx = clamp(Math.min(width, height) / 42, 11, 26) * settings.contourLabelScale;
  const spacing = Math.max(width, height) * 0.55;
  const minDist = fontPx * 5;
  const placed: number[][] = [];
  for (const line of lines) {
    if (Math.round(line.value / step) % 5 !== 0) continue;
    for (const polygon of line.coordinates) {
      for (const ring of polygon) {
        const ringPx = ring.map((p) => [p[0] * sx, p[1] * sy]);
        labelContourRing(
          context,
          ringPx,
          line.value,
          fontPx,
          settings.contourLineColor,
          "rgba(255,255,255,0.75)",
          placed,
          minDist,
          spacing,
        );
      }
    }
  }

  context.restore();
}

function atlasPlates(data: TerrainBlockData, settings: AtlasSettings, mode: AtlasMode,
  source: THREE.Texture | null, maxSize: number, rendered=true, urbanData = data.urban) {
  const extent = demExtentMeters(data.bounds);
  const ratio = maxSize / Math.max(extent.width, extent.depth);
  const width = Math.max(1, Math.round(extent.width * ratio));
  const height = Math.max(1, Math.round(extent.depth * ratio));
  const image = source?.image as HTMLImageElement | undefined;
  let projected: HTMLCanvasElement | null = null;
  if (image && (mode !== "ramp" || settings.overlay > 0)) {
    projected = atlasCanvas(width, height);
    drawSatelliteOnDemGrid(projected.getContext("2d")!, image, data.bounds, image.width, image.height);
  }
  return composeAtlas(data, settings, mode, projected, width, height, rendered, urbanData);
}

function drawContourSurface(
  context: CanvasRenderingContext2D,
  data: TerrainBlockData,
  width: number,
  height: number,
  settings: SurfaceTextureSettings,
  mapImage?: HTMLImageElement | null,
  satellitePixels?: Uint8ClampedArray,
) {
  if (settings.contourBasemap === "map" && mapImage) {
    context.save();
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    drawSatelliteOnDemGrid(context, mapImage, data.bounds, mapImage.naturalWidth, mapImage.naturalHeight);
    context.fillStyle = "rgba(255,255,255,0.16)";
    context.fillRect(0, 0, width, height);
    context.restore();
  } else {
    drawHypsometricBasemap(context, data, width, height, settings);
  }
  drawContourLines(context, data, width, height, settings);
  if (satellitePixels) {
    drawDetectedWaterOverlay(context, satellitePixels, width, height, settings.waterColor, settings.waterOpacity, 0.95);
  }
  drawWaterFeatures(context, data, width, height, settings.waterColor, settings.waterOpacity);
}

function renderSurfaceTexture(
  sourceTexture: THREE.Texture,
  maxAnisotropy: number,
  settings: SurfaceTextureSettings,
  data: TerrainBlockData,
  contourBaseImage?: HTMLImageElement | null,
) {
  if (isAtlas(settings.renderMode)) {
    const image = sourceTexture.image as HTMLImageElement;
    const size = Math.min(3072, Math.max(768, image.width, image.height));
    const plate = atlasPlates(data, settings.atlas, settings.renderMode, sourceTexture, size);
    const texture = new THREE.CanvasTexture(plate.composite);
    configureSurfaceTexture(texture, maxAnisotropy);
    return texture;
  }
  const image = sourceTexture.image as CanvasImageSource & {
    width?: number;
    height?: number;
    naturalWidth?: number;
    naturalHeight?: number;
  };
  const width = image.naturalWidth ?? image.width ?? 0;
  const height = image.naturalHeight ?? image.height ?? 0;
  if (!width || !height) return sourceTexture;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return sourceTexture;

  try {
    drawSatelliteOnDemGrid(context, image, data.bounds, width, height);
    const sourcePixels = context.getImageData(0, 0, width, height).data;
    if (settings.renderMode === "hybrid" || (settings.renderMode === "grid" && !data.gridBaseTexture)) {
      applySatelliteColor(canvas, settings.atlas);
    }
    const imageData = context.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    const fillColor = parseHexColor(settings.gridFillColor);
    const patchColor = parseHexColor(settings.gridPatchColor);

    for (let index = 0; index < pixels.length; index += 4) {
      let red = pixels[index] * satelliteTextureBrightness;
      let green = pixels[index + 1] * satelliteTextureBrightness;
      let blue = pixels[index + 2] * satelliteTextureBrightness;
      const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;

      red = luma + (red - luma) * settings.saturation;
      green = luma + (green - luma) * settings.saturation;
      blue = luma + (blue - luma) * settings.saturation;

      pixels[index] = clamp((red - 128) * settings.contrast + 128, 0, 255);
      pixels[index + 1] = clamp((green - 128) * settings.contrast + 128, 0, 255);
      pixels[index + 2] = clamp((blue - 128) * settings.contrast + 128, 0, 255);
    }

    if (settings.renderMode === "grid" || settings.renderMode === "hybrid") {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const index = (y * width + x) * 4;
          const red = sourcePixels[index];
          const green = sourcePixels[index + 1];
          const blue = sourcePixels[index + 2];
          const luma = getLuma(sourcePixels, index);
          const xRatio = x / Math.max(width - 1, 1);
          const yRatio = y / Math.max(height - 1, 1);
          const terrainField = getTerrainGridField(data, xRatio, yRatio);
          const elevationRatio = getElevationRatioAt(data, xRatio, yRatio);
          const greenScore = clamp((green - red * 0.42 - blue * 0.28 + 34) / 118, 0, 1);
          const waterScore = getWaterScore(red, green, blue, luma);
          const patchAmount = clamp(
            greenScore * 0.28 + elevationRatio * 0.22 + terrainField.slope * 0.34 - waterScore * 0.45,
            0,
            0.72,
          );

          if (settings.renderMode === "grid") {
            blendPixel(pixels, index, fillColor, 0.68);
            blendPixel(pixels, index, patchColor, patchAmount * 0.32);
          } else if (settings.renderMode === "hybrid") {
            blendPixel(pixels, index, patchColor, patchAmount * 0.16);
          }
          // contour 模式不做底色混合，保持卫星影像清晰，只叠等高线
        }
      }
    }

    context.putImageData(imageData, 0, 0);
    if (settings.renderMode === "contour") {
      drawContourSurface(context, data, width, height, settings, contourBaseImage, sourcePixels);
    } else {
      drawTerrainFacets(context, data, width, height, settings);
      // 网格模式底图被网格填充色盖住、没有卫星蓝打底，水体用更高强度填充；混合模式仍叠在卫星上，保持轻。
      drawDetectedWaterOverlay(
        context,
        sourcePixels,
        width,
        height,
        settings.waterColor,
        settings.waterOpacity,
        settings.renderMode === "grid" ? 0.95 : 0.45,
      );
      drawWaterFeatures(context, data, width, height, settings.waterColor, settings.waterOpacity);
    }
    const enhancedTexture = new THREE.CanvasTexture(canvas);
    configureSurfaceTexture(enhancedTexture, maxAnisotropy);
    return enhancedTexture;
  } catch {
    return sourceTexture;
  }
}



function buildTerrainGeometry(data: TerrainBlockData, dimensions: TerrainDimensions) {
  const rows = data.elevations.length;
  const cols = data.elevations[0]?.length ?? 0;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const low = new THREE.Color("#526a35");
  const mid = new THREE.Color("#8fb752");
  const high = new THREE.Color("#3d4650");

  const addVertex = (u: number, v: number, elevation: number) => {
    positions.push((u - .5) * dimensions.width, normalizedElevation(dimensions, elevation), (v - .5) * dimensions.depth);
    const t = elevationRatio(data, elevation);
    const color = t < .58 ? low.clone().lerp(mid, t / .58) : mid.clone().lerp(high, (t - .58) / .42);
    colors.push(color.r, color.g, color.b);
    uvs.push(u, 1 - v);
  };
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    addVertex(col / (cols - 1), row / (rows - 1), data.elevations[row][col]);
  }
  if (data.terrainCut) {
    const height = (index: number) => data.elevations[Math.floor(index / cols)][index % cols];
    for (const point of data.terrainCut.extra) addVertex(...point, terrainGridHeight(rows, cols, point, height));
  } else {
    for (let row = 0; row < rows - 1; row++) for (let col = 0; col < cols - 1; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      indices.push(a, c, b, b, c, c + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(data.terrainCut?.indices ?? indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildLayerSideGeometry(sides: ReturnType<typeof sampleSectionSides>, layerIndex: number, dimensions: TerrainDimensions,
  [offsetU, offsetV]: [number, number], closedRings: boolean) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rectangularPerimeter = 2 * (dimensions.width + dimensions.depth);
  let distance = 0;

  sides.forEach((points, side) => {
    const base = positions.length / 3;
    const along = [0];
    for (let i = 1; i < points.length; i++) {
      along.push(along[i - 1] + Math.hypot((points[i].u - points[i - 1].u) * dimensions.width,
        (points[i].v - points[i - 1].v) * dimensions.depth));
    }
    const extent = closedRings ? along[along.length - 1] : side % 2 === 0 ? dimensions.width : dimensions.depth;
    const perimeter = closedRings ? extent : rectangularPerimeter;
    const repeats = Math.max(1, Math.round(perimeter / sectionMaterial.tileSize));
    points.forEach(({ u, v, heights }, index) => {
      const x = (u - .5) * dimensions.width;
      const z = (v - .5) * dimensions.depth;
      const topY = heights[layerIndex];
      const bottomY = heights[layerIndex + 1];
      const textureU = ((closedRings ? along[index] : distance + index / (points.length - 1) * extent) / perimeter) * repeats + offsetU;
      positions.push(x, topY, z, x, bottomY, z);
      uvs.push(textureU, topY / sectionMaterial.tileSize + offsetV, textureU, bottomY / sectionMaterial.tileSize + offsetV);
    });
    distance += extent;
    for (let i = 0; i < points.length - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (points[i].heights[layerIndex] > points[i].heights[layerIndex + 1]) indices.push(a, b, c);
      if (points[i + 1].heights[layerIndex] > points[i + 1].heights[layerIndex + 1]) indices.push(c, b, d);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildFootprintBottom(terrain: THREE.BufferGeometry, cut: TerrainCut, bottom: number) {
  const positions = (terrain.attributes.position as THREE.BufferAttribute).clone();
  for (let i = 0; i < positions.count; i++) positions.setY(i, bottom);
  const faces = new Uint32Array(cut.indices.length);
  for (let i = 0; i < faces.length; i += 3) {
    faces[i] = cut.indices[i];
    faces[i + 1] = cut.indices[i + 2];
    faces[i + 2] = cut.indices[i + 1];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", positions);
  geometry.setIndex(new THREE.BufferAttribute(faces, 1));
  geometry.computeVertexNormals();
  return geometry;
}



function formatLayerThickness(range: ThicknessRange | undefined, value: number | undefined) {
  if (value === undefined) return " · 厚度缺测";
  if (range?.min !== undefined && range.max !== undefined && range.min !== range.max) {
    return ` · ${range.min}–${range.max} m`;
  }
  return ` · ${value} m`;
}

export default function TerrainBlock3D({ data: originalData, onReturnToMap }: TerrainBlock3DProps) {
  const [edits, setEdits] = useState<{ source: TerrainBlockData; history: TerrainBlockData[] }>();
  const history = edits?.source === originalData ? edits.history : undefined;
  const data = history?.at(-1) ?? originalData;
  const footprintMask = useMemo(() => data.footprint ? prepareTerrainFootprint(data.footprint) : undefined, [data.footprint]);

  const [viewAngles, setViewAngles] = useState({ azimuth: 145, altitude: 30 });
  const sectionThickness = getSectionThickness(data.layers);
  const geologyQuery = new URLSearchParams({
    lat: (data.geologyLocation?.lat ?? (data.bounds.south + data.bounds.north) / 2).toFixed(6),
    lng: (data.geologyLocation?.lng ?? (data.bounds.west + data.bounds.east) / 2).toFixed(6),
  });
  const columnUrl = `https://macrostrat.org/api/v2/units?${geologyQuery}&response=long`;
  const surfaceGeologyUrl = `https://macrostrat.org/api/v2/geologic_units/map?${geologyQuery}`;
  const mountRef = useRef<HTMLDivElement>(null);
  const needsDraw = useRef(true);
  const brushNormalsDirty = useRef(false);
  const terrainMeshRef = useRef<THREE.Mesh<THREE.BufferGeometry> | null>(null);
  const brushStrokeRef = useRef<DemBrushStroke | null>(null);
  const brushOutlineRef = useRef<SVGPathElement>(null);
  const brushPointerRef = useRef<BrushPointer | null>(null);
  const brushExtentRef = useRef<DemBrushExtent | null>(null);
  const brushOutlineDirty = useRef(false);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const surfaceMaterialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const enhancedSurfaceTextureRef = useRef<THREE.Texture | null>(null);
  const maxAnisotropyRef = useRef(1);
  const viewStateRef = useRef<{
    data: TerrainBlockData;
    position: THREE.Vector3;
    target: THREE.Vector3;
  } | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const ambientLightRef = useRef<THREE.HemisphereLight | null>(null);
  const lightingRef = useRef<TerrainLighting>(lightingPresets[0]);
  const [lighting, setLighting] = useState<TerrainLighting>(lightingPresets[0]);
  const [atlas, setAtlas] = useState<AtlasSettings>(() => originalData.surfaceTextureUrl || originalData.surfaceTextures?.length ? initialAtlas : { ...initialAtlas, overlay: 0 });
  const [urban, setUrban] = useState<UrbanStyle>(initialUrban);
  const [automaticBuildings, setAutomaticBuildings] = useState<{
    source: TerrainBlockData;
    coverage?: Awaited<ReturnType<typeof loadBuildingCoverage>>;
  }>();
  const canReadBuildings = Boolean(originalData.urban || originalData.waterSource);
  const needsAutomaticBuildings = canReadBuildings && !originalData.urban?.buildings.length;
  const auto = automaticBuildings?.source === originalData ? automaticBuildings : undefined;
  const buildingLoading = needsAutomaticBuildings && !auto;
  const coveredBuildings = auto?.coverage?.buildings;
  const urbanData = useMemo(() => coveredBuildings
    ? { roads: data.urban?.roads ?? [], buildings: coveredBuildings }
    : data.urban, [data.urban, coveredBuildings]);
  const visibleUrban = useMemo(() => urbanData && {
    roads: urbanData.roads,
    buildings: urban.buildings ? buildingsAtDensity(urbanData.buildings, urban.buildingDensity) : [],
  }, [urbanData, urban.buildings, urban.buildingDensity]);
  useEffect(() => {
    if (!needsAutomaticBuildings) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(38_000)]);
    const load = () => loadBuildingCoverage(originalData.bounds, originalData.settlements ?? [], signal);
    void load().catch(error => {
      if (signal.aborted) throw error;
      return load();
    }).then(coverage => {
      if (!controller.signal.aborted) setAutomaticBuildings({ source: originalData, coverage });
    }, () => {
      if (!controller.signal.aborted) setAutomaticBuildings({ source: originalData });
    });
    return () => controller.abort();
  }, [originalData, needsAutomaticBuildings]);
  const rasterStatus = surfaceGrids.has(data) ? data.demAttribution?.split(" · ")[0] :
    data.demAttribution?.includes("预览瓦片") ? "原始瓦片不可用，已回退至地图当前网格" : "";
  const displayGrid = surfaceGrids.get(data) ?? data;
  const originalGrid = surfaceGrids.get(originalData) ?? originalData;
  const originalRelief = originalGrid.maxElevation - originalGrid.minElevation;
  const hasBrushData = originalRelief >= minimumDemReliefMeters &&
    (!displayGrid.validDemSamples || displayGrid.validDemSamples.some(row => row.some(Boolean)));
  const [brush, setBrush] = useState<DemBrushSettings>({ mode: null, strength: 35, size: 12 });
  const [brushMessage, setBrushMessage] = useState("");
  const spacing = demExtentMeters(data.bounds);
  const demLongEdge = Math.max(displayGrid.elevations.length,displayGrid.elevations[0].length);
  const gridLabel = `${displayGrid.elevations[0].length} × ${displayGrid.elevations.length} · 约 ${Math.round(spacing.width/(displayGrid.elevations[0].length-1))} × ${Math.round(spacing.depth/(displayGrid.elevations.length-1))} 米/格`;
  const contourMapImageRef = useRef<HTMLImageElement | null>(null);
  const contourMapKeyRef = useRef<string | null>(null);
  const [verticalExaggeration, setVerticalExaggeration] = useState(defaultTerrainVerticalExaggeration);
  const [surfaceRenderMode, setSurfaceRenderMode] = useState<SurfaceRenderMode>("ramp");
  const [gridLineColor, setGridLineColor] = useState(defaultGridLineColor);
  const [gridFillColor, setGridFillColor] = useState(defaultGridFillColor);
  const [gridPatchColor, setGridPatchColor] = useState(defaultGridPatchColor);
  const [contourLineColor, setContourLineColor] = useState(defaultContourLineColor);
  const [contourLabelScale, setContourLabelScale] = useState(defaultContourLabelScale);
  const [contourBasemap, setContourBasemap] = useState<"hypso" | "map">(defaultContourBasemap);
  const [contourMapVersion, setContourMapVersion] = useState(0);
  const [waterColor, setWaterColor] = useState(defaultWaterColor);
  const [waterOpacity, setWaterOpacity] = useState(defaultWaterOpacity);
  const [facetSize, setFacetSize] = useState(defaultFacetSize);

  const [exportQuality, setExportQuality] = useState<ExportQuality | null>(null);
  const [imageFormat, setImageFormat] = useState<ImageFormat>("png");
  const [blenderBusy, setBlenderBusy] = useState(false);
  const [blenderError, setBlenderError] = useState("");
  const [demGrayMode, setDemGrayMode] = useState(false);
  const [inspector, setInspector] = useState<"surface" | "render" | "export">("surface");
  const activeBrush = inspector === "render" && hasBrushData ? brush.mode : null;
  const [compactSettings, setCompactSettings] = useState(false);
  const workspace = useRef<HTMLDivElement>(null);
  const settingsPanel = useRef<HTMLElement>(null);
  const legendPanel = useRef<HTMLElement>(null);
  const settingsPosition = usePanelPosition(workspace, settingsPanel, { minWidth: 680, snapToSides: true });
  const legendPosition = usePanelPosition(workspace, legendPanel);
  const [frontPanel, setFrontPanel] = useState<"settings" | "legend">("settings");
  const [surfacePanel, setSurfacePanel] = useState<"base" | "water" | "urban" | "roads">("base");
  const inBasemap = surfacePanel === "base";
  const showBasemapAdjustments = inBasemap && surfaceRenderMode !== "raw";
  const [layerPage, setLayerPage] = useState(0);
  const layersPerPage = 4;
  const layerPageCount = Math.ceil(data.layers.length / layersPerPage);
  const currentLayerPage = Math.min(layerPage, Math.max(0, layerPageCount - 1));
  const firstLayer = currentLayerPage * layersPerPage;
  const showUrban = !demGrayMode && (!isAtlas(surfaceRenderMode) || surfaceRenderMode === "raw" || !atlas.soloShade);
  const waitingForBuildings = showUrban && urban.buildings && buildingLoading;
  const buildingStatus = buildingLoading ? "正在读取选区建筑…" :
    auto && !auto.coverage ? "建筑资料暂时读取失败。" :
    !showUrban && urban.buildings && urbanData?.buildings.length ? (demGrayMode ? "建筑已载入，灰模中暂时隐藏。" : "建筑已载入，单看山影时暂时隐藏。") :
    urbanData?.buildings.length ? `显示 ${visibleUrban?.buildings.length ?? 0} / ${urbanData.buildings.length} 个建筑轮廓或部件${
      auto?.coverage?.partial ? " · 已读取部分城区" : ""}` :
    auto?.coverage?.partial ? "已抽查部分城区，暂无建筑记录。" : "当前范围暂无建筑轮廓记录。";
  const showOcean = atlas.water.sea && surfaceRenderMode === "ramp" && !demGrayMode && !atlas.soloShade;
  const model = useMemo(()=>showOcean ? meanSeaSurface(data) : data,[data,showOcean]);
  const modelReference = useMemo(()=>showOcean ? meanSeaSurface(originalData) : originalData,[originalData,showOcean]);
  const brushExtent = useMemo(() => {
    const { width, depth } = getTerrainDimensions(model, verticalExaggeration, modelReference);
    const rows = model.elevations.length;
    const cols = model.elevations[0]?.length ?? 0;
    const radius = Math.max(Math.max(width, depth) * brush.size / 200,
      .75 * Math.max(width / Math.max(1, cols - 1), depth / Math.max(1, rows - 1)));
    return { width, depth, radius };
  }, [brush.size, model, modelReference, verticalExaggeration]);
  useEffect(() => {
    brushExtentRef.current = activeBrush ? brushExtent : null;
    if (!activeBrush) brushPointerRef.current = null;
    brushOutlineDirty.current = true;
  }, [activeBrush, brushExtent]);
  const contactMode = sectionContactMode(sectionThickness, data.geologyEvidence);
  const sampledGround = useMemo(() => sampleSectionGround(data.elevations), [data]);
  const sectionGround = contactMode === "single" ? undefined : sampledGround;
  const canUseBedrockDepth = contactMode === "inferred" || contactMode === "schematic";
  const [bedrockResult, setBedrockResult] = useState<{ selection: TerrainBlockData; depths: Array<Array<number | null>> }>();
  const sectionBedrock = canUseBedrockDepth && bedrockResult?.selection === originalData ? bedrockResult.depths : undefined;
  useEffect(() => {
    if (!canUseBedrockDepth) return;
    const controller = new AbortController();
    const query = new URLSearchParams(Object.entries(originalData.bounds).map(([key, value]) => [key, String(value)]));
    fetch(`/api/bedrock-depth?${query}`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : undefined)
      .then(result => {
        if (!controller.signal.aborted && isBedrockDepthGrid(result?.depths)) {
          setBedrockResult({ selection: originalData, depths: result.depths });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [canUseBedrockDepth, originalData]);
  const [rockTexturesEnabled, setRockTexturesEnabled] = useState(true);
  const [unavailableRocks, setUnavailableRocks] = useState<ReadonlySet<RockMaterialId>>(() => new Set());
  const rockTexturesEnabledRef = useRef(true);
  const rockPreviewsRef = useRef<RockPreview[]>([]);
  const [blenderResult, setBlenderResult] = useState<{
    block: TerrainBlockData; url: string; format: ImageFormat; rockTexturesEnabled: boolean; demGrayMode: boolean; meshLabel: string; urban: UrbanStyle; urbanData?: UrbanData;
  } | null>(null);
  useEffect(() => () => {
    if (blenderResult) URL.revokeObjectURL(blenderResult.url);
  }, [blenderResult]);
  const surfaceTextureOptions = useMemo(() => (
    data.surfaceTextures?.length
      ? data.surfaceTextures
      : data.surfaceTextureUrl
        ? [{
            id: "surface",
            label: data.surfaceTextureLabel ?? "地表卫星贴图",
            url: data.surfaceTextureUrl,
            attribution: data.surfaceAttribution,
          }]
        : []
  ), [data.surfaceAttribution, data.surfaceTextureLabel, data.surfaceTextureUrl, data.surfaceTextures]);
  const [activeSurfaceTextureId, setActiveSurfaceTextureId] = useState(surfaceTextureOptions[0]?.id ?? "");
  const activeSurfaceTexture = surfaceTextureOptions.find((option) => option.id === activeSurfaceTextureId) ?? surfaceTextureOptions[0];
  const renderSurfaceTextureOption = surfaceRenderMode === "grid" && data.gridBaseTexture
    ? data.gridBaseTexture
    : activeSurfaceTexture;
  const surfaceUrl = renderSurfaceTextureOption?.url;
  const [surfaceImage, setSurfaceImage] = useState<{ url: string; image: HTMLImageElement | null }>();
  const currentImage = surfaceImage?.url === surfaceUrl ? surfaceImage : undefined;
  const sourceTexture = useMemo(() => {
    if (!currentImage?.image) return null;
    const texture = new THREE.Texture(currentImage.image);
    texture.needsUpdate = true;
    return texture;
  }, [currentImage]);
  useEffect(() => () => sourceTexture?.dispose(), [sourceTexture]);
  const imageReady = sourceTexture !== null;
  const canAdjustSatellite = surfaceTextureOptions.length > 0;
  const availableDemPresets = useMemo(() => demPresets.map(preset => ({
    ...preset,
    settings: canAdjustSatellite ? preset.settings : { ...preset.settings, overlay: 0 },
  })), [canAdjustSatellite]);
  const activeDemPreset = availableDemPresets.find(({ settings }) =>
    surfaceRenderMode === "ramp" &&
    Object.entries(settings).every(([key, value]) => atlas[key as keyof AtlasSettings] === value));
  const usesImagery = !demGrayMode && (surfaceRenderMode !== "ramp" || atlas.overlay > 0);
  const { esriTileProgress } = data;
  let surfaceStatus = "";
  let surfaceWarning = false;
  if (usesImagery && renderSurfaceTextureOption) {
    const { id, label } = renderSurfaceTextureOption;
    if (!currentImage) {
      surfaceStatus = `正在加载 ${label} 影像…`;
    } else if (!imageReady) {
      surfaceStatus = `${label} 影像未能读取，暂用高程底图。`;
      surfaceWarning = true;
    } else if (id === "esri" && esriTileProgress) {
      const missing = esriTileProgress.total - esriTileProgress.loaded;
      const filled = esriTileProgress.filled;
      if (filled || missing) {
        surfaceStatus = [
          "Esri 本次加载已结束。",
          filled ? `已用低一级影像补齐 ${filled} 张。` : "",
          missing ? `还有 ${missing} / ${esriTileProgress.total} 张未能读取，预览中可能有浅色空块。` : "",
        ].join("");
        surfaceWarning = missing > 0;
      }
    } else if (id === "mapbox" && esriTileProgress?.loaded === 0) {
      surfaceStatus = "Esri 影像未能读取，已使用 Mapbox 影像。";
    }
  } else if (usesImagery && esriTileProgress) {
    surfaceStatus = "卫星影像未能读取，暂用高程底图。";
    surfaceWarning = true;
  }

  // 影像跟随来源。侧壁资料补齐或几何重建时，新场景继续使用同一张源贴图。
  useEffect(() => {
    if (!surfaceUrl) return;
    let cancelled = false;
    const loader = new THREE.ImageLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(surfaceUrl, (image) => {
      if (!cancelled) setSurfaceImage({ url: surfaceUrl, image });
    }, undefined, () => {
      if (!cancelled) setSurfaceImage({ url: surfaceUrl, image: null });
    });
    return () => {
      cancelled = true;
    };
  }, [surfaceUrl]);

  const surfaceSettings = useMemo<SurfaceTextureSettings>(() => ({
    atlas, contrast: defaultSatelliteTextureContrast, saturation: defaultSatelliteTextureSaturation, renderMode: surfaceRenderMode,
    gridLineColor, gridFillColor, gridPatchColor, contourLineColor, contourLabelScale, contourBasemap,
    waterColor, waterOpacity, facetSize, verticalExaggeration,
  }), [atlas, surfaceRenderMode, gridLineColor, gridFillColor, gridPatchColor,
    contourLineColor, contourLabelScale, contourBasemap, waterColor, waterOpacity, facetSize, verticalExaggeration]);

  const selectSurfaceMode = (mode: SurfaceRenderMode) => {
    setDemGrayMode(false);
    setSurfaceRenderMode(mode);
    setAtlas(current => current.soloShade ? { ...current, soloShade: false } : current);
  };

  async function renderInBlender() {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (blenderBusy || exportQuality || waitingForBuildings || !camera || !controls) return;
    setBlenderBusy(true);
    setBlenderError("");
    try {
      const toBlender = ({ x, y, z }: THREE.Vector3) => [x, -z, y];
      const direction = camera.position.clone().sub(controls.target).normalize();
      // Rotate the complete camera frame from Y-up to Z-up, including at nadir.
      const orientation = camera.quaternion.clone().premultiply(
        new THREE.Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2),
      );
      const previewCamera = {
        position: toBlender(camera.position), orientation: [orientation.w, orientation.x, orientation.y, orientation.z],
        verticalFov: camera.getEffectiveFOV(), aspect: camera.aspect,
      };
      let elevations = model.elevations;
      if (displayGrid !== data) {
        const scale = Math.min(1, (blenderDemMaxSide - 1) / (demLongEdge - 1));
        const rows = Math.max(2, Math.round((displayGrid.elevations.length - 1) * scale) + 1);
        const cols = Math.max(2, Math.round((displayGrid.elevations[0].length - 1) * scale) + 1);
        elevations = sampleMesh(displayGrid, rows, cols);
        if (showOcean) elevations = meanSeaSurface({ ...data, elevations }).elevations;
      }
      const rows = elevations.length;
      const cols = elevations[0].length;
      const meshLabel = `${cols} × ${rows} · 约 ${Math.round(spacing.width / (cols - 1))} × ${Math.round(spacing.depth / (rows - 1))} 米/格`;
      const dimensions = getTerrainDimensions(model, verticalExaggeration, modelReference);
      const objects = showUrban ? buildUrbanMeshes(visibleUrban, urban, elevations, dimensions,
        Math.max(spacing.width, spacing.depth), footprintMask) : [];
      const buildingMesh = objects.find(object => object.kind === "buildings");
      const roadMeshes = objects.filter(object => object.kind !== "buildings").map(object => ({
        ...object, positions: object.positions.map(value => Math.round(value * 1e5) / 1e5),
      }));
      let surface: string | undefined;
      let surfaceSize = "";
      const material = surfaceMaterialRef.current;
      let image = demGrayMode ? undefined : material?.map?.image as HTMLImageElement | HTMLCanvasElement | undefined;
      const atlasSurface = !demGrayMode && Boolean(material?.emissiveMap);
      const surfaceHasImagery = usesImagery && imageReady;
      let exportSource: THREE.Texture | null = null;
      let exportTexture: THREE.Texture | null = null;
      try {
        if (image && surfaceHasImagery && renderSurfaceTextureOption?.provider) {
          const url = await buildExportSurfaceTextureUrl(
            renderSurfaceTextureOption, data.bounds, publicationExportWidth, 0,
            exportTextureMinSize, exportTextureMaxSize, esriTileProgress,
          ).catch(() => null);
          if (url && url !== surfaceUrl) exportSource = await loadThreeTexture(url).catch(() => null);
        }
        if (image && atlasSurface) {
          const mode = isAtlas(surfaceRenderMode) && sourceTexture ? surfaceRenderMode : "ramp";
          image = atlasPlates(data, surfaceSettings.atlas, mode, exportSource ?? sourceTexture, exportTextureMaxSize).composite;
        } else if (image && exportSource) {
          exportTexture = renderSurfaceTexture(exportSource, maxAnisotropyRef.current, surfaceSettings, data, contourMapImageRef.current);
          image = exportTexture.image as HTMLImageElement | HTMLCanvasElement;
        }
        if (image && image.width && image.height) {
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          if (ctx) {
            let ratio = Math.min(1, exportTextureMaxSize / Math.max(image.width, image.height));
            do {
              canvas.width = Math.max(1, Math.round(image.width * ratio));
              canvas.height = Math.max(1, Math.round(image.height * ratio));
              ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
              surface = canvas.toDataURL("image/png");
              if (surface.length > 12_000_000) surface = canvas.toDataURL("image/jpeg", .98);
              ratio *= .85;
            } while (surface.length > 12_000_000);
            surfaceSize = `Surface raster: ${canvas.width}x${canvas.height}`;
          }
        }
      } finally {
        if (exportTexture && exportTexture !== exportSource) exportTexture.dispose();
        exportSource?.dispose();
      }
      const response = await fetch("/api/blender-render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ elevations, layers: data.layers, rockTexturesEnabled, footprint: data.footprint,
          footprintSource: data.footprintSource,
          geologyEvidence: data.geologyEvidence,
          dimensions, sectionGround, sectionBedrock, urbanMeshes: roadMeshes,
          buildingMesh: buildingMesh && packBuildingMesh(buildingMesh),
          view: toBlender(direction), previewCamera, surface, lighting,
          terrainEdited: Boolean(history?.length), demGrayMode, atlasSurface,
          attribution: [surfaceGrids.has(data) ? data.demAttribution?.replace(/ · \d+x\d+, ~.* m grid$/, "") : data.demAttribution, surface && surfaceHasImagery ? renderSurfaceTextureOption?.attribution : undefined, surface && (surfaceRenderMode === "ramp" || (!surfaceHasImagery && surfaceRenderMode !== "contour")) ? `DEM ramp: ${atlas.ramp}` : undefined, surfaceSize, isAtlas(surfaceRenderMode) && surfaceRenderMode!=="raw" && (atlas.water.sea || atlas.water.inland) && !atlas.soloShade && data.waterFeatures?.length ? data.waterSource : undefined]
            .filter(Boolean).join(" | "),
        }),
      });
      if (!response.ok) throw new Error((await response.json()).error || "渲染失败");
      const renderedImage = await formatBlenderImage(await response.blob(), imageFormat);
      setBlenderResult({ block: data, rockTexturesEnabled, demGrayMode, meshLabel, urban, urbanData,
        format: imageFormat, url: URL.createObjectURL(renderedImage) });
    } catch (error) {
      setBlenderError(error instanceof Error ? error.message : "渲染失败");
    } finally {
      setBlenderBusy(false);
    }
  }

  const updateLighting = (next: TerrainLighting) => {
    lightingRef.current = next;
    setLighting(next);
    const sun = sunLightRef.current;
    if (sun) {
      sun.position.copy(directionFromAngles(next.azimuth, next.altitude).multiplyScalar(40));
      sun.intensity = next.energy;
    }
    if (ambientLightRef.current) ambientLightRef.current.intensity = next.ambient * 2.5;
    needsDraw.current = true;
  };

  const updateCamera = (azimuth: number, altitude: number) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const distance = camera.position.distanceTo(controls.target);
    const direction = directionFromAngles(azimuth, Math.min(altitude, 89.99));
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    controls.update();
  };



  const exportImage = async (quality: ExportQuality) => {
    const mount = mountRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const surfaceMaterial = surfaceMaterialRef.current;
    if (!mount || !renderer || !scene || !camera || exportQuality || blenderBusy) return;

    const screenWidth = Math.max(mount.clientWidth, 1);
    const screenHeight = Math.max(mount.clientHeight, 1);
    const exportWidth = quality === "publication" ? publicationExportWidth : normalExportWidth;
    const exportHeight = Math.round((exportWidth * screenHeight) / screenWidth);
    const textureMinSize = quality === "publication" ? exportTextureMinSize : normalExportTextureMinSize;
    const textureMaxSize = quality === "publication" ? exportTextureMaxSize : normalExportTextureMaxSize;
    const previousPixelRatio = renderer.getPixelRatio();
    const previousAspect = camera.aspect;
    const previousEmission = surfaceMaterial?.emissiveMap ?? null;
    const previousSurfaceMap = surfaceMaterial?.map ?? null;
    const previousSurfaceVertexColors = surfaceMaterial?.vertexColors ?? true;
    const previousSurfaceColor = surfaceMaterial?.color.clone();
    let exportSourceTexture: THREE.Texture | null = null;
    let exportEnhancedTexture: THREE.Texture | null = null;

    const restoreViewport = (shouldRender = true) => {
      if (surfaceMaterial) {
        surfaceMaterial.map = previousSurfaceMap;
        surfaceMaterial.emissiveMap = previousEmission;
        surfaceMaterial.vertexColors = previousSurfaceVertexColors;
        if (previousSurfaceColor) surfaceMaterial.color.copy(previousSurfaceColor);
        surfaceMaterial.needsUpdate = true;
      }
      renderer.setPixelRatio(previousPixelRatio);
      renderer.setSize(screenWidth, screenHeight, false);
      camera.aspect = previousAspect;
      camera.updateProjectionMatrix();
      controls?.update();
      if (shouldRender) renderer.render(scene, camera);
    };

    setExportQuality(quality);
    setBlenderError("");

    try {
      if (surfaceMaterial && renderSurfaceTextureOption && usesImagery && imageReady) {
        exportSourceTexture = await buildExportSurfaceTextureUrl(
          renderSurfaceTextureOption,
          data.bounds,
          exportWidth,
          exportHeight,
          textureMinSize,
          textureMaxSize,
          esriTileProgress,
        ).then(loadThreeTexture).catch(() => null);
      }
      if (surfaceMaterial && exportSourceTexture) {
        configureSurfaceTexture(exportSourceTexture, maxAnisotropyRef.current);
        exportEnhancedTexture = renderSurfaceTexture(
          exportSourceTexture,
          maxAnisotropyRef.current,
          surfaceSettings,
          data,
          contourMapImageRef.current,
        );
        surfaceMaterial.map = exportEnhancedTexture;
        if (previousEmission) surfaceMaterial.emissiveMap = exportEnhancedTexture;
        surfaceMaterial.vertexColors = false;
        if (!previousEmission) surfaceMaterial.color.set("#ffffff");
        surfaceMaterial.needsUpdate = true;
      }

      renderer.setPixelRatio(1);
      renderer.setSize(exportWidth, exportHeight, false);
      camera.aspect = exportWidth / exportHeight;
      camera.updateProjectionMatrix();
      controls?.update();
      renderer.render(scene, camera);

      const outputCanvas = composeExportCanvas(renderer.domElement, data, usesImagery && imageReady ? renderSurfaceTextureOption : undefined);
      const blob = await encodeExportImage(outputCanvas, imageFormat);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      link.href = url;
      link.download = `geotexture-3d-block-${quality}-${exportWidth}px-${timestamp}.${imageFormat}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setBlenderError(error instanceof Error ? error.message : "图片导出失败。");
    } finally {
      restoreViewport();
      if (exportEnhancedTexture && exportEnhancedTexture !== exportSourceTexture) exportEnhancedTexture.dispose();
      exportSourceTexture?.dispose();
      setExportQuality(null);
    }
  };

  const hitTerrain = (event: React.PointerEvent<HTMLDivElement>, mesh: THREE.Mesh): DemBrushPoint | undefined => {
    const camera = cameraRef.current;
    return camera ? terrainPointAtPointer(event, event.currentTarget.getBoundingClientRect(), camera, mesh) : undefined;
  };

  const trackBrushPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!activeBrush) return;
    brushPointerRef.current = event.shiftKey && !brushStrokeRef.current ? null :
      { clientX: event.clientX, clientY: event.clientY };
    brushOutlineDirty.current = true;
  };

  const hideBrushOutline = () => {
    brushPointerRef.current = null;
    brushOutlineDirty.current = true;
  };

  const paintBrush = (stroke: DemBrushStroke, point: DemBrushPoint | undefined) => {
    const start = stroke.lastPoint ?? point;
    stroke.lastPoint = point;
    if (!start || !point) return;
    const segment: DemBrushSegment = [start, point];
    stroke.segments.push(segment);
    const grid = data.elevations;
    const cols = grid[0].length;
    const positions = stroke.terrain.geometry.attributes.position;
    const elevationScale = getTerrainDimensions(model, verticalExaggeration, modelReference).elevationScale;
    const originalPositions = stroke.surface.geometry.attributes.position;
    paintDemBrushSegment(stroke.weights, grid.length, cols, stroke.extent, segment, (row, col, weight) => {
      if (model.elevations[row][col] !== grid[row][col]) return;
      const index = row * cols + col;
      const height = adjustedDemSample(grid, row, col, stroke.mode, stroke.strength, weight,
        stroke.previewTrend?.[row][col], data.validDemSamples);
      positions.setY(index, originalPositions.getY(index) + (height - grid[row][col]) * elevationScale);
    });
    data.terrainCut?.extra.forEach((point, index) => {
      positions.setY(grid.length * cols + index, terrainGridHeight(grid.length, cols, point, vertex => positions.getY(vertex)));
    });
    positions.needsUpdate = true;
    brushNormalsDirty.current = true;
    needsDraw.current = true;
  };

  const beginBrush = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!activeBrush || event.button !== 0 || event.shiftKey || !event.isPrimary) return;
    trackBrushPointer(event);
    event.stopPropagation();
    if (brushStrokeRef.current || exportQuality || blenderBusy) return;
    const terrain = terrainMeshRef.current;
    if (!terrain) return;
    const point = hitTerrain(event, terrain);
    if (!point) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const rows = model.elevations.length;
    const cols = model.elevations[0].length;
    const trend = activeBrush === "smooth" ? undefined :
      demBrushTrend(displayGrid.elevations, brushExtent, displayGrid.validDemSamples);
    const previewTrend = trend && displayGrid !== data ? sampleMesh({ elevations: trend }, rows, cols) : trend;
    const surface = new THREE.Mesh(terrain.geometry.clone(), terrain.material);
    surface.geometry.computeBoundingBox();
    const stroke: DemBrushStroke = {
      pointer: event.pointerId, terrain, surface, extent: brushExtent, mode: activeBrush, strength: brush.strength / 100,
      weights: new Float32Array(rows * cols), segments: [], trend, previewTrend,
    };
    brushStrokeRef.current = stroke;
    paintBrush(stroke, point);
  };

  const finishBrush = (pointer: number, commit: boolean) => {
    const stroke = brushStrokeRef.current;
    if (!stroke || stroke.pointer !== pointer) return;
    brushStrokeRef.current = null;
    brushOutlineDirty.current = true;
    const positions = stroke.terrain.geometry.attributes.position;
    positions.array.set(stroke.surface.geometry.attributes.position.array);
    positions.needsUpdate = true;
    brushNormalsDirty.current = true;
    needsDraw.current = true;
    stroke.surface.geometry.dispose();
    const mount = mountRef.current;
    if (mount?.hasPointerCapture(pointer)) mount.releasePointerCapture(pointer);
    if (!commit) return;

    const grid = processDemStroke(displayGrid.elevations, stroke.mode, stroke.strength,
      stroke.extent, stroke.segments, stroke.trend, displayGrid.validDemSamples);
    const elevations = displayGrid === data ? grid.elevations :
      sampleMesh(grid, data.elevations.length, data.elevations[0].length);
    const range = demElevationRange(elevations);
    const reliefFloor = Math.min(originalRelief, Math.max(minimumDemReliefMeters, originalRelief * .12));
    if (!range || Math.min(range.relief, grid.maxElevation - grid.minElevation) < reliefFloor - 1e-8) {
      setBrushMessage("这一笔会使地形起伏过小，请减小画笔大小或强度。");
      return;
    }
    if (!grid.affected) {
      setBrushMessage("这一笔未改变地形。");
      return;
    }
    const next = { ...data, elevations, minElevation: range.minElevation, maxElevation: range.maxElevation };
    if (displayGrid !== data) surfaceGrids.set(next, grid);
    setEdits({ source: originalData, history: [...(history ?? []).slice(-19), next] });
    setBrushMessage("");
  };

  const exitBrush = () => {
    const pointer = brushStrokeRef.current?.pointer;
    if (pointer !== undefined) finishBrush(pointer, false);
    setBrush({ ...brush, mode: null });
  };

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || data.elevations.length < 2 || (data.elevations[0]?.length ?? 0) < 2) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.setClearColor("#edf3f4");
    renderer.shadowMap.enabled = true;
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const dimensions = getTerrainDimensions(model, verticalExaggeration, modelReference);
    const sectionVolume = createSectionVolume(dimensions, getSectionThickness(data.layers).fractions, contactMode, sectionGround, sectionBedrock);
    const sectionSides = data.terrainCut ? sampleFootprintSides(model.elevations, sectionVolume, data.terrainCut)
      : sampleSectionSides(model.elevations, sectionVolume);
    const planExtent = Math.max(dimensions.width, dimensions.depth);
    const blockBottomY = sectionVolume.bottom;
    const bottomPlateY = blockBottomY + bottomPlateThickness * .5;
    const blockHeight = dimensions.reliefHeight - blockBottomY;
    const blockCenterY = (dimensions.reliefHeight + blockBottomY) * 0.5;


    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    if (mount.clientWidth && mount.clientHeight) fitPreviewAspect(camera, mount.clientWidth, mount.clientHeight);
    camera.position.set(dimensions.width * 0.75 + 4, Math.max(8, blockHeight * 0.72), dimensions.depth * 0.95 + 4);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, blockCenterY, 0);
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = Math.max(planExtent * 0.55, 7);
    controls.maxDistance = Math.max(planExtent * 2.1, 24);
    const previousViewState = viewStateRef.current;
    if (previousViewState?.data === originalData) {
      camera.position.copy(previousViewState.position);
      controls.target.copy(previousViewState.target);
    }
    controlsRef.current = controls;

    const syncViewAngles = () => {
      needsDraw.current = true;
      brushOutlineDirty.current = true;
      const azimuth = Math.round(180 - THREE.MathUtils.radToDeg(controls.getAzimuthalAngle())) % 360;
      const altitude = Math.round(90 - THREE.MathUtils.radToDeg(controls.getPolarAngle()));
      setViewAngles(current => current.azimuth === azimuth && current.altitude === altitude
        ? current : { azimuth, altitude });
    };
    controls.addEventListener("change", syncViewAngles);
    controls.update();
    syncViewAngles();

    const initialLight = lightingRef.current;
    const ambient = new THREE.HemisphereLight("#ffffff", "#64748b", initialLight.ambient * 2.5);
    ambientLightRef.current = ambient;
    scene.add(ambient);

    const sun = new THREE.DirectionalLight("#fff7ea", initialLight.energy);
    sun.position.copy(directionFromAngles(initialLight.azimuth, initialLight.altitude).multiplyScalar(40));
    sun.castShadow = true;
    const shadowSpan = Math.max(planExtent, blockHeight);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -shadowSpan;
    sun.shadow.camera.right = sun.shadow.camera.top = shadowSpan;
    sun.shadow.camera.far = 40 + 2 * shadowSpan;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.025;
    sun.shadow.camera.updateProjectionMatrix();
    sunLightRef.current = sun;
    scene.add(sun);

    const textureLoader = new THREE.TextureLoader();
    textureLoader.setCrossOrigin("anonymous");
    maxAnisotropyRef.current = renderer.capabilities.getMaxAnisotropy();
    const surfaceMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
    });
    surfaceMaterialRef.current = surfaceMaterial;

    const terrain = new THREE.Mesh(
      buildTerrainGeometry(model, dimensions),
      surfaceMaterial,
    );

    terrain.castShadow = true;
    terrain.receiveShadow = true;
    scene.add(terrain);
    terrainMeshRef.current = terrain;

    const rockMaps = new Map<RockMaterialId, Pick<RockPreview, "maps" | "available">>();
    const rockPreviews: RockPreview[] = [];
    let rockPreviewsActive = true;


    data.layers.forEach((layer, index) => {
      const material = createRockPreviewMaterial(layer.color);
      const { id: rock, match } = rockMaterialForLayer(layer);
      let shared = rockMaps.get(rock);
      if (!shared) {
        const available = { current: true };
        let remaining: number = rockMapTypes.length;
        const onLoad = () => {
          if (!rockPreviewsActive || !available.current) return;
          needsDraw.current = true;
          if (--remaining !== 0) return;
          setUnavailableRocks(previous => {
            if (!previous.has(rock)) return previous;
            const next = new Set(previous);
            next.delete(rock);
            return next;
          });
        };
        const onError = () => {
          if (!rockPreviewsActive || !available.current) return;
          available.current = false;
          rockPreviews.forEach(preview => {
            if (preview.available === available) applyRockPreview(preview, rockTexturesEnabledRef.current);
          });
          setUnavailableRocks(previous => previous.has(rock) ? previous : new Set([...previous, rock]));
          needsDraw.current = true;
        };
        const maps = rockMapTypes.map(map => loadRockMap(textureLoader, rock, map, onLoad, onError)) as RockPreview["maps"];
        shared = { maps, available };
        rockMaps.set(rock, shared);
      }
      const preview = { material, color: layer.color, ...shared };
      rockPreviews.push(preview);
      applyRockPreview(preview, rockTexturesEnabledRef.current);
      const side = new THREE.Mesh(buildLayerSideGeometry(sectionSides, index, dimensions,
        rockTextureOffset(match, index), Boolean(data.terrainCut)), material);
      side.receiveShadow = true;
      scene.add(side);
    });
    rockPreviewsRef.current = rockPreviews;



    const bottom = new THREE.Mesh(
      data.terrainCut ? buildFootprintBottom(terrain.geometry, data.terrainCut, blockBottomY)
        : new THREE.BoxGeometry(dimensions.width, bottomPlateThickness, dimensions.depth),
      new THREE.MeshStandardMaterial({ color: "#4b3b32", roughness: 1 }),
    );
    if (!data.terrainCut) bottom.position.y = bottomPlateY;
    bottom.receiveShadow = true;
    scene.add(bottom);



    const resizeObserver = new ResizeObserver(() => {
      const width = mount.clientWidth;
      const height = mount.clientHeight;
      if (!width || !height) return;
      fitPreviewAspect(camera, width, height);
      renderer.setSize(width, height);
      needsDraw.current = true;
      brushOutlineDirty.current = true;
    });
    resizeObserver.observe(mount);

    const brushRows = model.elevations.length;
    const brushCols = model.elevations[0].length;
    let frameId = 0;
    const animate = () => {
      controls.update();
      if (needsDraw.current && mount.getAttribute("aria-hidden") !== "true") {
        if (brushNormalsDirty.current) {
          terrain.geometry.computeVertexNormals();
          brushNormalsDirty.current = false;
        }
        renderer.render(scene, camera);
        needsDraw.current = false;
      }
      if (brushOutlineDirty.current) {
        brushOutlineDirty.current = false;
        const outline = brushOutlineRef.current;
        const pointer = brushPointerRef.current;
        const stroke = brushStrokeRef.current;
        const extent = stroke?.extent ?? brushExtentRef.current;
        if (outline && pointer && extent) {
          const rect = mount.getBoundingClientRect();
          const point = stroke ? stroke.lastPoint : terrainPointAtPointer(pointer, rect, camera, terrain);
          if (point && rect.width > 0 && rect.height > 0) {
            outline.setAttribute("d", brushOutlinePath(point, extent, rect, camera, terrain, brushRows, brushCols));
          } else {
            outline.removeAttribute("d");
          }
        } else {
          outline?.removeAttribute("d");
        }
      }
      frameId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      const stroke = brushStrokeRef.current;
      if (stroke) {
        brushStrokeRef.current = null;
        stroke.surface.geometry.dispose();
        if (mount.hasPointerCapture(stroke.pointer)) mount.releasePointerCapture(stroke.pointer);
      }
      brushNormalsDirty.current = false;
      terrainMeshRef.current = null;
      viewStateRef.current = {
        data: originalData,
        position: camera.position.clone(),
        target: controls.target.clone(),
      };
      controls.removeEventListener("change", syncViewAngles);
      controls.dispose();

      ambientLightRef.current = null;
      terrain.geometry.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) {
            object.material.forEach((material) => material.dispose());
          } else {
            object.material.dispose();
          }
        }
      });
      enhancedSurfaceTextureRef.current?.dispose();
      surfaceMaterialRef.current = null;
      enhancedSurfaceTextureRef.current = null;
      rockPreviewsActive = false;
      rockMaps.forEach(({ maps }) => maps.forEach(texture => texture.dispose()));
      rockPreviewsRef.current = [];

      renderer.dispose();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      sunLightRef.current = null;
    };
  }, [contactMode, data, originalData, model, modelReference, sectionBedrock, sectionGround, verticalExaggeration]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !showUrban || !visibleUrban) return;
    const sizes = getTerrainDimensions(model, verticalExaggeration, modelReference);
    const extent = demExtentMeters(data.bounds);
    const objects = buildUrbanMeshes(visibleUrban, urban, model.elevations, sizes, Math.max(extent.width, extent.depth), footprintMask).map(layer => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(layer.positions, 3));
      geometry.setIndex(layer.indices);
      geometry.computeVertexNormals();
      const building = layer.kind === "buildings";
      const material = building
        ? new THREE.MeshStandardMaterial({ color: layer.color, roughness: 0.98, flatShading: true, side: THREE.DoubleSide })
        : new THREE.MeshBasicMaterial({ color: layer.color, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = building;
      mesh.receiveShadow = building;
      scene.add(mesh);
      return mesh;
    });
    needsDraw.current = true;
    return () => {
      objects.forEach(mesh => {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
      });
      needsDraw.current = true;
    };
  }, [contactMode, data, originalData, model, modelReference, sectionBedrock, sectionGround, urban, visibleUrban, showUrban, verticalExaggeration, footprintMask]);

  // 等高线"真实地图"底图：按地块范围拉取 Mapbox outdoors 静态图（基于 OSM，CORS 安全）
  useEffect(() => {
    if (surfaceRenderMode !== "contour" || contourBasemap !== "map") return;
    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
    if (!token) return;
    const url = buildOutdoorsBasemapUrl(data.bounds, token);
    if (contourMapKeyRef.current === url && contourMapImageRef.current) {
      setContourMapVersion((v) => v + 1);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      contourMapImageRef.current = img;
      contourMapKeyRef.current = url;
      setContourMapVersion((v) => v + 1);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [surfaceRenderMode, contourBasemap, data]);

  useEffect(() => {
    const material = surfaceMaterialRef.current;
    if (!material) return;

    let texture: THREE.Texture | null = null;
    if (!demGrayMode) {
      if (sourceTexture) {
        texture = renderSurfaceTexture(
          sourceTexture, maxAnisotropyRef.current, surfaceSettings, data, contourMapImageRef.current,
        );
      } else if (surfaceSettings.renderMode === "contour") {
        const extent = demExtentMeters(data.bounds);
        const scale = 1536 / Math.max(extent.width, extent.depth);
        const canvas = atlasCanvas(Math.max(1, Math.round(extent.width * scale)), Math.max(1, Math.round(extent.depth * scale)));
        drawContourSurface(canvas.getContext("2d")!, data, canvas.width, canvas.height, surfaceSettings, contourMapImageRef.current);
        texture = new THREE.CanvasTexture(canvas);
      } else {
        texture = new THREE.CanvasTexture(atlasPlates(data, surfaceSettings.atlas, "ramp", null, 1536).composite);
      }
      if (!sourceTexture || texture === sourceTexture) configureSurfaceTexture(texture, maxAnisotropyRef.current);
    }

    const previous = enhancedSurfaceTextureRef.current;
    enhancedSurfaceTextureRef.current = texture === sourceTexture ? null : texture;
    const baked = !!texture && (isAtlas(surfaceSettings.renderMode) || (!sourceTexture && surfaceSettings.renderMode !== "contour"));
    material.map = texture;
    material.vertexColors = false;
    material.emissiveMap = baked ? texture : null;
    material.emissive.setScalar(baked ? .65 : 0);
    material.color.set(demGrayMode ? "#dedede" : "#ffffff");
    if (baked) material.color.setScalar(.35);
    material.needsUpdate = true;
    needsDraw.current = true;
    if (previous && previous !== texture) previous.dispose();
  }, [contactMode, contourMapVersion, data, demGrayMode, model, modelReference, originalData,
    sectionBedrock, sectionGround, sourceTexture, surfaceSettings, verticalExaggeration]);



  return (
    <div className={styles.terrainViewer}>
      <div ref={workspace} className={styles.terrainWorkspace} data-settings-open={compactSettings}
        data-settings-side={settingsPosition.dockSide ?? "right"}>
        <div className={styles.terrainPreview}>
          <div className={styles.previewToolbar}>
            {onReturnToMap ? (
              <button className={styles.returnToMap} type="button" onClick={onReturnToMap}>返回地图</button>
            ) : (
              <span className={styles.sectionStatus}>{{
                inferred: "推测剖面",
                schematic: "示意剖面",
                column: "区域层序 · 界面示意",
                single: "单层示意",
              }[contactMode]}</span>
            )}
            <div className={styles.previewGestures} aria-label="三维预览操作">
              {activeBrush ? <>
                <span>按住拖动涂抹地表</span>
                <button className={styles.returnToMap} type="button" onClick={exitBrush}>退出画笔</button>
              </> : <span>左键拖动旋转</span>}
              <span><kbd>Shift</kbd> + 左键拖动平移</span>
              <span>滚轮缩放</span>
            </div>
            <button className={styles.compactToggle} type="button" onClick={() => setCompactSettings(true)}>地块设置</button>
          </div>
          <div className={styles.surfaceNotice} role="status" data-warning={surfaceWarning}>{surfaceStatus}</div>
          <section ref={legendPanel} className={styles.terrainLegend} aria-label="岩层与贴图"
            data-floating={Boolean(legendPosition.position)} data-front={frontPanel === "legend"}
            style={legendPosition.position} onPointerDownCapture={() => setFrontPanel("legend")}>
            <div className={styles.legendHeader}>
              <h4>
                <button className={styles.panelHandle} type="button" aria-label="移动岩层与贴图"
                  title="拖动或用方向键移动岩层与贴图" {...legendPosition.handle}>
                  <GripHorizontal size={15} aria-hidden="true" /> 岩层与贴图
                </button>
              </h4>
              {legendPosition.position && <button className={styles.panelReset} type="button"
                title="恢复岩层与贴图位置" aria-label="恢复岩层与贴图位置" onClick={legendPosition.reset}>
                <RotateCcw size={14} aria-hidden="true" />
              </button>}
          {layerPageCount > 1 && <div className={styles.legendPagination} role="group" aria-label="岩层列表翻页">
            <button type="button" disabled={currentLayerPage === 0} onClick={() => setLayerPage(currentLayerPage - 1)}>上一组</button>
            <span aria-live="polite">{firstLayer + 1}–{Math.min(firstLayer + layersPerPage, data.layers.length)} / {data.layers.length} 层</span>
            <button type="button" disabled={currentLayerPage + 1 === layerPageCount} onClick={() => setLayerPage(currentLayerPage + 1)}>下一组</button>
          </div>}
            </div>
          <ol className={styles.rockLegendList} start={firstLayer + 1}>
          {data.layers.slice(firstLayer, firstLayer + layersPerPage).map((layer, offset) => {
            const index = firstLayer + offset;
            const { id: rock, match } = rockMaterialForLayer(layer);
            return (
              <li className={styles.rockLegendRow} key={`${index}-${layer.name}`}>
                <i aria-hidden="true" style={{
                  backgroundColor: layer.color,
                  backgroundImage: rockTexturesEnabled && !unavailableRocks.has(rock) ? `url(${rockMapUrl(rock, "BaseColor")})` : undefined,
                }} />
                <div>
                  <strong>{index + 1}. {layer.name}</strong>
                  {layer.lithology && layer.lithology !== layer.name && <span>岩性 {layer.lithology}</span>}
                  {sectionThickness.hasColumn && <span>{formatLayerThickness(layer.macrostratThickness, sectionThickness.values[index])}</span>}
                  {layer.rockBasis && <span>{{
                    surface: "地表地质图",
                    inferred: "推测",
                    name: "由地层名称识别",
                    schematic: "示意",
                  }[layer.rockBasis]}</span>}
                  <a href={rockMaterialSource(rock)} target="_blank" rel="noreferrer">
                    {match === "specific" ? `${rockMaterials[rock].label}标本实拍贴图`
                      : match === "representative" ? `代表贴图 · ${rockMaterials[rock].label}`
                        : match === "unmatched" ? "暂无对应材质 · 通用岩面"
                        : "岩性未确定 · 通用岩面"}
                  </a>
                </div>
              </li>
            );
          })}
          </ol>
          <details className={styles.legendEvidence}>
            <summary>资料与依据</summary>
            <div className={styles.legendSources}>
          {data.demAttribution && <span>{data.demAttribution}</span>}
          {data.footprintSource && <span>区划边界 · {data.footprintSource}</span>}
          <span>{sectionBedrock ? <>
            <a href={bedrockDepthSourceUrl} target="_blank" rel="noreferrer">浅层 · 250 米基岩埋深预测</a>
            {" · 缺测处及深层为示意"}
          </> : {
            inferred: "覆盖层厚度及地下界面参考地形示意",
            schematic: "覆盖层厚度及地下界面参考地形示意 · 地下资料缺失",
            column: "区域地层柱提供层序和可用厚度 · 界面起伏参考地形示意",
            single: "当前地块仅显示一个岩层",
          }[contactMode]}</span>
          {data.geologyEvidence ? (
            <div className={styles.geologyEvidence}>
              {data.geologyEvidence === "column" ? `区域地层柱 · ${data.geologyLocation?.nearby ? "选区内邻近点" : "选区中心点"}`
                : data.geologyEvidence === "regional" ? "区域公开资料 · 四层示意 · 层序和厚度未实测"
                  : data.geologyEvidence === "surface" ? `地表地质图${data.surfaceLithology ? ` · ${data.surfaceLithology}` : ""} · 地下按四层推测`
                    : `缺少可用地质记录 · ${data.layers.length} 层示意`}
              {" · "}{data.geologyEvidence === "regional"
                ? <>
                    <a href={taishanRegionalSource.url} target="_blank" rel="noreferrer">{taishanRegionalSource.label}</a>
                    {" · "}<a href={taishanRegionalSource.rockBodiesUrl} target="_blank" rel="noreferrer">泰山岩体资料</a>
                  </>
                : <a href={data.geologyEvidence === "surface" ? surfaceGeologyUrl : columnUrl} target="_blank" rel="noreferrer">
                    查看 Macrostrat 原始查询
                  </a>}
              {" · "}<a href="https://ndcp.cgsi.cn/SWZX/front/platform" target="_blank" rel="noreferrer">查中国钻孔资料</a>
            </div>
          ) : null}
          <span>{sectionThickness.sourced > 0
            ? `层厚比例参考区域地层柱（Macrostrat） · ${sectionThickness.sourced}/${data.layers.length} 层有厚度数据${sectionThickness.sourced < data.layers.length ? " · 缺测层按已知厚度中位数占位" : ""}`
            : sectionThickness.hasColumn
              ? "地层名称来自 Macrostrat · 厚度未知 · 基准层厚等比例示意"
              : sectionBedrock ? "浅层埋深为模型预测，深层厚度为示意" : "切面厚度为示意"}</span>
          {activeSurfaceTexture && (
            <span>
              <i className={styles.satelliteSwatch} />
              地表卫星贴图 · {activeSurfaceTexture.label}
            </span>
          )}
            </div>
          </details>
          </section>
          <div className={styles.terrainStage}>
            <div ref={mountRef} className={styles.threeCanvas} data-dem-brush={Boolean(activeBrush)}
              role={activeBrush ? "group" : undefined} aria-label={activeBrush ? "DEM 画笔工作区" : undefined}
              tabIndex={activeBrush ? 0 : undefined} onPointerDownCapture={beginBrush}
              onPointerEnter={trackBrushPointer} onPointerLeave={hideBrushOutline}
              onPointerMove={event => {
                trackBrushPointer(event);
                const stroke = brushStrokeRef.current;
                if (stroke?.pointer === event.pointerId) paintBrush(stroke, hitTerrain(event, stroke.surface));
              }}
              onPointerUp={event => {
                const stroke = brushStrokeRef.current;
                if (stroke?.pointer !== event.pointerId) return;
                paintBrush(stroke, hitTerrain(event, stroke.surface));
                finishBrush(event.pointerId, true);
                if (event.pointerType === "touch") hideBrushOutline();
              }}
              onPointerCancel={event => { finishBrush(event.pointerId, false); hideBrushOutline(); }}
              onLostPointerCapture={event => finishBrush(event.pointerId, false)}
              onKeyDown={event => { if (event.key === "Escape") exitBrush(); }} />
            {activeBrush && <svg className={styles.demBrushOutline} aria-hidden="true" focusable="false">
              <path ref={brushOutlineRef} />
            </svg>}
          </div>
          {usesImagery && imageReady && renderSurfaceTextureOption?.attribution && (
            <div className={styles.surfaceAttribution}>{renderSurfaceTextureOption.attribution}</div>
          )}
        </div>
        <aside ref={settingsPanel} className={styles.terrainInspector} aria-label="地块设置"
          data-floating={Boolean(settingsPosition.position)} data-front={frontPanel === "settings"}
          style={settingsPosition.position} onPointerDownCapture={() => setFrontPanel("settings")}>
          <div className={styles.inspectorHandle}>
            <button className={styles.panelHandle} type="button" aria-label="移动地块设置"
              title="拖动地块设置，靠近左侧或右侧松手可吸附" {...settingsPosition.handle}>
              <GripHorizontal size={16} aria-hidden="true" /> 地块设置
            </button>
            {(settingsPosition.position || settingsPosition.dockSide === "left") && <button className={styles.panelReset} type="button"
              title="恢复地块设置位置" aria-label="恢复地块设置位置" onClick={settingsPosition.reset}>
              <RotateCcw size={14} aria-hidden="true" />
            </button>}
          </div>
          <button className={styles.compactToggle} type="button" onClick={() => setCompactSettings(false)}>返回地块预览</button>
          <div className={styles.inspectorNav} role="group" aria-label="地块设置类别">
            <button type="button" aria-pressed={inspector === "surface"} onClick={() => setInspector("surface")}>地表制图</button>
            <button type="button" aria-pressed={inspector === "render"} onClick={() => setInspector("render")}>渲染</button>
            <button type="button" aria-pressed={inspector === "export"} onClick={() => setInspector("export")}>出图</button>
          </div>
          <section className={`${styles.inspectorPanel} ${styles.surfaceTextureControl}${inBasemap ? ` ${styles.basemapSettings}` : ""}`}
            aria-label="地表制图" hidden={inspector !== "surface"}>
          <div className={styles.settingsNav} role="group" aria-label="地表制图分组">
            {([
              { id: "base", label: "底图", available: true },
              { id: "water", label: "水系与海洋", available: isAtlas(surfaceRenderMode) && surfaceRenderMode !== "raw" },
              { id: "urban", label: "建筑", available: canReadBuildings },
              { id: "roads", label: "路网", available: canReadBuildings && !!urbanData?.roads.length },
            ] as const).filter(({ available }) => available).map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={surfacePanel === id} onClick={() => setSurfacePanel(id)}>{label}</button>
            ))}
          </div>
          {inBasemap && <>
          {surfaceTextureOptions.length > 0 && <>
          <h3 className={styles.basemapHeading}>底图来源</h3>
          <div className={styles.surfaceTextureModes} role="group" aria-label="底图来源">
            {surfaceTextureOptions.map((option) => (
              <button
                key={option.id}
                className={option.id === activeSurfaceTexture?.id ? styles.activeSurfaceTextureMode : ""}
                type="button"
                aria-pressed={option.id === activeSurfaceTexture?.id}
                onClick={() => {
                  setActiveSurfaceTextureId(option.id);
                  setDemGrayMode(false);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          </>}
            <h3 className={styles.basemapHeading}>卫星调色</h3>
            <div className={styles.settingsNav}>
              <button type="button" disabled={!canAdjustSatellite}
                onClick={() => setAtlas(current => ({ ...current, ...cartographicSatellite }))}>套用制图卫星</button>
              <button type="button" disabled={!canAdjustSatellite}
                onClick={() => setAtlas(current => ({ ...current, ...originalSatellite }))}>恢复原始色彩</button>
            </div>
            <label>对比度 {Math.round(atlas.satelliteContrast * 100)}%
              <input type="range" aria-label="卫星影像对比度" min=".8" max="1.8" step=".05" value={atlas.satelliteContrast}
                disabled={!canAdjustSatellite}
                onChange={event => setAtlas(current => ({ ...current, satelliteContrast: Number(event.target.value) }))} />
            </label>
            <label>饱和度 {Math.round(atlas.satelliteSaturation * 100)}%
              <input type="range" aria-label="卫星影像饱和度" min="0" max="2" step=".05" value={atlas.satelliteSaturation}
                disabled={!canAdjustSatellite}
                onChange={event => setAtlas(current => ({ ...current, satelliteSaturation: Number(event.target.value) }))} />
            </label>
            {([["lift", "暗部提亮"], ["detail", "影像纹理"]] as const).map(([key, label]) => (
              <label key={key}>{label} {Math.round(atlas[key] * 100)}%
                <input type="range" aria-label={label} min="0" max="1" step=".05" value={atlas[key]}
                  disabled={!canAdjustSatellite} onChange={event => setAtlas(current => ({ ...current, [key]: Number(event.target.value) }))} />
              </label>
            ))}
            {canAdjustSatellite && surfaceRenderMode === "ramp" && atlas.overlay === 0 && <small>当前卫星叠加为 0%，调色会在叠加卫星纹理时显示。</small>}
          <h3 className={styles.basemapHeading}>地形效果</h3>
          <div className={`${styles.surfaceRenderModes} ${styles.terrainEffectModes}`} role="group" aria-label="地形效果">
            {terrainEffects.map(({ mode, label, requiresImage }) => {
              const active = !demGrayMode && surfaceRenderMode === mode;
              return <button key={mode} type="button" aria-pressed={active}
                className={active ? styles.activeSurfaceRenderMode : ""}
                disabled={requiresImage && !surfaceTextureOptions.length}
                onClick={() => selectSurfaceMode(active ? (surfaceTextureOptions.length ? "raw" : "ramp") : mode)}>
                {label}
              </button>;
            })}
          </div>
          {demGrayMode ? <small className={styles.buildingStatus} role="status">当前为灰模，选择底图可退出灰模。</small>
            : <small className={styles.surfaceInspectorNotice} role="status">{surfaceStatus}</small>}
          </>}
          {surfacePanel === "roads" && !!urbanData?.roads.length && (
              <fieldset className={styles.hydroControls}>
                <legend>路网</legend>
                <label><input type="checkbox" checked={urban.roads} onChange={e => setUrban({...urban, roads:e.target.checked})}/>显示路网</label>
                {urbanData.roads.some(road => road.rank === 2) && <label><input type="checkbox" checked={urban.localRoads}
                  disabled={!urban.roads} onChange={e => setUrban({...urban, localRoads:e.target.checked})}/>显示街巷</label>}
                <label>道路强度 {Math.round(100 * urban.roadStrength)}%
                  <input type="range" min="0.1" max="1" step="0.01" aria-label="道路强度" value={urban.roadStrength}
                    disabled={!urban.roads} onChange={e => setUrban({...urban, roadStrength:Number(e.target.value)})}/>
                </label>
                <small>桥面标高为示意</small>
              </fieldset>
          )}
          {surfacePanel === "urban" && canReadBuildings && <div className={styles.urbanControls}>
              <fieldset className={styles.hydroControls}>
                <legend>建筑</legend>
                <label><input type="checkbox" checked={urban.buildings} onChange={e => {
                  setUrban({...urban, buildings:e.target.checked});
                  if (e.target.checked) {
                    setDemGrayMode(false);
                    setAtlas(current => current.soloShade ? { ...current, soloShade: false } : current);
                  }
                }}/>显示建筑</label>
                <label>疏密程度
                  <select aria-label="疏密程度" value={urban.buildingDensity} disabled={!urban.buildings}
                    onChange={e => setUrban({...urban, buildingDensity:Number(e.target.value) as BuildingDensity})}>
                    <option value={0.25}>稀疏 · 25%</option>
                    <option value={0.5}>适中 · 50%</option>
                    <option value={0.75}>较密 · 75%</option>
                    <option value={1}>全部 · 100%</option>
                  </select>
                </label>
                <label className={styles.urbanColor}>建筑颜色
                  <input type="color" value={urban.buildingColor} disabled={!urban.buildings}
                    onChange={e => setUrban({...urban, buildingColor:e.target.value})}/>
                </label>
              </fieldset>
            <small className={styles.buildingStatus} role="status">{buildingStatus}</small>
          </div>}
          {inBasemap && surfaceRenderMode === "ramp" && !demGrayMode && <>
            <h3 className={styles.basemapHeading}>设色</h3>
            <label>自定义预设
              <select value={activeDemPreset?.id ?? ""} onChange={event => {
                const preset = availableDemPresets.find(({ id }) => id === event.target.value);
                if (!preset) return;
                setAtlas(current => ({ ...current, ...preset.settings }));
              }}>
                <option value="" disabled>选择 DEM 预设</option>
                {availableDemPresets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          </>}
          {isAtlas(surfaceRenderMode) && (
            <>
              {surfaceRenderMode !== "raw" && (
                <>
                  {surfacePanel === "water" && <fieldset className={styles.hydroControls}><legend>水系与海洋</legend>
                    <div><label><input type="checkbox" checked={atlas.water.inland} onChange={e=>setAtlas({...atlas,water:{...atlas.water,inland:e.target.checked}})}/>河流与湖泊</label>
                    <label><input type="checkbox" checked={atlas.water.sea} onChange={e=>setAtlas({...atlas,water:{...atlas.water,sea:e.target.checked}})}/>海洋</label></div>
                    <label>水域配色<select value={atlas.water.palette} onChange={event => {
                      const palette = event.target.value as WaterStyle["palette"];
                      setAtlas(current => ({ ...current, water: { ...current.water, palette,
                        customColors: palette === "custom" ? current.water.customColors ?? waterColors(current.water) : current.water.customColors } }));
                    }}>
                      {Object.entries(hydroPalettes).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}
                      <option value="custom">自定义颜色</option>
                    </select></label>
                    {atlas.water.palette === "custom" && <div className={styles.waterColors}>
                      {([["sea", "海面"], ["shore", "近岸"], ["lake", "湖泊"], ["river", "河流"], ["stream", "溪流"]] as const).map(([key, label]) =>
                        <label key={key}>{label}<input type="color" value={waterColors(atlas.water)[key]} onChange={event => {
                          const color = event.target.value;
                          setAtlas(current => ({ ...current, water: { ...current.water, customColors: { ...waterColors(current.water), [key]: color } } }));
                        }} /></label>)}
                    </div>}
                    <small>{data.waterSource ?? "此选区未载入水域资料"}{data.waterSource && data.waterFeatures?.length===0 && !data.waterSource.includes("未取得") ? " · 本比例尺无水域要素" : ""}</small>
                  </fieldset>}
                  {inBasemap && <>
                  <MountainRampPicker selected={atlas.ramp} custom={atlas.customRamp}
                    onSelect={ramp => setAtlas(current => ({ ...current, ramp }))}
                    onEdit={(customRamp, expectedDraft) => setAtlas(current =>
                      expectedDraft && (current.ramp !== "custom" || current.customRamp !== expectedDraft)
                        ? current : { ...current, ramp: "custom", customRamp })} />
                  <span>{Math.round(atlas.fixedRange?.[0] ?? displayGrid.minElevation)} m — {Math.round(atlas.fixedRange?.[1] ?? displayGrid.maxElevation)} m</span>
                  <label><span><input type="checkbox" checked={!!atlas.fixedRange} onChange={e => setAtlas({...atlas, fixedRange:e.target.checked ? [displayGrid.minElevation,displayGrid.maxElevation] : undefined})}/> 锁定当前高程范围</span></label>
                  {!imageReady && surfaceRenderMode !== "ramp" && <small>影像未就绪，暂用 DEM 设色</small>}
                  </>}
                </>
              )}
              {showBasemapAdjustments && <>
                <label><span><input type="checkbox" checked={atlas.contours} onChange={e=>setAtlas({...atlas,contours:e.target.checked})}/> 叠加细等高线</span></label>
                <small>高程采样 {gridLabel}　{data === originalData ? rasterStatus : "已编辑网格"}</small>
                {surfaceTextureOptions.length > 0 && <>
                  <label>叠加卫星纹理 {Math.round(atlas.overlay*100)}%
                    <input aria-label="叠加不透明度" type="range" min="0" max="1" step="0.05" value={atlas.overlay}
                      disabled={!imageReady} onChange={e=>setAtlas({...atlas,overlay:Number(e.target.value)})}/>
                  </label>
                  <label>叠加方式<select value={atlas.blend} onChange={e=>setAtlas({...atlas,blend:e.target.value as AtlasSettings["blend"]})}>
                    <option value="source-over">正常</option><option value="multiply">正片叠底</option><option value="soft-light">柔光</option><option value="color">颜色（保留底层明暗）</option><option value="luminosity">明度（保留底层色相）</option>
                  </select></label>
                </>}
              </>}
              {showBasemapAdjustments && <>
                <h3 className={styles.basemapHeading}>山影</h3>
                <label><span><input type="checkbox" checked={atlas.soloShade} onChange={e=>setAtlas({...atlas,soloShade:e.target.checked})}/> 单看山体阴影</span></label>
                <label>光源方位 {atlas.azimuth}°（北为 0°）<input aria-label="光源方位" type="range" min="0" max="360" step="5" value={atlas.azimuth} onChange={e=>setAtlas({...atlas,azimuth:Number(e.target.value)})}/></label>
                <label>太阳高度 {atlas.altitude}°<input aria-label="太阳高度" type="range" min="10" max="85" value={atlas.altitude} onChange={e=>setAtlas({...atlas,altitude:Number(e.target.value)})}/></label>
              </>}
              {showBasemapAdjustments && ([
                ["shade","山影强度"] as const,
                ["landform","脊谷明暗"] as const,
              ]).map(([key,label]) => <label key={key}>{label} {Math.round(atlas[key]*100)}%
                <input aria-label={label} type="range" min="0" max="1" step="0.05" value={atlas[key]}
                  onChange={e=>setAtlas({...atlas,[key]:Number(e.target.value)})}/>
              </label>)}
            </>
          )}
          {inBasemap && !isAtlas(surfaceRenderMode) && (
            <div className={styles.surfaceColorControls}>
              {surfaceRenderMode === "contour" ? (
                <>
                  <label>
                    <span>线色</span>
                    <input
                      aria-label="等高线颜色"
                      type="color"
                      value={contourLineColor}
                      onChange={(event) => setContourLineColor(event.target.value)}
                    />
                  </label>
                  <label className={styles.surfaceWaterStrength}>
                    <span>高程字号 {contourLabelScale.toFixed(1)}x</span>
                    <input
                      aria-label="等高线高程标注字号"
                      type="range"
                      min="0.5"
                      max="1.5"
                      step="0.1"
                      value={contourLabelScale}
                      onChange={(event) => setContourLabelScale(Number(event.target.value))}
                    />
                  </label>
                  <div
                    className={styles.surfaceRenderModes}
                    role="group"
                    aria-label="等高线底图"
                    style={{ gridColumn: "1 / -1" }}
                  >
                    {[
                      { value: "hypso", label: "地形设色" },
                      { value: "map", label: "真实地图" },
                    ].map((option) => (
                      <button
                        key={option.value}
                        className={contourBasemap === option.value ? styles.activeSurfaceRenderMode : ""}
                        type="button"
                        onClick={() => setContourBasemap(option.value as "hypso" | "map")}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <label>
                    <span>线色</span>
                    <input
                      aria-label="网格线色"
                      type="color"
                      value={gridLineColor}
                      onChange={(event) => setGridLineColor(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>底色</span>
                    <input
                      aria-label="网格底色"
                      type="color"
                      value={gridFillColor}
                      onChange={(event) => setGridFillColor(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>块面</span>
                    <input
                      aria-label="网格块面色"
                      type="color"
                      value={gridPatchColor}
                      onChange={(event) => setGridPatchColor(event.target.value)}
                    />
                  </label>
                </>
              )}
              <label>
                <span>水体</span>
                <input
                  aria-label="水体颜色"
                  type="color"
                  value={waterColor}
                  onChange={(event) => setWaterColor(event.target.value)}
                />
              </label>
              <label className={styles.surfaceWaterStrength}>
                <span>水体强度 {waterOpacity.toFixed(2)}x</span>
                <input
                  aria-label="水体设色强度"
                  type="range"
                  min="0.2"
                  max="1"
                  step="0.05"
                  value={waterOpacity}
                  onChange={(event) => setWaterOpacity(Number(event.target.value))}
                />
              </label>
              {surfaceRenderMode !== "contour" && (
                <label className={styles.surfaceFacetSize}>
                  <span>面片大小 {facetSize.toFixed(0)}px</span>
                  <input
                    aria-label="地形面片大小"
                    type="range"
                    min="8"
                    max="42"
                    step="1"
                    value={facetSize}
                    onChange={(event) => setFacetSize(Number(event.target.value))}
                  />
                </label>
              )}
            </div>
          )}
          </section>
          <section className={`${styles.inspectorPanel} ${styles.surfaceTextureControl} ${styles.outputSettings}`} aria-label="出图" hidden={inspector !== "export"}>
            <div className={`${styles.surfaceRenderModes} ${styles.outputToggles}`} role="group" aria-label="出图显示设置">
              <button type="button" className={demGrayMode ? styles.activeSurfaceRenderMode : ""} aria-pressed={demGrayMode} disabled={Boolean(exportQuality) || blenderBusy}
                onClick={() => setDemGrayMode(current => !current)}>灰模 · {demGrayMode ? "开" : "关"}</button>
              <button type="button" className={rockTexturesEnabled ? styles.activeSurfaceRenderMode : ""} aria-label="岩层贴图" aria-pressed={rockTexturesEnabled}
                disabled={Boolean(exportQuality) || blenderBusy}
                onClick={() => {
                  const enabled = !rockTexturesEnabled;
                  rockTexturesEnabledRef.current = enabled;
                  setRockTexturesEnabled(enabled);
                  rockPreviewsRef.current.forEach(preview => applyRockPreview(preview, enabled));
                  needsDraw.current = true;
                }}>岩层贴图 · {rockTexturesEnabled ? "开" : "关"}</button>
            </div>
            <label>图片格式
              <select value={imageFormat} disabled={Boolean(exportQuality) || blenderBusy}
                onChange={event => setImageFormat(event.target.value as ImageFormat)}>
                {Object.entries(imageFormats).map(([id, format]) => <option key={id} value={id}>{format.label}</option>)}
              </select>
            </label>
            {imageFormat === "jpg" && <small>JPG 会把透明区域填成白色。</small>}
            <div className={styles.surfaceRenderModes} role="group" aria-label="出图方式">
              <button type="button" disabled={Boolean(exportQuality) || blenderBusy} onClick={() => exportImage("normal")}>
                {exportQuality === "normal" ? "导出中…" : "普通级"}
              </button>
              <button type="button" disabled={Boolean(exportQuality) || blenderBusy} onClick={() => exportImage("publication")}>
                {exportQuality === "publication" ? "导出中…" : "出版级"}
              </button>
              <button type="button" disabled={staticSite || blenderBusy || Boolean(exportQuality) || waitingForBuildings}
                onClick={renderInBlender}>{blenderBusy ? "渲染中…" : "Blender 出图"}</button>
            </div>
            {staticSite && <small>Blender 出图请使用本机 GeoStudio。</small>}
            {!staticSite && waitingForBuildings && <small>正在读取建筑，读完后即可使用 Blender 出图。</small>}
            {blenderResult?.block === data && blenderResult.demGrayMode === demGrayMode && blenderResult.urban === urban && blenderResult.urbanData === urbanData && <div>
              <span>渲染网格 {blenderResult.meshLabel} · </span>
              <span>{blenderResult.rockTexturesEnabled ? "岩层贴图开" : "纯色切面"}</span>
              <div className={styles.outputResult}>
                <a href={blenderResult.url} target="_blank" rel="noreferrer">查看成图</a>
                <a href={blenderResult.url} download={`GeoStudio-terrain.${blenderResult.format}`}>保存 {imageFormats[blenderResult.format].label}</a>
              </div>
            </div>}
            {blenderError && <span role="alert">{blenderError}</span>}
          </section>
          <section className={`${styles.inspectorPanel} ${styles.renderSettings}`} aria-label="渲染" hidden={inspector !== "render"}>
      <div className={styles.renderControls}>
        <div>
          <h3 className={styles.basemapHeading}>相机</h3>
          <div className={styles.renderPresets}>
            {cameraPresets.map(preset => (
              <button key={preset.label} type="button"
                aria-pressed={viewAngles.azimuth === preset.azimuth && viewAngles.altitude === preset.altitude}
                onClick={() => updateCamera(preset.azimuth, preset.altitude)}>{preset.label}</button>
            ))}
          </div>
          <label>相机方位 {viewAngles.azimuth}°
            <input type="range" min="0" max="359" value={viewAngles.azimuth}
              onChange={event => updateCamera(Number(event.target.value), viewAngles.altitude)} />
          </label>
          <label>相机俯角 {viewAngles.altitude}°
            <input type="range" min="4" max="90" value={viewAngles.altitude}
              onChange={event => updateCamera(viewAngles.azimuth, Number(event.target.value))} />
          </label>
        </div>
        <div>
          <h3 className={styles.basemapHeading}>灯光</h3>
          <div className={styles.renderPresets}>
            {lightingPresets.map(({ label, ...preset }) => (
              <button key={label} type="button"
                aria-pressed={lightingFields.every(({ key }) => lighting[key] === preset[key])}
                onClick={() => updateLighting(preset)}>{label}</button>
            ))}
          </div>
          {lightingFields.map(({ key, label, min, max, step, unit }) => (
            <label key={key}>{label} {lighting[key]}{unit}
              <input type="range" min={min} max={max} step={step} value={lighting[key]}
                onChange={event => updateLighting({ ...lighting, [key]: Number(event.target.value) })} />
            </label>
          ))}
        </div>
        <div>
          <h3 className={styles.basemapHeading}>DEM</h3>
          <label title="整体抬高地表起伏">DEM 强化 {verticalExaggeration.toFixed(1)}x
            <input
              aria-label="DEM 强化"
              type="range"
              min="0.8"
              max="4"
              step="0.1"
              value={verticalExaggeration}
              onChange={(event) => setVerticalExaggeration(Number(event.target.value))}
            />
          </label>
        <DemProcessingPanel
          settings={brush}
          onChange={setBrush}
          hasData={hasBrushData}
          canUndo={Boolean(history?.length)}
          message={brushMessage}
          onUndo={() => {
            setEdits({ source: originalData, history: history?.slice(0, -1) ?? [] });
            setBrushMessage("");
          }}
          onReset={() => {
            setEdits(undefined);
            setBrushMessage("");
          }}
        />
        </div>
      </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
