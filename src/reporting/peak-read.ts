// R271: what the line under the Traffic chart says of the peak beyond its figure: the page that
// gained most and the referrer of the day, read from the stored daily lists. Only reads.
import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import { dayWindow, displayValue, TOP_LIMIT } from "./breakdowns";
import { readListing } from "./pages-list";
import { type PageFigure, pickPage, pickReferrer, usualOf } from "./peak";
import type { ResolvedRange } from "./range";
import type { BreakdownSpec, ReportingStore } from "./read-store";

const REFERRER_SPEC: BreakdownSpec = {
  edge: null,
  browser: "browser_referrer",
  rank: "browser",
  limit: TOP_LIMIT,
};

export interface PeakDetail {
  /** The page that gained most on the day, with its page views and its usual on that weekday. */
  readonly page: PageFigure | null;
  /** The referrer with most page views on the day; null when the day has none. */
  readonly referrer: string | null;
}

/**
 * R271, R342: the detail of the day `day` (`YYYY-MM-DD`) of the range: the page that gained most over
 * its own usual, when its rise is at least half of the day's rise in page views (whatever measure the
 * chart draws) and the chart is daily, and the top referrer. Pages and referrers are stored per day.
 */
export function readPeakDetail(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  day: string,
  daily = true,
): PeakDetail {
  const next = dayIso(new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS));
  const listing = readListing(store, site, { from: day, to: next, due: 1 });
  let page: PageFigure | null = null;
  if (daily && listing.source !== null && listing.rows.length > 0) {
    const window = dayWindow(range, now);
    const days = store.completeDays(site, listing.source, window.from, window.to).map((d) => d.day);
    const counts = store.valueDaysMany(
      site,
      listing.source,
      listing.rows.map((r) => r.path),
      window.from,
      window.to,
    );
    // The rise to compare with is in page views, the unit of a page's own figure.
    const totals = new Map(
      store
        .hourlySeries(site, new Date(`${window.from}T00:00:00Z`), new Date(`${next}T00:00:00Z`), 10)
        .map((row) => [row.key, row.pageViews] as const),
    );
    const barRise = (totals.get(day) ?? 0) - usualOf([...totals.keys()], totals, day);
    page = pickPage(
      listing.rows.map((r) => ({
        path: r.path,
        now: r.views,
        usual: usualOf(days, counts.get(r.path), day),
      })),
      barRise,
    );
  }
  const result = store.breakdown(site, day, next, REFERRER_SPEC);
  const referrer = pickReferrer(
    result.rows.flatMap((r) =>
      r.browser === null
        ? []
        : [{ name: displayValue("referrers", r.value, site), views: r.browser }],
    ),
  );
  return { page, referrer };
}
