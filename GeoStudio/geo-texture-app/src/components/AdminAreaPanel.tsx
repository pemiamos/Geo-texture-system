"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { GeoJSONSource, Map as MapboxMap, MapLayerMouseEvent } from "mapbox-gl";
import type { FeatureCollection } from "geojson";
import { adminLevels, adminMapFrame, type AdminArea, type AdminGeometry } from "../lib/admin-boundaries";
import { loadAdminLibraryAreas, loadAdminLibraryIndex, type AdminLibraryRecord } from "../lib/admin-library";
import { adminBoundaryPng, adminBoundarySvg, downloadAdminMap, renderAdminTerrain, type AdminMapAppearance } from "../lib/admin-map-export";
import { initialAtlas } from "../lib/atlas-surface";
import MountainRampPicker from "./MountainRampPicker";
import styles from "./MapSelector.module.css";

const sourceId = "administrative-areas";
const fillId = "administrative-area-fill";
const lineId = "administrative-area-line";
const pointId = "administrative-area-point";

function searchAreas<T extends { name: string; code: string; aliases?: string }>(items: T[], search: string) {
  if (!search) return items;
  return items.flatMap(item => {
    const name = item.name.toLowerCase();
    const code = item.code.toLowerCase();
    if (name === search || code === search) return [{ item, rank: 0 }];
    if (name.startsWith(search) || code.startsWith(search)) return [{ item, rank: 1 }];
    if (name.includes(search)) return [{ item, rank: 2 }];
    if (item.aliases?.toLowerCase().includes(search)) return [{ item, rank: 3 }];
    return [];
  }).sort((a, b) => a.rank - b.rank).map(result => result.item);
}

interface Props {
  open: boolean;
  mapRef: RefObject<MapboxMap | null>;
  onClose: () => void;
  onCreateTerrainBlock: (area: AdminArea) => void;
  creatingTerrainBlock: boolean;
}

