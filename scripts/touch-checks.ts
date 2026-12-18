// The parts of `bun run touch` that need no browser, so that tests can cover them (R241).

/** A style rule as the page reports it: its selector and the media conditions around it. */
export type RuleInfo = { selector: string; media: string[] };

/** Whether a media condition is exactly `(hover: hover)`: not `(any-hover: hover)`, nor negated or combined. */
export function isHoverCondition(condition: string): boolean {
  return condition.replace(/\s+/g, "").toLowerCase() === "(hover:hover)";
}

/** The selectors with a `:hover` that no `(hover: hover)` media condition guards. */
export function unguardedHoverRules(rules: RuleInfo[]): string[] {
  return rules
    .filter((rule) => rule.selector.includes(":hover"))
    .filter((rule) => !rule.media.some(isHoverCondition))
    .map((rule) => rule.selector);
}

/** Whether a drag moved a readout: at least `least` different readings, the last unlike the first. */
export function followedFinger(readings: string[], least = 3): boolean {
  const first = readings[0];
  const last = readings[readings.length - 1];
  return new Set(readings).size >= least && first !== undefined && first !== last;
}

/** Evenly spaced points from one fraction of a box's width to another, along its middle line. */
export function dragPoints(
  box: { x: number; y: number; width: number; height: number },
  from: number,
  to: number,
  moves: number,
): { x: number; y: number }[] {
  const y = box.y + box.height / 2;
  return Array.from({ length: moves + 1 }, (_, index) => ({
    x: box.x + box.width * (from + ((to - from) * index) / moves),
    y,
  }));
}

/** The port in the first line of the browser's `DevToolsActivePort` file, or null while it is not there. */
export function debuggingPort(file: string): number | null {
  const first = file.split("\n")[0]?.trim() ?? "";
  if (!/^[0-9]+$/.test(first)) return null;
  const port = Number(first);
  return port >= 1 && port <= 65535 ? port : null;
}

/** One scenario's line: `PASS R238: ...`, or `FAIL R238: ... (what was seen)`. */
export function resultLine(id: string, what: string, seen: string | null): string {
  return seen === null ? `PASS ${id}: ${what}` : `FAIL ${id}: ${what} (${seen})`;
}

/** One computed style of one element, as the page reports it (R256). */
export type StyleRecord = {
  /** The size of the window: `phone` or `desktop`. */
  viewport: string;
  /** The address of the page. */
  page: string;
  /** The element, by its id or its tag and classes. */
  item: string;
  /** What the element is: `cards`, `card titles`, `units`, `column heads`, `rows`, `row figures`. */
  role: string;
  property: string;
  value: string;
};

/** A role whose elements do not look alike on a page size: the values seen and where. */
export type Mismatch = {
  viewport: string;
  role: string;
  property: string;
  values: { value: string; where: string[] }[];
};

/** The roles the run measures; each must be found on every window size, or its selector has gone stale. */
export const STYLE_ROLES = [
  "cards",
  "card heads",
  "card titles",
  "units",
  "column heads",
  "rows",
  "row figures",
  "chart readouts",
  "readout days",
  "readout figures",
  "readout earlier figures",
  "readout swatches",
  "chart bars",
] as const;

/**
 * The cards the one card rule does not describe, with the reason. A card with no title keeps its own
 * markup (the look doc, Parts > Card), so these are left out of every role of the cards.
 */
export const CARD_EXCEPTIONS: { selector: string; why: string }[] = [
  {
    selector: ".card:not(:has(> .card-head))",
    why: "no title: the totals, the check cards, the facts, the Pages list and a path's chart have their own markup",
  },
  {
    selector: ".measure-card",
    why: "the Traffic measure card holds the measures to pick from, in place of a title",
  },
];

/** The records of one role and property that disagree, per window size; nothing when the elements look alike. */
export function styleMismatches(records: StyleRecord[]): Mismatch[] {
  const groups = new Map<string, StyleRecord[]>();
  for (const record of records) {
    const key = [record.viewport, record.role, record.property].join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const found: Mismatch[] = [];
  for (const group of groups.values()) {
    const [first] = group;
    if (first === undefined || new Set(group.map((r) => r.value)).size < 2) continue;
    const values = new Map<string, string[]>();
    for (const record of group) {
      values.set(record.value, [
        ...(values.get(record.value) ?? []),
        `${record.page} ${record.item}`,
      ]);
    }
    found.push({
      viewport: first.viewport,
      role: first.role,
      property: first.property,
      values: [...values].map(([value, where]) => ({ value, where })),
    });
  }
  return found;
}

/** The roles that have fewer than two elements on a window size: nothing to compare, so a selector has gone stale. */
export function unmeasuredRoles(records: StyleRecord[], viewports: string[]): string[] {
  return viewports.flatMap((viewport) =>
    STYLE_ROLES.filter(
      (role) => records.filter((r) => r.viewport === viewport && r.role === role).length < 2,
    ).map((role) => `${role} on ${viewport}`),
  );
}

/** One claim or floor of the sweep and how many elements it checked on one page (R243). */
export type ClaimCount = { claim: string; checked: number };

/** The claims and floors that checked no element on any page of the sweep: their selector has gone stale, or no view draws what they claim. */
export function vacuousClaims(counts: ClaimCount[]): string[] {
  const total = new Map<string, number>();
  for (const { claim, checked } of counts) total.set(claim, (total.get(claim) ?? 0) + checked);
  return [...total].filter(([, checked]) => checked === 0).map(([claim]) => claim);
}

/** What the run says when elements of one role differ: the first few differences, each with where it was seen. */
export function mismatchText(found: Mismatch[], shown = 3): string {
  const part = (m: Mismatch) =>
    `${m.viewport} ${m.role} ${m.property}: ${m.values
      .map(
        (v) =>
          `${v.value} at ${v.where.slice(0, 2).join(", ")}${v.where.length > 2 ? ` and ${v.where.length - 2} more` : ""}`,
      )
      .join(" vs ")}`;
  const more = found.length > shown ? `; and ${found.length - shown} more` : "";
  return `${found.slice(0, shown).map(part).join("; ")}${more}`;
}

// ---------------------------------------------------------------------------------------------
// What the rendered page shows: colour, type, targets, layout, motion, focus and the readings.
// The page reports plain records; these functions say which of them break a requirement.
// ---------------------------------------------------------------------------------------------

/** The failures one check found, as the line the run prints: the first few, then how many more. */
export function failureText(
  failures: string[],
  shown = Number(process.env.VIGIA_TOUCH_SHOWN ?? 3),
): string | null {
  if (failures.length === 0) return null;
  const more = failures.length > shown ? `; and ${failures.length - shown} more` : "";
  return `${failures.slice(0, shown).join("; ")}${more}`;
}

/** A colour as red, green and blue from 0 to 255 and an alpha from 0 to 1. */
export type Rgba = [number, number, number, number];

function alphaOf(text: string | undefined): number {
  if (text === undefined) return 1;
  return text.endsWith("%") ? Number(text.slice(0, -1)) / 100 : Number(text);
}

/** A colour as the browser reports a computed value: `rgb()`, `rgba()`, `color(srgb ...)` or `transparent`; else null. */
export function parseColour(text: string): Rgba | null {
  const value = text.trim().toLowerCase();
  if (value === "transparent") return [0, 0, 0, 0];
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(
    value,
  );
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alphaOf(rgb[4])];
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)$/.exec(
    value,
  );
  if (srgb) {
    return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, alphaOf(srgb[4])];
  }
  return null;
}

