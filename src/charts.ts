/** Pure chart types, data normalization, formatting, and SVG geometry helpers. */

export type ChartType = 'bar' | 'line' | 'pie' | 'doughnut' | 'radar' | 'polarArea';
export type LegendPosition = 'top' | 'bottom' | 'left' | 'right';
export type ChartShadow = 'none' | 'soft' | 'strong';

export type ChartValue = number | null;
type ChartInput = readonly ChartValue[] | string;
export interface ChartDataset {
  label: string;
  values: ChartInput;
  color?: string;
}
export interface ChartGoalLine {
  value: number;
  label?: string;
  color?: string;
  dash?: string;
  lineWidth?: number;
  showLabel?: boolean;
}
export interface ChartDisplayOptions {
  sparkline?: boolean;
  showLegend?: boolean;
  legendPosition?: LegendPosition;
  showTooltips?: boolean;
  showGrid?: boolean;
  showAxes?: boolean;
  showValuesList?: boolean;
  showValues?: boolean;
  stackBreakpoint?: number;
}
export interface ChartFormatOptions {
  prefix?: string;
  suffix?: string;
  decimals?: number;
  compact?: boolean;
}
export interface ChartStyleOptions {
  radius?: number;
  padding?: number;
  borderWidth?: number;
  shadow?: ChartShadow;
  hoverLift?: boolean;
  barRadius?: number;
  lineTension?: number;
  pointRadius?: number;
  areaFill?: boolean;
  fillOpacity?: number;
  cutout?: number;
  height?: number;
}
export interface ReportChartConfig {
  id?: string;
  type: ChartType;
  title?: string;
  description?: string;
  source?: string;
  labels: readonly string[] | string;
  datasets: readonly ChartDataset[];
  segmentColors?: readonly string[];
  goalLine?: ChartGoalLine;
  display?: ChartDisplayOptions;
  format?: ChartFormatOptions;
  style?: ChartStyleOptions;
  animate?: boolean;
  animationDuration?: number;
  span?: 1 | 2;
}
export interface ReportStat {
  label: string;
  value: string;
  delta?: string;
  trend?: 'up' | 'down' | 'neutral';
  sparkline?: ChartInput;
  color?: string;
}
export interface Point2D {
  x: number;
  y: number;
}
export interface NiceScale {
  min: number;
  max: number;
  step: number;
  ticks: number[];
}
export interface NormalizedDataset {
  label: string;
  values: ChartValue[];
  color: string;
}
export interface NormalizedChartData {
  type: ChartType;
  labels: string[];
  datasets: NormalizedDataset[];
  segmentColors: string[];
  arcValues: number[];
  arcTotal: number;
  scale: NiceScale;
}

const TYPES = new Set<ChartType>(['bar', 'line', 'pie', 'doughnut', 'radar', 'polarArea']);
export const DEFAULT_CHART_PALETTE: readonly string[] = [
  '#5261E9',
  '#0B998C',
  '#E44670',
  '#9980F5',
  '#279ED6',
  '#BF568C',
  '#65839B',
  '#89B744',
];
export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
export const isArcChart = (t: ChartType): boolean => t === 'pie' || t === 'doughnut' || t === 'polarArea';
// A blank cell is still a column. Never move later observations to an earlier date.
export const parseCsvLabels = (s: string): string[] => (s.trim() ? s.split(',').map((x) => x.trim()) : []);
const finite = (v: ChartValue): ChartValue => (Number.isFinite(v) ? v : null);
export const parseCsvNumbers = (s: string): ChartValue[] =>
  parseCsvLabels(s).map((token) => (token ? finite(Number(token)) : null));
export const resolveLabels = (x: readonly string[] | string): string[] =>
  typeof x === 'string' ? parseCsvLabels(x) : x.map((s) => s.trim());
export const resolveValues = (x: ChartInput): ChartValue[] =>
  typeof x === 'string' ? parseCsvNumbers(x) : x.map(finite);

const hex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');

