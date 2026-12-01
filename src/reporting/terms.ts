// Plain data: no I/O. The one table of terms (R134, R135, R139). Every heading, column head, tile
// label, check name, legend entry and state word of the reporting side is read from here, so a
// word changes in one place. An entry gives the plain name, the technical term where one exists
// and one sentence of at most 25 words that uses no other technical term. The technical term shows
// in brackets in the heading of its own section and in the explanation, nowhere else.

export interface Term {
  /** What the page shows. */
  readonly name: string;
  /** The technical term, shown in brackets; absent when there is none. */
  readonly term?: string;
  /** One sentence for a reader who knows none of the vocabulary. */
  readonly explanation: string;
}

export const TERMS = {
  // The measures and the two page-view counts.
  visits: {
    name: "Visits",
    explanation:
      "The number of times someone arrived at your site from another place, such as a search result or a link.",
  },
  pageViews: {
    name: "Page views",
    explanation: "The number of times a page of your site was opened.",
  },
  requests: {
    name: "Requests",
    explanation:
      "Every file your site was asked for, such as pages, images and scripts, including asks from robots.",
  },
  bytes: {
    name: "Data sent",
    term: "bytes",
    explanation:
      "How much data your site sent out, counted in bytes, kilobytes (kB), megabytes (MB) and gigabytes (GB).",
  },
  uniques: {
    name: "Unique visitors",
    explanation:
      "Different devices that asked for your site, each counted once however often it came back.",
  },
  viewsCloudflare: {
    name: "Page views counted by Cloudflare",
    term: "edge",
    explanation:
      "Page views Cloudflare counted as they passed through its network, whether or not the reader's browser ran any script.",
  },
  viewsBrowser: {
    name: "Page views counted in readers' browsers",
    explanation:
      "Page views counted by a small script in the reader's browser, so robots that skip scripts are left out.",
  },

  // The five checks.
  errors: {
    name: "Server errors",
    term: "status 500 to 599",
    explanation: "Requests your site failed to answer properly, shown as a share of all requests.",
  },
  blocked: {
    name: "Stopped by security rules",
    term: "blocked or challenged",
    explanation:
      "Requests Cloudflare turned away, or asked to prove they were human, because of a security rule.",
  },
  speed: {
    name: "Loading speed",
    term: "LCP",
    explanation:
      "How long the main part of a page takes to appear, measured in the readers' browsers.",
  },
  cache: {
    name: "Served by Cloudflare",
    term: "cache",
    explanation:
      "Requests answered from a stored copy kept by Cloudflare, so your own server was not asked.",
  },
  collection: {
    name: "Data collection",
    explanation: "Whether Vigia has fetched every hour of figures it should have by now.",
  },

  // The states of a check.
  good: { name: "Good", explanation: "This check shows no sign of a problem." },
  warn: {
    name: "Warning",
    explanation: "This check is worse than it should be and is worth a look.",
  },
  bad: { name: "Bad", explanation: "This check shows a clear problem that needs attention." },
  notMeasured: {
    name: "Not measured",
    explanation: "There is too little data, or none is available, to rate this check.",
  },
  allClear: { name: "All clear", explanation: "No check is rated warning or bad." },

  // The marks on a figure or a chart.
  estimate: {
    name: "estimate",
    explanation: "Cloudflare measured only a sample of the traffic, so this figure is an estimate.",
  },
  partial: {
    name: "partial",
    explanation:
      "Some hours or days of this figure have not been collected, so the true figure may differ.",
  },
  soFar: {
    name: "so far",
    explanation: "This period has not ended yet, so its figure can still grow.",
  },
  noData: { name: "no data", explanation: "Nothing was collected for this period." },
  notYetCollected: {
    name: "not yet collected",
    explanation: "This period has not finished, so nothing is expected to be collected yet.",
  },
  notListed: {
    name: "not listed",
    explanation:
      "Cloudflare keeps only each day's most frequent values, and this one was not in that top list.",
  },

  // Status classes and not-found and failing addresses.
  statusOk: { name: "OK", term: "2xx", explanation: "Requests that were answered successfully." },
  statusRedirected: {
    name: "Redirected",
    term: "3xx",
    explanation: "Requests that were sent on to another address.",
  },
  statusClient: {
    name: "Not found or refused",
    term: "4xx",
    explanation:
      "Requests your site turned down, for example because the address does not exist or access was refused.",
  },
  statusServer: {
    name: "Server error",
    term: "5xx",
    explanation: "Requests your site failed to answer because something broke on its side.",
  },
  statusOther: { name: "Other", explanation: "Responses that fit none of the other kinds." },
  statusClasses: {
    name: "Responses by outcome",
    term: "status classes",
    explanation:
      "How your site answered requests: successfully, by redirecting, by refusing or by failing.",
  },
  notFound: {
    name: "Not found",
    term: "404",
    explanation:
      "Addresses that were asked for but do not exist on your site, often a broken link.",
  },
  outcomeOk: {
    name: "Successful",
    term: "2xx, 3xx",
    explanation: "Requests that were answered, or sent on to another address.",
  },
  outcomeFailed: {
    name: "Failed",
    term: "4xx, 5xx",
    explanation: "Requests that were refused or that your site failed to answer.",
  },

  // Speed measured in the readers' browsers.
  webVitals: {
    name: "Speed in readers' browsers",
    term: "web vitals",
    explanation: "Timings measured in the browsers of your readers while they used your pages.",
  },
  responsiveness: {
    name: "Responsiveness",
    term: "INP",
    explanation: "How quickly a page reacts when a reader taps, clicks or types.",
  },
  visualStability: {
    name: "Visual stability",
    term: "CLS",
    explanation: "How much the content of a page jumps around while it loads; lower is steadier.",
  },
  pageLoad: {
    name: "Page load time",
    explanation: "How long a page takes to finish loading in the reader's browser.",
  },
  percentile75: {
    name: "3 in 4 visits were at least this fast",
    term: "75th percentile",
    explanation:
      "Three out of four visits were at least this fast, so one slow visit does not spoil the figure.",
  },
  percentile75Stable: {
    name: "3 in 4 visits were at least this stable",
    term: "75th percentile",
    explanation:
      "Three out of four visits were at least this steady, so one jumpy visit does not spoil the figure.",
  },

  // The cache share and each cache status.
  cacheShare: {
    name: "Share served by Cloudflare",
    term: "cache hit ratio",
    explanation:
      "The share of requests answered from a stored copy rather than by your own server.",
  },
  cacheStatuses: {
    name: "How requests were served",
    term: "cache status",
    explanation: "Whether each request was answered from a stored copy or by your own site.",
  },
  cacheHit: {
    name: "Served from cache",
    term: "hit",
    explanation: "Cloudflare answered with a stored copy.",
  },
  cacheMiss: {
    name: "Fetched from your site",
    term: "miss",
    explanation: "Cloudflare had no stored copy and asked your site.",
  },
  cacheExpired: {
    name: "Stored copy out of date",
    term: "expired",
    explanation: "Cloudflare's stored copy was too old, so it asked your site again.",
  },
  cacheStale: {
    name: "Served out of date",
    term: "stale",
    explanation: "Cloudflare answered with an old stored copy.",
  },
  cacheRevalidated: {
    name: "Copy checked",
    term: "revalidated",
    explanation: "Cloudflare checked with your site that its stored copy was still current.",
  },
  cacheUpdating: {
    name: "Served while updating",
    term: "updating",
    explanation: "Cloudflare answered with an old copy while it fetched a new one.",
  },
  cacheDynamic: {
    name: "Not stored",
    term: "dynamic",
    explanation: "Cloudflare does not store this kind of content, so your site answers each time.",
  },
  cacheBypass: {
    name: "Stored copy skipped",
    term: "bypass",
    explanation: "A rule told Cloudflare not to use a stored copy.",
  },

  // Who is asking.
  clients: {
    name: "Who is asking",
    term: "client class",
    explanation:
      "What kind of visitor asked for your site: a browser, a robot that names itself, a script or tool, or unknown.",
  },
  clientBrowser: {
    name: "Browsers",
    explanation: "Requests from people using an ordinary web browser.",
  },
  clientCrawler: {
    name: "Crawlers that name themselves",
    explanation:
      "Search engines and other robots that say who they are, though Vigia cannot check the claim.",
  },
  clientScript: {
    name: "Scripts and tools",
    explanation: "Programs and command-line tools that fetch pages without a browser.",
  },
  clientUnknown: {
    name: "Unidentified",
    explanation: "Requests that sent no usable name, or one Vigia does not recognise.",
  },
  userAgents: {
    name: "Most frequent names visitors give",
    term: "user agents",
    explanation:
      "The names that browsers, robots and tools send with each request, shown exactly as received.",
  },

  // Watched addresses and their two match kinds.
  watched: {
    name: "Addresses you watch",
    term: "watched paths",
    explanation:
      "Addresses you picked in the settings, followed one by one as successful and failed requests.",
  },
  watchedExact: {
    name: "this address only",
    term: "exact match",
    explanation: "Only requests for exactly this address are counted.",
  },
  watchedPrefix: {
    name: "every address starting with",
    term: "prefix match",
    explanation: "Requests for this address and for everything below it are counted.",
  },
  noLongerWatched: {
    name: "no longer watched",
    explanation: "This address was watched once and has since been removed from the settings.",
  },

  // The lists and sections of a page.
  pages: { name: "Pages", explanation: "The pages of your site, with how often each was opened." },
  referrers: {
    name: "Referrers",
    explanation: "The websites or apps readers came from when they opened a page of yours.",
  },
  countries: { name: "Countries", explanation: "The countries your readers' requests came from." },
  ruleNames: {
    name: "Rule",
    explanation: "The description of the security rule that stopped a request, exactly as written.",
  },
  coverLists: {
    name: "Lists cover complete days",
    explanation: "The lists on this tab add up only days that have ended, so today is left out.",
  },
  coverFigures: {
    name: "Figures cover complete days",
    explanation:
      "The figures for this page add up only days that have ended, so today is left out.",
  },
  utc: {
    name: "Universal time",
    term: "UTC",
    explanation: "The world's common clock, used for every day and hour on these pages.",
  },

  // Data collection and the kinds of data the status page lists.
  dataCollection: {
    name: "Collection status",
    explanation:
      "When each kind of data was last fetched, what is missing and what your plan does not provide.",
  },
  hourly_totals: {
    name: "Hourly traffic totals",
    term: "hourly_totals",
    explanation: "Visits, page views, requests and data sent for every hour.",
  },
  daily_paths: {
    name: "Pages counted by Cloudflare",
    term: "daily_paths",
    explanation: "The most opened pages of each day, as Cloudflare counted them.",
  },
  daily_countries: {
    name: "Countries by requests",
    term: "daily_countries",
    explanation: "The countries most requests came from, for each day.",
  },
  daily_statuses: {
    name: "Responses by outcome",
    term: "daily_statuses",
    explanation: "How many requests each day were answered, redirected, refused or failed.",
  },
  daily_cache: {
    name: "How requests were served",
    term: "daily_cache",
    explanation: "How many requests each day were answered from a stored copy.",
  },
  daily_user_agents: {
    name: "Names visitors give",
    term: "daily_user_agents",
    explanation: "The names browsers, robots and tools sent, for each day.",
  },
  daily_paths_404: {
    name: "Addresses not found",
    term: "daily_paths_404",
    explanation: "The addresses that most often did not exist, for each day.",
  },
  daily_paths_5xx: {
    name: "Addresses with server errors",
    term: "daily_paths_5xx",
    explanation: "The addresses your site most often failed to answer, for each day.",
  },
  daily_device_types: {
    name: "Page views by device",
    term: "daily_device_types",
    explanation: "How many pages were opened on phones, tablets and computers, for each day.",
  },
  daily_browser_families: {
    name: "Page views by browser",
    term: "daily_browser_families",
    explanation: "How many pages were opened in each make of browser, for each day.",
  },
  security_rules: {
    name: "Security rules that stopped requests",
    term: "security_rules",
    explanation: "How many requests each security rule turned away, for each day.",
  },
  security_paths: {
    name: "Addresses stopped by security rules",
    term: "security_paths",
    explanation: "The addresses whose requests were turned away most often, for each day.",
  },
  browser_totals: {
    name: "Totals counted in readers' browsers",
    term: "browser_totals",
    explanation: "Visits and page views counted by the script in readers' browsers, for each day.",
  },
  browser_vitals: {
    name: "Speed in readers' browsers",
    term: "browser_vitals",
    explanation: "How fast pages loaded and reacted in readers' browsers, for each day.",
  },
  browser_paths: {
    name: "Pages counted in readers' browsers",
    term: "browser_paths",
    explanation: "The most opened pages of each day, as readers' browsers counted them.",
  },
  browser_referrers: {
    name: "Referrers counted in readers' browsers",
    term: "browser_referrers",
    explanation: "Where readers came from, as their browsers reported it, for each day.",
  },
  browser_countries: {
    name: "Countries counted in readers' browsers",
    term: "browser_countries",
    explanation: "The countries readers' browsers were in, for each day.",
  },
  watched_paths: {
    name: "Addresses you watch",
    term: "watched_paths",
    explanation:
      "Successful and failed requests for each address you chose to follow, for each day.",
  },
  zone_daily: {
    name: "Daily totals for all your sites",
    term: "zone_daily",
    explanation:
      "Requests, page views and unique visitors for everything behind your domain, for each day.",
  },

  // Section headings and column heads.
  traffic: { name: "Traffic", explanation: "How many people read your site, and when." },
  allSitesTotal: {
    name: "All sites together",
    explanation: "Visits and page views added up over every site Vigia watches.",
  },
  sites: { name: "Sites", explanation: "Every site Vigia watches, one row each." },
  largestChanges: {
    name: "Pages that changed most",
    explanation: "The pages whose page views changed most against the period before.",
  },
  checks: {
    name: "Checks",
    explanation: "Five checks of how healthy a site is, each rated on its own.",
  },
  errorsAndLinks: {
    name: "Errors and broken links",
    explanation: "What went wrong when readers or robots asked for something.",
  },
  botsAndBlocked: {
    name: "Bots and blocked requests",
    explanation: "Requests from robots and requests that security rules stopped.",
  },
  speedAndCache: {
    name: "Speed and cache",
    explanation: "How fast pages load and how much is answered from a stored copy.",
  },
  zoneSection: {
    name: "Whole zone, before per-site data",
    explanation:
      "Totals for everything behind your domain, from before figures per site were kept.",
  },
  visitors: { name: "Visitors", explanation: "Where your readers come from and what they use." },
  health: { name: "Health", explanation: "Whether the site is working well, as five checks." },
  thisPeriod: { name: "This period", explanation: "The range of dates you are looking at." },
  periodBefore: {
    name: "Period before",
    explanation:
      "The range of the same length that ends where this one starts, drawn as a dashed line.",
  },
  blockedPaths: {
    name: "Addresses stopped most often",
    explanation: "The addresses whose requests security rules turned away most often.",
  },
  failingAddresses: {
    name: "Failing addresses",
    term: "status 500 to 599",
    explanation: "Addresses your site most often failed to answer properly.",
  },
  statusPage: {
    name: "Status",
    explanation: "The state of data collection, kind of data by kind of data.",
  },
  allSites: {
    name: "All sites",
    explanation: "Every site Vigia watches, added together or side by side.",
  },
  pageHeading: { name: "Page", explanation: "One page of your site, looked at on its own." },
  storedHours: {
    name: "Stored hours",
    explanation: "How many hours of figures are stored for each period.",
  },
  lastSuccess: {
    name: "Last successful run",
    explanation: "When this kind of data was last fetched without a problem.",
  },
  lastFailure: {
    name: "Last failure",
    explanation: "When fetching this kind of data last went wrong, and why.",
  },
  gaps: {
    name: "Gaps in the store",
    explanation: "Hours or days for which nothing is stored although something should be.",
  },
  unavailable: {
    name: "Recorded as unavailable",
    explanation: "Whether your Cloudflare plan does not provide this kind of data.",
  },
  site: { name: "Site", explanation: "The name of a site." },
  status: { name: "Status", explanation: "The worst rating among the checks of a site." },
  change: { name: "Change", explanation: "How much a figure moved against the period before." },
  share: { name: "Share", explanation: "The part of the total that a row makes up." },
  total: {
    name: "Total",
    explanation: "All the figures of a row, or of a column, added together.",
  },
  outcome: { name: "Outcome", explanation: "How a request ended." },
  path: { name: "Path", explanation: "The part of a web address after the site's name." },
  referrerHost: { name: "Referrer host", explanation: "The website a reader came from." },
  country: { name: "Country", explanation: "The country a request came from." },
  userAgent: { name: "Name given", explanation: "The name a browser, robot or tool gave." },
  cacheStatus: { name: "Served how", explanation: "How a request was answered." },
  kind: { name: "Kind", explanation: "Which of the kinds of visitor a row belongs to." },
} as const satisfies Readonly<Record<string, Term>>;