/** Whether two computed colours are the same to the eye (within one step a channel). */
export function sameColour(a: string, b: string): boolean {
  const [x, y] = [parseColour(a), parseColour(b)];
  if (x === null || y === null) return false;
  return x.every((channel, i) => Math.abs(channel - (y[i] ?? 0)) <= (i === 3 ? 0.01 : 1));
}

/** One colour over another: what the eye sees of `top` on `under`. */
export function blend(top: Rgba, under: Rgba): Rgba {
  const alpha = top[3] + under[3] * (1 - top[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const channel = (i: 0 | 1 | 2) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
}

function luminance([red, green, blue]: Rgba): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/** The contrast ratio of two opaque colours, from 1 to 21. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** A piece of text as the page draws it. */
export type TextSample = {
  where: string;
  item: string;
  text: string;
  /** The computed text colour (the fill of an SVG text). */
  color: string;
  /** The computed background colours from the text's element up to the first opaque one. */
  layers: string[];
  /** The element's own opacity times every ancestor's. */
  opacity: number;
  size: number;
  weight: number;
};

/** Text of 24 px, or of 18.66 px in bold (700), needs 3:1; the rest 4.5:1 (WCAG 2.1, 1.4.3). */
export function neededContrast(size: number, weight: number): number {
  return size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
}

/** The contrast of a text against what it sits on, counting the opacity above it; null when a colour cannot be read. */
export function textContrast(sample: TextSample): number | null {
  const colour = parseColour(sample.color);
  const layers = sample.layers.map(parseColour);
  if (colour === null || layers.some((layer) => layer === null)) return null;
  // The page's own ground is the canvas: white when no layer is opaque.
  let ground: Rgba = [255, 255, 255, 1];
  for (const layer of [...layers].reverse()) ground = blend(layer as Rgba, ground);
  const ink = blend([colour[0], colour[1], colour[2], colour[3] * sample.opacity], ground);
  return contrastRatio(ink, ground);
}

/**
 * Text the contrast run leaves out, as selectors with the reason. Nothing is left out for being
 * hard to fix: the status-class marks (c2xx to c5xx, I6) are fills, not text, so none is listed.
 */
export const CONTRAST_EXCEPTIONS: { selector: string; why: string }[] = [];

/** The texts that do not reach their contrast, one line each. */
export function contrastFailures(samples: TextSample[]): string[] {
  const found: string[] = [];
  for (const sample of samples) {
    const ratio = textContrast(sample);
    const label = `${sample.where} ${sample.item} "${sample.text}"`;
    if (ratio === null) {
      found.push(`${label} has a colour that cannot be read`);
      continue;
    }
    const needed = neededContrast(sample.size, sample.weight);
    if (ratio < needed) found.push(`${label} is ${ratio.toFixed(2)}:1, needs ${needed}:1`);
  }
  return found;
}

/** The type sizes and weights of the look doc (R377, R376). */
export const TYPE_SIZES = [12, 13, 14, 15, 16, 21, 24, 30, 42, 46, 56, 64];
export const TYPE_WEIGHTS = [400, 600];

/** The texts set in a size or weight outside the scale, one line each. */
export function typeFailures(samples: TextSample[]): string[] {
  return samples
    .filter((s) => !TYPE_SIZES.includes(s.size) || !TYPE_WEIGHTS.includes(s.weight))
    .map((s) => `${s.where} ${s.item} "${s.text}" is ${s.size}px at ${s.weight}`);
}

/** A control or link as the page draws it. */
export type TargetSample = {
  where: string;
  /** The width of the window. */
  window: number;
  item: string;
  height: number;
};

/** The least height of a target: 44 px below 700 px of window, 36 px from 700 px (R147). */
export function targetNeed(window: number): number {
  return window < 700 ? 44 : 36;
}

/** The targets shorter than they must be, one line each. */
export function targetFailures(samples: TargetSample[]): string[] {
  return samples
    .filter((s) => s.height < targetNeed(s.window) - 0.5)
    .map(
      (s) => `${s.where} ${s.item} is ${s.height.toFixed(1)}px tall, needs ${targetNeed(s.window)}`,
    );
}

export type Box = { left: number; right: number; top: number; bottom: number };

type Where = { where: string; narrow: boolean };

/** One measure of the layout of a page; `where` names the page and window, `narrow` is below 700 px. */
export type LayoutRecord = Where &
  (
    | { kind: "page"; scrollWidth: number; clientWidth: number }
    | { kind: "inside"; item: string; box: Box; card: Box; spill: number }
    | {
        kind: "row";
        item: string;
        box: Box;
        card: Box;
        head: boolean;
        last: boolean;
        endsCard: boolean;
      }
    | { kind: "cells"; item: string; cells: { item: string; box: Box }[] }
    | {
        kind: "figure";
        item: string;
        column: string;
        right: number;
        height: number;
        lineHeight: number;
      }
    | { kind: "cap"; item: string; long: boolean; short: boolean; wrapped: boolean }
  );

/** Whether two boxes share more than a pixel of area. */
export function overlap(a: Box, b: Box): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
  );
}

