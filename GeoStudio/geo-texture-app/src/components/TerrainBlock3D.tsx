"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Download } from "lucide-react";
import type { Geometry } from "geojson";
import { contours } from "d3";
import sectionMaterial from "../config/section-material.json";
import { sectionContactOffset } from "../lib/section-contacts";
import { getSectionThickness, type ThicknessRange } from "../lib/section-thickness";
import { rockMapTypes, rockMaterialForLayer, rockMaterials, rockMaterialSource, rockTextureOffset, type RockMaterialId } from "../lib/rock-materials";
import { taishanRegionalSource } from "../lib/geology-sources";
import { blenderDemMaxSide, demElevationRange, demExtentMeters } from "../lib/dem-processing";
import { sampleMesh, surfaceGrids } from "../lib/surface-dem";
import { hydroPalettes, meanSeaSurface } from "../lib/atlas-water";
import { loadBuildingCoverage, type Settlement } from "../lib/hydro-data";
import { buildingsAtDensity, type BuildingDensity, type UrbanData } from "../lib/urban-data";
import { buildUrbanMeshes, initialUrban, packBuildingMesh, type UrbanStyle } from "../lib/urban-render";
import { composeAtlas, initialAtlas, isAtlas, mountainRamps, rampGradient, atlasCanvas, type AtlasSettings, type AtlasMode, type Ramp } from "../lib/atlas-surface";
import DemProcessingPanel from "./DemProcessingPanel";
import styles from "./MapSelector.module.css";

export interface TerrainLayer {
  name: string;
  color: string;
  textureFile?: string;
  lithology?: string | null;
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
  gridBaseTexture?: SurfaceTextureOption;
  waterFeatures?: TerrainWaterFeature[];
  waterSource?: string;
  urban?: UrbanData;
  settlements?: Settlement[];
}

interface TerrainBlock3DProps {
  data: TerrainBlockData;
}

interface TerrainDimensions {
  width: number;
  depth: number;
  elevationScale: number;
  baseElevation: number;
  reliefHeight: number;
  layerBoundaries: number[];
  schematicContacts: boolean;
  sectionTopY: number;
}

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
type SurfaceRenderMode = AtlasMode | "photo" | "grid" | "hybrid" | "contour";

const maxPlanSize = 16;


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
const esriImageryTileUrl = "https://server.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const maxEsriTextureZoom = 17;
const minEsriTextureZoom = 8;
const esriTileSize = 256;
const defaultSatelliteTextureContrast = 1.2;
const defaultSatelliteTextureSaturation = 1.38;
const satelliteTextureBrightness = 1.04;
const defaultSurfaceRenderMode: SurfaceRenderMode = "atlas";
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
  const params = new URLSearchParams({ access_token: token, attribution: "false", logo: "false" });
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
  const proportionalRelief = elevationRange * scale * verticalExaggeration;
  const reliefLimit = Math.min(maxTerrainReliefHeight, Math.max(1.4, verticalExaggeration * 2.4));
  const elevationScale = elevationRange > 0
    ? clamp(proportionalRelief, minVisibleTerrainReliefHeight, reliefLimit) / elevationRange
    : 0;
  const section = getSectionThickness(data.layers);
  const sectionTopY = Math.min(0, (data.minElevation - reference.minElevation) * elevationScale);
  const layerBoundaries = [0];
  let layerFraction = 0;
  for (const fraction of section.fractions) {
    layerFraction += fraction;
    layerBoundaries.push(layerFraction * .18 * maxPlanSize);
  }

  return {
    width: Math.max(0.001, widthMeters * scale),
    depth: Math.max(0.001, depthMeters * scale),
    elevationScale,
    baseElevation: reference.minElevation,
    reliefHeight: Math.max(0, (data.maxElevation - reference.minElevation) * elevationScale),
    layerBoundaries,
    schematicContacts: section.sourced === 0 && data.layers.length > 1,
    sectionTopY,
  };
}

function normalizedElevation(dimensions: TerrainDimensions, elevation: number) {
  return (elevation - dimensions.baseElevation) * dimensions.elevationScale;
}

function elevationRatio(data: TerrainBlockData, elevation: number) {
  const range = Math.max(data.maxElevation - data.minElevation, 1);
  return (elevation - data.minElevation) / range;
}

function layerBoundaryY(dimensions: TerrainDimensions, elevation: number, boundary: number, x: number, z: number) {
  if (boundary === 0) return normalizedElevation(dimensions, elevation);
  const offset = dimensions.schematicContacts ? sectionContactOffset(dimensions.layerBoundaries, boundary, x, z) : 0;
  return dimensions.sectionTopY - dimensions.layerBoundaries[boundary] + offset;
}