/** Deterministic hue-rotated hex palette via RGB rotation around the neutral axis. */
export function buildHuePalette(seedHex: string, count: number): string[] {
  const s = seedHex.replace('#', '').trim();
  const h = s.length === 3 ? s.replace(/./g, '$&$&') : s;
  const ok = /^[0-9a-f]{6}$/i.test(h);
  const r = ok ? parseInt(h.slice(0, 2), 16) : 180;
  const g = ok ? parseInt(h.slice(2, 4), 16) : 35;
  const b = ok ? parseInt(h.slice(4, 6), 16) : 67;
  return Array.from({ length: Math.max(1, Math.floor(count)) }, (_, i) => {
    const a = (42 * i * Math.PI) / 180,
      c = Math.cos(a),
      u = (1 - c) / 3,
      q = Math.sin(a) / Math.sqrt(3);
    const rr = r * (c + u) + g * (u - q) + b * (u + q);
    const gg = r * (u + q) + g * (c + u) + b * (u - q);
    const bb = r * (u - q) + g * (u + q) + b * (c + u);
    return `#${hex(rr)}${hex(gg)}${hex(bb)}`;
  });
}

const fmtCache = new Map<string, Intl.NumberFormat>();
export function formatChartValue(value: ChartValue, format?: ChartFormatOptions): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const dec = clamp(Math.round(format?.decimals ?? 0), 0, 6),
    compact = Boolean(format?.compact);
  const key = `${dec}:${compact}`;
  let nf = fmtCache.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: compact ? 0 : dec,
      maximumFractionDigits: compact ? Math.max(1, dec) : dec,
      notation: compact ? 'compact' : 'standard',
    });
    fmtCache.set(key, nf);
  }
  return `${format?.prefix ?? ''}${nf.format(value)}${format?.suffix ?? ''}`;
}

const niceNum = (range: number, round: boolean) => {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(range)) || Number.MIN_VALUE,
    f = range / exp;
  return (
    (round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp
  );
};

export function computeNiceScale(
  values: readonly number[],
  { includeZero = false, targetTicks = 5 }: { includeZero?: boolean; targetTicks?: number } = {},
): NiceScale {
  const clean = values.filter(Number.isFinite);
  if (!clean.length) return { min: 0, max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] };
  let lo = Math.min(...clean, ...(includeZero ? [0] : [])),
    hi = Math.max(...clean, ...(includeZero ? [0] : []));
  if (lo === hi) {
    const pad = Math.abs(hi) * 0.2 || 1;
    if (!includeZero) lo -= pad;
    hi += pad;
  }
  // Integer tick indices avoid accumulated error and unbounded decimal
  // precision on very small scales.
  const intervals = clamp(Math.round(targetTicks) - 1, 1, 100);
  const step = niceNum(niceNum(hi - lo, false) / intervals, true);
  const first = Math.floor(lo / step),
    last = Math.ceil(hi / step);
  const min = first * step,
    max = last * step;
  const ticks = Array.from(
    { length: Math.min(256, last - first + 1) },
    (_, i) => Number(((first + i) * step).toPrecision(15)) || 0,
  );
  return { min, max, step, ticks };
}

export const polarPoint = (cx: number, cy: number, r: number, a: number): Point2D => ({
  x: cx + r * Math.cos(a - Math.PI / 2),
  y: cy + r * Math.sin(a - Math.PI / 2),
});
const fx = (n: number) => Number(n.toFixed(2));

export function arcSlicePath(
  cx: number,
  cy: number,
  oR: number,
  iR: number,
  start: number,
  end: number,
): string {
  const sw = end - start;
  if (oR <= 0 || sw <= 1e-4) return '';
  if (sw >= Math.PI * 2 - 1e-4) {
    const ring = (r: number, cw: number) =>
      `M ${fx(cx)} ${fx(cy - r)} A ${fx(r)} ${fx(r)} 0 1 ${cw} ${fx(cx)} ${fx(cy + r)} A ${fx(r)} ${fx(r)} 0 1 ${cw} ${fx(cx)} ${fx(cy - r)} Z`;
    return iR > 0 ? `${ring(oR, 1)} ${ring(iR, 0)}` : ring(oR, 1);
  }
  const l = sw > Math.PI ? 1 : 0,
    p1 = polarPoint(cx, cy, oR, start),
    p2 = polarPoint(cx, cy, oR, end);
  if (iR <= 0)
    return `M ${fx(cx)} ${fx(cy)} L ${fx(p1.x)} ${fx(p1.y)} A ${fx(oR)} ${fx(oR)} 0 ${l} 1 ${fx(p2.x)} ${fx(p2.y)} Z`;
  const p3 = polarPoint(cx, cy, iR, end),
    p4 = polarPoint(cx, cy, iR, start);
  return `M ${fx(p1.x)} ${fx(p1.y)} A ${fx(oR)} ${fx(oR)} 0 ${l} 1 ${fx(p2.x)} ${fx(p2.y)} L ${fx(p3.x)} ${fx(p3.y)} A ${fx(iR)} ${fx(iR)} 0 ${l} 0 ${fx(p4.x)} ${fx(p4.y)} Z`;
}