/** What is wrong in the layout (R155, R244, R245 and the figures of the look doc "9,999,999"), one line each. */
export function layoutFailures(records: LayoutRecord[]): string[] {
  const found: string[] = [];
  const columns = new Map<string, { item: string; right: number }[]>();
  for (const r of records) {
    if (r.kind === "page") {
      if (r.scrollWidth > r.clientWidth + 1)
        found.push(
          `${r.where}: the page scrolls sideways (${r.scrollWidth} px in ${r.clientWidth})`,
        );
    } else if (r.kind === "inside") {
      const past = Math.max(r.card.left - r.box.left, r.box.right - r.card.right);
      if (past > 1)
        found.push(`${r.where} ${r.item} sticks out of its card by ${past.toFixed(0)} px`);
      else if (r.spill > 1)
        found.push(`${r.where} ${r.item} has text ${r.spill.toFixed(0)} px past its box`);
    } else if (r.kind === "row") {
      const [left, right] = [r.box.left - r.card.left, r.card.right - r.box.right];
      // A column head is no row: it keeps the card's padding and has no divider of its own.
      if (!r.head && (Math.abs(left - 1) > 2 || Math.abs(right - 1) > 2))
        found.push(
          `${r.where} ${r.item} is ${left.toFixed(0)} and ${right.toFixed(0)} px in from its card, not full width`,
        );
      const need = r.head ? 36 : 44;
      if (r.box.bottom - r.box.top < need - 0.5)
        found.push(
          `${r.where} ${r.item} is ${(r.box.bottom - r.box.top).toFixed(1)} px tall, needs ${need}`,
        );
      if (r.last && r.endsCard && Math.abs(r.card.bottom - r.box.bottom - 1) > 2)
        found.push(
          `${r.where} ${r.item} ends ${(r.card.bottom - r.box.bottom).toFixed(0)} px above its card's bottom edge`,
        );
    } else if (r.kind === "cells") {
      for (const [i, a] of r.cells.entries())
        for (const b of r.cells.slice(i + 1))
          if (overlap(a.box, b.box))
            found.push(`${r.where} ${r.item}: ${a.item} and ${b.item} overlap`);
    } else if (r.kind === "figure") {
      if (r.height > r.lineHeight * 1.5)
        found.push(`${r.where} ${r.item} wraps onto a second line`);
      const key = `${r.where}\u0000${r.column}`;
      columns.set(key, [...(columns.get(key) ?? []), { item: r.item, right: r.right }]);
    } else if (r.kind === "cap") {
      const [want, unwanted] = r.narrow ? [r.short, r.long] : [r.long, r.short];
      if (!want || unwanted)
        found.push(
          `${r.where} ${r.item} should show the ${r.narrow ? "short word and hide the long one" : "long words and hide the short one"}`,
        );
      if (r.wrapped) found.push(`${r.where} ${r.item} wraps onto a second line`);
    }
  }
  for (const [key, figures] of columns) {
    const rights = figures.map((f) => f.right);
    const spread = Math.max(...rights) - Math.min(...rights);
    if (spread > 1)
      found.push(
        `${key.split("\u0000")[0]} ${key.split("\u0000")[1]}: figures end ${spread.toFixed(0)} px apart, not in one column`,
      );
  }
  return found;
}

/** One check of a computed style or a size on the rendered page. */
export type StyleCheck = Where &
  (
    | {
        kind: "radius";
        item: string;
        value: string;
        role: "card" | "control" | "tab" | "inner" | "";
      }
    | { kind: "shadow"; item: string; current: boolean }
    | { kind: "colour"; item: string; what: string; value: string; expected: string }
    | { kind: "value"; item: string; what: string; value: string; expected: string }
    | { kind: "atleast"; item: string; what: string; value: number; min: number }
    | { kind: "equal"; item: string; what: string; values: number[] }
  );

/** The corner radii of the look doc (R377): square, the mark's 2, the inner 5, the control's 6, the card's 8, and a circle. */
export const RADII = ["0px", "2px", "5px", "6px", "8px", "50%"];
const ROLE_RADIUS = {
  card: "8px 8px 8px 8px",
  control: "6px 6px 6px 6px",
  inner: "5px 5px 5px 5px",
  // A tab rounds its top corners only, so its underline stays straight.
  tab: "5px 5px 0px 0px",
} as const;

/** What is wrong in the computed styles (R377 radii and the one shadow, R157, R162, R243, R244), one line each. */
export function styleFailures(records: StyleCheck[]): string[] {
  const found: string[] = [];
  for (const r of records) {
    const at = `${r.where} ${r.kind === "equal" || r.kind === "atleast" || "item" in r ? r.item : ""}`;
    if (r.kind === "radius") {
      const corners = r.value.split(" ");
      const want = r.role === "" ? null : ROLE_RADIUS[r.role];
      if (corners.some((c) => !RADII.includes(c)))
        found.push(`${at} has the corner radius ${r.value}, not one of ${RADII.join(", ")}`);
      else if (want !== null && r.value !== want)
        found.push(`${at} (a ${r.role}) has the radius ${r.value}, not ${want}`);
    } else if (r.kind === "shadow") {
      if (!r.current) found.push(`${at} has a shadow, and only the selected segment may`);
    } else if (r.kind === "colour") {
      if (!sameColour(r.value, r.expected))
        found.push(`${at} ${r.what} is ${r.value}, not ${r.expected}`);
    } else if (r.kind === "value") {
      if (r.value !== r.expected) found.push(`${at} ${r.what} is ${r.value}, not ${r.expected}`);
    } else if (r.kind === "atleast") {
      if (r.value < r.min - 0.5)
        found.push(`${at} ${r.what} is ${r.value.toFixed(1)}, needs ${r.min}`);
    } else if (r.kind === "equal") {
      if (Math.max(...r.values) - Math.min(...r.values) > 1)
        found.push(`${at} ${r.what} differs: ${r.values.map((v) => v.toFixed(0)).join(" vs ")}`);
    }
  }
  return found;
}

