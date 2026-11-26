// A site's Traffic tab narrowed to one path: its page views, their change against the preceding
// range and the daily series (R68, R69). Only reads.
import { dayIso } from "../collection/store";
import { DAY_MS, floorDay, floorHour } from "../collection/window";
import { dayWindow, renderCoverage } from "./breakdowns";
import {
  lineItems,
  renderChartCard,
  renderComparisonTable,
  renderLegend,
  renderLineChart,
  soFarText,
} from "./chart";
import { timeAs } from "./dates";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import { pathChangeText } from "./path-changes";
import type { ResolvedRange, Span } from "./range";
import type { ReportingStore, ValueDay } from "./read-store";
import {
  bucketKeys,
  changeClass,
  finishedCount,
  formatNumber,
  formatPointWith,
  labelOf,
  markChange,
  NO_DATA,
  NOT_LISTED,
  type Point,
  spansYears,
} from "./series";
import { periodHead, plain, type TermKey } from "./terms";
import { NOUN } from "./traffic";

/** The two stored sources of a path, in the order of the Pages list's columns. */
const SOURCES = [
  { name: "path", label: plain("viewsCloudflare"), term: "viewsCloudflare" },
  { name: "browser_path", label: plain("viewsBrowser"), term: "viewsBrowser" },
] as const satisfies readonly {
  readonly name: string;
  readonly label: string;
  readonly term: TermKey;
}[];

export const NO_PATH_DATA = "This path has no data.";
export const NO_PATH_LISTED =
  "This path has no data. It is not listed on any day stored for this range or the one before.";
export const DAILY_NOTE = "Path data is stored per UTC day, so this view shows daily points.";

type Days = ReadonlyMap<string, ValueDay>;

/** `count` whole days from `from` (`YYYY-MM-DD`), oldest first. */
function daysFrom(from: string, count: number): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => dayIso(new Date(start + i * DAY_MS)));
}

interface Sum {
  /** Complete days stored among the days summed. */
  readonly complete: number;
  /** Of those, the days whose list holds the path. */
  readonly listed: number;
  readonly total: number;
  /** A day that counts was built from sampled rows (R41). */
  readonly sampled: boolean;
}

function sumOf(days: Days, list: readonly string[]): Sum {
  let [complete, listed, total, sampled] = [0, 0, 0, false];
  for (const day of list) {
    const entry = days.get(day);
    if (entry === undefined) continue;
    complete++;
    if (entry.n === null) continue;
    listed++;
    total += entry.n;
    sampled ||= entry.sampled;
  }
  return { complete, listed, total, sampled };
}

/** R69: no complete day reads "no data"; complete days without the path read "not listed". */
function figureOf(sum: Sum, partial: boolean): { readonly number: string; readonly marks: string } {
  if (sum.complete === 0) return { number: NO_DATA, marks: "" };
  if (sum.listed === 0) return { number: NOT_LISTED, marks: "" };
  const text = formatNumber(sum.total);
  const marks = sum.sampled
    ? partial
      ? "estimate, partial"
      : "estimate"
    : partial
      ? "partial"
      : "";
  return {
    number: sum.sampled ? `~${text}` : text,
    marks: marks === "" ? "" : `(${marks})`,
  };
}

/** R68: the change of the path's sum against the preceding window of as many days. */
function changeOf(
  now: Sum,
  before: Sum,
  partial: boolean,
): { readonly text: string; readonly mark: boolean } {
  if (before.complete === 0) return { text: "no earlier data", mark: false };
  if (now.complete === 0) return { text: NO_DATA, mark: false };
  if (now.listed === 0 && before.listed === 0) return { text: NOT_LISTED, mark: false };
  // The same words as the Pages list and the overview: a path not listed before is new, one not
  // listed now has dropped to zero.
  const text = pathChangeText(now.total, before.total);
  return { text: markChange(text, now.sampled || before.sampled, partial), mark: true };
}

/**
 * The points of a span, one per UTC day or month: a due day with no stored day is no data, one
 * stored without the path is not listed, one not due yet is pending. A month adds its listed days
 * and is partial when a due day is missing or unlisted, or when the span cuts it (R39, R41, R69);
 * the running bucket is marked "so far" by the caller (R104).
 */