export function smoothLinePath(pts: readonly Point2D[], tension = 0.35): string {
  if (!pts.length) return '';
  const t = clamp(tension, 0, 1);
  if (!t || pts.length < 3) return pts.map((p, i) => `${i ? 'L' : 'M'} ${fx(p.x)} ${fx(p.y)}`).join(' ');
  let d = `M ${fx(pts[0].x)} ${fx(pts[0].y)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [p0, p1, p2, p3] = [
      pts[Math.max(0, i - 1)],
      pts[i],
      pts[i + 1],
      pts[Math.min(pts.length - 1, i + 2)],
    ];
    d += ` C ${fx(p1.x + ((p2.x - p0.x) * t) / 3)} ${fx(p1.y + ((p2.y - p0.y) * t) / 3)} ${fx(p2.x - ((p3.x - p1.x) * t) / 3)} ${fx(p2.y - ((p3.y - p1.y) * t) / 3)} ${fx(p2.x)} ${fx(p2.y)}`;
  }
  return d;
}

export function normalizeChartData(
  config: ReportChartConfig,
  hidden: ReadonlySet<number> = new Set(),
): NormalizedChartData {
  const type: ChartType = TYPES.has(config.type) ? config.type : 'bar';
  const rawL = resolveLabels(config.labels);
  const rawD = config.datasets.map((ds, i) => ({
    label: ds.label || `Series ${i + 1}`,
    values: resolveValues(ds.values),
    color: ds.color || DEFAULT_CHART_PALETTE[i % DEFAULT_CHART_PALETTE.length],
  }));
  const len = Math.max(rawL.length, ...rawD.map((d) => d.values.length));
  const labels = Array.from({ length: len }, (_, i) => rawL[i] || `Item ${i + 1}`);
  const datasets = rawD.map((d) => ({
    ...d,
    values: Array.from({ length: len }, (_, i) => d.values[i] ?? null),
  }));
  const slices = datasets[0]?.values;
  const arcValues = isArcChart(type) && slices?.every(v => v !== null)
    ? slices.map(v => Math.max(0, v))
    : [];
  const arcTotal = arcValues.reduce((a, b) => a + b, 0);
  const seed = datasets[0]?.color || DEFAULT_CHART_PALETTE[0],
    auto =
      config.datasets[0]?.color || len > DEFAULT_CHART_PALETTE.length
        ? buildHuePalette(seed, len)
        : DEFAULT_CHART_PALETTE;
  const segmentColors = labels.map((_, i) => config.segmentColors?.[i] || auto[i] || seed);
  const vals: number[] = [];
  if (type === 'polarArea') vals.push(...arcValues);
  else if (type !== 'pie' && type !== 'doughnut') {
    datasets.forEach((d, i) => {
      if (hidden.has(i)) return;
      for (const v of d.values) {
        if (v !== null) vals.push(type === 'radar' ? Math.max(0, v) : v);
      }
    });
    if (type !== 'radar' && config.goalLine && Number.isFinite(config.goalLine.value))
      vals.push(config.goalLine.value);
  }
  return {
    type,
    labels,
    datasets,
    segmentColors,
    arcValues,
    arcTotal,
    scale: computeNiceScale(vals, {
      includeZero: type !== 'line',
      targetTicks: type === 'radar' || type === 'polarArea' ? 4 : 5,
    }),
  };
}