export type TermKey = keyof typeof TERMS;

const entry = (key: TermKey): Term => TERMS[key];

/** The column head of a time period: "Day (UTC)". */
export function periodHead(resolution: "hour" | "day" | "month"): string {
  return `${capital(resolution)} (${TERMS.utc.term})`;
}

/** The plain name alone. */
export function plain(key: TermKey): string {
  return entry(key).name;
}

/** The plain name followed by the technical term in brackets, where there is one. */
export function withTerm(key: TermKey): string {
  const t = entry(key);
  return t.term === undefined ? t.name : `${t.name} (${t.term})`;
}

/** The plain name with its first letter in capitals, for a heading made from a lowercase mark. */
export function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The heading of a kind of data on the status page: its plain name with the stored name in
 * brackets; a name the table does not know stands as itself.
 */
export function dataKindHeading(stored: string): string {
  const key = Object.hasOwn(TERMS, stored) ? (stored as TermKey) : undefined;
  return key !== undefined && entry(key).term === stored ? withTerm(key) : stored;
}

/** R129: the words the status page uses for each kind of data; a stored name never shows. */
const STATUS_WORDS: Readonly<Record<string, string>> = {
  hourly_totals: "Visits, page views, requests, data served",
  daily_paths: "Pages",
  daily_countries: "Countries",
  daily_statuses: "Status codes",
  daily_cache: "Cache",
  daily_user_agents: "User agents",
  daily_paths_404: "Paths not found",
  daily_paths_5xx: "Paths with server errors",
  security_rules: "Blocked or challenged requests",
  security_paths: "Paths of blocked or challenged requests",
  browser_totals: "Page views in browsers",
  browser_paths: "Pages in browsers",
  browser_referrers: "Referrers",
  browser_countries: "Countries in browsers",
  browser_vitals: "Speed",
  watched_paths: "Watched paths",
  zone_daily: "Totals for the whole zone",
  daily_device_types: "Devices",
  daily_browser_families: "Browsers",
};

