// The parts of `bun run visual` that need no browser, so that tests cover them.

import { join } from "node:path";

/** How many pixels may differ (beyond the tolerance) before a view fails. */
export const MAX_DIFFERING = 8;
/** How far one colour channel may move, of 255, before a pixel counts as different (anti-aliasing). */
export const TOLERANCE = 16;

/** The reference file of a render: `<view>-<width>-<theme>.png`. */
export function referenceName(view: string, width: number, theme: string): string {
  return `${view}-${width}-${theme}.png`;
}

/**
 * Where the references of a platform live. Text and edges are drawn a little differently on each
 * system, so each keeps its own: `tests/visual/linux/` is the one CI compares against.
 */
export function referenceDir(root: string, platform: string): string {
  return join(root, "tests", "visual", platform);
}

export type Comparison = {
  reference: { width: number; height: number };
  render: { width: number; height: number };
  /** Pixels that differ by more than the tolerance in some channel; 0 when the sizes differ. */
  differing: number;
};

/**
 * Counts the pixels of two RGBA buffers of one size where some channel moved by more than
 * `tolerance`. It runs in the page, so it uses nothing outside itself.
 */
export function countDifferences(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  tolerance: number,
): number {
  let differing = 0;
  for (let i = 0; i + 3 < a.length; i += 4) {
    if (
      Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > tolerance ||
      Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)) > tolerance ||
      Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0)) > tolerance ||
      Math.abs((a[i + 3] ?? 0) - (b[i + 3] ?? 0)) > tolerance
    ) {
      differing++;
    }
  }
  return differing;
}

/** A view passes when its size is unchanged and no more than `limit` pixels differ. */
export function passes(comparison: Comparison, limit = MAX_DIFFERING): boolean {
  const { reference, render, differing } = comparison;
  const sameSize = reference.width === render.width && reference.height === render.height;
  return sameSize && differing <= limit;
}

/** One view's line: `PASS home-390-light: 0 px differ`, or `FAIL ...` with the size or the count. */
export function resultLine(
  name: string,
  comparison: Comparison | null,
  limit = MAX_DIFFERING,
): string {
  if (comparison === null) return `FAIL ${name}: no reference (bun run visual --update)`;
  const { reference, render, differing } = comparison;
  if (reference.width !== render.width || reference.height !== render.height) {
    return `FAIL ${name}: size ${render.width}x${render.height}, reference ${reference.width}x${reference.height}`;
  }
  const line = `${name}: ${differing} px differ`;
  return passes(comparison, limit) ? `PASS ${line}` : `FAIL ${line} (limit ${limit} px)`;
}

/** The arguments of the run: `--update` writes the references; anything else is refused. */
export function parseArguments(args: readonly string[]): { update: boolean } | null {
  if (args.length === 0) return { update: false };
  if (args.length === 1 && args[0] === "--update") return { update: true };
  return null;
}
