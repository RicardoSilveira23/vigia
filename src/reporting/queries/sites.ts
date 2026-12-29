// The sites as the side list and the list of sites give them. Reads only.
import type { Site } from "../../store";
import { addDays, todayIn } from "../dates";
import { type QueryContext, readsOf } from "./views";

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