/** An animation the page started on load, as it reports it. */
export type AnimationRecord = {
  item: string;
  name: string;
  /** In milliseconds. */
  duration: number;
  delay: number;
  easing: string[];
  iterations: number;
  properties: string[];
};

/** The properties an entrance may change: never one that moves the layout (R146). */
export const MOTION_PROPERTIES = ["opacity", "transform", "clipPath"];

/** What is wrong with the entrances (R146): 120 to 400 ms, ease-out, once, on a property that does not move the layout. */
export function animationFailures(records: AnimationRecord[]): string[] {
  if (records.length === 0) return ["no animation started on load, so there is nothing to read"];
  const found: string[] = [];
  for (const r of records) {
    const at = `${r.item} ${r.name}`;
    if (r.duration < 120 || r.duration > 400)
      found.push(`${at} lasts ${r.duration} ms, not 120 to 400`);
    if (r.delay > 100) found.push(`${at} starts after ${r.delay} ms`);
    if (r.iterations !== 1) found.push(`${at} repeats ${r.iterations} times`);
    if (r.easing.some((e) => e !== "ease-out"))
      found.push(`${at} eases ${r.easing.join(", ")}, not ease-out`);
    const moving = r.properties.filter((p) => !MOTION_PROPERTIES.includes(p));
    if (moving.length > 0) found.push(`${at} changes ${moving.join(", ")}`);
  }
  return found;
}

/** An element that has a transition, with the properties and the durations (in milliseconds) it names. */
export type TransitionRecord = { item: string; properties: string[]; durations: number[] };

/** The properties a state change may fade: colours and opacity, never a size or a position (R146). */
export const TRANSITION_PROPERTIES = ["background-color", "border-bottom-color", "opacity"];

/** What is wrong with the transitions (R77, R146): each within 120 ms, on a colour or an opacity. */
export function transitionFailures(records: TransitionRecord[]): string[] {
  const found: string[] = [];
  for (const r of records) {
    if (r.durations.some((d) => d > 120))
      found.push(`${r.item} takes ${Math.max(...r.durations)} ms to change, over 120`);
    const loose = r.properties.filter((p) => !TRANSITION_PROPERTIES.includes(p));
    if (loose.length > 0) found.push(`${r.item} changes ${loose.join(", ")}`);
  }
  return found;
}

/** An element that moves under `prefers-reduced-motion: reduce`, which nothing may. */
export type ReducedRecord = { item: string; animation: string; transition: string };

/** One line per element that still has an animation or a transition under reduced motion (R77). */
export function reducedFailures(records: ReducedRecord[]): string[] {
  return records.map(
    (r) =>
      `${r.item} still has ${r.animation !== "none" ? `the animation ${r.animation}` : `a transition of ${r.transition}`} under reduced motion`,
  );
}

/** The outline an element shows, as the page computes it. */
export type Ring = { style: string; width: number; colour: string };

/** Why an outline is not the focus ring (2 px solid in the accent colour), or null when it is. */
export function ringFault(ring: Ring, accent: string): string | null {
  if (ring.style === "none" || ring.width < 2)
    return `no focus ring (outline ${ring.style} ${ring.width}px)`;
  if (!sameColour(ring.colour, accent)) return `a focus ring of ${ring.colour}, not the accent`;
  return null;
}

/** The reading beside a bucket after a tap (null when it is not shown), the plot it sits in and the readout line's text. */
export type ReadingSample = { where: string; text: string; reading: Box | null; plot: Box };

/** What is wrong with a tap on a chart (R83, R105): the readout names a bucket, and a reading that is shown stays inside the plot. */
export function readingFailures(samples: ReadingSample[]): string[] {
  const found: string[] = [];
  for (const s of samples) {
    if (s.text.trim() === "") found.push(`${s.where}: the readout line is empty after the tap`);
    if (
      s.reading !== null &&
      (s.reading.left < s.plot.left - 1 || s.reading.right > s.plot.right + 1)
    )
      found.push(
        `${s.where}: the reading runs ${Math.max(s.plot.left - s.reading.left, s.reading.right - s.plot.right).toFixed(0)} px out of the plot`,
      );
  }
  return found;
}

/** A figure's number: `4,000` as 4000, `1.2K` as 1200, `3,482 visits` as 3482; null when there is none. */
export function figureValue(text: string): number | null {
  const m = /^\s*([\d,]*\.?\d+)\s*([KMB])?/i.exec(text);
  if (m === null) return null;
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? "").toUpperCase() as "K" | "M" | "B"] ?? 1;
  return Number((m[1] ?? "").replaceAll(",", "")) * scale;
}

/** A chart's plot: where its marks sit against the box they are drawn in, and the top of its value axis. */
export type ChartSample = {
  where: string;
  item: string;
  boxTop: number;
  boxBottom: number;
  markTop: number;
  markBottom: number;
  topLabel: string;
  peak: string | null;
};

