import type { Threshold } from "./chart";
import type { VitalsDay } from "./read-store";
import { plain, type TermKey, withTerm } from "./terms";

export const NO_VITALS_NOTE =
  "No browser-measured data has been stored for this site (it may have no browser-analytics tag).";
export const UNIT_NOTE =
  "Cloudflare does not document the unit of the browser timings. They are taken as microseconds and shown in milliseconds or seconds.";
export const NO_THRESHOLD_NOTE =
  "Page load time has no published threshold, so no line is drawn for it.";
export const MONTH_NOTE =
  "Each month shows the middle value of its daily figures, not a figure measured over the whole month.";

const BYTE_UNITS = [
  { name: "B", size: 1 },
  { name: "kB", size: 1_000 },
  { name: "MB", size: 1_000_000 },
  { name: "GB", size: 1_000_000_000 },
] as const;

function scaled(value: number, unit: number): string {
  if (unit === 0) return String(value > 0 ? Math.max(1, Math.round(value)) : Math.round(value));
  return String(Number((value / (BYTE_UNITS[unit]?.size ?? 1)).toFixed(2)));
}

/** The index of the decimal unit (B, kB, MB, GB) that writes `value` with a number below 1,000. */
export function byteUnit(value: number): number {
  let unit = 0;
  while (unit < BYTE_UNITS.length - 1 && Number(scaled(value, unit)) >= 1000) unit++;
  return unit;
}

/** `value` in the unit at index `unit`: whole bytes, or up to two decimals of kB, MB or GB. */
export function formatBytesIn(value: number, unit: number): string {
  if (value === 0) return "0 B";
  return `${scaled(value, unit)} ${BYTE_UNITS[unit]?.name ?? "B"}`;
}

/** Decimal units: 999 B, 1 kB, 1.5 MB. */
export function formatBytes(value: number): string {
  return formatBytesIn(value, byteUnit(value));
}

/** The median of the figures; null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? high : (low + high) / 2;
}

interface Metric {
  readonly id: string;
  /** The entry of the table of terms that names the metric. */
  readonly term: TermKey;
  /** The heading: the plain name, with the technical term in brackets where there is one. */
  readonly label: string;
  /** The plain name alone. */
  readonly name: string;
  /** The metric's name in the collector's run-log notes. */
  readonly runLabel: string;
  readonly pick: (day: VitalsDay) => number | null;
  /** From the stored figure to the displayed one. */
  readonly convert: (stored: number) => number;
  readonly text: (value: number) => string;
  /** The published "good" threshold in the displayed unit; null when there is none. */
  readonly threshold: Threshold | null;
}

const seconds = (v: number) => `${v.toFixed(2)} s`;
const millis = (v: number) => `${Math.round(v)} ms`;

export const METRICS: readonly Metric[] = [
  {
    id: "lcp",
    term: "speed",
    runLabel: "LCP",
    label: withTerm("speed"),
    name: plain("speed"),
    pick: (d) => d.lcpUs,
    convert: (v) => v / 1_000_000,
    text: seconds,
    threshold: { value: 2.5, label: `${plain("good")}: 2.5 s` },
  },
  {
    id: "inp",
    term: "responsiveness",
    runLabel: "INP",
    label: withTerm("responsiveness"),
    name: plain("responsiveness"),
    pick: (d) => d.inpUs,
    convert: (v) => v / 1_000,
    text: millis,
    threshold: { value: 200, label: `${plain("good")}: 200 ms` },
  },
  {
    id: "cls",
    term: "visualStability",
    runLabel: "CLS",
    label: withTerm("visualStability"),
    name: plain("visualStability"),
    pick: (d) => d.cls,
    convert: (v) => v,
    text: (v) => v.toFixed(3),
    threshold: { value: 0.1, label: `${plain("good")}: 0.1` },
  },
  {
    id: "page-load",
    term: "pageLoad",
    runLabel: "page load time",
    label: withTerm("pageLoad"),
    name: plain("pageLoad"),
    pick: (d) => d.pageLoadUs,
    convert: (v) => v / 1_000_000,
    text: seconds,
    threshold: null,
  },
];

const _percentage = (v: number) => `${v.toFixed(1)}%`;

/**
 * R42: whether the last successful vitals run recorded one metric as not provided: for every site
 * ("LCP unavailable: ..."), for this site ("<site>: LCP, INP, CLS unavailable (...)"), or the whole
 * site ("<site>: unavailable (...)"). The run log keeps the notes of one run joined with "; ".
 */
export function metricRefused(notes: string | null, site: string, runLabel: string): boolean {
  if (notes === null) return false;
  const prefix = `${site}: `;
  return notes.split("; ").some((note) => {
    if (note.startsWith(`${runLabel} unavailable: `)) return true;
    if (!note.startsWith(prefix)) return false;
    if (note.startsWith(`${prefix}unavailable (`)) return true;
    const end = note.indexOf(" unavailable (", prefix.length);
    return end >= 0 && note.slice(prefix.length, end).split(", ").includes(runLabel);
  });
}