function pathPoints(span: Span, resolution: "day" | "month", days: Days, dueDay: string): Point[] {
  const first = floorDay(span.start);
  const withYear = spansYears({ start: first, end: span.end });
  return bucketKeys({ start: first, end: span.end }, resolution).map((key) => {
    const [from, end] =
      resolution === "day"
        ? [Date.parse(`${key}T00:00:00Z`), Date.parse(`${key}T00:00:00Z`) + DAY_MS]
        : [
            Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1),
            Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 1),
          ];
    const inside = [];
    for (
      let t = Math.max(from, first.getTime());
      t < Math.min(end, span.end.getTime());
      t += DAY_MS
    )
      inside.push(dayIso(new Date(t)));
    const due = inside.filter((d) => d < dueDay);
    const base = {
      key,
      label: labelOf(key, resolution, withYear),
      tick: labelOf(key, resolution),
      estimate: false,
      partial: false,
    } as const;
    if (due.length === 0) return { ...base, value: null, pending: true };
    const sum = sumOf(days, due);
    if (sum.complete === 0) return { ...base, value: null, pending: false };
    if (sum.listed === 0) return { ...base, value: null, pending: false, unlisted: true };
    const cut = resolution === "month" && (from < first.getTime() || end > span.end.getTime());
    return {
      ...base,
      value: sum.total,
      estimate: sum.sampled,
      partial: resolution === "month" && (sum.listed < due.length || cut),
      pending: false,
    };
  });
}

function peakLine(points: readonly Point[], open: number): SafeHtml {
  let best: Point | null = null;
  let at = -1;
  for (const [i, p] of points.entries()) {
    if (p.pending || p.value === null) continue;
    if (best === null || p.value > (best.value ?? 0)) {
      best = p;
      at = i;
    }
  }
  if (best === null) return html`No data in this range`;
  // The noun comes before the marks: "4,768 page views (partial, so far)".
  const figure = formatPointWith(best, formatNumber).replace(
    /^[^ ]+/,
    (number) => `${number} page views`,
  );
  return html`Peak: ${timeAs(best.key, best.label)}, ${at === open ? soFarText(figure) : figure}`;
}

function renderTile(
  label: string,
  now: Sum,
  paired: { readonly now: Sum; readonly before: Sum } | null,
  partial: boolean,
  pairsPartial: boolean,
): SafeHtml {
  const figure = figureOf(now, partial);
  // The change and the earlier figure rest on the days that have a complete pair.
  const before = paired === null ? null : paired.before;
  const change = paired === null ? null : changeOf(paired.now, paired.before, pairsPartial);
  const earlier = before === null ? null : figureOf(before, pairsPartial);
  const marks = (m: string) => (m === "" ? null : html`<span class="t-marks"> ${m}</span>`);
  return html`<li><div class="tile">
<span class="t-label">${label}</span>
<span class="t-figure"><span class="t-num">${figure.number}</span>${marks(figure.marks)}</span>
<span class="t-change ${changeClass(change?.text ?? "", change === null)}"><span class="visually-hidden">${plain("change")}: </span>${change === null ? "no preceding range" : change.text}</span>
${earlier === null || before === null || before.complete === 0 ? null : html`<span class="t-prev">vs <span class="t-num">${earlier.number}</span>${marks(earlier.marks)}</span>\n`}</div>
</li>
`;
}

/** The source that ranks the Pages list for the range: the one the list would rank by. */
function rankingOf(window: readonly string[], edge: Days, browser: Days): 0 | 1 | null {
  const [edgeNow, browserNow] = [sumOf(edge, window).complete, sumOf(browser, window).complete];
  if (browserNow > 0 && browserNow >= edgeNow) return 1;
  if (edgeNow > 0) return 0;
  if (browserNow > 0) return 1;
  // Nothing in the days summed: whichever source holds more days around them.
  if (browser.size > 0 && browser.size >= edge.size) return 1;
  return edge.size > 0 ? 0 : null;
}

/**
 * R68, R69: the path's figures and daily series. `path` is the text of the address; it is written
 * only through the escaping helper.
 */
