export type ThicknessRange = { min?: number; max?: number };
type SectionLayer = { macrostratThickness?: ThicknessRange };

export function getThicknessRange(min: unknown, max: unknown): ThicknessRange {
  const positive = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100_000;
  const lower = positive(min) ? min : undefined;
  const upper = positive(max) ? max : undefined;
  return lower !== undefined && upper !== undefined && lower > upper ? {} : { min: lower, max: upper };
}

export function getSectionThickness(layers: SectionLayer[]) {
  const values = layers.map(({ macrostratThickness: range }) => {
    const { min, max } = getThicknessRange(range?.min, range?.max);
    return min !== undefined && max !== undefined ? (min + max) / 2 : min ?? max;
  });
  const known = values.flatMap(value => value === undefined ? [] : [value]).sort((a, b) => a - b);
  const middle = Math.floor(known.length / 2);
  const placeholder = known.length === 0 ? 1 : (known[middle] + known[Math.floor((known.length - 1) / 2)]) / 2;
  const weights = values.map(value => value ?? placeholder);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const hasColumn = layers.some(layer => layer.macrostratThickness !== undefined);
  return {
    fractions: weights.map(weight => weight / total),
    sourced: known.length,
    hasColumn,
    values,
  };
}