/** R129: a kind of data in words, as the status page names it. */
export function statusWord(stored: string): string {
  return Object.hasOwn(STATUS_WORDS, stored) ? (STATUS_WORDS[stored] ?? stored) : "Other data";
}

/** R129: the same in a sentence: for a kind that needs a different noun there, the sentence's own. */
const SENTENCE_NOUNS: Readonly<Record<string, string>> = {
  browser_totals: "browser page views",
  browser_paths: "pages in browsers",
  browser_countries: "countries in browsers",
};

/** The noun of a kind of data inside a sentence: lower case, "Speed" as "speed". */
export function statusNoun(stored: string): string {
  if (Object.hasOwn(SENTENCE_NOUNS, stored)) return SENTENCE_NOUNS[stored] ?? stored;
  const word = statusWord(stored);
  return word.charAt(0).toLowerCase() + word.slice(1);
}

const STATUS_CLASS_TERMS: Readonly<Record<string, TermKey>> = {
  "2xx": "statusOk",
  "3xx": "statusRedirected",
  "4xx": "statusClient",
  "5xx": "statusServer",
  other: "statusOther",
};

const CACHE_STATUS_TERMS: Readonly<Record<string, TermKey>> = {
  hit: "cacheHit",
  miss: "cacheMiss",
  expired: "cacheExpired",
  stale: "cacheStale",
  revalidated: "cacheRevalidated",
  updating: "cacheUpdating",
  dynamic: "cacheDynamic",
  bypass: "cacheBypass",
};

