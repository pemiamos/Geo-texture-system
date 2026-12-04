"use client";

import type { DemAdjustment } from "../lib/dem-processing";
import styles from "./MapSelector.module.css";

const adjustments = [
  { value: "deepen", label: "加深" },
  { value: "lighten", label: "减淡" },
  { value: "smooth", label: "柔滑" },
] as const;

export interface DemBrushSettings {
  mode: DemAdjustment | null;
  strength: number;
  size: number;
}

interface Props {
  settings: DemBrushSettings;
  onChange: (settings: DemBrushSettings) => void;
  hasData: boolean;
  canUndo: boolean;
  message: string;
  onUndo: () => void;
  onReset: () => void;
}

export default function DemProcessingPanel({ settings, onChange, hasData, canUndo, message, onUndo, onReset }: Props) {
  const { mode, strength, size } = settings;
  return (
    <div>
      <h4>DEM 局部调整</h4>
      <p>在地块表面按住拖动。加深让山脊更高、沟谷更深，减淡收弱起伏，柔滑平顺细节。</p>
      <div className={styles.renderPresets} role="group" aria-label="地形画笔">
        {adjustments.map(({ value, label }) => (
          <button key={value} type="button" disabled={!hasData} aria-pressed={mode === value}
            onClick={() => onChange({ ...settings, mode: mode === value ? null : value })}>{label}</button>
        ))}
      </div>
      <label>画笔大小 {size}%
        <input type="range" min="4" max="36" value={size} aria-label="画笔大小"
          onChange={event => onChange({ ...settings, size: Number(event.target.value) })} />
      </label>
      <label>强度 {strength}%
        <input type="range" min="1" max="100" value={strength} aria-label="画笔强度"
          onChange={event => onChange({ ...settings, strength: Number(event.target.value) })} />
      </label>
      <div className={styles.demHistory} role="group" aria-label="调整记录">
        <button type="button" disabled={!canUndo} onClick={onUndo}>撤销</button>
        <button type="button" disabled={!canUndo} onClick={onReset}>恢复全部</button>
      </div>
      {(!hasData || message) && <p role="status">{hasData ? message : "该选区暂无有效 DEM。"}</p>}
    </div>
  );
}