/** What is wrong with a chart's headroom: a mark outside its box, or an axis that ends below the peak. */
export function chartFailures(samples: ChartSample[]): string[] {
  const found: string[] = [];
  for (const s of samples) {
    if (s.markTop < s.boxTop - 0.5)
      found.push(
        `${s.where} ${s.item}: the highest mark is ${(s.boxTop - s.markTop).toFixed(1)} above the plot`,
      );
    if (s.markBottom > s.boxBottom + 0.5)
      found.push(
        `${s.where} ${s.item}: the lowest mark is ${(s.markBottom - s.boxBottom).toFixed(1)} below the plot`,
      );
    const [top, peak] = [figureValue(s.topLabel), s.peak === null ? null : figureValue(s.peak)];
    if (top === null)
      found.push(`${s.where} ${s.item}: the top of the axis "${s.topLabel}" is not a figure`);
    else if (peak !== null && top < peak)
      found.push(`${s.where} ${s.item}: the axis ends at ${s.topLabel}, below the peak ${s.peak}`);
  }
  return found;
}

/** What the page-list filter did: rows shown at first, after typing, and after clearing. */
export type FilterSample = {
  shownAtFirst: number;
  shownTyped: number;
  matches: number;
  shownCleared: number;
  openedByTyping: boolean;
  openAfterClear: boolean;
  firstOpen: boolean;
  /** A row that was past the first ten and matches the text. */
  hiddenRowFound: boolean;
  /** The order links named the text in the field, after typing and after clearing (R287). */
  orderFollowsText: boolean;
};

/** What is wrong with the filter (R86, R287): it finds a row past the ten shown, shows only matches, keeps the order links on the text and puts the list back. */
export function filterFailures(s: FilterSample): string[] {
  const found: string[] = [];
  if (!s.orderFollowsText) found.push("the order links do not keep the text in the field");
  if (!s.hiddenRowFound) found.push("a row past the first ten is not shown after typing its name");
  if (!s.openedByTyping) found.push("typing does not open the rest of the list");
  if (s.shownTyped !== s.matches) found.push(`${s.shownTyped} rows shown for ${s.matches} matches`);
  if (s.shownCleared !== s.shownAtFirst)
    found.push(`${s.shownCleared} rows shown after clearing, ${s.shownAtFirst} at first`);
  if (s.openAfterClear !== s.firstOpen)
    found.push("clearing the text does not put the list back as it was");
  return found;
}

/** What the Pages filter names itself and says (R165): its label and placeholder, and the line for no match. */
export const FILTER_NAME = "Filter pages";
export const FILTER_MISS = "No page matches";

/** The filter's field and its no-match line as the page showed them (R165). */
export type FilterNameSample = {
  label: string;
  placeholder: string;
  /** The no-match line is shown before anything is typed, and after clearing. */
  missShownAtFirst: boolean;
  missShownAfterClear: boolean;
  /** Typing a text no path has: the line shown with its text, and the rows shown. */
  missShown: boolean;
  missText: string;
  rowsOnMiss: number;
  /** Typing a name that matches: the "Show more" row is gone while the list is narrowed. */
  moreRowWhileFiltering: boolean;
};

/** What is wrong with the filter's field and its no-match line (R165). */
export function filterNameFailures(s: FilterNameSample): string[] {
  const found: string[] = [];
  if (s.label !== FILTER_NAME)
    found.push(`the field's label is "${s.label}", not "${FILTER_NAME}"`);
  if (s.placeholder !== FILTER_NAME)
    found.push(`the field's placeholder is "${s.placeholder}", not "${FILTER_NAME}"`);
  if (s.missShownAtFirst) found.push("the no-match line is shown before anything is typed");
  if (!s.missShown) found.push("typing a text no page has shows no no-match line");
  else if (s.missText.trim() !== FILTER_MISS)
    found.push(`the no-match line says "${s.missText.trim()}", not "${FILTER_MISS}"`);
  if (s.rowsOnMiss !== 0) found.push(`${s.rowsOnMiss} rows shown for a text no page has`);
  if (s.missShownAfterClear) found.push("the no-match line stays after clearing the text");
  if (s.moreRowWhileFiltering) found.push("the Show more row stays while the list is narrowed");
  return found;
}

/** One list with a "Show more" row, closed, opened by a tap on the row and closed again (R165, R162). */
export type MoreSample = {
  list: string;
  closedRows: number;
  openRows: number;
  closedAgainRows: number;
  /** The row names what it does: "Show more" while closed, "Show fewer" while open. */
  offersMoreWhenClosed: boolean;
  offersFewerWhenOpen: boolean;
  /** The row's outline after the keyboard focused its checkbox, or null when nothing was focused. */
  ring: Ring | null;
};

/** What is wrong with a "Show more" row: it opens and closes the rest, names what it does and takes the keyboard's ring. */
export function moreFailures(s: MoreSample, accent: string): string[] {
  const found: string[] = [];
  if (s.openRows <= s.closedRows)
    found.push(`${s.list}: the row opens no rows (${s.closedRows} to ${s.openRows})`);
  if (s.closedAgainRows !== s.closedRows)
    found.push(`${s.list}: ${s.closedAgainRows} rows after closing, ${s.closedRows} at first`);
  if (!s.offersMoreWhenClosed) found.push(`${s.list}: the closed row does not offer more`);
  if (!s.offersFewerWhenOpen) found.push(`${s.list}: the open row does not offer fewer`);
  if (s.ring === null) found.push(`${s.list}: the keyboard focused no checkbox`);
  else {
    const fault = ringFault(s.ring, accent);
    if (fault !== null) found.push(`${s.list}: the focused row has ${fault}`);
  }
  return found;
}

/** The theme button shown (R178): the page offers the theme it is not in; the style sheet's colour scheme follows the theme. */
export type ThemeSample = { dark: string; light: string; scheme: string };

