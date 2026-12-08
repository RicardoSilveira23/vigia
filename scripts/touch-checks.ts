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