/** The entry for a cache status Cloudflare reports; undefined for an unknown one. */
export function cacheStatusTerm(code: string): TermKey | undefined {
  return Object.hasOwn(CACHE_STATUS_TERMS, code) ? CACHE_STATUS_TERMS[code] : undefined;
}

/** A status class's plain name without its code, for a chart reading; an unknown code as itself. */
export function statusClassName(code: string): string {
  const key = Object.hasOwn(STATUS_CLASS_TERMS, code) ? STATUS_CLASS_TERMS[code] : undefined;
  return key === undefined ? code : plain(key);
}

/**
 * R139: a code Cloudflare reports as a plain word with the code in brackets ("OK (2xx)"); a code
 * the table does not know is returned as itself.
 */
export function codeLabel(kind: "status-class" | "cache-status", code: string): string {
  const map = kind === "status-class" ? STATUS_CLASS_TERMS : CACHE_STATUS_TERMS;
  const key = Object.hasOwn(map, code) ? map[code] : undefined;
  if (key === undefined) return code;
  return kind === "status-class" && code === "other" ? plain(key) : withTerm(key);
}

/** R163: a device class as the edge data stores it, in words; a value with no entry shows as stored. */
const DEVICE_WORDS: Readonly<Record<string, string>> = {
  desktop: "Desktop",
  mobile: "Phone",
  tablet: "Tablet",
  other: "Other",
  unknown: "Other",
  "(none)": "Other",
  "": "Other",
};

export function deviceWord(stored: string): string {
  return Object.hasOwn(DEVICE_WORDS, stored) ? (DEVICE_WORDS[stored] ?? stored) : stored;
}
