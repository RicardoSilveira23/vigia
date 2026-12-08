// R283: the scale and the worst day of a chart of a share of requests per day. Plain functions, no I/O.
import { scaleTop } from "./scale";

/** A limit of the check, in percent of requests. */
export interface ShareLimit {
  readonly name: "Warning" | "Bad";
  readonly value: number;
}

/** A day of the chart: its share in percent of its requests, null for a day without requests or data. */
export interface ShareDay {
  readonly key: string;
  readonly label: string;
  readonly requests: number;
  readonly count: number;
}

/** The share of a day in percent, null when it had no requests. */
export function shareOfDay(day: {
  readonly requests: number;
  readonly count: number;
}): number | null {
  return day.requests <= 0 ? null : (Math.min(day.count, day.requests) / day.requests) * 100;
}

/**
 * R283: the top of the axis is the next round step above the larger of the worst day and 1.05 times
 * the Warning limit. A limit above the top is neither drawn nor named; the others come back, lowest first.
 */
export function shareScale(
  shares: Iterable<number | null>,
  limits: readonly ShareLimit[],
): { readonly top: number; readonly limits: readonly ShareLimit[] } {
  const warning = limits.find((l) => l.name === "Warning");
  const top = scaleTop([...shares, warning === undefined ? null : warning.value * 1.05]);
  return { top, limits: limits.filter((l) => l.value <= top).sort((a, b) => a.value - b.value) };
}

/** R283: the day with the largest share (the earliest on a tie), or null when no day had requests. */
export function worstDay(
  days: readonly ShareDay[],
): { readonly day: ShareDay; readonly share: number } | null {
  let worst: { day: ShareDay; share: number } | null = null;
  for (const day of days) {
    const share = shareOfDay(day);
    if (share !== null && (worst === null || share > worst.share)) worst = { day, share };
  }
  return worst;
}

/** A share in percent to two decimals, without trailing zeros past the first: "1.51", "0.08", "2". */
export function sharePercent(value: number): string {
  return String(Number(value.toFixed(2)));
}