export function renderPathView(
  store: ReportingStore,
  site: string,
  path: string,
  range: ResolvedRange,
  now: Date,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const current = daysFrom(window.from, window.due);
  const earlier = range.previous === null ? null : dayIso(range.previous.start);
  const before = earlier === null ? [] : daysFrom(earlier, window.due);
  const afterRange = dayIso(
    new Date(Date.parse(`${dayIso(new Date(range.end.getTime() - 1))}T00:00:00Z`) + DAY_MS),
  );
  const [edge, browser] = SOURCES.map((s): Days => {
    const found = store.valueDays(site, s.name, path, earlier ?? window.from, afterRange);
    return new Map(found.map((d) => [d.day, d]));
  }) as [Days, Days];
  const stored = [edge, browser];
  const heading = html`<h2>${plain("pageHeading")} ${path}</h2>`;
  // Nothing stored for the path in either range: the days exist, the path is in none of them.
  const listed = [edge, browser].some((days) => [...days.values()].some((d) => d.n !== null));
  const ranking = listed ? rankingOf(current, edge, browser) : null;
  if (ranking === null) {
    return {
      markup: html`<section id="traffic">\n${heading}\n<p>${edge.size + browser.size === 0 ? NO_PATH_DATA : NO_PATH_LISTED}</p>\n</section>`,
      estimate: false,
    };
  }
  const tiles = SOURCES.flatMap((source, i) => {
    const days = stored[i];
    if (days === undefined || days.size === 0) return [];
    const sum = sumOf(days, current);
    // Day k of the range is paired with day k of the preceding one; only pairs of complete days count.
    const kept = current.flatMap((day, k) =>
      days.has(day) && days.has(before[k] ?? "") ? [k] : [],
    );
    const then =
      range.previous === null
        ? null
        : {
            now: sumOf(
              days,
              kept.map((k) => current[k] ?? ""),
            ),
            before: sumOf(
              days,
              kept.map((k) => before[k] ?? ""),
            ),
          };
    const tile = renderTile(
      source.label,
      sum,
      then,
      sum.complete < window.due,
      kept.length < window.due,
    );
    return [{ sum, then, tile, term: source.term }];
  });
  const resolution: "day" | "month" = range.resolution === "month" ? "month" : "day";
  const noun = NOUN[resolution];
  const rankedDays = stored[ranking] ?? new Map();
  const label = SOURCES[ranking].label;
  const dueDay = dayIso(new Date(floorDay(now).getTime() - DAY_MS));
  const points = pathPoints(range, resolution, rankedDays, dueDay);
  const previous =
    range.previous === null ? null : pathPoints(range.previous, resolution, rankedDays, dueDay);
  const title = `${label} per ${noun}`;
  const format = (p: Point) => formatPointWith(p, formatNumber);
  // R104: the bucket that is not over yet, kept apart from a stored partial mark.
  const open = finishedCount(
    points,
    range,
    new Date(Math.min(range.end.getTime(), floorHour(now).getTime())),
  );
  const summed =
    window.due === 0
      ? "No whole UTC day of this range has ended yet, so the figures below hold nothing."
      : null;
  const estimate =
    tiles.some(
      (t) => t.sum.sampled || (t.then?.now.sampled ?? false) || (t.then?.before.sampled ?? false),
    ) ||
    points.some((p) => p.estimate) ||
    (previous?.some((p) => p.estimate) ?? false);
  const markup = html`<section id="traffic">
${heading}
${
  summed === null
    ? renderCoverage(range, now, "coverFigures")
    : html`<p>${summed}</p>
`
}
${range.resolution === "hour" ? html`<p>${DAILY_NOTE}</p>\n` : null}<ul class="tiles">
${tiles.map((t) => t.tile)}</ul>
${renderExplain([...tiles.map((t) => t.term), "change"], { scan: tiles.map((t) => String(t.tile)).join("") })}
${renderChartCard({
  heading: html`<h3>${title}</h3>
`,
  readout: peakLine(points, open),
  chart: renderLineChart({
    title: `${title} for ${path}`,
    description: `Line chart of ${label.charAt(0).toLowerCase() + label.slice(1)} of ${path}, one point per ${noun}${previous === null ? "" : ", over the period before as a dashed line"}. The same figures follow as a table.`,
    current: points,
    previous,
    format,
    axis: formatNumber,
    open,
  }),
  legend: html`${renderLegend(lineItems(points, previous, open))}
`,
  table: renderComparisonTable({
    caption: `${title} for ${path}`,
    period: periodHead(resolution),
    measure: label,
    current: points,
    previous,
    format,
    open,
  }),
  explain: { terms: [SOURCES[ranking].term, "thisPeriod", "periodBefore", "change", "utc"] },
})}
</section>`;
  return { markup, estimate };
}
