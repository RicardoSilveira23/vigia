// The ingest listener, the only one meant for the internet (I3, I7). It answers three routes:
// GET /count.js, POST /count and GET /count.gif; everything else is 404 with an empty body (R10).
// A dropped hit answers exactly like an accepted one (R12). Accepted hits wait in memory and are
// applied in one transaction at most once a second; a clean stop flushes them (R27). Nothing is
// logged per hit, and never an address, a user agent or a body (R61, I1).
import type { Server } from "bun";
import type { Logger } from "../errors/logger";
import type { HealthSources } from "../health/health";
import { dayOfHour, dayString, hourIndex, localDay } from "../store/days";
import type {
  CountedHit,
  Dimension,
  PairKind,
  PairNames,
  Store,
  TitleChange,
} from "../store/types";
import { MAX_BODY_BYTES, type ParsedHit, parseBody, parsePixelQuery } from "./body";
import { type Clock, systemClock } from "./clock";
import { RateLimiter } from "./limiter";
import {
  type ClassifiedHit,
  capDistinct,
  capPair,
  classifyHit,
  DISTINCT_LIMITS,
  DROP_REASONS,
  type DropReason,
  OTHER,
  PAIR_LIMIT,
  pairKey,
  parseClientAddress,
} from "./rules";
import { type CountScript, loadScript, scriptResponse } from "./script";
import { type CountedSite, NO_NAME, siteIdentity, Visits } from "./visits";

/** Longest request target taken for the pixel; a longer one is out of bounds (I7). */
export const MAX_PIXEL_URL = 4_096;
/** Hits waiting for the next write; past this, hits get 503 until the store takes them. */
export const BUFFER_LIMIT = 20_000;
export const FLUSH_MS = 1_000;

const PURPOSE_HEADERS = ["purpose", "sec-purpose", "x-purpose", "x-moz"] as const;

// A transparent 1x1 GIF.
const PIXEL = Uint8Array.from(
  atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (c) => c.charCodeAt(0),
);

const NO_STORE = { "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;

/** A request that announces a body (a length above 0, or chunks) which was never read. */
function hasUnreadBody(req: Request): boolean {
  if (req.bodyUsed) return false;
  const length = req.headers.get("content-length");
  if (req.headers.has("transfer-encoding")) return true;
  return length !== null && length.trim() !== "0";
}

function closeConnection(response: Response): Response {
  response.headers.set("connection", "close");
  return response;
}

/** An unread body is not drained: the connection is closed after the answer instead. */
function closeIfUnread(req: Request, response: Response): Response {
  return hasUnreadBody(req) ? closeConnection(response) : response;
}

function empty(status: number, extra: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { ...NO_STORE, ...extra } });
}

