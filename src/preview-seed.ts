// The store `bun run preview` serves: three made-up sites that look like real small ones and add
// up (R89 to R93). Every figure comes from a hash of constants, the site and the time, shaped by
// weekday and hour of day, so two seeds at one clock time store the same figures and nothing here
// calls `Math.random`. Each daily list is split from the matching total of its day, so its rows
// plus "other" equal that total by construction (R90). `bun run perf` has its own seed.
import { DATASETS } from "./collection";
import {
  type BrowserTotalsRow,
  type BrowserVitalsRow,
  type DailyDay,
  type DailyRow,
  dayIso,
  type HourlyRow,
  hourIso,
  type RunLogEntry,
  type SecurityRuleRow,
  type Store,
  type WatchedDayRow,
  type ZoneDailyRow,
} from "./collection/store";
import { DAY_MS, HOUR_MS } from "./collection/window";
import type { ErrorCode } from "./errors/catalogue";
import { coded } from "./errors/reason";

/** The days of history the long-lived sites have, counted back from today. */
export const PREVIEW_DAYS = 120;

export const PREVIEW_SITES = [
  "example.com",
  "tool.example.com",
  "new.example.com",
  "slow.example.com",
  "multi.example.com",
  "missed.example.com",
] as const;
type Site = (typeof PREVIEW_SITES)[number];

/** The watched paths as the configuration would list them. */
export const PREVIEW_WATCHED: readonly { site: string; path: string; label: string }[] = [
  { site: "example.com", path: "/", label: "Home" },
  { site: "example.com", path: "/posts/*", label: "Posts" },
  { site: "example.com", path: "/feed.xml", label: "Feed" },
  { site: "tool.example.com", path: "/", label: "Home" },
  { site: "tool.example.com", path: "/convert/*", label: "Converter" },
  { site: "new.example.com", path: "/", label: "Home" },
];

const SEED = 0x5eed1234;