/** What is wrong with the theme buttons in a theme: only the link to the other theme shows, and for a picked theme the colour scheme matches. */
export function themeButtonFailures(
  what: string,
  s: ThemeSample,
  theme: "light" | "dark",
  picked: boolean,
): string[] {
  const found: string[] = [];
  const [shown, hidden] = theme === "light" ? [s.dark, s.light] : [s.light, s.dark];
  const other = theme === "light" ? "dark" : "light";
  if (shown === "none") found.push(`${what}: the link to ${other} is not shown`);
  if (hidden !== "none") found.push(`${what}: the link to ${theme} is shown`);
  if (picked && s.scheme !== theme)
    found.push(`${what}: the colour scheme is ${s.scheme}, not ${theme}`);
  return found;
}

/** A click on a link as the script saw it: whether it took the click, and whether it should. */
export type ClickCase = { name: string; expected: boolean; intercepted: boolean };

/** The links the script handled wrongly (R231): a page of this origin is swapped in, everything else loads as before. */
export function clickFailures(cases: ClickCase[]): string[] {
  return cases
    .filter((c) => c.expected !== c.intercepted)
    .map(
      (c) =>
        `${c.name} ${c.intercepted ? "was swapped in" : "was left to load"}, expected the other`,
    );
}

/** Links and controls the target-size run leaves out, as selectors with the reason. */
export const TARGET_EXCEPTIONS: { selector: string; why: string }[] = [
  {
    selector: ".field input",
    why: "the field is the target (a tap anywhere on it focuses the input, R86) and is measured itself",
  },
];

/** The dates line of a site page as the page reports it (R257). */
export type DatesSample = {
  shown: boolean;
  text: string;
  width: number;
  scrollWidth: number;
  window: number;
};

/** What is wrong with the dates line at a width: it is drawn, names the range it is set against, and wraps inside the window. */
export function datesFailures(what: string, s: DatesSample): string[] {
  const found: string[] = [];
  if (!s.shown) found.push(`${what}: the dates line is not shown`);
  if (!s.text.includes(" against "))
    found.push(`${what}: the dates line does not name the range it is set against`);
  if (s.scrollWidth > s.width + 1 || s.width > s.window)
    found.push(
      `${what}: the dates line runs wider than the window (${s.scrollWidth} px in ${s.width} px)`,
    );
  return found;
}

/** The chrome of a site page as shown at one width: each control that is shown and where, and its targets (R365). */
export type ChromeSample = {
  width: number;
  /** Each shown control: brand, switcher, range, tabs, share, theme or tabbar; in the header or below it. */
  controls: { name: string; where: "header" | "below" }[];
  /** The links, menus and fields of the chrome that are shown, with their height. */
  targets: { item: string; height: number }[];
  /** The space between the header's bottom and the range row's top, or null without a shown row. */
  rowGap: number | null;
  /** The bottom bar's bottom edge less the window's height, or null without a shown bar. */
  barOffset: number | null;
};

/** The controls the frames show at a width, in the header and below it (H1 to H7, H11). */
export function chromeExpected(width: number): { header: string; below: string } {
  if (width < 700) return { header: "share,switcher,theme", below: "range,tabbar" };
  if (width < 1024) return { header: "brand,share,switcher,tabs,theme", below: "range" };
  return { header: "brand,range,share,switcher,tabs,theme", below: "none" };
}

/**
 * What is wrong with the chrome at a width (R365): each control is shown once, where the frame has it;
 * the range row starts where the band ends; the bottom bar sits on the window's bottom edge; below
 * 700 px every target is at least 44 px tall.
 */
export function chromeFailures(what: string, s: ChromeSample): string[] {
  const found: string[] = [];
  const list = (where: "header" | "below") =>
    s.controls
      .filter((c) => c.where === where)
      .map((c) => c.name)
      .sort()
      .join(",") || "none";
  const expected = chromeExpected(s.width);
  if (list("header") !== expected.header)
    found.push(`${what}: the header shows ${list("header")}, not ${expected.header}`);
  if (list("below") !== expected.below)
    found.push(`${what}: below the header ${list("below")} are shown, not ${expected.below}`);
  if (s.rowGap !== null && Math.abs(s.rowGap) > 1)
    found.push(`${what}: the range row starts ${s.rowGap} px from the band's bottom`);
  if (s.barOffset !== null && Math.abs(s.barOffset) > 1)
    found.push(`${what}: the bottom bar ends ${s.barOffset} px from the window's bottom`);
  if (s.width < 700)
    for (const t of s.targets)
      if (t.height < 44) found.push(`${what}: ${t.item} is ${t.height} px tall, under 44 px`);
  return found;
}

/** One incomplete mark: the text before it, and how far the icon's middle is below the middle of that text's cap height, in px (R41). */
export type MarkCentreSample = { figure: string; offset: number };

/** What is wrong with the marks of a page: an icon more than 1 px off the cap-height middle of its text reads as sitting low or high. */
export function markCentreFailures(what: string, samples: MarkCentreSample[]): string[] {
  if (samples.length === 0) return [`${what}: no incomplete mark is drawn, so nothing was checked`];
  return samples
    .filter((s) => Math.abs(s.offset) > 1)
    .map(
      (s) =>
        `${what}: the mark after "${s.figure}" sits ${Math.abs(s.offset).toFixed(1)} px ${s.offset > 0 ? "low" : "high"}`,
    );
}

/** One incomplete mark and the last line of the text it follows, as the page draws them (R260). */
export type MarkSample = {
  /** The text before the mark, the end of it. */
  figure: string;
  markTop: number;
  markBottom: number;
  figureTop: number;
  figureBottom: number;
};

/** What is wrong with the marks at a width: a mark whose box is not level with the last line of its figure sits on a line of its own. */
export function markFailures(what: string, samples: MarkSample[]): string[] {
  if (samples.length === 0) return [`${what}: no incomplete mark is drawn, so nothing was checked`];
  const found: string[] = [];
  for (const s of samples) {
    const middle = (s.markTop + s.markBottom) / 2;
    if (middle < s.figureTop - 1 || middle > s.figureBottom + 1)
      found.push(
        `${what}: the mark after "${s.figure}" is at ${Math.round(s.markTop)} px, its figure's line at ${Math.round(s.figureTop)} px`,
      );
  }
  return found;
}

