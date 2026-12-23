// Fills a store with made-up traffic for tests, the preview and the timed run. Same options,
// same figures: every choice comes from a seeded generator. Hosts are example.com names only.

import type { CountedHit, Site, Store, TitleChange } from "../store";

export interface SeedOptions {
  /** How far back the traffic goes, in years (fractions allowed). */
  readonly years: number;
  /** How many sites to add, 1 to 50. */
  readonly sites: number;
  /** Seed of the generator. */
  readonly seed: number;
  /** The end of the traffic, epoch milliseconds; defaults to the time now. */
  readonly now?: number;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const HOSTS = [
  "example.com",
  "blog.example.com",
  "shop.example.com",
  "docs.example.com",
  "news.example.com",
  "app.example.com",
  "status.example.com",
  "help.example.com",
  "dev.example.com",
  "photos.example.com",
];

/** Pages with their titles; the last two have none. "Other" stands for pages past the limit. */
const PAGES: readonly (readonly [string, string])[] = [
  ["/", "Home"],
  ["/blog", "Blog"],
  ["/blog/first-post", "A first post"],
  ["/blog/second-post", "A second post"],
  ["/pricing", "Pricing"],
  ["/docs", "Documentation"],
  ["/docs/start", "Getting started"],
  ["/about", "About"],
  ["/contact", ""],
  ["/changelog", ""],
];
const VALUES = {
  referrer: ["", "Google", "DuckDuckGo", "news.example.com", "forum.example.com", "Other"],
  campaign: ["", "", "", "launch", "newsletter"],
  browser: ["Chrome", "Firefox", "Safari", "Edge", "Other"],
  system: ["Windows", "macOS", "Linux", "iOS", "Android"],
  size: ["Phone", "Tablet", "Laptop", "Large screen"],
  country: ["PT", "US", "GB", "DE", "FR", "BR", "Unknown"],
} as const;

function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  /** Skewed pick: earlier items much more often, so lists have a clear order. */
  const skewed = <T>(items: readonly T[]): T =>
    items[Math.floor(next() ** 2.2 * items.length)] as T;
  return { next, int, skewed };
}

function hostOf(index: number): string {
  return HOSTS[index] ?? `site${index + 1}.example.com`;
}

/** Marks two days of the first seeded site, as the frames show them (P3, P4). */
export function seedMarks(store: Store, now: number): void {
  const site = store.sites().find((s) => s.host === HOSTS[0]);
  if (site === undefined) return;
  const day = (ago: number) => new Date(now - ago * DAY_MS).toISOString().slice(0, 10);
  store.setMark(site.id, { day: day(11), text: "Newsletter sent" });
  store.setMark(site.id, { day: day(24), text: "New docs published" });
}

/**
 * Adds `sites` sites and `years` of hits ending at `now`. The first site is added at the start;
 * the others a week apart, and the last of several only 20 days before `now`, so the 30-day
 * range shows days not counted. Every hit falls on or after its site's adding.
 */
export function seedStore(store: Store, options: SeedOptions): Site[] {
  if (!Number.isInteger(options.sites) || options.sites < 1 || options.sites > 50) {
    throw new RangeError("sites must be a whole number from 1 to 50");
  }
  if (!(options.years > 0)) throw new RangeError("years must be above 0");
  const now = options.now ?? Date.now();
  const start = Math.floor((now - Math.round(options.years * 365) * DAY_MS) / DAY_MS) * DAY_MS;
  const random = generator(options.seed);

  const sites: Site[] = [];
  for (let i = 0; i < options.sites; i += 1) {
    const late = i > 0 && i === options.sites - 1;
    const addedAt = late
      ? Math.max(start, now - 20 * DAY_MS)
      : Math.min(now, start + i * 7 * DAY_MS);
    sites.push(store.addSite(hostOf(i), addedAt));
  }

  for (const [index, site] of sites.entries()) {
    const scale = 3 + random.int(30) + (index === 0 ? 20 : 0);
    const titles: TitleChange[] = PAGES.filter(([, title]) => title !== "").map(
      ([page, title]) => ({
        siteId: site.id,
        page,
        title,
      }),
    );
    let hits: CountedHit[] = [];
    let first = true;
    for (let day = Math.floor(site.addedAt / DAY_MS) * DAY_MS; day <= now; day += DAY_MS) {
      const weekday = new Date(day).getUTCDay();
      const weekly = weekday === 0 || weekday === 6 ? 0.6 : 1;
      const growth = 0.6 + (0.8 * (day - start)) / Math.max(DAY_MS, now - start);
      const visits = Math.round(scale * weekly * growth * (0.6 + random.next() * 0.8));
      for (let v = 0; v < visits; v += 1) {
        // Six hours of the day carry the traffic: fewer hourly rows, same day figures.
        const at = day + (8 + 2 * random.int(6)) * HOUR_MS + random.int(HOUR_MS);
        if (at < site.addedAt || at > now) continue;
        const referrer = random.skewed(VALUES.referrer);
        const campaign = random.skewed(VALUES.campaign);
        const browser = random.skewed(VALUES.browser);
        const system = random.skewed(VALUES.system);
        const size = random.skewed(VALUES.size);
        const country = random.skewed(VALUES.country);
        const seen = new Set<string>();
        const views = 1 + random.int(3);
        for (let h = 0; h < views; h += 1) {
          const page = random.next() < 0.01 ? "Other" : (random.skewed(PAGES)[0] as string);
          hits.push({
            siteId: site.id,
            at,
            page,
            referrer,
            campaign,
            browser,
            system,
            size,
            country,
            siteVisit: h === 0,
            pageVisit: !seen.has(page),
            // Later views of a visit come from the page before, without its campaign.
            pairs: {
              referrer: h === 0 ? referrer : "This site",
              campaign: h === 0 && campaign !== "" ? campaign : null,
              country,
            },
          });
          seen.add(page);
        }
      }
      if (hits.length >= 20_000) {
        store.applyBatch(first ? { hits, titles } : { hits });
        first = false;
        hits = [];
      }
    }
    store.applyBatch(first ? { hits, titles } : { hits });
  }
  return store.sites();
}
