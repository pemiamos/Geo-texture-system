import { useEffect, useRef, useState } from "react";
import { mountainRamps, rampGradient, rampPositions, resolveRamp, type ColorRamp, type Ramp } from "../lib/atlas-surface";
import { loadSavedRamps, type SavedRamp } from "../lib/saved-ramps";
import styles from "./MapSelector.module.css";

const builtInIds = Object.keys(mountainRamps) as (keyof typeof mountainRamps)[];

type Props = {
  selected: Ramp;
  custom?: ColorRamp & { name?: string };
  onSelect: (id: Ramp) => void;
  onEdit: (ramp: ColorRamp & { name?: string }, expectedDraft?: ColorRamp) => void;
};

export default function MountainRampPicker({ selected, custom, onSelect, onEdit }: Props) {
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const current = resolveRamp(selected, custom);
  const positions = rampPositions(current);
  const [saved, setSaved] = useState<SavedRamp[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const title = selected === "custom" ? custom?.name ?? "临时色带" : mountainRamps[selected].name;
  const draft = selected === "custom" && custom && !custom.name;
  useEffect(() => {
    let active = true;
    loadSavedRamps().then(list => { if (active) setSaved(list); }).catch(() => {});
    return () => { active = false; };
  }, []);
  async function saveDraft() {
    if (!draft || saving) return;
    const trimmed = name.trim();
    if (!trimmed) { setMessage("请输入预设名称。"); return; }
    if (trimmed === "临时色带" || builtInIds.some(id => mountainRamps[id].name === trimmed)) {
      setMessage("这个名称已在使用，请换一个。");
      return;
    }
    const preset = { ...custom, name: trimmed };
    setSaving(true);
    try {
      setSaved(await loadSavedRamps(preset));
      onEdit(preset, custom);
      setNaming(false);
      setName("");
      setMessage(`已保存「${trimmed}」。`);
    } catch (error) {
      setMessage(error instanceof DOMException && error.name === "ConstraintError"
        ? "这个名称已在使用，请换一个。" : "当前浏览器无法保存预设，临时配色仍可使用。");
    } finally { setSaving(false); }
  }
  const closeMenu = () => {
    setNaming(false);
    setName("");
    setMessage("");
    if (menu.current) menu.current.open = false;
    trigger.current?.focus({ preventScroll: true });
  };

  // Insert between the most widely separated stops without changing the surrounding colors.
  const gaps = positions.slice(1).map((end, i) => end - positions[i]);
  const left = gaps.indexOf(Math.max(...gaps));
  const insertPercent = Math.round((positions[left] + positions[left + 1]) * 50);
  function editDraft(ramp: ColorRamp) {
    setMessage("");
    onEdit(ramp);
  }
  function addStop() {
    const position = insertPercent / 100;
    const fraction = (position - positions[left]) / gaps[left];
    const hex = [1, 3, 5].map(offset => {
      const a = parseInt(current.colors[left].slice(offset, offset + 2), 16);
      const b = parseInt(current.colors[left + 1].slice(offset, offset + 2), 16);
      return Math.round(a + (b - a) * fraction).toString(16).padStart(2, "0");
    }).join("");
    const colors = [...current.colors], stops = [...positions];
    colors.splice(left + 1, 0, "#" + hex);
    stops.splice(left + 1, 0, position);
    editDraft({ colors, stops });
  }

  return <div className={styles.rampPicker}>
    <span>山地色带 · {builtInIds.length + saved.length} 条</span>
    <details ref={menu} onToggle={e => {
      if (e.currentTarget.open) loadSavedRamps().then(setSaved).catch(() => {});
    }} onKeyDown={e => {
      if (e.key === "Escape" && menu.current?.open) { e.preventDefault(); closeMenu(); }
    }}>
      <summary ref={trigger} aria-label={`山地色带，当前为${title}`}>
        <span className={styles.rampChoice}>
          <span>{title}</span>
          <span className={styles.rampSwatch} style={{ background: rampGradient(current) }} />
        </span>
      </summary>
      <div className={styles.rampOptions} aria-label="可选色带" role="group">
        {saved.map(preset => <button key={"saved-" + preset.name} type="button" className={styles.rampChoice}
          aria-pressed={selected === "custom" && custom?.name === preset.name}
          onClick={() => { onEdit(preset); closeMenu(); }}>
          <span>{preset.name}</span>
          <span className={styles.rampSwatch} style={{ background: rampGradient(preset) }} />
        </button>)}
        {builtInIds.map(id => <button key={id} type="button" className={styles.rampChoice}
          aria-pressed={id === selected} onClick={() => { onSelect(id); closeMenu(); }}>
          <span>{mountainRamps[id].name}</span>
          <span className={styles.rampSwatch} style={{ background: rampGradient(resolveRamp(id, custom)) }} />
        </button>)}
      </div>
    </details>
    <details className={styles.rampEditor}>
      <summary>自定义色带</summary>
      <div className={styles.rampStops}>
        <small>从低海拔到高海拔排列，点击色块改色。</small>
        {current.colors.map((color, i) => {
          const interior = i > 0 && i < positions.length - 1;
          const percent = Math.round(positions[i] * 100);
          return <div key={i} className={styles.rampStop}>
            <input type="color" aria-label={`色标 ${i + 1} 颜色`} value={color} onChange={e =>
              editDraft({ colors: current.colors.map((c, n) => n === i ? e.target.value : c), stops: positions })} />
            <span>{percent}%</span>
            {interior ? <>
              <input type="range" aria-label={`色标 ${i + 1} 位置`} value={percent}
                min={Math.floor(positions[i - 1] * 100 + .00001) + 1}
                max={Math.ceil(positions[i + 1] * 100 - .00001) - 1}
                onChange={e => editDraft({ colors: current.colors, stops: positions.map((p, n) => n === i ? Number(e.target.value) / 100 : p) })} />
              <button type="button" aria-label={`删除色标 ${i + 1}`} onClick={() =>
                editDraft({ colors: current.colors.filter((_, n) => n !== i), stops: positions.filter((_, n) => n !== i) })}>删除</button>
            </> : <span>{i === 0 ? "最低处" : "最高处"}</span>}
          </div>;
        })}
        <button type="button" disabled={gaps[left] < .019999} onClick={addStop}>添加色标</button>
        {draft && (naming ? <form className={styles.rampSave} onSubmit={e => { e.preventDefault(); void saveDraft(); }}>
          <label>预设名称<input autoFocus value={name} onChange={e => { setName(e.target.value); setMessage(""); }} /></label>
          <button type="submit" disabled={saving}>保存</button>
          <button type="button" disabled={saving} onClick={() => { setNaming(false); setName(""); setMessage(""); }}>取消</button>
        </form> : <button type="button" onClick={() => { setNaming(true); setMessage(""); }}>保存为预设</button>)}
        {message && <small role="status">{message}</small>}
      </div>
    </details>
  </div>;
}