/** The incomplete note as the page shows it: its rendered text and its link (R259). */
export type IncompleteNoteSample = {
  text: string;
  link: { href: string; text: string } | null;
} | null;

/** What is wrong with the note: it states "N of M hours" with N at most M, and links to Collection status. */
export function incompleteNoteFailures(what: string, s: IncompleteNoteSample): string[] {
  if (s === null) return [`${what}: no incomplete note is shown`];
  const found: string[] = [];
  const said =
    /Incomplete: ([\d,]+) of ([\d,]+) hours in this range (?:was|were) not collected\./.exec(
      s.text,
    );
  if (said === null) found.push(`${what}: the note reads "${s.text}", not "N of M hours"`);
  else if (
    Number((said[1] ?? "").replaceAll(",", "")) > Number((said[2] ?? "").replaceAll(",", ""))
  )
    found.push(`${what}: the note counts more hours not collected than the range holds`);
  if (s.link === null || s.link.href !== "/status" || !s.link.text.startsWith("Collection status"))
    found.push(`${what}: the note has no link to Collection status`);
  return found;
}

/** A card with nothing to show, as rendered (R261). */
export type EmptyCardSample = {
  title: string;
  text: string;
  links: { href: string; text: string }[];
};

/** The one sentence that says time, not collection, is why a card is empty. */
const TIME_CAUSE = /^No whole UTC day of this range has ended yet\.$/;

/** What is wrong with the empty cards: each says one sentence, and links to Collection status unless time is the cause. */
export function emptyCardFailures(what: string, cards: EmptyCardSample[]): string[] {
  if (cards.length === 0) return [`${what}: no empty card is shown, so nothing was checked`];
  const found: string[] = [];
  for (const c of cards) {
    const links = c.links.filter((l) => l.text.startsWith("Collection status"));
    const sentence = c.text.replace(/\s*Collection status\s*→?\s*$/, "").trim();
    if (sentence.length === 0 || (sentence.match(/[.!?](?:\s|$)/g) ?? []).length !== 1)
      found.push(`${what}: ${c.title} says "${sentence}", not one sentence`);
    if (TIME_CAUSE.test(sentence)) continue;
    if (links.length !== 1 || links[0]?.href !== "/status")
      found.push(`${what}: ${c.title} has no link to Collection status`);
  }
  return found;
}

/** The band before the first stored hour as rendered (R272): its elements and the label's rendered text. */
export type BandSample = {
  /** `rect.band` elements in the chart. */
  bands: number;
  /** `rect.gap` elements that start inside the band's width: a box per bucket drawn in the band. */
  boxesInBand: number;
  /** The elements of the label: rendered text, whether it is shown, its width, the band's width, and whether it sits inside the band. */
  labels: { text: string; shown: boolean; width: number; room: number; inside: boolean }[];
};

/** Room the band label needs on each side before it must sit in the band (R272, frame M9). */
export const BAND_LABEL_MARGIN = 8;

/** What is wrong with the band: it is one element with one shown label "No data before" and a date, and no box is drawn in it. */
export function bandFailures(what: string, s: BandSample): string[] {
  const found: string[] = [];
  if (s.bands !== 1) found.push(`${what}: ${s.bands} band elements are drawn, not one`);
  if (s.boxesInBand > 0) found.push(`${what}: ${s.boxesInBand} boxes are drawn inside the band`);
  if (s.labels.length !== 1) found.push(`${what}: ${s.labels.length} band labels, not one`);
  for (const l of s.labels) {
    if (!l.shown) found.push(`${what}: the band label is not shown`);
    else if (!/^No data before \d{1,2} [A-Z][a-z]{2}$/.test(l.text))
      found.push(`${what}: the band label reads "${l.text}", not "No data before" and a date`);
    else if (!l.inside && l.room >= l.width + 2 * BAND_LABEL_MARGIN)
      found.push(
        `${what}: the band label sits outside a band ${l.room} px wide that holds its ${l.width} px`,
      );
  }
  return found;
}

/** The 24 hours view as rendered (R273). */
export type HoursViewSample = {
  /** Ids of the list cards that are counted per whole day and still on the page. */
  listCards: string[];
  /** Empty cards (a card with only a note) other than the one sentence. */
  emptyCards: number;
  note: { text: string; links: { href: string; text: string }[] } | null;
  /** The time elements of the axis, with their rendered text ("" when the label is not shown). */
  ticks: { text: string; shown: boolean }[];
};

/** What is wrong with the 24 hours view: no list card, one sentence linking to 7 days, three hour labels (the middle may be hidden on a phone). */
export function hoursViewFailures(what: string, s: HoursViewSample, wide: boolean): string[] {
  const found: string[] = [];
  if (s.listCards.length > 0) found.push(`${what}: ${s.listCards.join(", ")} still shown`);
  if (s.emptyCards > 0) found.push(`${what}: ${s.emptyCards} empty cards`);
  if (s.note === null) found.push(`${what}: no sentence about whole days`);
  else {
    if ((s.note.text.match(/[.!?](?:\s|$)/g) ?? []).length !== 1)
      found.push(`${what}: the note reads "${s.note.text}", not one sentence`);
    const link = s.note.links[0];
    if (
      s.note.links.length !== 1 ||
      !/range=7d$/.test(link?.href ?? "") ||
      !link?.text.startsWith("See the last 7 days")
    )
      found.push(`${what}: the note has no link to the last 7 days`);
  }
  // Midnight is left out when it falls within two hours of either end (first 22:00 or 23:00, last 00:00 or 01:00).
  const edge =
    /(22|23):00$/.test(s.ticks[0]?.text ?? "") ||
    /^0[01]:00$/.test(s.ticks[s.ticks.length - 1]?.text ?? "");
  if (s.ticks.length !== 3 && !(edge && s.ticks.length === 2))
    found.push(`${what}: ${s.ticks.length} axis labels, not three`);
  const [first, middle, last] =
    s.ticks.length === 2 ? [s.ticks[0], undefined, s.ticks[1]] : s.ticks;
  if (first === undefined || !/^\d{1,2} [A-Z][a-z]{2}, \d\d:00$/.test(first.text))
    found.push(`${what}: the first label reads "${first?.text ?? ""}", not a date and an hour`);
  if (last === undefined || !/^\d\d:00$/.test(last.text))
    found.push(`${what}: the last label reads "${last?.text ?? ""}", not an hour`);
  if (middle !== undefined && wide && middle.text !== "00:00")
    found.push(`${what}: the middle label reads "${middle.text}", not midnight`);
  if (middle !== undefined && !wide && middle.shown && middle.text !== "00:00")
    found.push(`${what}: the middle label reads "${middle.text}", not midnight`);
  return found;
}

