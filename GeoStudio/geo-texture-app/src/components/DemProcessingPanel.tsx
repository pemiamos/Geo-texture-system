"use client";

import { useState } from "react";
import { minimumDemReliefMeters, processDem, type DemAdjustment } from "../lib/dem-processing";
import type { TerrainBlockData } from "./TerrainBlock3D";
import styles from "./MapSelector.module.css";

const adjustments = [
  { value: "deepen", label: "加深" },
  { value: "lighten", label: "减淡" },
  { value: "smooth", label: "柔滑" },
] as const;

interface Props {
  current: Pick<TerrainBlockData, "elevations" | "validDemSamples" | "minElevation" | "maxElevation">;
  baseElevation: number;
  originalRelief: number;
  canUndo: boolean;
  onApply: (result: ReturnType<typeof processDem>) => void;
  onUndo: () => void;
  onReset: () => void;
}

export default function DemProcessingPanel({ current, baseElevation, originalRelief, canUndo, onApply, onUndo, onReset }: Props) {
  const [strength, setStrength] = useState(35);
  const [message, setMessage] = useState("");
  const valid = current.validDemSamples;
  const hasData = !valid || valid.some(row => row.some(Boolean));

  const apply = (adjustment: DemAdjustment) => {
    const reliefFloor = Math.min(originalRelief, Math.max(minimumDemReliefMeters, originalRelief * .12));
    const currentRelief = current.maxElevation - current.minElevation;
    const requested = strength / 100;
    const amount = adjustment === "lighten" && currentRelief > 0
      ? Math.min(requested, Math.max(0, 1 - reliefFloor / currentRelief))
      : requested;
    const result = processDem(current.elevations, adjustment, amount, baseElevation, valid);
    if (result.maxElevation - result.minElevation < reliefFloor - 1e-8) {
      setMessage("这次调整会压平地形，请降低强度。");
      return;
    }
    if (result.affected) onApply(result);
    setMessage(amount < requested ? "已保留最低起伏，防止地形压平。"
      : result.affected ? "" : "当前地形没有可调整的起伏。");
  };

  return (
    <details>
      <summary>DEM 局部处理{canUndo ? " · 已应用" : ""}</summary>
      <label>强度 {strength}%
        <input type="range" min="1" max="100" value={strength}
          onChange={event => setStrength(Number(event.target.value))} />
      </label>
      <div className={styles.renderPresets} role="group" aria-label="地形调整">
        {adjustments.map(({ value, label }) => (
          <button key={value} type="button" disabled={!hasData} onClick={() => apply(value)}>{label}</button>
        ))}
      </div>
      <div className={styles.demHistory} role="group" aria-label="调整记录">
        <button type="button" disabled={!canUndo} onClick={() => { onUndo(); setMessage(""); }}>撤销</button>
        <button type="button" disabled={!canUndo} onClick={() => { onReset(); setMessage(""); }}>恢复全部</button>
      </div>
      {(!hasData || message) && <p role="status">{hasData ? message : "该选区暂无有效 DEM。"}</p>}
    </details>
  );
}
