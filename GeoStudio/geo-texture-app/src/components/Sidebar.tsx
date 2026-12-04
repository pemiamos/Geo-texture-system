"use client";

import React, { useState } from "react";
import styles from "./Sidebar.module.css";
import geologicAgesData from "../config/geologic_ages.json";
import lithologyData from "../config/lithology-patterns.json";
import { ChevronDown, ChevronRight } from "lucide-react";
import Image from "next/image";
import { isRockMaterialId, rockMapUrl, rockMaterials, rockMaterialSource } from "../lib/rock-materials";

const resourceSections = [
  { id: "rock", label: "岩层贴图" },
  { id: "era", label: "年代颜色" },
  { id: "lithology", label: "岩性纹理" },
] as const;

const materialIds = Object.keys(rockMaterials).filter(isRockMaterialId);
const lithologyByCategory = lithologyData.reduce((groups, item) => {
  (groups[item.category] ??= []).push(item);
  return groups;
}, {} as Record<string, typeof lithologyData>);

interface SidebarProps {
  open: boolean;
  svgMode: boolean;
  selectedEra: string | null;
  onSelectEra: (era: string) => void;
  selectedLithology: string | null;
  onSelectLithology: (lithology: string) => void;
}

export default function Sidebar({
  open,
  svgMode,
  selectedEra,
  onSelectEra,
  selectedLithology,
  onSelectLithology,
}: SidebarProps) {
  const [activeTab, setActiveTab] = useState<(typeof resourceSections)[number]["id"]>(svgMode ? "era" : "rock");
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const toggleCategory = (cat: string) => {
    setExpandedCategories(prev => ({ ...prev, [cat]: !prev[cat] }));
  };

  return (
    <aside className={styles.sidebar} id="geology-resources" aria-label="地质资源" hidden={!open}>
      <div className={styles.tabs} role="group" aria-label="资源类别">
        {resourceSections.map(({ id, label }) => (
          <button key={id} type="button" className={styles.tabBtn}
            aria-pressed={activeTab === id} onClick={() => setActiveTab(id)}>
            {label}
          </button>
        ))}
      </div>

      <div className={styles.scrollArea} key={activeTab}>
        {open && activeTab === "rock" && (
          <>
            <p className={styles.resourceHint}>三维地块按岩性匹配材质。打开地块后，可在预览上方查看每层的岩性和贴图来源。</p>
            <ul className={styles.rockGrid}>
              {materialIds.map(id => {
                const material = rockMaterials[id];
                return (
                  <li key={id}>
                    <a className={styles.rockCard} href={rockMaterialSource(id)} target="_blank" rel="noreferrer"
                      aria-label={`${material.label} · 查看贴图来源`}>
                      <Image src={rockMapUrl(id, "BaseColor")} alt="" width={122} height={64} unoptimized />
                      <strong>{material.label}</strong>
                      <small>{"fallback" in material ? "代表纹理" : "查看来源"}</small>
                    </a>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {activeTab !== "rock" && !svgMode && <p className={styles.resourceHint}>用于「本地 SVG 填色」。</p>}
        {activeTab === "era" && (
          <div className={styles.colorGrid}>
            {geologicAgesData.map((era) => (
              <button
                type="button"
                key={era.symbol}
                className={`${styles.eraCard} ${selectedEra === era.hex ? styles.selected : ""}`}
                aria-pressed={selectedEra === era.hex}
                disabled={!svgMode}
                onClick={() => onSelectEra(era.hex)}
              >
                <span className={styles.colorSwatch} style={{ backgroundColor: era.hex }}>
                  <span>{era.symbol}</span>
                </span>
                <span className={styles.eraInfo}>
                  <span className={styles.eraName}>{era.name}</span>
                  <span className={styles.eraCode}>
                    CMYK: {(() => {
                      if (!era.cmyk) return "0, 0, 0, 0";
                      const c = parseInt(era.cmyk[0] || "0") * 10;
                      const m = parseInt(era.cmyk[1] || "0") * 10;
                      const y = parseInt(era.cmyk[2] || "0") * 10;
                      const k = era.cmyk[3] ? parseInt(era.cmyk[3]) * 10 : 0;
                      return `${c}-${m}-${y}-${k}`;
                    })()}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        {activeTab === "lithology" && (
          <div className={styles.lithologyList}>
            {Object.entries(lithologyByCategory).map(([category, items]) => (
              <div key={category} className={styles.categoryGroup}>
                <button
                  type="button"
                  className={styles.categoryHeader} 
                  aria-expanded={!!expandedCategories[category]}
                  onClick={() => toggleCategory(category)}
                >
                  {expandedCategories[category] ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <span>{category}</span>
                  <span className={styles.badge}>{items.length}</span>
                </button>
                
                {expandedCategories[category] && (
                  <div className={styles.itemsGrid}>
                    {items.map(item => (
                      <button
                        type="button"
                        key={item.id}
                        className={`${styles.lithologyCard} ${selectedLithology === item.id ? styles.selected : ""}`}
                        aria-pressed={selectedLithology === item.id}
                        disabled={!svgMode}
                        onClick={() => onSelectLithology(item.id)}
                        title={item.name}
                      >
                        <span className={styles.patternPreview}>
                          <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                            <rect width="100" height="100" fill="#dce2e9" />
                            <rect width="100" height="100" fill={`url(#${item.id})`} />
                          </svg>
                        </span>
                        <span className={styles.itemName}>{item.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
