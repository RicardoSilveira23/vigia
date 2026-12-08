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
  /** What the element is: `cards`, `card titles`, `units`, `column heads`, `rows`, `row figures`, `row trends`. */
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
  "row trends",
] as const;

/**
 * The cards the one card rule does not describe, with the reason. A card with no title keeps its own
 * markup (docs/design.md, Parts > Card), so these are left out of every role of the cards.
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
