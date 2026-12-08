// The parts of `bun run visual` that need no browser, so that tests can cover them (R246 to R250).

export type SizeName = "desktop" | "phone";
export type ThemeName = "light" | "dark";

export const SIZES: Record<SizeName, { width: number; height: number }> = {
  desktop: { width: 1280, height: 900 },
  phone: { width: 393, height: 852 },
};
export const THEMES: readonly ThemeName[] = ["light", "dark"];

/** The views, in the order they are drawn. A null path is found on the page before it (the first page row). */
export const VIEWS: readonly { name: string; path: string | null }[] = [
  { name: "overview", path: "/" },
  { name: "traffic", path: "/site/example.com" },
  { name: "pages", path: "/site/example.com?tab=pages" },
  { name: "page", path: null },
  { name: "health", path: "/site/example.com?tab=health" },
  { name: "status", path: "/status" },
];

/** The share of pixels that may differ before a view fails, as a fraction (0.1 %). */
export const THRESHOLD = 0.001;
/** How far one colour channel may move, of 255, before a pixel counts as different (anti-aliasing). */
export const TOLERANCE = 16;

/** R246: the reference file of a render, `<view>-<size>-<theme>.png`. */
export function referenceName(view: string, size: SizeName, theme: ThemeName): string {
  return `${view}-${size}-${theme}.png`;
}

export type Comparison = {
  /** Width and height of the reference and of the render. */
  reference: { width: number; height: number };
  render: { width: number; height: number };
  /** Pixels that differ by more than the tolerance in some channel; 0 when the sizes differ. */
  differing: number;
};

/**
 * R247: compares two RGBA buffers of the same size and counts the pixels where some channel moved by
 * more than `tolerance`. It runs in the page, so it uses nothing outside itself.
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

export type Verdict = { ok: boolean; share: number; sizeChanged: boolean };

/** R248: a view passes when its size is unchanged and no more than `threshold` of its pixels differ. */
export function verdict(comparison: Comparison, threshold = THRESHOLD): Verdict {
  const { reference, render, differing } = comparison;
  const sizeChanged = reference.width !== render.width || reference.height !== render.height;
  const total = Math.max(1, reference.width * reference.height);
  const share = sizeChanged ? 1 : differing / total;
  return { ok: !sizeChanged && share <= threshold, share, sizeChanged };
}

/** R249: one view's line: `PASS overview-desktop-light 0.000 %`, or `FAIL ...` with the size or the diff file. */
export function resultLine(
  name: string,
  comparison: Comparison | null,
  threshold = THRESHOLD,
  diffFile: string | null = null,
): string {
  if (comparison === null) return `FAIL ${name}: no reference (run bun run visual --update)`;
  const result = verdict(comparison, threshold);
  const { reference, render } = comparison;
  if (result.sizeChanged) {
    return `FAIL ${name}: size ${render.width}x${render.height}, reference ${reference.width}x${reference.height}`;
  }
  const percent = `${(result.share * 100).toFixed(3)} %`;
  if (result.ok) return `PASS ${name}: ${percent} differ`;
  return `FAIL ${name}: ${percent} differ (${comparison.differing} px, limit ${(threshold * 100).toFixed(3)} %)${diffFile === null ? "" : `, diff ${diffFile}`}`;
}

/** R250: the arguments of the run: `--update` writes the references; anything else is refused. */
export function parseArguments(args: readonly string[]): { update: boolean } | null {
  if (args.length === 0) return { update: false };
  if (args.length === 1 && args[0] === "--update") return { update: true };
  return null;
}