export default function AdminAreaPanel({ open, mapRef, onClose, onCreateTerrainBlock, creatingTerrainBlock }: Props) {
  const [imported, setImported] = useState<AdminArea[]>([]);
  const [mode, setMode] = useState<"library" | "imported">("library");
  const [library, setLibrary] = useState<{ index: AdminLibraryRecord[]; overview: AdminArea[] }>();
  const [libraryError, setLibraryError] = useState("");
  const [libraryRetry, setLibraryRetry] = useState(0);
  const [libraryGroup, setLibraryGroup] = useState<{ chunk: string; areas: AdminArea[] }>();
  const [scope, setScope] = useState("");
  const [loadingArea, setLoadingArea] = useState("");
  const areaRequest = useRef(0);
  const [level, setLevel] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [showChildren, setShowChildren] = useState(true);
  const [showNames, setShowNames] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [outputMode, setOutputMode] = useState<"2d" | "3d">("2d");
  const [appearance, setAppearance] = useState<AdminMapAppearance>({ style: "relief", ramp: initialAtlas.ramp, color: "#78a076" });
  const [rendering, setRendering] = useState(false);
  const [notice, setNotice] = useState("");
  const [terrain, setTerrain] = useState<{ blob: Blob; url: string; attribution: string }>();
  const request = useRef<AbortController | null>(null);
  const index = useMemo(() => library?.index ?? [], [library]);
  const entries = useMemo(() => new Map(index.map(entry => [entry.id, entry])), [index]);
  const areas = useMemo(() => {
    if (mode === "imported") return imported;
    return [...new Map([...(library?.overview ?? []), ...(libraryGroup?.areas ?? [])].map(area => [area.id, area])).values()];
  }, [imported, library, libraryGroup, mode]);
  const selected = areas.find(area => area.id === selectedId);
  const selectedEntry = mode === "library" ? entries.get(selectedId) : undefined;
  const childRecords = useMemo(() => selectedEntry ? index.filter(item => item.parent === selectedEntry.id) : [], [index, selectedEntry]);
  const children = useMemo(() => {
    if (!selected) return [];
    if (mode === "imported") return selected.code ? areas.filter(area => area.id !== selected.id && area.parentCode === selected.code) : [];
    const childIds = new Set(childRecords.map(child => child.id));
    return areas.filter(area => childIds.has(area.id));
  }, [areas, childRecords, mode, selected]);
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    const matchesLevel = (item: { level: string }) => level === "all" || item.level === level;
    if (mode === "imported") return searchAreas(imported.filter(matchesLevel), search);
    const options = index.filter(matchesLevel);
    if (search) return searchAreas(options, search);
    return options.filter(item => level !== "all" && !scope || item.parent === scope);
  }, [imported, index, level, mode, query, scope]);
  const frame = selected?.geometry.type !== "Point" && selected ? adminMapFrame(selected.bounds) : undefined;
  const showRamp = appearance.style === "relief" || appearance.style === "mixed";
  const canBuildBlock = Boolean(selected && frame && selected.bounds.east - selected.bounds.west <= 180 &&
    selected.bounds.north <= 85.05 && selected.bounds.south >= -85.05);
  const mapFeatures = useMemo<FeatureCollection<AdminGeometry>>(() => {
    const visible = new Set(filtered.map(item => item.id));
    return { type: "FeatureCollection", features: areas.filter(area => visible.has(area.id) || area.id === selectedId)
      .map(area => ({ type: "Feature", id: area.id, geometry: area.geometry,
        properties: { key: area.id, selected: area.id === selectedId } })) };
  }, [areas, filtered, selectedId]);

  const clearTerrain = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setRendering(false);
    setTerrain(undefined);
    setNotice("");
  }, []);

  const choose = useCallback((area: AdminArea, fit = false) => {
    clearTerrain();
    setSelectedId(area.id);
    if (!fit) return;
    const { west, south, east, north } = area.bounds;
    const map = mapRef.current;
    if (area.geometry.type === "Point") {
      map?.easeTo({ center: [west, south], zoom: Math.max(map.getZoom(), 13), duration: 300 });
    } else if (map && east - west <= 180) {
      const { clientWidth, clientHeight } = map.getContainer();
      const padding = clientWidth > 720 ? { left: 405, right: 40, top: 40, bottom: 40 }
        : { left: 28, right: 40, top: 25, bottom: Math.min(clientHeight * .52, 375) };
      map.fitBounds([[west, south], [east, north]], { padding, retainPadding: false, maxZoom: 15, duration: 420 });
    }
  }, [clearTerrain, mapRef]);

  const chooseLibrary = useCallback(async (entry: AdminLibraryRecord, fit = true) => {
    const serial = ++areaRequest.current;
    setLoadingArea(entry.name);
    setNotice("");
    try {
      const group = libraryGroup?.chunk === entry.chunk ? libraryGroup :
        { chunk: entry.chunk, areas: await loadAdminLibraryAreas(entry.chunk) };
      if (serial !== areaRequest.current) return;
      const area = group.areas.find(item => item.id === entry.id);
      if (!area) throw Error("这个区划的面边界暂时无法读取。");
      setLibraryGroup(group);
      choose(area, fit);
    } catch (error) {
      if (serial === areaRequest.current) setNotice(error instanceof Error ? error.message : "读取区界失败。");
    } finally {
      if (serial === areaRequest.current) setLoadingArea("");
    }
  }, [choose, libraryGroup]);

  const switchMode = (next: "library" | "imported") => {
    if (mode === next) return;
    areaRequest.current++;
    setLoadingArea("");
    clearTerrain();
    setMode(next);
    setLevel("all");
    setQuery("");
    setSelectedId("");
  };

  useEffect(() => {
    if (!open || library) return;
    let active = true;
    void Promise.all([loadAdminLibraryIndex(), loadAdminLibraryAreas("overview")]).then(([index, overview]) => {
      if (active) setLibrary({ index, overview });
    }, () => { if (active) setLibraryError("内置区划目录暂时无法读取。"); });
    return () => { active = false; };
  }, [open, library, libraryRetry]);

  useEffect(() => () => { if (terrain) URL.revokeObjectURL(terrain.url); }, [terrain]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (open) return () => request.current?.abort();
  }, [open]);

  useEffect(() => {
    const map = mapRef.current;
    if (!open || !map) return;
    const hit = (event: MapLayerMouseEvent) => {
      const id = event.features?.[0]?.properties?.key;
      const entry = mode === "library" ? entries.get(id) : undefined;
      if (entry) void chooseLibrary(entry, false);
      else {
        const area = areas.find(candidate => candidate.id === id);
        if (area) choose(area);
      }
    };
    const setup = () => {
      if (map.getSource(sourceId)) return;
      if (!map.isStyleLoaded()) return;
      map.addSource(sourceId, { type: "geojson", data: mapFeatures });
      map.addLayer({ id: fillId, source: sourceId, type: "fill", filter: ["==", ["geometry-type"], "Polygon"], paint: {
        "fill-color": ["case", ["==", ["get", "selected"], true], "#19845f", "#58a78a"],
        "fill-opacity": ["case", ["==", ["get", "selected"], true], .27, .09],
      } });
      map.addLayer({ id: lineId, source: sourceId, type: "line", filter: ["==", ["geometry-type"], "Polygon"], paint: {
        "line-color": ["case", ["==", ["get", "selected"], true], "#1c5844", "#4c8f7b"],
        "line-width": ["case", ["==", ["get", "selected"], true], 3, 1],
      } });
      map.addLayer({ id: pointId, source: sourceId, type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: {
        "circle-radius": ["case", ["==", ["get", "selected"], true], 6, 4],
        "circle-color": "#19845f", "circle-stroke-width": 1.5, "circle-stroke-color": "#ffffff",
      } });
    };
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (source) source.setData(mapFeatures); else setup();
    map.on("style.load", setup);
    map.on("idle", setup);
    map.on("click", fillId, hit);
    map.on("click", pointId, hit);
    return () => {
      map.off("style.load", setup);
      map.off("idle", setup);
      map.off("click", fillId, hit);
      map.off("click", pointId, hit);
    };
  }, [open, mapRef, mapFeatures, areas, choose, chooseLibrary, entries, mode]);

  useEffect(() => {
    if (open) return;
    const map = mapRef.current;
    if (!map?.getSource(sourceId)) return;
    for (const id of [pointId, lineId, fillId]) if (map.getLayer(id)) map.removeLayer(id);
    map.removeSource(sourceId);
  }, [open, mapRef]);

  async function importFiles(files: File[]) {
    if (!files.length) return;
    setImporting(true);
    setImportNotice("");
    const added: AdminArea[] = [];
    const messages: string[] = [];
    try {
      const { readAdminShapefile } = await import("../lib/admin-shapefile");
      for (const file of files) {
        try {
          const result = await readAdminShapefile(file);
          added.push(...result.areas);
          messages.push(...result.skipped);
        } catch (error) {
          messages.push(`${file.name} · ${error instanceof Error ? error.message : "无法读取 ZIP"}`);
        }
      }
      if (added.length) {
        switchMode("imported");
        setImported(current => [...new Map([...current, ...added].map(area => [area.id, area])).values()]);
        setLevel(added[0].level);
        setQuery("");
        choose(added[0], true);
      }
      setImportNotice([added.length ? `已读取 ${added.length} 个区划或点位` : "导入失败", ...messages].join(" · "));
    } catch {
      setImportNotice("暂时无法加载 SHP 读取功能，请刷新页面后重试。");
    } finally {
      setImporting(false);
    }
  }

  async function downloadBoundary(format: "svg" | "png") {
    if (!selected || !frame) return;
    setNotice("");
    const svg = new Blob([adminBoundarySvg(selected, showChildren ? children : [], showNames, frame)], { type: "image/svg+xml;charset=utf-8" });
    try {
      downloadAdminMap(format === "svg" ? svg : await adminBoundaryPng(svg, frame), `${selected.name}-区划界线.${format}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "界线导出失败。");
    }
  }

  async function previewTerrain() {
    if (!selected || !frame) return;
    clearTerrain();
    const controller = new AbortController();
    request.current = controller;
    setRendering(true);
    setNotice(appearance.style === "solid" ? "正在绘制纯色区划…" : "正在读取底图并按区界裁切…");
    try {
      const result = await renderAdminTerrain(selected, frame, appearance, controller.signal, progress => {
        if (!controller.signal.aborted) setNotice(`正在读取卫星影像 ${progress.loaded} / ${progress.total}`);
      });
      if (controller.signal.aborted) return;
      setTerrain({ ...result, url: URL.createObjectURL(result.blob) });
      setNotice("");
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "二维制图预览失败。");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setRendering(false);
        if (controller.signal.aborted) setNotice("");
      }
    }
  }

  return <aside className={styles.adminPanel} aria-label="行政区划出图" id="admin-area-panel" hidden={!open}>
    <header>
      <h3>行政区划出图</h3>
      <button type="button" className={styles.controlBtn} onClick={() => { if (rendering) clearTerrain(); onClose(); }}>关闭</button>
    </header>
    {imported.length > 0 && <div className={styles.adminActions} role="group" aria-label="区划来源">
      <button type="button" className={styles.controlBtn} aria-pressed={mode === "library"} onClick={() => switchMode("library")}>内置区划</button>
      <button type="button" className={styles.controlBtn} aria-pressed={mode === "imported"} onClick={() => switchMode("imported")}>已导入区划</button>
    </div>}
    {mode === "library" && !library && <div>
      <p role="status">{libraryError || "正在读取内置区划…"}</p>
      {libraryError && <button type="button" className={styles.controlBtn} onClick={() => { setLibraryError(""); setLibraryRetry(count => count + 1); }}>重试</button>}
    </div>}
    {(mode === "imported" || library) && <>
      <div className={styles.adminFilters}>
        <label>区划层级<select value={level} onChange={event => setLevel(event.target.value)}>
          <option value="all">全部层级</option>
          {adminLevels.filter(item => (mode === "library" ? index : imported).some(area => area.level === item))
            .map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label>搜索区划<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="名称或代码" /></label>
      </div>
      {mode === "library" && scope && !query.trim() && <nav className={styles.adminActions} aria-label="当前浏览范围">
        <button type="button" className={styles.controlBtn} onClick={() => { setScope(entries.get(scope)?.parent ?? ""); setLevel("all"); }}>返回上一级</button>
        <span>{entries.get(scope)?.name}</span>
      </nav>}
      {loadingArea && <p role="status">正在读取{loadingArea}的边界…</p>}
      <div className={styles.adminMatches} role="group" aria-label="区划搜索结果">
        {filtered.slice(0, 40).map(area => <button type="button" key={area.id} aria-pressed={area.id === selectedId} onClick={() => {
          if ("chunk" in area) void chooseLibrary(area); else choose(area, true);
        }}><span>{area.name}</span><small>{"chunk" in area && area.parent ? `${entries.get(area.parent)?.name ?? ""} · ` : ""}{area.level}
          {"geometry" in area && area.geometry.type === "Point" ? " · 点位" : ""}</small></button>)}
        {filtered.length === 0 && <p>没有匹配的区划。</p>}
        {filtered.length > 40 && <p>还有 {filtered.length - 40} 项，可输入名称或代码缩小范围。</p>}
      </div>
    </>}
    {!selected && notice && <p role="status">{notice}</p>}
    {selected && <section className={styles.adminOutput} aria-label="当前区划">
      <h4>{selected.name}</h4>
      <p>{[selected.level, selected.code, selected.source].filter(Boolean).join(" · ")}</p>
      {selected.sourceUrl && <p><a href={selected.sourceUrl} target="_blank" rel="noreferrer">区界资料来源{selected.sourceLicense ? ` · ${selected.sourceLicense}` : ""}</a></p>}
      {childRecords.length > 0 && <div className={styles.adminActions}>
        <button type="button" className={styles.controlBtn} onClick={() => { setScope(selected.id); setLevel("all"); setQuery(""); }}>查看下一级区划</button>
      </div>}
      {frame ? <>
        <div className={styles.adminModeSwitch} role="group" aria-label="制作方式">
          <button type="button" className={styles.controlBtn} aria-pressed={outputMode === "2d"}
            onClick={() => setOutputMode("2d")}>二维制图</button>
          <button type="button" className={styles.controlBtn} aria-pressed={outputMode === "3d"} onClick={() => {
            if (rendering) clearTerrain();
            setOutputMode("3d");
          }}>三维制作</button>
        </div>
        {outputMode === "3d" ? <>
          <p>{canBuildBlock ? "沿实际区界裁切地表、侧壁和底部，沿用原来的三维工作区。" : "此区划超出目前支持的三维地形范围，可使用二维制图。"}</p>
          <div className={styles.adminActions}>
            <button type="button" className={styles.actionBtn} disabled={!canBuildBlock || creatingTerrainBlock || Boolean(loadingArea)}
              onClick={() => {
                setNotice("");
                try { onCreateTerrainBlock(selected); }
                catch (error) { setNotice(error instanceof Error ? error.message : "无法使用此区界生成地块。"); }
              }}>{creatingTerrainBlock ? "正在生成地块…" : "生成 3D 地块"}</button>
          </div>
        </> : <>
        <div className={styles.adminOptions}>
          <label><input type="checkbox" checked={showChildren} disabled={!children.length} onChange={event => setShowChildren(event.target.checked)} /> 下一级边界</label>
          <label><input type="checkbox" checked={showNames} onChange={event => setShowNames(event.target.checked)} /> 区划名称</label>
        </div>
        <div className={styles.adminActions}>
          <button type="button" className={styles.controlBtn} onClick={() => void downloadBoundary("svg")}>区划 SVG</button>
          <button type="button" className={styles.controlBtn} onClick={() => void downloadBoundary("png")}>区划 PNG</button>
        </div>
        <label>二维底图<select value={appearance.style} onChange={event => {
          const style = event.target.value as AdminMapAppearance["style"];
          clearTerrain();
          setAppearance(current => ({ ...current, style }));
        }}>
          <option value="relief">高程色带与山影</option>
          <option value="mixed">高程设色叠加卫星</option>
          <option value="satellite">卫星影像</option>
          <option value="solid">纯色填充</option>
        </select></label>
        {showRamp && <MountainRampPicker selected={appearance.ramp} custom={appearance.customRamp}
          onSelect={ramp => { clearTerrain(); setAppearance(current => ({ ...current, ramp })); }}
          onEdit={(customRamp, expectedDraft) => {
            if (!expectedDraft) clearTerrain();
            setAppearance(current => expectedDraft && (current.ramp !== "custom" || current.customRamp !== expectedDraft)
              ? current : { ...current, ramp: "custom", customRamp });
          }} />}
        {appearance.style === "solid" && <label className={styles.adminFillColor}>填充颜色
          <input type="color" value={appearance.color} onChange={event => {
            const color = event.target.value;
            clearTerrain();
            setAppearance(current => ({ ...current, color }));
          }} />
        </label>}
        <div className={styles.adminActions}>
          <button type="button" className={styles.actionBtn} disabled={rendering || Boolean(loadingArea)} onClick={() => void previewTerrain()}>预览二维图</button>
          {terrain && <button type="button" className={styles.controlBtn} onClick={() => downloadAdminMap(terrain.blob, `${selected.name}-二维图.png`)}>保存二维 PNG</button>}
        </div>
        {terrain && <figure className={styles.adminPreview}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the preview is a locally generated blob */}
          <img src={terrain.url} alt={`${selected.name}的透明二维图预览`} />
          <figcaption>{terrain.attribution}</figcaption>
        </figure>}
        </>}
      </> : <p>此记录只有点位。导入同一区划的面边界后可裁切出图。</p>}
      {notice && <p role="status">{notice}</p>}
    </section>}
    <details className={styles.adminImport}>
      <summary>导入自有 SHP</summary>
      <label>导入 SHP 压缩包
        <input type="file" accept=".zip,.shz" multiple disabled={importing} onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void importFiles(files);
        }} />
      </label>
      <p>选择含 .shp、.dbf 和 .prj 的 ZIP。</p>
    </details>
    {(importing || importNotice) && <p role="status">{importing ? "正在读取区划文件…" : importNotice}</p>}
  </aside>;
}