function loadRockMap(loader: THREE.TextureLoader, rock: RockMaterialId, map: (typeof rockMapTypes)[number], onLoad: () => void) {
  const texture = loader.load(`/api/rock-material/${rock}/${map}`, onLoad);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  if (map === "BaseColor") texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

type RockPreview = {
  material: THREE.MeshStandardMaterial;
  color: string;
  maps: [THREE.Texture, THREE.Texture, THREE.Texture];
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

function applyRockPreview({ material, color, maps }: RockPreview, enabled: boolean) {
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

function normalizedMercatorX(lng: number) {
  return (lng + 180) / 360;
}

function normalizedMercatorYForTexture(lat: number) {
  const clampedLat = Math.min(Math.max(lat, -85.05112878), 85.05112878);
  return (1 - Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360)) / Math.PI) / 2;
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

function chooseEsriTextureZoom(bounds: TerrainBlockData["bounds"], targetWidth: number, targetHeight: number) {
  const westX = normalizedMercatorX(bounds.west);
  const eastX = normalizedMercatorX(bounds.east);
  const northY = normalizedMercatorYForTexture(bounds.north);
  const southY = normalizedMercatorYForTexture(bounds.south);
  const xSpan = Math.max(eastX - westX, 0.000001);
  const ySpan = Math.max(southY - northY, 0.000001);
  const requiredScale = Math.max(targetWidth / xSpan, targetHeight / ySpan);
  return clamp(Math.ceil(Math.log2(requiredScale / 256)), minEsriTextureZoom, maxEsriTextureZoom);
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

async function buildEsriImageryTextureDataUrl(bounds: TerrainBlockData["bounds"], maxTextureSize: number) {
  const { width, height } = getSurfaceTextureSize(bounds, maxTextureSize);
  const zoom = chooseEsriTextureZoom(bounds, width, height);
  const tileCount = 2 ** zoom;
  const westWorld = normalizedMercatorX(bounds.west) * tileCount;
  const eastWorld = normalizedMercatorX(bounds.east) * tileCount;
  const northWorld = normalizedMercatorYForTexture(bounds.north) * tileCount;
  const southWorld = normalizedMercatorYForTexture(bounds.south) * tileCount;
  const minTileX = Math.floor(westWorld);
  const maxTileX = Math.ceil(eastWorld) - 1;
  const minTileY = Math.floor(northWorld);
  const maxTileY = Math.ceil(southWorld) - 1;
  const mosaicWidth = Math.max((maxTileX - minTileX + 1) * esriTileSize, esriTileSize);
  const mosaicHeight = Math.max((maxTileY - minTileY + 1) * esriTileSize, esriTileSize);
  const mosaicCanvas = document.createElement("canvas");
  mosaicCanvas.width = mosaicWidth;
  mosaicCanvas.height = mosaicHeight;
  const mosaicContext = mosaicCanvas.getContext("2d");
  if (!mosaicContext) return undefined;

  mosaicContext.fillStyle = "#d8e0d2";
  mosaicContext.fillRect(0, 0, mosaicWidth, mosaicHeight);
  mosaicContext.imageSmoothingEnabled = false;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return undefined;

  context.fillStyle = "#d8e0d2";
  context.fillRect(0, 0, width, height);

  const tileJobs: Promise<void>[] = [];

  for (let tileX = minTileX; tileX <= maxTileX; tileX++) {
    for (let tileY = minTileY; tileY <= maxTileY; tileY++) {
      const wrappedX = ((tileX % tileCount) + tileCount) % tileCount;
      if (tileY < 0 || tileY >= tileCount) continue;

      const url = esriImageryTileUrl
        .replace("{z}", String(zoom))
        .replace("{y}", String(tileY))
        .replace("{x}", String(wrappedX));

      tileJobs.push(loadImage(url).then((image) => {
        const left = (tileX - minTileX) * esriTileSize;
        const top = (tileY - minTileY) * esriTileSize;
        mosaicContext.drawImage(image, left, top, esriTileSize, esriTileSize);
      }).catch(() => undefined));
    }
  }

  await Promise.all(tileJobs);

  const sourceX = (westWorld - minTileX) * esriTileSize;
  const sourceY = (northWorld - minTileY) * esriTileSize;
  const sourceWidth = Math.min(Math.max((eastWorld - westWorld) * esriTileSize, 1), mosaicWidth - sourceX);
  const sourceHeight = Math.min(Math.max((southWorld - northWorld) * esriTileSize, 1), mosaicHeight - sourceY);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    mosaicCanvas,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );

  try {
    return canvas.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

function buildMapboxExportTextureUrl(option: SurfaceTextureOption, bounds: TerrainBlockData["bounds"], maxTextureSize: number) {
  const url = new URL(option.url);
  const styleMatch = url.pathname.match(/\/styles\/v1\/([^/]+\/[^/]+)\/static\//);
  const stylePath = styleMatch?.[1];
  const token = url.searchParams.get("access_token");
  if (!stylePath || !token) return option.url;

  const { width, height } = getSurfaceTextureSize(bounds, Math.min(Math.ceil(maxTextureSize / 2), mapboxStaticImageMaxSize));
  const bbox = `[${bounds.west},${bounds.south},${bounds.east},${bounds.north}]`;
  const params = new URLSearchParams({
    access_token: token,
    attribution: "false",
    logo: "false",
  });

  return `https://api.mapbox.com/styles/v1/${stylePath}/static/${bbox}/${width}x${height}@2x?${params.toString()}`;
}

async function buildExportSurfaceTextureUrl(
  option: SurfaceTextureOption,
  bounds: TerrainBlockData["bounds"],
  exportWidth: number,
  exportHeight: number,
  textureMinSize: number,
  textureMaxSize: number,
) {
  const requestedMaxSize = clamp(
    Math.ceil(Math.max(exportWidth, exportHeight) * 0.75),
    textureMinSize,
    textureMaxSize,
  );

  if (option.provider === "esri" || option.id === "esri") {
    return await buildEsriImageryTextureDataUrl(bounds, requestedMaxSize) ?? option.url;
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

function canvasToPngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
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

function drawSatelliteOnDemGrid(
  context: CanvasRenderingContext2D, image: CanvasImageSource,
  bounds: TerrainBlockData["bounds"], sourceWidth: number, sourceHeight: number,
) {
  const { width, height } = context.canvas;
  const north = normalizedMercatorYForTexture(bounds.north);
  const south = normalizedMercatorYForTexture(bounds.south);
  if (south <= north) {
    context.drawImage(image, 0, 0, width, height);
    return;
  }
  const sourceRow = (row: number) => {
    const latitude = bounds.north - (bounds.north - bounds.south) * row / height;
    return clamp((normalizedMercatorYForTexture(latitude) - north) * sourceHeight / (south - north), 0, sourceHeight);
  };
  let top = 0;
  for (let row = 0; row < height; row++) {
    const bottom = sourceRow(row + 1);
    context.drawImage(image, 0, top, sourceWidth, bottom - top, 0, row, width, 1);
    top = bottom;
  }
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
    const imageData = context.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    const sourcePixels = new Uint8ClampedArray(pixels);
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
      // 等高线底图：真实地图(Mapbox outdoors) 或 DEM 高程设色+山体阴影，再叠等高线 + OSM 水系
      if (settings.contourBasemap === "map" && contourBaseImage) {
        context.save();
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = "high";
        drawSatelliteOnDemGrid(context, contourBaseImage, data.bounds, contourBaseImage.naturalWidth, contourBaseImage.naturalHeight);
        // 轻微提亮，让等高线/标注更突出
        context.globalAlpha = 0.16;
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        context.restore();
      } else {
        drawHypsometricBasemap(context, data, width, height, settings);
      }
      drawContourLines(context, data, width, height, settings);
      // 大型水体（如湖泊）：从卫星影像识别并按统一水体色填充。等高线底图没有卫星蓝打底，
      // 故用更高的填充强度让水体清晰可见（颜色与其它模式一致）。
      drawDetectedWaterOverlay(context, sourcePixels, width, height, settings.waterColor, settings.waterOpacity, 0.95);
      drawWaterFeatures(context, data, width, height, settings.waterColor, settings.waterOpacity);
    } else if (settings.renderMode !== "photo") {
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

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = (col / (cols - 1) - 0.5) * dimensions.width;
      const z = (row / (rows - 1) - 0.5) * dimensions.depth;
      const y = normalizedElevation(dimensions, data.elevations[row][col]);
      const t = elevationRatio(data, data.elevations[row][col]);
      const color = t < 0.58
        ? low.clone().lerp(mid, t / 0.58)
        : mid.clone().lerp(high, (t - 0.58) / 0.42);

      positions.push(x, y, z);
      colors.push(color.r, color.g, color.b);
      uvs.push(col / (cols - 1), 1 - row / (rows - 1));
    }
  }

  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildLayerSideGeometry(data: TerrainBlockData, layerIndex: number, dimensions: TerrainDimensions, [offsetU, offsetV]: [number, number]) {
  const rows = data.elevations.length;
  const cols = data.elevations[0]?.length ?? 0;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const perimeter = 2 * (dimensions.width + dimensions.depth);
  const repeats = Math.max(1, Math.round(perimeter / sectionMaterial.tileSize));
  let distance = 0;

  const pushEdgePoint = (row: number, col: number, u: number) => {
    const x = (col / (cols - 1) - 0.5) * dimensions.width;
    const z = (row / (rows - 1) - 0.5) * dimensions.depth;
    const elevation = data.elevations[row][col];
    const topY = layerBoundaryY(dimensions, elevation, layerIndex, x, z);
    const bottomY = layerBoundaryY(dimensions, elevation, layerIndex + 1, x, z);
    positions.push(x, topY, z, x, bottomY, z);
    uvs.push(u + offsetU, topY / sectionMaterial.tileSize + offsetV,
      u + offsetU, bottomY / sectionMaterial.tileSize + offsetV);
  };

  const addStrip = (points: Array<[number, number]>) => {
    const base = positions.length / 3;
    const extent = points[0][0] === points.at(-1)?.[0] ? dimensions.width : dimensions.depth;
    points.forEach(([row, col], pointIndex) => {
      const u = (distance + pointIndex / Math.max(points.length - 1, 1) * extent) / perimeter * repeats;
      pushEdgePoint(row, col, u);
    });
    distance += extent;
    for (let i = 0; i < points.length - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, c, b, d);
    }
  };

  addStrip(Array.from({ length: cols }, (_, col) => [0, col]));
  addStrip(Array.from({ length: rows }, (_, row) => [row, cols - 1]));
  addStrip(Array.from({ length: cols }, (_, col) => [rows - 1, cols - 1 - col]));
  addStrip(Array.from({ length: rows }, (_, row) => [rows - 1 - row, 0]));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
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

export default function TerrainBlock3D({ data: originalData }: TerrainBlock3DProps) {
  const [edits, setEdits] = useState<{ source: TerrainBlockData; history: TerrainBlockData[] }>();
  const history = edits?.source === originalData ? edits.history : undefined;
  const data = history?.at(-1) ?? originalData;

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
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const surfaceMaterialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const surfaceSourceTextureRef = useRef<THREE.Texture | null>(null);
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
  const [atlas, setAtlas] = useState<AtlasSettings>(() => originalData.surfaceTextureUrl || originalData.surfaceTextures?.length ? initialAtlas : {...initialAtlas, ramp:"foothills", overlay:0, shade:.59, landform:.62, contours:false});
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
  const spacing = demExtentMeters(data.bounds);
  const demLongEdge = Math.max(displayGrid.elevations.length,displayGrid.elevations[0].length);
  const gridLabel = `${displayGrid.elevations[0].length} × ${displayGrid.elevations.length} · 约 ${Math.round(spacing.width/(displayGrid.elevations[0].length-1))} × ${Math.round(spacing.depth/(displayGrid.elevations.length-1))} 米/格`;
  const atlasRef = useRef(atlas);
  const [plateLayer, setPlateLayer] = useState<"composite" | "base" | "shadow" | "water" | "roads" | "buildings">("composite");
  const [plateSize, setPlateSize] = useState<"2560" | "native">("2560");
  const [plateBusy, setPlateBusy] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const surfaceContrastRef = useRef(defaultSatelliteTextureContrast);
  const surfaceSaturationRef = useRef(defaultSatelliteTextureSaturation);
  const surfaceRenderModeRef = useRef<SurfaceRenderMode>(defaultSurfaceRenderMode);
  const gridLineColorRef = useRef(defaultGridLineColor);
  const gridFillColorRef = useRef(defaultGridFillColor);
  const gridPatchColorRef = useRef(defaultGridPatchColor);
  const contourLineColorRef = useRef(defaultContourLineColor);
  const contourLabelScaleRef = useRef(defaultContourLabelScale);
  const contourBasemapRef = useRef<"hypso" | "map">(defaultContourBasemap);
  const contourMapImageRef = useRef<HTMLImageElement | null>(null);
  const contourMapKeyRef = useRef<string | null>(null);
  const waterColorRef = useRef(defaultWaterColor);
  const waterOpacityRef = useRef(defaultWaterOpacity);
  const facetSizeRef = useRef(defaultFacetSize);
  const [verticalExaggeration, setVerticalExaggeration] = useState(defaultTerrainVerticalExaggeration);
  const [surfaceContrast, setSurfaceContrast] = useState(defaultSatelliteTextureContrast);
  const [surfaceSaturation, setSurfaceSaturation] = useState(defaultSatelliteTextureSaturation);
  const [surfaceRenderMode, setSurfaceRenderMode] = useState<SurfaceRenderMode>(originalData.surfaceTextures?.length || originalData.surfaceTextureUrl ? defaultSurfaceRenderMode : "ramp");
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
  const [blenderBusy, setBlenderBusy] = useState(false);
  const [blenderError, setBlenderError] = useState("");
  const [demGrayMode, setDemGrayMode] = useState(false);
  const [view, setView] = useState<"render" | "map">("render");
  const flatPreview = useRef<HTMLCanvasElement>(null);
  const flatView = view==="map" && isAtlas(surfaceRenderMode) && !demGrayMode;
  const showUrban = !demGrayMode && (!isAtlas(surfaceRenderMode) || surfaceRenderMode === "raw" || !atlas.soloShade);
  const waitingForBuildings = showUrban && urban.buildings && buildingLoading;
  const buildingStatus = buildingLoading ? "正在读取选区建筑…" :
    auto && !auto.coverage ? "建筑资料暂时读取失败。" :
    !showUrban && urban.buildings && urbanData?.buildings.length ? (demGrayMode ? "建筑已载入，灰模中暂时隐藏。" : "建筑已载入，单看山影时暂时隐藏。") :
    urbanData?.buildings.length ? `显示 ${visibleUrban?.buildings.length ?? 0} / ${urbanData.buildings.length} 个建筑轮廓或部件${
      auto?.coverage?.partial ? " · 已读取部分城区" : ""}` :
    auto?.coverage?.partial ? "已抽查部分城区，暂无建筑记录。" : "当前范围暂无建筑轮廓记录。";
  const showOcean = atlas.water.sea && (surfaceRenderMode==="ramp" || surfaceRenderMode==="atlas") && !demGrayMode && !atlas.soloShade;
  const model = useMemo(()=>showOcean ? meanSeaSurface(data) : data,[data,showOcean]);
  const modelReference = useMemo(()=>showOcean ? meanSeaSurface(originalData) : originalData,[originalData,showOcean]);
  const [rockTexturesEnabled, setRockTexturesEnabled] = useState(true);
  const rockTexturesEnabledRef = useRef(true);
  const rockPreviewsRef = useRef<RockPreview[]>([]);
  const [blenderResult, setBlenderResult] = useState<{
    block: TerrainBlockData; url: string; rockTexturesEnabled: boolean; demGrayMode: boolean; meshLabel: string; urban: UrbanStyle; urbanData?: UrbanData;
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
  const renderSurfaceTextureOption =
    demGrayMode ? undefined : surfaceRenderMode === "grid" && data.gridBaseTexture
      ? data.gridBaseTexture
      : activeSurfaceTexture;

  useEffect(() => { needsDraw.current = true; }, [flatView]);

  useEffect(()=>{
    const target=flatPreview.current;
    if(!flatView || !target || !isAtlas(surfaceRenderMode)) return;
    const plate=atlasPlates(data,{ ...atlas, urban },surfaceRenderMode,surfaceSourceTextureRef.current,1200,false,visibleUrban).composite;
    target.width=plate.width; target.height=plate.height;
    target.getContext("2d")!.drawImage(plate,0,0);
  },[flatView,data,atlas,urban,visibleUrban,surfaceRenderMode,imageReady,activeSurfaceTextureId]);

  async function exportFlatPlate() {
    if (!isAtlas(surfaceRenderMode) || plateBusy || (waitingForBuildings && (plateLayer === "composite" || plateLayer === "buildings"))) return;
    setPlateBusy(true);
    setBlenderError("");
    let high: THREE.Texture | null = null;
    try {
      if ((surfaceRenderMode !== "ramp" || atlas.overlay > 0) && activeSurfaceTexture?.provider) {
        high = await buildExportSurfaceTextureUrl(activeSurfaceTexture, data.bounds, 3000, 3000, 1536, 3072)
          .then(loadThreeTexture).catch(() => null);
      }
      const source = high ?? surfaceSourceTextureRef.current;
      if (surfaceRenderMode !== "ramp" && !source) throw new Error("影像尚未就绪，可切换到 DEM 色带。");
      const usesImagery = surfaceRenderMode !== "ramp" || (atlas.overlay > 0 && !!source);
      const sourceImage = source?.image as HTMLImageElement | undefined;
      const size = plateSize === "2560" ? 2560 : Math.max(displayGrid.elevations.length,displayGrid.elevations[0].length,
        usesImagery && sourceImage ? Math.max(sourceImage.width,sourceImage.height) : 0);
      const plate = atlasPlates(data, { ...atlas, urban }, surfaceRenderMode, source, size,false,visibleUrban)[plateLayer];
      const blob = await canvasToPngBlob(plate);
      if (!blob) throw new Error("底图导出失败");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `GeoStudio-${surfaceRenderMode}-${atlas.ramp}-${plateLayer}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      setBlenderError(error instanceof Error ? error.message : "底图导出失败");
    } finally { high?.dispose(); setPlateBusy(false); }
  }

  async function renderInBlender() {
    if (blenderBusy || waitingForBuildings || !cameraRef.current || !controlsRef.current) return;
    setBlenderBusy(true);
    setBlenderError("");
    try {
      const direction = cameraRef.current.position.clone().sub(controlsRef.current.target).normalize();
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
      const objects = showUrban ? buildUrbanMeshes(visibleUrban, urban, elevations, dimensions, Math.max(spacing.width, spacing.depth)) : [];
      const buildingMesh = objects.find(object => object.kind === "buildings");
      const roadMeshes = objects.filter(object => object.kind !== "buildings").map(object => ({
        ...object, positions: object.positions.map(value => Math.round(value * 1e5) / 1e5),
      }));
      let surface: string | undefined;
      let surfaceSize = "";
      let image = demGrayMode ? undefined
        : surfaceMaterialRef.current?.map?.image as HTMLImageElement | HTMLCanvasElement | undefined;
      if (!demGrayMode && (["photo", "atlas", "raw"].includes(surfaceRenderMode) || (surfaceRenderMode === "ramp" && atlas.overlay > 0)) && activeSurfaceTexture?.provider) {
        const source = await buildExportSurfaceTextureUrl(activeSurfaceTexture, data.bounds, 3600, 2400, 1536, 2560)
          .then(loadThreeTexture).catch(() => null);
        if (source) {
          const result = renderSurfaceTexture(source, maxAnisotropyRef.current, {
            atlas, contrast: surfaceContrast, saturation: surfaceSaturation, renderMode: surfaceRenderMode,
            gridLineColor, gridFillColor, gridPatchColor, contourLineColor, contourLabelScale, contourBasemap,
            waterColor, waterOpacity, facetSize, verticalExaggeration,
          }, data);
          image = result.image as HTMLImageElement | HTMLCanvasElement;
          if (result !== source) result.dispose();
          source.dispose();
        }
      }
      if (!demGrayMode && surfaceRenderMode === "ramp" && !image) image = atlasPlates(data, atlas, "ramp", surfaceSourceTextureRef.current, 2048).composite;
      if (image && image.width && image.height) {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (ctx) {
          let ratio = Math.min(1, 2560 / Math.max(image.width, image.height));
          do {
            canvas.width = Math.max(1, Math.round(image.width * ratio));
            canvas.height = Math.max(1, Math.round(image.height * ratio));
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            surface = canvas.toDataURL("image/jpeg", .92);
            ratio *= .8;
          } while (surface.length > 2_400_000);
          surfaceSize = `Surface raster: ${canvas.width}x${canvas.height}`;
        }
      }
      const response = await fetch("/api/blender-render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ elevations, layers: data.layers, rockTexturesEnabled,
          geologyEvidence: data.geologyEvidence,
          dimensions, urbanMeshes: roadMeshes,
          buildingMesh: buildingMesh && packBuildingMesh(buildingMesh),
          view: [direction.x, -direction.z, direction.y], surface, lighting,
          terrainEdited: Boolean(history?.length), demGrayMode, atlasSurface: isAtlas(surfaceRenderMode) && !demGrayMode,
          attribution: [surfaceGrids.has(data) ? data.demAttribution?.replace(/ · \d+x\d+, ~.* m grid$/, "") : data.demAttribution, surface && (surfaceRenderMode !== "ramp" || atlas.overlay > 0) ? renderSurfaceTextureOption?.attribution : undefined, surface && surfaceRenderMode === "ramp" ? `DEM ramp: ${atlas.ramp}` : undefined, surfaceSize, isAtlas(surfaceRenderMode) && surfaceRenderMode!=="raw" && (atlas.water.sea || atlas.water.inland) && !atlas.soloShade && data.waterFeatures?.length ? data.waterSource : undefined]
            .filter(Boolean).join(" | "),
        }),
      });
      if (!response.ok) throw new Error((await response.json()).error || "渲染失败");
      setBlenderResult({ block: data, rockTexturesEnabled, demGrayMode, meshLabel, urban, urbanData, url: URL.createObjectURL(await response.blob()) });
    } catch (error) {
      setBlenderError(error instanceof Error ? error.message : "渲染失败");
    } finally {
      setBlenderBusy(false);
    }
  }

  const applySurfaceTextureSettings = useCallback((settings: SurfaceTextureSettings) => {
    const surfaceMaterial = surfaceMaterialRef.current;
    const sourceTexture = surfaceSourceTextureRef.current;
    if (demGrayMode || !surfaceMaterial || (!sourceTexture && !isAtlas(settings.renderMode))) return;

    const previousTexture = enhancedSurfaceTextureRef.current;
    const nextTexture = !sourceTexture && isAtlas(settings.renderMode)
      ? new THREE.CanvasTexture(atlasPlates(data, settings.atlas, settings.renderMode, null, 1536).composite)
      : renderSurfaceTexture(
      sourceTexture!,
      maxAnisotropyRef.current,
      settings,
      data,
      contourMapImageRef.current,
    );
    if (!sourceTexture || nextTexture === sourceTexture) {
      configureSurfaceTexture(nextTexture, maxAnisotropyRef.current);
    }

    enhancedSurfaceTextureRef.current = nextTexture;
    surfaceMaterial.map = nextTexture;
    surfaceMaterial.vertexColors = false;
    const baked = isAtlas(settings.renderMode);
    surfaceMaterial.emissiveMap = baked ? nextTexture : null;
    surfaceMaterial.emissive.setRGB(baked ? .65 : 0, baked ? .65 : 0, baked ? .65 : 0);
    surfaceMaterial.color.setScalar(baked ? .35 : 1);
    surfaceMaterial.needsUpdate = true;
    needsDraw.current = true;

    if (previousTexture && previousTexture !== sourceTexture && previousTexture !== nextTexture) {
      previousTexture.dispose();
    }
  }, [data, demGrayMode]);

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
    if (!mount || !renderer || !scene || !camera || exportQuality) return;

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

    try {
      if (surfaceMaterial && renderSurfaceTextureOption && (surfaceRenderMode !== "ramp" || atlasRef.current.overlay > 0)) {
        const exportTextureUrl = await buildExportSurfaceTextureUrl(
          renderSurfaceTextureOption,
          data.bounds,
          exportWidth,
          exportHeight,
          textureMinSize,
          textureMaxSize,
        );
        exportSourceTexture = await loadThreeTexture(exportTextureUrl);
        configureSurfaceTexture(exportSourceTexture, maxAnisotropyRef.current);
        exportEnhancedTexture = renderSurfaceTexture(
          exportSourceTexture,
          maxAnisotropyRef.current,
          {
            atlas: atlasRef.current,
            contrast: surfaceContrastRef.current,
            saturation: surfaceSaturationRef.current,
            renderMode: surfaceRenderModeRef.current,
            gridLineColor: gridLineColorRef.current,
            gridFillColor: gridFillColorRef.current,
            gridPatchColor: gridPatchColorRef.current,
            contourLineColor: contourLineColorRef.current,
            contourLabelScale: contourLabelScaleRef.current,
            contourBasemap: contourBasemapRef.current,
            waterColor: waterColorRef.current,
            waterOpacity: waterOpacityRef.current,
            facetSize: facetSizeRef.current,
            verticalExaggeration,
          },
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

      const outputCanvas = composeExportCanvas(renderer.domElement, data, renderSurfaceTextureOption);
      const blob = await canvasToPngBlob(outputCanvas);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      link.href = url;
      link.download = `geotexture-3d-block-${quality}-${exportWidth}px-${timestamp}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Keep export failures non-disruptive; the interactive viewport is restored below.
    } finally {
      restoreViewport();
      if (exportEnhancedTexture && exportEnhancedTexture !== exportSourceTexture) exportEnhancedTexture.dispose();
      exportSourceTexture?.dispose();
      setExportQuality(null);
    }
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
    const planExtent = Math.max(dimensions.width, dimensions.depth);
    const blockBottomY = dimensions.sectionTopY - dimensions.layerBoundaries.at(-1)!;
    const bottomPlateY = blockBottomY + bottomPlateThickness * .5;
    const blockHeight = dimensions.reliefHeight - blockBottomY;
    const blockCenterY = (dimensions.reliefHeight + blockBottomY) * 0.5;


    const camera = new THREE.PerspectiveCamera(42, mount.clientWidth / mount.clientHeight, 0.1, 100);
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

    const rockMaps = new Map<RockMaterialId, RockPreview["maps"]>();
    const rockPreviews: RockPreview[] = [];


    data.layers.forEach((layer, index) => {
      const material = createRockPreviewMaterial(layer.color);
      const { id: rock, match } = rockMaterialForLayer(layer);
      let maps = rockMaps.get(rock);
      if (!maps) {
        maps = rockMapTypes.map(map => loadRockMap(textureLoader, rock, map, () => { needsDraw.current = true; })) as RockPreview["maps"];
        rockMaps.set(rock, maps);
      }
      const preview = { material, color: layer.color, maps };
      rockPreviews.push(preview);
      applyRockPreview(preview, rockTexturesEnabledRef.current);
      const side = new THREE.Mesh(buildLayerSideGeometry(model, index, dimensions, rockTextureOffset(match, index)), material);
      side.receiveShadow = true;
      scene.add(side);
    });
    rockPreviewsRef.current = rockPreviews;



    const bottom = new THREE.Mesh(
      new THREE.BoxGeometry(dimensions.width, bottomPlateThickness, dimensions.depth),
      new THREE.MeshStandardMaterial({ color: "#4b3b32", roughness: 1 }),
    );
    bottom.position.y = bottomPlateY;
    bottom.receiveShadow = true;
    scene.add(bottom);



    const resizeObserver = new ResizeObserver(() => {
      const width = mount.clientWidth;
      const height = mount.clientHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      needsDraw.current = true;
    });
    resizeObserver.observe(mount);

    let frameId = 0;
    const animate = () => {
      controls.update();
      if (needsDraw.current && mount.getAttribute("aria-hidden") !== "true") {
        renderer.render(scene, camera);
        needsDraw.current = false;
      }
      frameId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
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
      const sourceTexture = surfaceSourceTextureRef.current;
      const enhancedTexture = enhancedSurfaceTextureRef.current;
      if (enhancedTexture && enhancedTexture !== sourceTexture) enhancedTexture.dispose();
      sourceTexture?.dispose();
      surfaceMaterialRef.current = null;
      surfaceSourceTextureRef.current = null;
      enhancedSurfaceTextureRef.current = null;
      rockMaps.forEach(maps => maps.forEach(texture => texture.dispose()));
      rockPreviewsRef.current = [];

      renderer.dispose();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      sunLightRef.current = null;
    };
  }, [applySurfaceTextureSettings, data, originalData, model, modelReference, verticalExaggeration]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !showUrban || !visibleUrban) return;
    const sizes = getTerrainDimensions(model, verticalExaggeration, modelReference);
    const extent = demExtentMeters(data.bounds);
    const objects = buildUrbanMeshes(visibleUrban, urban, model.elevations, sizes, Math.max(extent.width, extent.depth)).map(layer => {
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
  }, [applySurfaceTextureSettings, data, model, modelReference, urban, visibleUrban, showUrban, verticalExaggeration]);

  useEffect(() => {
    atlasRef.current = atlas;
    surfaceContrastRef.current = surfaceContrast;
    surfaceSaturationRef.current = surfaceSaturation;
    surfaceRenderModeRef.current = surfaceRenderMode;
    gridLineColorRef.current = gridLineColor;
    gridFillColorRef.current = gridFillColor;
    gridPatchColorRef.current = gridPatchColor;
    contourLineColorRef.current = contourLineColor;
    contourLabelScaleRef.current = contourLabelScale;
    contourBasemapRef.current = contourBasemap;
    waterColorRef.current = waterColor;
    waterOpacityRef.current = waterOpacity;
    facetSizeRef.current = facetSize;
    void contourMapVersion; // 等高线真实地图加载完成后 bump，触发重渲染
    applySurfaceTextureSettings({
      atlas, contrast: surfaceContrast,
      saturation: surfaceSaturation,
      renderMode: surfaceRenderMode,
      gridLineColor,
      gridFillColor,
      gridPatchColor,
      contourLineColor,
      contourLabelScale,
      contourBasemap,
      waterColor,
      waterOpacity,
      facetSize,
      verticalExaggeration,
    });
  }, [
    applySurfaceTextureSettings,
    atlas,
    model, modelReference,
    contourBasemap,
    contourLabelScale,
    contourLineColor,
    contourMapVersion,
    facetSize,
    gridFillColor,
    gridLineColor,
    gridPatchColor,
    surfaceContrast,
    surfaceRenderMode,
    surfaceSaturation,
    verticalExaggeration,
    waterColor,
    waterOpacity,
  ]);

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
    const surfaceMaterial = surfaceMaterialRef.current;
    if (!surfaceMaterial) return;

    setImageReady(false);
    if (!renderSurfaceTextureOption) {
      if (!demGrayMode && isAtlas(surfaceRenderModeRef.current)) return;
      const sourceTexture = surfaceSourceTextureRef.current;
      const enhancedTexture = enhancedSurfaceTextureRef.current;
      if (enhancedTexture && enhancedTexture !== sourceTexture) enhancedTexture.dispose();
      sourceTexture?.dispose();
      surfaceSourceTextureRef.current = null;
      enhancedSurfaceTextureRef.current = null;
      surfaceMaterial.map = null;
      surfaceMaterial.vertexColors = !demGrayMode;
      surfaceMaterial.color.set(demGrayMode ? "#dedede" : "#ffffff");
      surfaceMaterial.needsUpdate = true;
      needsDraw.current = true;
      return;
    }

    let isCancelled = false;
    const textureLoader = new THREE.TextureLoader();
    textureLoader.setCrossOrigin("anonymous");
    textureLoader.load(
      renderSurfaceTextureOption.url,
      (texture) => {
        if (isCancelled) {
          texture.dispose();
          return;
        }

        setImageReady(true);
        const previousSourceTexture = surfaceSourceTextureRef.current;
        const previousEnhancedTexture = enhancedSurfaceTextureRef.current;
        surfaceSourceTextureRef.current = texture;
        enhancedSurfaceTextureRef.current = null;
        configureSurfaceTexture(texture, maxAnisotropyRef.current);
        applySurfaceTextureSettings({
          atlas: atlasRef.current,
            contrast: surfaceContrastRef.current,
          saturation: surfaceSaturationRef.current,
          renderMode: surfaceRenderModeRef.current,
          gridLineColor: gridLineColorRef.current,
          gridFillColor: gridFillColorRef.current,
          gridPatchColor: gridPatchColorRef.current,
          contourLineColor: contourLineColorRef.current,
          contourLabelScale: contourLabelScaleRef.current,
          contourBasemap: contourBasemapRef.current,
          waterColor: waterColorRef.current,
          waterOpacity: waterOpacityRef.current,
          facetSize: facetSizeRef.current,
          verticalExaggeration,
        });

        if (previousEnhancedTexture && previousEnhancedTexture !== previousSourceTexture) {
          previousEnhancedTexture.dispose();
        }
        previousSourceTexture?.dispose();
      },
      undefined,
      () => {
        if (isCancelled) return;
        setImageReady(false);
        if (surfaceSourceTextureRef.current) surfaceSourceTextureRef.current.dispose();
        surfaceSourceTextureRef.current = null;
        if (isAtlas(surfaceRenderModeRef.current)) { setSurfaceRenderMode("ramp"); return; }
        surfaceMaterial.map = null;
        surfaceMaterial.vertexColors = true;
        surfaceMaterial.needsUpdate = true;
        needsDraw.current = true;
      },
    );

    return () => {
      isCancelled = true;
    };
  }, [applySurfaceTextureSettings, demGrayMode, renderSurfaceTextureOption, model, modelReference, verticalExaggeration]);



  return (
    <div className={styles.terrainViewer}>
      <div ref={mountRef} className={styles.threeCanvas} aria-hidden={flatView} />
      {flatView && <div className={styles.flatAtlas}><canvas ref={flatPreview} aria-label="二维正射底图预览"/></div>}
      {renderSurfaceTextureOption?.attribution && (
        <div className={styles.surfaceAttribution}>{renderSurfaceTextureOption.attribution}</div>
      )}
      {(
        <div className={styles.surfaceTextureControl}>
          <span>地表制图</span>
          <div className={styles.surfaceTextureModes} role="group" aria-label="地图表现">
            <button type="button" aria-pressed={!flatView} className={!flatView?styles.activeSurfaceTextureMode:""} onClick={()=>setView("render")}>三维渲染</button>
            <button type="button" aria-pressed={flatView} className={flatView?styles.activeSurfaceTextureMode:""} onClick={()=>{setDemGrayMode(false);if(!isAtlas(surfaceRenderMode))setSurfaceRenderMode("ramp");setView("map");}}>二维地图</button>
          </div>
          <div className={styles.surfaceTextureModes} role="group" aria-label="顶面贴图来源">
            {surfaceTextureOptions.map((option) => (
              <button
                key={option.id}
                className={
                  option.id === activeSurfaceTexture?.id && surfaceRenderMode !== "contour"
                    ? styles.activeSurfaceTextureMode
                    : ""
                }
                type="button"
                onClick={() => {
                  setActiveSurfaceTextureId(option.id);
                  // 从等高线切回影像来源时，恢复成卫星渲染
                  if (surfaceRenderModeRef.current === "contour") setSurfaceRenderMode("photo");
                }}
              >
                {option.label}
              </button>
            ))}
            <button
              className={surfaceRenderMode === "contour" ? styles.activeSurfaceTextureMode : ""}
              type="button"
              onClick={() => setSurfaceRenderMode("contour")}
            >
              等高线
            </button>
          </div>
          {surfaceRenderMode !== "contour" && (
            <div className={styles.surfaceRenderModes} role="group" aria-label="顶面贴图样式">
              {[
                { value: "atlas", label: "制图卫星" },
                { value: "raw", label: "原始卫星" },
                { value: "ramp", label: "DEM 色带" },
                { value: "photo", label: "手动调色" },
                { value: "grid", label: "网格" },
                { value: "hybrid", label: "混合" },
              ].map((option) => (
                <button
                  key={option.value}
                  className={surfaceRenderMode === option.value ? styles.activeSurfaceRenderMode : ""}
                  type="button"
                  disabled={option.value !== "ramp" && !surfaceTextureOptions.length}
                  onClick={() => {
                    setSurfaceRenderMode(option.value as SurfaceRenderMode);
                    if (option.value === "ramp" || option.value === "atlas") {
                      setAtlas(current=>({...current, overlay:option.value==="atlas" ? .48 : 0, blend:option.value==="atlas" ? "color" : "soft-light",soloShade:false}));
                    }
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          {canReadBuildings && <div>
            <details className={styles.urbanControls}>
              <summary>路网与建筑</summary>
              {!!urbanData?.roads.length && <fieldset className={styles.hydroControls}>
                <legend>路网</legend>
                <label><input type="checkbox" checked={urban.roads} onChange={e => setUrban({...urban, roads:e.target.checked})}/>显示路网</label>
                {urbanData.roads.some(road => road.rank === 2) && <label><input type="checkbox" checked={urban.localRoads}
                  disabled={!urban.roads} onChange={e => setUrban({...urban, localRoads:e.target.checked})}/>显示街巷</label>}
                <label>道路强度 {Math.round(100 * urban.roadStrength)}%
                  <input type="range" min="0.1" max="1" step="0.01" aria-label="道路强度" value={urban.roadStrength}
                    disabled={!urban.roads} onChange={e => setUrban({...urban, roadStrength:Number(e.target.value)})}/>
                </label>
                <small>桥面标高为示意</small>
              </fieldset>}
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
            </details>
            <small className={styles.buildingStatus} role="status">{buildingStatus}</small>
          </div>}
          {isAtlas(surfaceRenderMode) && (
            <>
              {surfaceRenderMode !== "raw" && (
                <>
                  <fieldset className={styles.hydroControls}><legend>水系与海洋</legend>
                    <div><label><input type="checkbox" checked={atlas.water.inland} onChange={e=>setAtlas({...atlas,water:{...atlas.water,inland:e.target.checked}})}/>河流与湖泊</label>
                    <label><input type="checkbox" checked={atlas.water.sea} onChange={e=>setAtlas({...atlas,water:{...atlas.water,sea:e.target.checked}})}/>海洋</label></div>
                    <label>水域配色<select value={atlas.water.palette} onChange={e=>setAtlas({...atlas,water:{...atlas.water,palette:e.target.value as keyof typeof hydroPalettes}})}>
                      {Object.entries(hydroPalettes).map(([id,p])=><option key={id} value={id}>{p.name}</option>)}</select></label>
                    <small>{data.waterSource ?? "此选区未载入水域资料"}{data.waterSource && data.waterFeatures?.length===0 && !data.waterSource.includes("未取得") ? " · 本比例尺无水域要素" : ""}</small>
                  </fieldset>
                  <div className={styles.surfaceRenderModes} role="group" aria-label="地表叠加配方">
                    <button type="button" disabled={!imageReady} onClick={()=>{setSurfaceRenderMode("atlas");setAtlas({...atlas,ramp:"yaan",blend:"color",overlay:.62,shade:.4,azimuth:315,altitude:38,soloShade:false});}}>卫星保纹</button>
                    <button type="button" onClick={()=>{setSurfaceRenderMode("ramp");setAtlas({...atlas,ramp:"changbai",blend:"luminosity",overlay:imageReady ? .46 : 0,shade:.54,azimuth:315,altitude:40,soloShade:false});}}>林地晕渲</button>
                    <button type="button" onClick={()=>{setSurfaceRenderMode("ramp");setAtlas({...atlas,ramp:"pamir",blend:"soft-light",overlay:imageReady ? .55 : 0,shade:.63,azimuth:300,altitude:34,soloShade:false});}}>裸岩晕渲</button>
                  </div>
                  <button type="button" onClick={()=>{setSurfaceRenderMode("ramp");setAtlas({...atlas,overlay:0,shade:.59,landform:.62,contours:true,soloShade:false,azimuth:315,altitude:40});}}>纯 DEM 精绘</button>
                  <label>山地色带
                    <select aria-label="山地色带" value={atlas.ramp} onChange={e => setAtlas({...atlas, ramp: e.target.value as Ramp})}>
                      {Object.entries(mountainRamps).map(([id, ramp]) => <option key={id} value={id}>{ramp.name}</option>)}
                    </select>
                  </label>
                  <details><summary>浏览全部 {Object.keys(mountainRamps).length} 条色带</summary>
                    <div className={styles.atlasRamps}>{Object.entries(mountainRamps).map(([id,ramp]) =>
                      <button key={id} type="button" aria-pressed={atlas.ramp===id} onClick={()=>setAtlas({...atlas,ramp:id as Ramp})}>
                        <i style={{background:rampGradient(id as Ramp)}}/>{ramp.name}
                      </button>)}</div>
                  </details>
                  <div style={{height: 9, background:rampGradient(atlas.ramp)}} />
                  <span>{Math.round(atlas.fixedRange?.[0] ?? displayGrid.minElevation)} m — {Math.round(atlas.fixedRange?.[1] ?? displayGrid.maxElevation)} m</span>
                  <label><span><input type="checkbox" checked={!!atlas.fixedRange} onChange={e => setAtlas({...atlas, fixedRange:e.target.checked ? [displayGrid.minElevation,displayGrid.maxElevation] : undefined})}/> 锁定当前高程范围</span></label>
                  {!imageReady && surfaceRenderMode !== "ramp" && <small>影像未就绪，暂用 DEM 设色</small>}
                </>
              )}
              {surfaceRenderMode !== "raw" && <>
                <label><span><input type="checkbox" checked={atlas.contours} onChange={e=>setAtlas({...atlas,contours:e.target.checked})}/> 叠加细等高线</span></label>
                <small>高程采样 {gridLabel}　{data === originalData ? rasterStatus : "已编辑网格"}</small>
                {surfaceRenderMode === "ramp" && (!imageReady || atlas.overlay === 0) && plateSize === "2560" && demLongEdge < 1280 &&
                  <small>排版图每格约占 {(2560/demLongEdge).toFixed(1)} 像素。可选“按当前源图层采样”查看原尺寸。</small>}
                {surfaceTextureOptions.length > 0 && <>
                  <label>{surfaceRenderMode === "ramp" ? "叠加卫星纹理" : "叠加高程色带"} {Math.round(atlas.overlay*100)}%
                    <input aria-label="叠加不透明度" type="range" min="0" max="1" step="0.05" value={atlas.overlay}
                      disabled={!imageReady} onChange={e=>setAtlas({...atlas,overlay:Number(e.target.value)})}/>
                  </label>
                  <label>叠加方式<select value={atlas.blend} onChange={e=>setAtlas({...atlas,blend:e.target.value as AtlasSettings["blend"]})}>
                    <option value="source-over">正常</option><option value="multiply">正片叠底</option><option value="soft-light">柔光</option><option value="color">颜色（保留底层明暗）</option><option value="luminosity">明度（保留底层色相）</option>
                  </select></label>
                </>}
                <label><span><input type="checkbox" checked={atlas.soloShade} onChange={e=>setAtlas({...atlas,soloShade:e.target.checked})}/> 单看山体阴影</span></label>
                <label>光源方位 {atlas.azimuth}°（北为 0°）<input aria-label="光源方位" type="range" min="0" max="360" step="5" value={atlas.azimuth} onChange={e=>setAtlas({...atlas,azimuth:Number(e.target.value)})}/></label>
                <label>太阳高度 {atlas.altitude}°<input aria-label="太阳高度" type="range" min="10" max="85" value={atlas.altitude} onChange={e=>setAtlas({...atlas,altitude:Number(e.target.value)})}/></label>
              </>}
              {surfaceRenderMode !== "raw" && ([
                ...(surfaceRenderMode === "atlas" ? [["lift","暗部提亮"],["detail","影像纹理"]] as const : []),
                ["shade","山影强度"] as const,
                ["landform","脊谷明暗"] as const,
              ]).map(([key,label]) => <label key={key}>{label} {Math.round(atlas[key]*100)}%
                <input aria-label={label} type="range" min="0" max="1" step="0.05" value={atlas[key]}
                  onChange={e=>setAtlas({...atlas,[key]:Number(e.target.value)})}/>
              </label>)}
              <label>正射导出尺寸<select value={plateSize} onChange={e=>setPlateSize(e.target.value as typeof plateSize)}><option value="2560">排版长边 2560 px</option><option value="native">按当前源图层采样</option></select></label>
              <label>正射 PNG 图层
                <select value={plateLayer} onChange={e=>setPlateLayer(e.target.value as typeof plateLayer)}>
                  <option value="composite">合成底图</option><option value="base">地表颜色</option><option value="shadow">透明山影</option>{surfaceRenderMode!=="raw" && <option value="water">透明水系与海洋</option>}
                  {!!urbanData?.roads.length && <option value="roads">透明路网</option>}
                  {!!urbanData?.buildings.length && <option value="buildings">透明建筑轮廓</option>}
                </select>
              </label>
              <button type="button" onClick={exportFlatPlate} disabled={plateBusy || (surfaceRenderMode !== "ramp" && !imageReady) ||
                (waitingForBuildings && (plateLayer === "composite" || plateLayer === "buildings"))}>{plateBusy ? "导出中…" : "导出正射图层"}</button>
            </>
          )}
          {!isAtlas(surfaceRenderMode) && <>
          <label>
            <span>对比度 {surfaceContrast.toFixed(2)}x</span>
            <input
              aria-label="卫星贴图对比度"
              type="range"
              min="0.8"
              max="1.8"
              step="0.05"
              value={surfaceContrast}
              onChange={(event) => setSurfaceContrast(Number(event.target.value))}
            />
          </label>
          <label>
            <span>饱和度 {surfaceSaturation.toFixed(2)}x</span>
            <input
              aria-label="卫星贴图饱和度"
              type="range"
              min="0.6"
              max="2.2"
              step="0.05"
              value={surfaceSaturation}
              onChange={(event) => setSurfaceSaturation(Number(event.target.value))}
            />
          </label>
          </>}
          {surfaceRenderMode !== "photo" && !isAtlas(surfaceRenderMode) && (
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
        </div>
      )}
      <div className={styles.renderSidebar} style={flatView?{display:"none"}:undefined}>
      <div className={styles.demControl}>
        <span>DEM 强化 {verticalExaggeration.toFixed(1)}x</span>
        <input
          aria-label="DEM 强化"
          type="range"
          min="0.8"
          max="4"
          step="0.1"
          value={verticalExaggeration}
          onChange={(event) => setVerticalExaggeration(Number(event.target.value))}
        />
        <div className={styles.exportRenderGroup}>
          <button className={styles.exportRenderBtn} type="button" onClick={() => exportImage("publication")} disabled={exportQuality !== null}>
            <Download size={15} />
            <span>{exportQuality === "publication" ? "准备中..." : "出版级"}</span>
          </button>
          <button className={styles.exportRenderBtn} type="button" onClick={() => exportImage("normal")} disabled={exportQuality !== null}>
            <Download size={15} />
            <span>{exportQuality === "normal" ? "导出中..." : "普通级"}</span>
          </button>
        </div>
        <button className={styles.exportRenderBtn} type="button" aria-label="岩石贴图" aria-pressed={rockTexturesEnabled}
          onClick={() => {
            const enabled = !rockTexturesEnabled;
            rockTexturesEnabledRef.current = enabled;
            setRockTexturesEnabled(enabled);
            rockPreviewsRef.current.forEach(preview => applyRockPreview(preview, enabled));
            needsDraw.current = true;
          }}>
          岩石贴图 · {rockTexturesEnabled ? "开" : "关"}
        </button>
        <button className={styles.exportRenderBtn} type="button" aria-pressed={demGrayMode}
          disabled={exportQuality !== null} onClick={() => setDemGrayMode(!demGrayMode)}>
          {demGrayMode ? "灰模 · 开" : "灰模 · 关"}
        </button>
        <button className={styles.exportRenderBtn} type="button" disabled={blenderBusy || waitingForBuildings} onClick={renderInBlender}>
          {blenderBusy ? "Blender 渲染中…" : waitingForBuildings ? "正在读取建筑…" : "Blender 出图"}
        </button>
        {blenderResult?.block === data && blenderResult.demGrayMode === demGrayMode && blenderResult.urban === urban && blenderResult.urbanData === urbanData && <div>
          <span>渲染网格 {blenderResult.meshLabel} · </span>
          {blenderResult.rockTexturesEnabled ? "已渲染：岩石贴图开 · " : "已渲染：纯色切面 · "}
          <a href={blenderResult.url} target="_blank" rel="noreferrer">查看成图</a>
          {" · "}<a href={blenderResult.url} download="GeoStudio-terrain.png">保存 PNG</a>
        </div>}
        {blenderError && <span role="alert">{blenderError}</span>}
      </div>
      <div className={styles.renderControls}>
        <details>
          <summary>相机</summary>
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
        </details>
        <details>
          <summary>灯光</summary>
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
        </details>
        <DemProcessingPanel
          current={displayGrid}
          baseElevation={originalGrid.minElevation}
          originalRelief={originalGrid.maxElevation - originalGrid.minElevation}
          canUndo={Boolean(history?.length)}
          onApply={(grid) => {
            const { elevations, minElevation, maxElevation } = grid;
            const next = { ...data, elevations, minElevation, maxElevation };
            if (displayGrid !== data) {
              next.elevations = sampleMesh(grid, data.elevations.length, data.elevations[0].length);
              const range = demElevationRange(next.elevations)!;
              next.minElevation = range.minElevation;
              next.maxElevation = range.maxElevation;
              surfaceGrids.set(next, grid);
            }
            setEdits({ source: originalData, history: [...(history ?? []).slice(-19), next] });
          }}
          onUndo={() => setEdits({ source: originalData, history: history?.slice(0, -1) ?? [] })}
          onReset={() => setEdits(undefined)}
        />
      </div>
      </div>
      <div className={styles.terrainLegend}>
        {data.demAttribution && <span>{data.demAttribution}</span>}
        <span>{sectionThickness.sourced === 0 && data.layers.length > 1
          ? "层界起伏为示意 · 地下形状未经实测"
          : "岩层界面为示意，产状与断层未建模"}</span>
        {data.geologyEvidence ? (
          <div className={styles.geologyEvidence}>
            {data.geologyEvidence === "column" ? `区域地层柱 · ${data.geologyLocation?.nearby ? "选区内邻近点" : "选区中心点"}`
              : data.geologyEvidence === "regional" ? "区域公开资料 · 四层示意 · 层序和厚度未实测"
                : data.geologyEvidence === "surface" ? `地表地质图${data.surfaceLithology ? ` · ${data.surfaceLithology}` : ""} · 地下按四层推测`
                  : "缺少可用地质记录 · 默认四层示意"}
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
            ? "地层名称来自 Macrostrat · 厚度未知 · 等厚示意"
            : "切面厚度为示意"}</span>
        {activeSurfaceTexture && (
          <span>
            <i className={styles.satelliteSwatch} />
            地表卫星贴图 · {activeSurfaceTexture.label}
          </span>
        )}
        {data.layers.map((layer, index) => {
          const { id: rock, match } = rockMaterialForLayer(layer);
          return (
            <span className={styles.rockLegendRow} key={`${index}-${layer.name}`}>
              <i style={{
                backgroundColor: layer.color,
                backgroundImage: rockTexturesEnabled ? `url(/api/rock-material/${rock}/BaseColor)` : undefined,
              }} />
              {index + 1}. {layer.name}
              {sectionThickness.hasColumn ? formatLayerThickness(layer.macrostratThickness, sectionThickness.values[index]) : null}
              {layer.rockBasis === "surface" ? " · 地表地质图"
                : layer.rockBasis === "inferred" ? " · 推测"
                  : layer.rockBasis === "name" ? " · 由地层名称识别"
                    : layer.rockBasis === "schematic" ? " · 示意" : null}
              {" · "}{!rockTexturesEnabled ? "纯色"
                : <a href={rockMaterialSource(rock)} target="_blank" rel="noreferrer">
                    {match === "specific" ? `${rockMaterials[rock].label}标本实拍贴图`
                      : match === "representative" ? `代表贴图 · ${rockMaterials[rock].label}`
                        : "岩性未确定 · 通用岩面"}
                  </a>
              }
            </span>
          );
        })}
      </div>
    </div>
  );
}
