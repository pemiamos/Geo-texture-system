"use client";

import React from "react";
import { Layers, Map, PenTool } from "lucide-react";
import styles from "./TopNav.module.css";

interface TopNavProps {
  activeMode: "cloud" | "local";
  onModeChange: (mode: "cloud" | "local") => void;
  resourcesOpen: boolean;
  onToggleResources: () => void;
}

export default function TopNav({ activeMode, onModeChange, resourcesOpen, onToggleResources }: TopNavProps) {
  return (
    <header className={styles.topNav}>
      <div className={styles.logo}>
        <span className={styles.logoIcon}>◮</span>
        <h1>GeoStudio</h1>
      </div>
      
      <div className={styles.modeSwitch}>
        <button 
          type="button"
          aria-pressed={activeMode === "cloud"}
          className={`${styles.modeBtn} ${activeMode === "cloud" ? styles.active : ""}`}
          onClick={() => onModeChange("cloud")}
        >
          <Map size={18} />
          <span>云端剖面推演</span>
        </button>
        <button 
          type="button"
          aria-pressed={activeMode === "local"}
          className={`${styles.modeBtn} ${activeMode === "local" ? styles.active : ""}`}
          onClick={() => onModeChange("local")}
        >
          <PenTool size={18} />
          <span>本地 SVG 填色</span>
        </button>
      </div>

      <button
        className={styles.resourcesBtn}
        type="button"
        aria-expanded={resourcesOpen}
        aria-controls="geology-resources"
        onClick={onToggleResources}
      >
        <Layers size={17} aria-hidden="true" />
        地质资源
      </button>
    </header>
  );
}