/** The one answer to a hit, counted or dropped (R12). */
function answer(pixel: boolean): Response {
  if (!pixel) return empty(204);
  return new Response(PIXEL, {
    status: 200,
    headers: {
      ...NO_STORE,
      "content-type": "image/gif",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}

export interface IngestOptions {
  readonly store: Store;
  readonly log: Logger;
  /** IANA time zone the day is cut in (R24); the store must be opened with the same. */
  readonly timeZone: string;
  readonly port: number;
  /** Address to bind; absent or null binds every interface. */
  readonly hostname?: string | null;
  /** Lower-case header holding the client address, or null for the socket (R20). */
  readonly addressHeader: string | null;
  /** Lower-case header holding the country code, or null for Unknown (R20). */
  readonly countryHeader: string | null;
  readonly clock?: Clock;
  readonly script?: CountScript;
  readonly flushMs?: number;
}

export interface Ingest {
  readonly port: number;
  /** For the health answer (R28, R62). */
  readonly health: HealthSources;
  /** Writes the waiting hits now; false when the store refused them (they wait for the next try). */
  flush(): boolean;
  /** Does the timer's work now: write the batch, start a new day, reload the sites. */
  tick(): void;
  /** Stops listening, waits for requests in flight, then writes what waits (R27). */
  stop(): Promise<void>;
}

/** An accepted hit waiting for the next write, with the title it sets, if any. */
interface Waiting {
  /** The identity of the site it was counted for: its id alone can pass to another site. */
  readonly site: string;
  readonly hit: CountedHit;
  readonly title: TitleChange | null;
}

interface Pending {
  readonly waiting: readonly Waiting[];
  readonly seen: readonly Uint8Array[];
  readonly day: string;
}

interface Known {
  readonly pages: Set<string>;
  readonly referrers: Set<string>;
  readonly campaigns: Set<string>;
}

type KnownPairs = Readonly<Record<PairKind, Set<string>>>;

export function startIngest(options: IngestOptions): Ingest {
  const { store, log, timeZone, addressHeader, countryHeader } = options;
  const clock = options.clock ?? systemClock;
  const script = options.script ?? loadScript();
  const visits = new Visits({ store, clock, timeZone });
  const limiter = new RateLimiter();

  let sites = new Map<string, CountedSite>();
  let siteHosts: string[] = [];
  let buffer: Waiting[] = [];
  let retry: Pending | null = null;
  let failing = false;
  let lastAccepted: number | null = null;

  // The day, recomputed once a minute: every zone's midnight falls on a whole minute.
  let dayMinute = Number.NaN;
  let day = "";
  function today(): string {
    const minute = Math.floor(clock.now() / 60_000);
    if (minute !== dayMinute) {
      dayMinute = minute;
      day = localDay(clock.now(), timeZone);
    }
    return day;
  }

  let drops = zeroDrops();
  let dropsDay = "";
  function zeroDrops(): Record<DropReason, number> {
    return Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>;
  }
  function todaysDrops(): Record<DropReason, number> {
    const now = today();
    if (now !== dropsDay) {
      drops = zeroDrops();
      dropsDay = now;
    }
    return drops;
  }
  function drop(reason: DropReason): void {
    todaysDrops()[reason] += 1;
  }

  // R21: the distinct values counted today per site, seeded from the store at a site's first hit.
  // Held by site identity, so a removed site's values never pass to a site given its id again.
  let known = new Map<string, Known>();
  let knownDay = "";
  function knownOf(site: CountedSite, on: string): Known {
    const siteId = site.id;
    if (on !== knownDay) {
      known = new Map();
      knownDay = on;
    }
    let sets = known.get(siteIdentity(site));
    if (sets === undefined) {
      const seed = (dimension: Dimension) =>
        new Set(
          store
            .dayBreakdown({ siteId, from: on, to: on }, dimension)
            .map((row) => row.name)
            .filter((name) => name !== NO_NAME && name !== OTHER),
        );
      sets = { pages: seed("page"), referrers: seed("referrer"), campaigns: seed("campaign") };
      known.set(siteIdentity(site), sets);
    }
    return sets;
  }

  // R412: the pairs of the day per site, seeded and held the same way. The day is the one the store
  // counts the hour under: in a zone off by part of an hour it starts after `today()`.
  let pairs = new Map<string, KnownPairs>();
  let pairsDay = "";
  let pairsHour = Number.NaN;
  function pairsOf(site: CountedSite): KnownPairs {
    const hour = hourIndex(clock.now());
    if (hour !== pairsHour) {
      const on = dayString(dayOfHour(hour, timeZone));
      if (on !== pairsDay) pairs = new Map();
      pairsDay = on;
      pairsHour = hour;
    }
    let sets = pairs.get(siteIdentity(site));
    if (sets === undefined) {
      const seed = (kind: PairKind) =>
        new Set(
          store
            .pairsOn(site.id, pairsDay, kind)
            .filter(({ name }) => name !== OTHER)
            .map(({ page, name }) => pairKey(page, name)),
        );
      sets = { referrer: seed("referrer"), campaign: seed("campaign"), country: seed("country") };
      pairs.set(siteIdentity(site), sets);
    }
    return sets;
  }

  /** The names to count a page's sources under, each new pair remembered. */
  function cappedPairs(sets: KnownPairs, page: string, names: PairNames): PairNames {
    const cap = (kind: PairKind, value: string): string => {
      const name = capPair(sets[kind], page, value, PAIR_LIMIT);
      if (name !== OTHER) sets[kind].add(pairKey(page, name));
      return name;
    };
    return {
      referrer: cap("referrer", names.referrer),
      campaign: names.campaign === null ? null : cap("campaign", names.campaign),
      country: cap("country", names.country),
    };
  }

  function capped(sets: Known, hit: ClassifiedHit): ClassifiedHit {
    const path = capDistinct(sets.pages, hit.path, DISTINCT_LIMITS.pages);
    const cap = (set: Set<string>, value: string | null, limit: number) =>
      value === null ? null : capDistinct(set, value, limit);
    const referrer = cap(sets.referrers, hit.referrer, DISTINCT_LIMITS.referrers);
    return {
      ...hit,
      path,
      title: path === OTHER ? null : hit.title,
      referrer,
      // R411a: a name counted under Other on the site is Other beside the page too.
      pairReferrer: referrer === OTHER ? OTHER : hit.pairReferrer,
      campaign: cap(sets.campaigns, hit.campaign, DISTINCT_LIMITS.campaigns),
    };
  }

  function remember(sets: Known, hit: ClassifiedHit): void {
    if (hit.path !== OTHER) sets.pages.add(hit.path);
    if (hit.referrer !== null && hit.referrer !== OTHER) sets.referrers.add(hit.referrer);
    if (hit.campaign !== null && hit.campaign !== OTHER) sets.campaigns.add(hit.campaign);
  }

  /** Logs a store failure once per run of failures (R25), not once per hit. */
  function storeFailed(code: "V101" | "V102", what: string): void {
    if (failing) return;
    failing = true;
    log.fail(code, what);
  }
  function storeRecovered(): void {
    // A batch still waiting means the failure goes on, whatever else succeeded.
    if (!failing || retry !== null) return;
    failing = false;
    log.info("store answers again");
  }

  function refreshSites(): void {
    const next = new Map<string, CountedSite>();
    for (const site of store.sites()) {
      next.set(site.host, { id: site.id, host: site.host, addedAt: site.addedAt });
    }
    // A removed site's counted values go with it.
    const listed = new Set([...next.values()].map(siteIdentity));
    for (const identity of known.keys()) if (!listed.has(identity)) known.delete(identity);
    for (const identity of pairs.keys()) if (!listed.has(identity)) pairs.delete(identity);
    sites = next;
    siteHosts = [...next.keys()];
  }

  function flush(): boolean {
    // The keys belong to the day the visit counter is on, which may be behind `today()`.
    const keysDay = visits.currentDay;
    const seen = visits.takeSeen();
    if (buffer.length === 0 && seen.length === 0 && retry === null) return true;
    let batch: Pending = { waiting: buffer, seen, day: keysDay };
    buffer = [];
    if (retry !== null) {
      batch = {
        waiting: [...retry.waiting, ...batch.waiting],
        // Keys of a day that has ended were deleted with its salt; they are not written back.
        seen: retry.day === keysDay ? [...retry.seen, ...batch.seen] : batch.seen,
        day: keysDay,
      };
    }
    try {
      // R50: hits of a site removed since are dropped, or they would count for a site given its id.
      // The list is read here, not taken from `sites`, which is only as new as the last tick.
      const listed = new Set(store.sites().map(siteIdentity));
      const kept = batch.waiting.filter(({ site }) => listed.has(site));
      store.applyBatch({
        hits: kept.map(({ hit }) => hit),
        titles: kept.flatMap(({ title }) => (title === null ? [] : [title])),
        seen: batch.seen,
      });
      retry = null;
      storeRecovered();
      return true;
    } catch {
      retry = batch;
      storeFailed("V101", "a batch of hits could not be written");
      return false;
    }
  }

  let startedDay = "";
  let unexpectedAt = Number.NEGATIVE_INFINITY;
  /** One coded line a minute at most, carrying nothing of the request. */
  function unexpected(): void {
    // A monotonic timer, not the clock: the clock may be what failed.
    const now = performance.now();
    if (now - unexpectedAt < 60_000) return;
    unexpectedAt = now;
    log.fail("V201", "a hit could not be answered");
  }
  function tick(): void {
    // Yesterday's hits and keys are written before the new day deletes the keys.
    flush();
    const on = today();
    try {
      if (on !== startedDay) startedDay = visits.startToday();
      refreshSites();
    } catch {
      storeFailed("V102", "the day or the site list could not be read");
    }
    checkpoint();
  }

  let checkpointFailing = false;
  /**
   * I1: a checkpoint a reader held up at midnight is tried again on each tick until it is done.
   * It logs once when it starts failing and once when the log is emptied again, apart from the
   * hit writes; a checkpoint that is only busy is not yet a recovery.
   */
  function checkpoint(): void {
    let done: boolean;
    try {
      done = store.checkpoint();
    } catch {
      if (!checkpointFailing) log.fail("V101", "the write-ahead log could not be emptied");
      checkpointFailing = true;
      return;
    }
    if (!checkpointFailing || !done) return;
    checkpointFailing = false;
    log.info("the write-ahead log is emptied again");
  }

  /** R25: while a batch waits for the store (or the day could not start), hits are not taken. */
  function refusing(): boolean {
    return retry !== null || startedDay === "" || buffer.length >= BUFFER_LIMIT;
  }

  /** Counts one parsed hit; the answer is the same whether it is counted or dropped. */
  function count(
    req: Request,
    parsed: ParsedHit,
    host: string,
    origin: string | null,
    address: string,
    pixel: boolean,
  ): Response {
    const site = sites.get(host);
    if (site === undefined || origin === null || URL.parse(origin)?.hostname !== host) {
      drop("origin");
      return answer(pixel);
    }
    const userAgent = req.headers.get("user-agent");
    const classified = classifyHit({
      userAgent,
      purposes: PURPOSE_HEADERS.map((name) => req.headers.get(name)),
      address: parsed.address,
      title: parsed.title,
      referrer: parsed.referrer,
      width: parsed.width,
      country: countryHeader === null ? null : req.headers.get(countryHeader),
      siteHost: host,
      siteHosts,
    });
    if (!classified.ok) {
      drop(classified.reason);
      return answer(pixel);
    }
    // Checked again here: a write may have failed while the body was being read.
    if (refusing()) return empty(503, { "retry-after": "60" });
    try {
      const sets = knownOf(site, today());
      const hit = capped(sets, classified.hit);
      // Read before the hit is counted: a store that fails here leaves nothing of it behind.
      const pairSets = pairsOf(site);
      const visit = visits.count(site, hit, { address, userAgent });
      if (!visit.ok) {
        drop(visit.reason);
        return answer(pixel);
      }
      remember(sets, hit);
      buffer.push({
        site: siteIdentity(site),
        hit: { ...visit.hit, pairs: cappedPairs(pairSets, hit.path, visit.hit.pairs) },
        title: visit.title,
      });
      lastAccepted = visit.hit.at;
      storeRecovered();
      return answer(pixel);
    } catch {
      storeFailed("V102", "a hit could not be checked against the store");
      return empty(503, { "retry-after": "60" });
    }
  }

  /** Reads at most MAX_BODY_BYTES of the body; null when it is longer. */
  async function readBody(req: Request): Promise<Uint8Array | null> {
    if (req.body === null) return new Uint8Array(0);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      body.set(chunk, at);
      at += chunk.byteLength;
    }
    return body;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });

  async function hit(
    req: Request,
    url: URL,
    server: Server<undefined>,
    pixel: boolean,
  ): Promise<Response> {
    const socket = server.requestIP(req)?.address ?? "";
    const address = parseClientAddress(
      addressHeader === null ? null : req.headers.get(addressHeader),
      socket,
    );
    if (!limiter.allow(address, clock.now())) {
      drop("limit");
      return empty(429, { "retry-after": "60" });
    }
    if (refusing()) return empty(503, { "retry-after": "60" });

    let parsed: ParsedHit | null;
    let host: string | null;
    let origin: string | null;
    if (pixel) {
      if (req.url.length > MAX_PIXEL_URL) {
        drop("bound");
        return empty(414);
      }
      parsed = parsePixelQuery(url.search.slice(1));
      // R11: the pixel's site and origin both come from Referer.
      origin = req.headers.get("referer");
      host = parsed?.host ?? URL.parse(origin ?? "")?.hostname ?? "";
    } else {
      const length = req.headers.get("content-length");
      if (length !== null && !(/^\d{1,10}$/.test(length) && Number(length) <= MAX_BODY_BYTES)) {
        drop("bound");
        return empty(413, { connection: "close" });
      }
      const bytes = await readBody(req);
      if (bytes === null) {
        drop("bound");
        return empty(413, { connection: "close" });
      }
      let text: string;
      try {
        text = decoder.decode(bytes);
      } catch {
        drop("bound");
        return empty(400);
      }
      parsed = parseBody(text);
      origin = req.headers.get("origin");
      host = parsed?.host ?? "";
    }
    if (parsed === null) {
      drop("bound");
      return empty(400);
    }
    return count(req, parsed, host, origin, address, pixel);
  }

  tick();

  const server = serve();
  function serve() {
    try {
      return listen();
    } catch (error) {
      log.fail("V200", "the ingest listener could not be bound");
      throw error;
    }
  }
  async function route(req: Request, srv: Server<undefined>): Promise<Response> {
    const url = new URL(req.url);
    const route = `${req.method} ${url.pathname}`;
    if (route === "GET /count.js") return scriptResponse(script, req.headers);
    if (route === "POST /count") return hit(req, url, srv, false);
    if (route === "GET /count.gif") return hit(req, url, srv, true);
    return empty(404);
  }

  function listen() {
    return Bun.serve({
      port: options.port,
      ...(options.hostname == null ? {} : { hostname: options.hostname }),
      // Unlimited here so every over-long body gets this listener's own 413 and counts under
      // bound: a stated length over 2,048 is refused before reading, a streamed body is cut
      // after 2,048 bytes.
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
      idleTimeout: 10,
      development: false,
      async fetch(req, srv): Promise<Response> {
        const response = await route(req, srv);
        return closeIfUnread(req, response);
      },
      error(): Response {
        unexpected();
        return closeConnection(empty(500));
      },
    });
  }

  const timer = setInterval(tick, options.flushMs ?? FLUSH_MS);

  const health: HealthSources = {
    storeReachable: () => {
      store.sites();
      return retry === null && startedDay !== "";
    },
    lastHitAt: () => {
      let last = lastAccepted;
      for (const site of store.sites()) {
        if (site.lastHitAt !== null && (last === null || site.lastHitAt > last)) {
          last = site.lastHitAt;
        }
      }
      return last;
    },
    dropsToday: () => ({ ...todaysDrops() }),
  };

  return {
    port: server.port ?? options.port,
    health,
    flush,
    tick,
    async stop() {
      clearInterval(timer);
      await server.stop();
      flush();
    },
  };
}
