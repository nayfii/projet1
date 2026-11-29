/**
 * Charts in AI answers (finance and dashboard agents): a fenced code block whose language is `chart`,
 * holding a small JSON spec. Anything that does not match stays shown as text.
 *
 * Checked by hand rather than with zod: this runs in the browser for every answer, and zod (≈ 31 KB
 * gzip) would otherwise be part of the chat's first load (PERFORMANCE_BASELINE §4 item 6).
 */
export type ChartSpec = {
  type: "line" | "bar";
  title?: string;
  unit?: string;
  labels: string[];
  series: { name: string; values: number[] }[];
};

const isString = (value: unknown, max: number, min = 0): value is string => typeof value === "string" && value.length >= min && value.length <= max;
const optionalString = (value: unknown, max: number) => value === undefined || isString(value, max);

/** The spec, with only its known fields, or null when it does not match (one value per label, 1–3 series). */
export function toChartSpec(input: unknown): ChartSpec | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  if (raw.type !== "line" && raw.type !== "bar") return null;
  if (!optionalString(raw.title, 120) || !optionalString(raw.unit, 12)) return null;
  const labels = raw.labels;
  if (!Array.isArray(labels) || labels.length < 1 || labels.length > 24 || !labels.every((l) => isString(l, 40))) return null;
  const series = raw.series;
  if (!Array.isArray(series) || series.length < 1 || series.length > 3) return null;
  const clean: ChartSpec["series"] = [];
  for (const s of series) {
    if (!s || typeof s !== "object" || Array.isArray(s)) return null;
    const { name, values } = s as Record<string, unknown>;
    if (!isString(name, 60, 1) || !Array.isArray(values) || !values.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
    if (values.length !== labels.length) return null;
    clean.push({ name, values: values as number[] });
  }
  return {
    type: raw.type,
    ...(raw.title !== undefined ? { title: raw.title as string } : {}),
    ...(raw.unit !== undefined ? { unit: raw.unit as string } : {}),
    labels: labels as string[],
    series: clean,
  };
}

export function parseChartSpec(text: string): ChartSpec | null {
  try {
    return toChartSpec(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Clean axis ticks ("nice numbers") covering [min, max], always including 0. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (lo === hi) return [0, 1];
  const raw = (hi - lo) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? 10 * magnitude;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= hi + step * 1e-9; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}