/** A number in [0, 1) that depends only on its arguments. */
function unit(...parts: readonly (string | number)[]): number {
  let h = (2166136261 ^ SEED) >>> 0;
  for (const ch of parts.join("\u0000")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

interface Profile {
  readonly site: Site;
  /** Days of history before today. */
  readonly days: number;
  /** Visits in an hour at the busiest shape, on a day of weekday factor 1. */
  readonly visits: number;
  /** Factor per weekday, Sunday first. */
  readonly weekday: readonly number[];
  readonly pagesPerVisit: number;
  readonly requestsPerPage: number;
  /** Requests an hour that are not visits: crawlers and scripts. */
  readonly bots: number;
  readonly bytesPerRequest: number;
  /** Share of requests served from the cache. */
  readonly hit: number;
  /** The last 30 days run above the 30 before. */
  readonly rise: boolean;
  /** One Tuesday of the second last week is a spike. */
  readonly spike: boolean;
  /** Shares of a day's requests that are blocked and that are server errors. */
  readonly blocked: number;
  readonly errors: number;
  /** The share of the hourly page views a browser tag counts; null for a site with no tag. */
  readonly browser: { readonly share: number } | null;
  /** [minimum, spread] of the daily 75th percentiles. Timings in microseconds as stored. */
  readonly vitals: {
    readonly lcp: readonly [number, number];
    readonly inp: readonly [number, number];
    readonly cls: readonly [number, number];
    readonly load: readonly [number, number];
  };
  /** Hours up to today's start, and how many, that were never collected. */
  readonly gap: { readonly hoursBeforeToday: number; readonly hours: number } | null;
  /** How many more script and crawler requests the user-agent list holds. */
  readonly scripts: number;
  /** Weight of user agents the list is too short to hold; 0 when the site has fewer than the cap. */
  readonly agentTail: number;
}

const PROFILES: readonly Profile[] = [
  {
    site: "example.com",
    days: PREVIEW_DAYS,
    visits: 36,
    weekday: [0.7, 1.05, 1.15, 1.15, 1.1, 0.95, 0.65],
    pagesPerVisit: 1.6,
    requestsPerPage: 5.5,
    bots: 22,
    bytesPerRequest: 38_000,
    hit: 0.84,
    rise: true,
    spike: true,
    blocked: 0.022,
    errors: 0.0006,
    browser: { share: 0.66 },
    vitals: {
      lcp: [1_800_000, 500_000],
      inp: [130_000, 70_000],
      cls: [0.03, 0.05],
      load: [1_300_000, 600_000],
    },
    gap: null,
    agentTail: 10,
    scripts: 1,
  },
  {
    site: "tool.example.com",
    days: PREVIEW_DAYS,
    visits: 2.2,
    weekday: [0.4, 1.1, 1.1, 1.0, 1.0, 0.9, 0.45],
    pagesPerVisit: 1.5,
    requestsPerPage: 3,
    bots: 2.5,
    bytesPerRequest: 22_000,
    hit: 0.6,
    rise: false,
    spike: false,
    blocked: 0.03,
    errors: 0.002,
    browser: { share: 0.6 },
    vitals: {
      lcp: [4_400_000, 800_000],
      inp: [350_000, 130_000],
      cls: [0.12, 0.08],
      load: [3_200_000, 900_000],
    },
    gap: { hoursBeforeToday: 40, hours: 5 },
    agentTail: 0,
    scripts: 4,
  },
  {
    site: "slow.example.com",
    days: PREVIEW_DAYS,
    visits: 1.4,
    weekday: [0.7, 1.05, 1.1, 1.1, 1.05, 0.95, 0.7],
    pagesPerVisit: 1.5,
    requestsPerPage: 3,
    bots: 1,
    bytesPerRequest: 25_000,
    hit: 0.75,
    rise: false,
    spike: false,
    blocked: 0.01,
    errors: 0.0005,
    browser: { share: 0.6 },
    vitals: {
      lcp: [3_000_000, 400_000],
      inp: [120_000, 60_000],
      cls: [0.03, 0.04],
      load: [1_400_000, 500_000],
    },
    gap: null,
    agentTail: 0,
    scripts: 1,
  },
  {
    site: "multi.example.com",
    days: PREVIEW_DAYS,
    visits: 1.2,
    weekday: [0.7, 1.05, 1.1, 1.1, 1.05, 0.95, 0.7],
    pagesPerVisit: 1.5,
    requestsPerPage: 3,
    bots: 1,
    bytesPerRequest: 25_000,
    hit: 0.75,
    rise: false,
    spike: false,
    blocked: 0.01,
    errors: 0.0005,
    browser: { share: 0.6 },
    vitals: {
      lcp: [3_000_000, 400_000],
      inp: [250_000, 80_000],
      cls: [0.12, 0.08],
      load: [1_400_000, 500_000],
    },
    gap: null,
    agentTail: 0,
    scripts: 1,
  },
  {
    site: "missed.example.com",
    days: PREVIEW_DAYS,
    visits: 1.1,
    weekday: [0.7, 1.05, 1.1, 1.1, 1.05, 0.95, 0.7],
    pagesPerVisit: 1.5,
    requestsPerPage: 3,
    bots: 1,
    bytesPerRequest: 25_000,
    hit: 0.75,
    rise: false,
    spike: false,
    blocked: 0.01,
    errors: 0.0005,
    browser: { share: 0.6 },
    vitals: {
      lcp: [1_900_000, 400_000],
      inp: [120_000, 60_000],
      cls: [0.03, 0.04],
      load: [1_400_000, 500_000],
    },
    gap: { hoursBeforeToday: 60, hours: 12 },
    agentTail: 0,
    scripts: 1,
  },
  {
    site: "new.example.com",
    days: 3,
    visits: 0.9,
    weekday: [0.9, 1, 1, 1, 1, 1, 0.9],
    pagesPerVisit: 1.5,
    requestsPerPage: 2.2,
    bots: 0.4,
    bytesPerRequest: 30_000,
    hit: 0.7,
    rise: false,
    spike: false,
    blocked: 0.01,
    errors: 0,
    browser: null,
    vitals: {
      lcp: [0, 0],
      inp: [0, 0],
      cls: [0, 0],
      load: [0, 0],
    },
    gap: null,
    agentTail: 0,
    scripts: 1,
  },
];

const BLOG_PATHS = [
  "/",
  "/posts/a-small-guide-to-sqlite",
  "/about",
  "/posts/notes-on-caching",
  "/posts/why-i-write-tests-first",
  "/archive",
  "/posts/measuring-what-matters",
  "/posts/a-year-of-small-habits",
  "/posts/reading-a-query-plan",
  "/tags/databases",
  "/posts/shipping-a-static-site",
  "/posts/on-keeping-a-changelog",
  "/posts/simple-backups-that-work",
  "/posts/what-a-cdn-does",
  "/tags/writing",
  "/posts/dates-and-time-zones",
  "/posts/five-rules-for-small-teams",
  "/posts/learning-in-public",
  "/posts/a-tour-of-my-desk",
  "/posts/the-cost-of-a-dependency",
  "/contact",
  "/posts/readable-error-messages",
  "/tags/tools",
  "/posts/choosing-boring-technology",
  "/posts/lessons-from-an-outage",
  "/posts/notes-on-typography",
  "/posts/hello-world",
  "/colophon",
  "/posts/a-note-on-privacy",
  "/posts/taking-breaks",
  "/tags/notes",
  "/posts/an-honest-readme",
  "/posts/slow-mornings",
  "/posts/a-checklist-for-releases",
  "/posts/trade-offs-in-naming",
  "/posts/small-scripts-big-wins",
  "/posts/on-reading-code",
  "/posts/a-guide-to-feeds",
  "/posts/the-weekly-review",
  "/posts/what-i-use",
];

const PATHS: Readonly<Record<Site, { readonly labels: readonly string[]; readonly rest: number }>> =
  {
    "example.com": { labels: BLOG_PATHS, rest: 260 },
    "tool.example.com": {
      labels: [
        "/",
        "/convert",
        "/convert/csv",
        "/docs",
        "/docs/api",
        "/convert/json",
        "/docs/limits",
        "/changelog",
        "/about",
        "/convert/xml",
        "/docs/formats",
        "/help",
      ],
      rest: 0,
    },
    "new.example.com": {
      labels: ["/", "/about", "/posts/hello-world", "/contact", "/posts/what-this-site-is-for"],
      rest: 0,
    },
    "slow.example.com": {
      labels: ["/", "/about", "/posts/hello-world", "/contact", "/archive", "/posts/notes"],
      rest: 0,
    },
    "multi.example.com": {
      labels: ["/", "/about", "/posts/hello-world", "/contact", "/archive", "/posts/notes"],
      rest: 0,
    },
    "missed.example.com": {
      labels: ["/", "/about", "/posts/hello-world", "/contact", "/archive", "/posts/notes"],
      rest: 0,
    },
  };

/** The edge list also holds the feed, which the browser tag never sees. */
function edgePaths(site: Site): readonly string[] {
  const labels = PATHS[site].labels;
  return site === "example.com"
    ? [...labels.slice(0, 11), "/feed.xml", ...labels.slice(11)]
    : labels;
}

/** The page of example.com that carries most of the spike day's extra page views (R342). */
export const SPIKE_PAGE = "/posts/measuring-what-matters";

/** The page of example.com that is missing from the stored list on a few days (see `withoutDropped`). */
export const DROPPED_PATH = "/posts/reading-a-query-plan";

const REFERRERS = [
  "(none)",
  "search.example",
  "news.example",
  "social.example",
  "forum.example",
  "mail.example",
  "chat.example",
  "code.example",
];

const COUNTRIES = [
  "US",
  "GB",
  "DE",
  "FR",
  "BR",
  "IN",
  "PT",
  "NL",
  "CA",
  "ES",
  "AU",
  "JP",
  "SE",
  "IT",
  "PL",
];

/** Paths answered 404 and 500 to 599, ranked, for each site. */
export const ERROR_LABELS: Readonly<
  Record<Site, { readonly notFound: readonly string[]; readonly server: readonly string[] }>
> = {
  "example.com": {
    notFound: [
      "/feed.atom",
      "/posts/old-post-title",
      "/wp-login.php",
      "/favicon.ico",
      "/apple-touch-icon.png",
      "/sitemap.xml",
      "/posts/a-small-guide-to-sqlite/",
      "/robots.txt",
      "/ads.txt",
      "/index.php",
    ],
    server: ["/search", "/posts/notes-on-caching", "/archive"],
  },
  "tool.example.com": {
    notFound: ["/convert/yaml", "/favicon.ico", "/docs/old-api", "/robots.txt", "/wp-login.php"],
    server: ["/convert/csv", "/convert/json", "/api/convert"],
  },
  "new.example.com": {
    notFound: ["/favicon.ico", "/robots.txt"],
    // No server errors on this site yet.
    server: [],
  },
  "slow.example.com": {
    notFound: ["/favicon.ico", "/robots.txt"],
    server: ["/archive", "/search"],
  },
  "multi.example.com": {
    notFound: ["/favicon.ico", "/robots.txt"],
    server: ["/archive", "/search"],
  },
  "missed.example.com": {
    notFound: ["/favicon.ico", "/robots.txt"],
    server: ["/archive", "/search"],
  },
};

const BLOCKED_PATHS = [
  "/wp-login.php",
  "/.env",
  "/xmlrpc.php",
  "/admin",
  "/phpmyadmin/index.php",
  "/wp-admin/setup-config.php",
  "/.git/config",
  "/login",
  "/cgi-bin/luci",
  "/actuator/health",
];

const RULES: readonly { rule: string; action: string; weight: number }[] = [
  { rule: "Block known bad bots", action: "block", weight: 40 },
  { rule: "Challenge suspicious logins", action: "managed_challenge", weight: 20 },
  { rule: "Rate limit the search page", action: "block", weight: 15 },
  { rule: "Block requests for configuration files", action: "block", weight: 15 },
  { rule: "Block old admin paths", action: "block", weight: 10 },
];

/** Device classes and browser families of page views, as the edge data names them (R131). */
const DEVICE_TYPES: readonly Item[] = [
  { value: "desktop", weight: 58 },
  { value: "mobile", weight: 38 },
  { value: "tablet", weight: 4 },
];
const BROWSER_FAMILIES: readonly Item[] = [
  { value: "Chrome", weight: 46 },
  { value: "Safari", weight: 24 },
  { value: "Firefox", weight: 12 },
  { value: "Edge", weight: 9 },
  { value: "Samsung Internet", weight: 4 },
  { value: "Opera", weight: 2 },
];

/** Browser, crawler and script user agents; `script` marks the ones `Profile.scripts` scales. */
const USER_AGENTS: readonly { value: string; weight: number; script?: true }[] = [
  {
    value:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    weight: 26,
  },
  {
    value:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
    weight: 16,
  },
  {
    value:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    weight: 13,
  },
  {
    value:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    weight: 8,
  },
  {
    value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
    weight: 5,
  },
  {
    value:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
    weight: 4,
  },
  {
    value:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    weight: 4,
  },
  {
    value: "Mozilla/5.0 (compatible; ExampleBot/2.1; +https://crawler.example/bot)",
    weight: 6,
    script: true,
  },
  {
    value: "Mozilla/5.0 (compatible; SearchExampleBot/1.0; +https://search.example/bot)",
    weight: 3,
    script: true,
  },
  { value: "curl/8.5.0", weight: 2.5, script: true },
  { value: "python-requests/2.31.0", weight: 2, script: true },
  { value: "Go-http-client/2.0", weight: 1.5, script: true },
  { value: "FeedReaderExample/3.2 (+https://reader.example/feeds)", weight: 1.5 },
];

const WEEKDAY_TUESDAY = 2;

/** The Tuesday, 8 to 14 days before `to`, the spike falls on. */
function spikeDay(to: number): number {
  for (let k = 8; k <= 14; k++) {
    const day = to - k * DAY_MS;
    if (new Date(day).getUTCDay() === WEEKDAY_TUESDAY) return day;
  }
  return to - 8 * DAY_MS;
}

/** What a whole day multiplies the hourly level by: the rise of the last 30 days and the spike. */
function dayFactor(p: Profile, dayStart: number, to: number): number {
  const before = Math.round((to - dayStart) / DAY_MS);
  let factor = 1;
  if (p.rise && before <= 30) factor *= 1.25;
  if (p.spike && dayStart === spikeDay(to)) factor *= 5;
  return factor;
}

function hourRow(p: Profile, hourMs: number, to: number, scale: number): HourlyRow {
  const date = new Date(hourMs);
  const hour = date.getUTCHours();
  // Quietest at 04:30 UTC, busiest twelve hours later.
  const shape = 0.15 + 0.85 * (0.5 - 0.5 * Math.cos((2 * Math.PI * (hour - 4.5)) / 24));
  const dayStart = Math.floor(hourMs / DAY_MS) * DAY_MS;
  const level =
    scale * p.visits * (p.weekday[date.getUTCDay()] ?? 1) * shape * dayFactor(p, dayStart, to);
  const noise = (key: string) => 0.88 + 0.24 * unit(p.site, hourMs, key);
  const visits = Math.round(level * noise("visits"));
  const pageViews = Math.round(visits * p.pagesPerVisit * noise("pages"));
  const requests = Math.max(
    1,
    Math.round(pageViews * p.requestsPerPage * noise("requests") + scale * p.bots * noise("bots")),
  );
  const cachedRequests = Math.min(requests, Math.round(requests * p.hit * noise("cache")));
  return {
    site: p.site,
    hour: hourIso(date),
    requests,
    pageViews,
    visits,
    bytes: Math.round(requests * p.bytesPerRequest * noise("bytes")),
    cachedRequests,
  };
}

interface Item {
  readonly value: string;
  readonly weight: number;
}

/** Labels with a steep rank curve; the weight of `rest` further, unlisted ranks is the tail. */
function steep(labels: readonly string[], exponent: number, rest: number) {
  const items: Item[] = labels.map((value, i) => ({ value, weight: 1 / (i + 1) ** exponent }));
  let tail = 0;
  for (let i = labels.length; i < labels.length + rest; i++) tail += 1 / (i + 1) ** exponent;
  return { items, tail };
}

/** The rows and day markers of each breakdown of one site. */
class Lists {
  readonly rows = new Map<string, DailyRow[]>();
  readonly days = new Map<string, DailyDay[]>();

  constructor(readonly site: string) {}

  /**
   * One day of one breakdown: `total` split over the items by largest remainder, each weight
   * varied a little by day, so that rows keep their share however small the total. "Other" exists
   * only with a tail, the weight of values the list is too short to hold, as in the collector;
   * with no tail the rows add up to `total` alone. Returns the count of each listed value.
   */
  add(
    breakdown: string,
    day: string,
    total: number,
    items: readonly Item[],
    tail: number,
  ): Map<string, number> {
    const rows = this.rows.get(breakdown) ?? [];
    const days = this.days.get(breakdown) ?? [];
    const vary = (w: number, key: string | number) =>
      w * (0.85 + 0.3 * unit(this.site, breakdown, day, key));
    // The tail is one more slot, last.
    const weights = [
      ...items.map((it, i) => vary(it.weight, i)),
      ...(tail > 0 ? [vary(tail, "tail")] : []),
    ];
    const sum = weights.reduce((a, b) => a + b, 0);
    const quotas = weights.map((w) => (sum > 0 ? (total * w) / sum : 0));
    const counts = quotas.map(Math.floor);
    let left = total - counts.reduce((a, b) => a + b, 0);
    // The leftover goes to the largest remainders, each nudged by a hash of site, day and slot, so
    // that with a total of one or two every label gets its turn over the days.
    const byRemainder = quotas
      .map((q, i) => ({
        i,
        rem: (q - Math.floor(q)) * (0.4 + unit(this.site, breakdown, day, "left", i)),
      }))
      .sort((a, b) => b.rem - a.rem || a.i - b.i);
    for (const { i } of byRemainder) {
      if (left <= 0) break;
      counts[i] = (counts[i] ?? 0) + 1;
      left--;
    }
    const listed = new Map<string, number>();
    items.forEach((it, i) => {
      const requests = counts[i] ?? 0;
      if (requests > 0) {
        listed.set(it.value, requests);
        rows.push({
          site: this.site,
          day,
          other: false,
          value: it.value,
          requests,
          sampled: false,
        });
      }
    });
    const rest = tail > 0 ? (counts[items.length] ?? 0) : 0;
    if (rest > 0) {
      rows.push({ site: this.site, day, other: true, value: "", requests: rest, sampled: false });
    }
    days.push({ site: this.site, day, total, sampled: false, complete: true });
    this.rows.set(breakdown, rows);
    this.days.set(breakdown, days);
    return listed;
  }
}

interface DaySums {
  requests: number;
  pageViews: number;
  visits: number;
  bytes: number;
  cachedRequests: number;
}

function seedSite(
  store: Store,
  p: Profile,
  to: number,
  hourlyTo: number,
  scale: number,
  days: number,
): Map<string, DaySums> {
  const start = to - Math.min(p.days, days) * DAY_MS;
  const gapFrom = p.gap === null ? 0 : to - p.gap.hoursBeforeToday * HOUR_MS;
  const gapTo = p.gap === null ? 0 : gapFrom + p.gap.hours * HOUR_MS;
  const hourly: HourlyRow[] = [];
  for (let t = start; t < hourlyTo; t += HOUR_MS) {
    if (t >= gapFrom && t < gapTo) continue;
    hourly.push(hourRow(p, t, to, scale));
  }
  store.writeHourly(hourly, undefined);

  const sums = new Map<string, DaySums>();
  for (const row of hourly) {
    const day = row.hour.slice(0, 10);
    const sum = sums.get(day) ?? {
      requests: 0,
      pageViews: 0,
      visits: 0,
      bytes: 0,
      cachedRequests: 0,
    };
    sum.requests += row.requests;
    sum.pageViews += row.pageViews;
    sum.visits += row.visits;
    sum.bytes += row.bytes;
    sum.cachedRequests += row.cachedRequests;
    sums.set(day, sum);
  }

  const lists = new Lists(p.site);
  const paths = PATHS[p.site];
  const edge = steep(edgePaths(p.site), 1.25, paths.rest);
  const browserPaths = steep(paths.labels, 1.25, paths.rest);
  const referrers = steep([...REFERRERS, p.site], 1.1, 0);
  const countries = steep(COUNTRIES, 1.3, 0);
  const notFound = steep(ERROR_LABELS[p.site].notFound, 1.1, 0);
  const serverErrors = steep(ERROR_LABELS[p.site].server, 0.5, 0);
  const blockedPaths = steep(BLOCKED_PATHS, 1.0, 0);
  // A mid-ranked page that falls out of the day's stored list on three early days of the last 30, so the path view has days that are not listed.
  const droppedDays = new Set([29, 28, 27].map((n) => dayIso(new Date(to - n * DAY_MS))));
  const withoutDropped = (day: string, items: readonly Item[]) =>
    p.site === "example.com" && droppedDays.has(day)
      ? items.filter((it) => it.value !== DROPPED_PATH)
      : items;
  // On the spike day one page takes most of the day: about 69% of its page views, so the totals stay
  // as they are and that page carries well over half of the rise.
  const spikeIso = dayIso(new Date(spikeDay(to)));
  const withSpike = (day: string, items: readonly Item[], tail: number) => {
    if (!p.spike || day !== spikeIso) return items;
    const all = items.reduce((n, it) => n + it.weight, tail);
    return items.map((it) => (it.value === SPIKE_PAGE ? { ...it, weight: 2.2 * all } : it));
  };
  const agents = USER_AGENTS.map((a) => ({
    value: a.value,
    weight: a.weight * (a.script === true ? p.scripts : 1),
  }));
  const rules: SecurityRuleRow[] = [];
  const ruleDays: DailyDay[] = [];
  const totals: BrowserTotalsRow[] = [];
  const totalDays: DailyDay[] = [];
  const vitals: BrowserVitalsRow[] = [];
  const vitalDays: DailyDay[] = [];
  const zone: [string, DaySums][] = [];
  const watching = new Map<string, DayCounts>();

  for (let t = start; t < to; t += DAY_MS) {
    const day = dayIso(new Date(t));
    const sum = sums.get(day);
    if (sum === undefined) continue;
    zone.push([day, sum]);
    const r = sum.requests;

    // Edge lists: page views for the pages, requests for the rest.
    const pathCounts = lists.add(
      "path",
      day,
      sum.pageViews,
      withSpike(day, withoutDropped(day, edge.items), edge.tail),
      edge.tail,
    );
    lists.add("country", day, r, countries.items, countries.tail);
    lists.add("user_agent", day, r, agents, p.agentTail);
    lists.add("device_type", day, sum.pageViews, DEVICE_TYPES, 0);
    lists.add("browser_family", day, sum.pageViews, BROWSER_FAMILIES, 3);

    // A small expected count rounds up or down by chance, so a rare event still happens now and then.
    const chance = (expected: number, key: string) =>
      Math.floor(expected + unit(p.site, day, key, "round"));
    const blocked = chance(r * p.blocked * (0.7 + 0.6 * unit(p.site, day, "blocked")), "blocked");
    const errorsTotal = chance(r * p.errors * (0.5 + unit(p.site, day, "errors")), "errors");
    const notFoundTotal = chance(r * 0.011 * (0.7 + 0.6 * unit(p.site, day, "404")), "404");
    const others = [
      Math.round(r * 0.03 * (0.8 + 0.4 * unit(p.site, day, "304"))),
      Math.round(r * 0.014 * (0.8 + 0.4 * unit(p.site, day, "301"))),
      Math.round(r * 0.002),
    ];
    // The statuses are exact counts, not a curve: written straight from the day's figures.
    const fixed: [string, number][] = [
      ["304", others[0] ?? 0],
      ["301", others[1] ?? 0],
      ["206", others[2] ?? 0],
      ["404", notFoundTotal],
      ["403", blocked],
      ["502", Math.floor(errorsTotal * 0.4)],
      ["503", Math.floor(errorsTotal * 0.2)],
      ["500", errorsTotal - Math.floor(errorsTotal * 0.4) - Math.floor(errorsTotal * 0.2)],
    ];
    const known = fixed.reduce((n, [, count]) => n + count, 0);
    const statusRows: DailyRow[] = [
      {
        site: p.site,
        day,
        other: false,
        value: "200",
        requests: Math.max(0, r - known),
        sampled: false,
      },
      ...fixed
        .filter(([, count]) => count > 0)
        .map(([value, requests]) => ({
          site: p.site,
          day,
          other: false,
          value,
          requests,
          sampled: false,
        })),
    ];
    const statusTotal = statusRows.reduce((n, row) => n + row.requests, 0);
    const statusAll = lists.rows.get("status") ?? [];
    statusAll.push(...statusRows);
    lists.rows.set("status", statusAll);
    const statusDays = lists.days.get("status") ?? [];
    statusDays.push({ site: p.site, day, total: statusTotal, sampled: false, complete: true });
    lists.days.set("status", statusDays);

    const hit = Math.min(sum.cachedRequests, r);
    const restOfDay = r - hit;
    const cacheRows: [string, number][] = [
      ["hit", hit],
      ["miss", Math.floor(restOfDay * 0.55)],
      ["dynamic", Math.floor(restOfDay * 0.3)],
      ["expired", Math.floor(restOfDay * 0.1)],
      ["revalidated", Math.floor(restOfDay * 0.05)],
    ];
    // Rounding goes to the biggest miss row, so that the day adds up.
    cacheRows[1] = [
      "miss",
      (cacheRows[1]?.[1] ?? 0) + restOfDay - cacheRows.slice(1).reduce((n, [, c]) => n + c, 0),
    ];
    const cacheStored = lists.rows.get("cache") ?? [];
    for (const [value, requests] of cacheRows) {
      if (requests > 0)
        cacheStored.push({ site: p.site, day, other: false, value, requests, sampled: false });
    }
    lists.rows.set("cache", cacheStored);
    const cacheDays = lists.days.get("cache") ?? [];
    cacheDays.push({ site: p.site, day, total: r, sampled: false, complete: true });
    lists.days.set("cache", cacheDays);

    const notFoundCounts = lists.add("path_404", day, notFoundTotal, notFound.items, 0);
    const errorCounts = lists.add("path_5xx", day, errorsTotal, serverErrors.items, 0);
    watching.set(day, { paths: pathCounts, notFound: notFoundCounts, errors: errorCounts });

    // Security: the rules split the blocked requests; the blocked paths list the same total.
    const ruleCounts = RULES.map((rule) => Math.floor((blocked * rule.weight) / 100));
    ruleCounts[0] = (ruleCounts[0] ?? 0) + blocked - ruleCounts.reduce((a, b) => a + b, 0);
    RULES.forEach((rule, i) => {
      const requests = ruleCounts[i] ?? 0;
      if (requests > 0) {
        rules.push({
          site: p.site,
          day,
          rule: rule.rule,
          action: rule.action,
          requests,
          sampled: false,
        });
      }
    });
    ruleDays.push({ site: p.site, day, total: blocked, sampled: false, complete: true });
    lists.add("security_path", day, blocked, blockedPaths.items, blockedPaths.tail);

    if (p.browser !== null) {
      const views = Math.round(
        sum.pageViews * p.browser.share * (0.9 + 0.2 * unit(p.site, day, "tag")),
      );
      const visits = Math.round(sum.visits * p.browser.share);
      totals.push({ site: p.site, day, pageViews: views, visits, sampled: false });
      totalDays.push({ site: p.site, day, total: views, sampled: false, complete: true });
      lists.add(
        "browser_path",
        day,
        views,
        withSpike(day, withoutDropped(day, browserPaths.items), browserPaths.tail),
        browserPaths.tail,
      );
      lists.add("browser_referrer", day, views, referrers.items, referrers.tail);
      lists.add("browser_country", day, views, countries.items, countries.tail);
      const v = (key: "lcp" | "inp" | "cls" | "load") => {
        const [min, spread] = p.vitals[key];
        return min + spread * unit(p.site, day, key);
      };
      vitals.push({
        site: p.site,
        day,
        lcpP75UsUnconfirmed: Math.round(v("lcp")),
        inpP75UsUnconfirmed: Math.round(v("inp")),
        clsP75: Number(v("cls").toFixed(3)),
        pageLoadP75UsUnconfirmed: Math.round(v("load")),
        sampled: false,
      });
      vitalDays.push({ site: p.site, day, total: 0, sampled: false, complete: true });
    }
  }

  for (const [breakdown, rows] of lists.rows) {
    store.writeDaily(breakdown, rows, lists.days.get(breakdown) ?? [], undefined);
  }
  store.writeSecurityRules("security_rule", rules, ruleDays, undefined);
  if (p.browser !== null) {
    store.writeBrowserTotals("browser_totals", totals, totalDays, undefined);
    store.writeBrowserVitals("browser_vitals", vitals, vitalDays, undefined);
  }
  seedWatched(store, p, watching);
  return new Map(zone);
}

/** The listed counts of one day, by path, that the watched paths are summed from. */
interface DayCounts {
  readonly paths: ReadonlyMap<string, number>;
  readonly notFound: ReadonlyMap<string, number>;
  readonly errors: ReadonlyMap<string, number>;
}

/** The counts of the paths a watched pattern covers: a trailing `*` is a prefix. */
function covered(pattern: string, counts: ReadonlyMap<string, number>): number {
  const prefix = pattern.endsWith("*") ? pattern.slice(0, -1) : null;
  let total = 0;
  for (const [path, n] of counts) {
    if (prefix === null ? path === pattern : path.startsWith(prefix)) total += n;
  }
  return total;
}

/**
 * Watched paths, from the same day's lists: requests are at least the page views of the covered
 * paths, and the 4xx and 5xx are the covered 404 and server-error paths, so they stay inside the
 * day's status totals.
 */
function seedWatched(store: Store, p: Profile, watching: ReadonlyMap<string, DayCounts>): void {
  const rows: WatchedDayRow[] = [];
  const replace: { site: string; pattern: string; day: string }[] = [];
  for (const watched of PREVIEW_WATCHED) {
    if (watched.site !== p.site) continue;
    for (const [day, counts] of watching) {
      const views = covered(watched.path, counts.paths);
      const extra = (key: string) =>
        Math.floor(views * 0.03 + unit(p.site, watched.path, day, key));
      rows.push({
        site: p.site,
        pattern: watched.path,
        day,
        s2xx: views + extra("2"),
        s3xx: extra("3"),
        s4xx: covered(watched.path, counts.notFound),
        s5xx: covered(watched.path, counts.errors),
        sampled: false,
        complete: true,
      });
      replace.push({ site: p.site, pattern: watched.path, day });
    }
  }
  store.writeWatchedPaths(rows, { days: replace });
}

/** Browser datasets the new site's plan does not provide; the run log says so (R13, R91). */
const NO_BROWSER = new Set(
  DATASETS.map((d) => d.name).filter((name) => name.startsWith("browser_")),
);

/**
 * Hours of run history the preview keeps (each run logs every dataset in its own transaction, so
 * the seed stays short), and the runs in it that failed: one dataset, or all of them.
 */
const RUN_HISTORY_HOURS = 11;
const FAILED_RUNS = new Map<number, { dataset: string | null; reason: string }>([
  [9, { dataset: "daily_countries", reason: coded("V200", "daily_countries: no answer in time") }],
  [4, { dataset: null, reason: coded("V203", "the token was refused for one run") }],
]);

/**
 * Seeds `store` as of `now`: hourly rows up to the last whole hour, whole days up to today, and a
 * run log of twelve hourly runs of every dataset. The result depends only on `now`'s hour: the
 * run log is stamped with the start of it. `scale` (a whole number) multiplies the counts and
 * nothing else: the sites, the gaps and the late-starting site stay as they are. `days` (a whole
 * number, at least 1) cuts the history short, for tests that need only the last weeks. With
 * `failed` the newest run fails whole with that code, for the notice of R368.
 */
export function seedPreview(
  store: Store,
  now: Date,
  scale = 1,
  days = PREVIEW_DAYS,
  failed?: ErrorCode,
): void {
  const to = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  const hourlyTo = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const perDay = new Map<string, DaySums>();
  for (const profile of PROFILES) {
    for (const [day, sum] of seedSite(store, profile, to, hourlyTo, scale, days)) {
      const zone = perDay.get(day) ?? {
        requests: 0,
        pageViews: 0,
        visits: 0,
        bytes: 0,
        cachedRequests: 0,
      };
      zone.requests += sum.requests;
      zone.pageViews += sum.pageViews;
      zone.visits += sum.visits;
      zone.bytes += sum.bytes;
      zone.cachedRequests += sum.cachedRequests;
      perDay.set(day, zone);
    }
  }
  // The zone sees a little more than the sites: other hosts and requests to no site at all.
  const zone: ZoneDailyRow[] = [...perDay]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, sum]) => ({
      day,
      requests: Math.round(sum.requests * 1.08),
      pageViews: Math.round(sum.pageViews * 1.03),
      bytes: Math.round(sum.bytes * 1.08),
      cachedRequests: Math.round(sum.cachedRequests * 1.05),
      uniques: Math.round(sum.visits * 0.9),
      complete: true,
    }));
  store.writeZoneDaily(zone, []);
  const note = `new.example.com: unavailable (the plan does not provide it)`;
  // Twelve hourly runs, oldest first, so the status page has a history: one dataset that
  // failed once and one run that failed whole, each retried by the next run.
  const runs: RunLogEntry[] = [];
  for (let back = RUN_HISTORY_HOURS; back >= 0; back--) {
    const stamp = new Date(hourlyTo - back * HOUR_MS).toISOString();
    for (const dataset of DATASETS) {
      const failure =
        back === 0 && failed !== undefined
          ? { dataset: null, reason: coded(failed, `${dataset.name}: the newest run failed`) }
          : FAILED_RUNS.get(back);
      const hit =
        failure !== undefined && (failure.dataset === null || failure.dataset === dataset.name);
      runs.push({
        dataset: dataset.name,
        startedAt: stamp,
        endedAt: stamp,
        outcome: hit ? "failed" : "ok",
        reason: hit ? failure.reason : NO_BROWSER.has(dataset.name) ? note : null,
      });
    }
  }
  store.logRuns(runs);
}