/** "When visitors come" as rendered at one width (R276). */
export type HoursGridSample = {
  /** The weekday names as they read (innerText), top to bottom. */
  days: string[];
  /** The busiest line as it reads, "" when there is none. */
  busiest: string;
  /** Whether the busiest line is on screen. */
  busiestShown: boolean;
  /** The number of cells drawn. */
  cells: number;
};

/** What is wrong with the hours grid on a phone: two-letter weekday names in the week's order, 168 cells, and the busiest weekday and hour in view. */
export function hoursGridFailures(what: string, s: HoursGridSample): string[] {
  const found: string[] = [];
  const want = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  if (s.days.join(",") !== want.join(","))
    found.push(`${what}: the weekday names read "${s.days.join(" ")}", not "${want.join(" ")}"`);
  if (s.cells !== 168) found.push(`${what}: ${s.cells} cells, not 168`);
  if (!s.busiestShown) found.push(`${what}: the busiest weekday and hour are not shown`);
  else if (!/^Busiest: .*\d\d:00/.test(s.busiest))
    found.push(`${what}: the busiest line reads "${s.busiest}", not a weekday and an hour`);
  return found;
}

/** A rendered box, rounded: its top, bottom and left edges. */
export type Edges = { top: number; bottom: number; left: number };

const sameLine = (a: Edges, b: Edges) => a.top < b.bottom && b.top < a.bottom;

/** The Today so far card as rendered (R266): its label, figure, change and usual figure; null where absent. */
export type TodaySample = {
  label: Edges | null;
  figure: Edges | null;
  change: Edges | null;
  usual: Edges | null;
};

/** What is wrong with the card on a phone (frame M1): label, figure and change share a line; the usual figure is on the next one, under the label. */
export function todayFailures(what: string, s: TodaySample): string[] {
  if (s.label === null || s.figure === null) return [`${what}: the Today so far card is not drawn`];
  const found: string[] = [];
  if (!sameLine(s.label, s.figure)) found.push(`${what}: the figure is not on the label's line`);
  if (s.change !== null && !sameLine(s.figure, s.change))
    found.push(`${what}: the change is not on the figure's line`);
  if (s.usual !== null) {
    if (s.usual.top < s.figure.bottom - 1)
      found.push(`${what}: the usual figure is not on a line under the figure`);
    if (Math.abs(s.usual.left - s.label.left) > 1)
      found.push(
        `${what}: the usual figure starts at ${s.usual.left} px, not under the label at ${s.label.left} px`,
      );
  }
  return found;
}

/** The overview footer as rendered: its sentence and its link, the width both need on one line (with the gap) and the footer's inner width. */
export type FooterLineSample = {
  sentence: Edges | null;
  link: Edges | null;
  needed: number;
  room: number;
};

/** What is wrong with the overview footer (frame M1): where the footer holds both, the sentence and the link share a line; with wider fonts the link may wrap. */
export function overviewFooterFailures(what: string, s: FooterLineSample): string[] {
  if (s.sentence === null || s.link === null)
    return [`${what}: the footer sentence or its link is missing`];
  if (sameLine(s.sentence, s.link) || s.needed > s.room) return [];
  return [
    `${what}: the Collection status link is on a line of its own, though both fit (${s.needed} px in ${s.room} px)`,
  ];
}

/** R316 to R320: the boxes (viewport px) of a one-page view's peak ring, tag, plot and card. */
export type PeakSeen = {
  ringX: number;
  ringY: number;
  ringR: number;
  tagLeft: number;
  tagRight: number;
  tagTop: number;
  tagBottom: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  cardLeft: number;
  cardRight: number;
  cardTop: number;
  cardBottom: number;
};

/** What is wrong with a peak mark: a ring outside the card, a tag outside the plot or off its place beside the ring. */
export function peakMarkFailures(s: PeakSeen): string[] {
  const found: string[] = [];
  const reach = s.ringR + 1;
  if (
    s.ringX - reach < s.cardLeft - 0.5 ||
    s.ringX + reach > s.cardRight + 0.5 ||
    s.ringY - reach < s.cardTop - 0.5 ||
    s.ringY + reach > s.cardBottom + 0.5
  )
    found.push("the ring is not inside the card");
  if (
    s.tagLeft < s.plotLeft - 0.5 ||
    s.tagRight > s.plotRight + 0.5 ||
    s.tagTop < s.plotTop - 0.5 ||
    s.tagBottom > s.plotBottom + 0.5
  )
    found.push("the tag is not inside the plot");
  const middle = (s.tagTop + s.tagBottom) / 2;
  if (s.ringY - s.plotTop >= 12) {
    if (Math.abs(middle - s.ringY) > 1) found.push("the tag is not level with the ring");
  } else if (Math.abs(s.tagTop - s.plotTop) > 1) {
    found.push("the tag's top is not on the plot's top edge");
  }
  const beside = Math.min(Math.abs(s.tagLeft - s.ringX), Math.abs(s.ringX - s.tagRight));
  if (Math.abs(beside - (s.ringR + 6)) > 1.5)
    found.push(`the tag is ${beside.toFixed(1)} px from the ring's centre, not ${s.ringR + 6}`);
  return found;
}
