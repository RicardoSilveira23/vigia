// The sites as the side list and the list of sites give them. Reads only.
import type { Site } from "../../store";
import { addDays, addedDay, todayIn } from "../dates";
import { laterOf, type QueryContext, type RangeChoice, readsOf, windowOf } from "./views";

/** The days the order of the side list looks at, whatever range is on the screen. */
const DAYS = 30;

/** Every site, the most visited of the last 30 days first; those that wait for a visit come last. */
export function sitesByVisits(context: QueryContext): Site[] {
  const to = todayIn(context.now, context.timeZone);
  const from = addDays(to, 1 - DAYS);
  return context.store
    .sites()
    .map((site) => ({
      site,
      visits:
        site.lastHitAt === null
          ? -1
          : readsOf(context, site)
              .days({ siteId: site.id, from, to })
              .reduce((sum, day) => sum + day.visits, 0),
    }))
    .sort((a, b) => b.visits - a.visits || a.site.host.localeCompare(b.site.host))
    .map(({ site }) => site);
}

export interface SiteVisits {
  readonly site: Site;
  /** Its visits in the range; null when no day of the range was counted. */
  readonly visits: number | null;
}

/** The sites in the order above, each with its visits in the range chosen. */
export function siteVisits(context: QueryContext, choice: RangeChoice): SiteVisits[] {
  const { range } = windowOf(context, choice, null);
  return sitesByVisits(context).map((site) => {
    const first = addedDay(site.addedAt, context.timeZone);
    const from = laterOf(first, range.from);
    if (from > range.to) return { site, visits: null };
    const days = readsOf(context, site).days({ siteId: site.id, from, to: range.to });
    return { site, visits: days.reduce((sum, day) => sum + day.visits, 0) };
  });
}
