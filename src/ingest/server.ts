// The ingest listener, the only one meant for the internet (I3, I7). It answers three routes:
// GET /count.js, POST /count and GET /count.gif; everything else is 404 with an empty body (R10).
// A dropped hit answers exactly like an accepted one (R12). Accepted hits wait in memory and are
// applied in one transaction at most once a second; a clean stop flushes them (R27). Nothing is
// logged per hit, and never an address, a user agent or a body (R61, I1).
import type { Server } from "bun";
import type { Logger } from "../errors/logger";
import type { HealthSources } from "../health/health";
import { localDay } from "../store/days";
import type { CountedHit, Dimension, Store, TitleChange } from "../store/types";
import { MAX_BODY_BYTES, type ParsedHit, parseBody, parsePixelQuery } from "./body";
import { type Clock, systemClock } from "./clock";
import { RateLimiter } from "./limiter";
import {
  type ClassifiedHit,
  capDistinct,
  classifyHit,
  DISTINCT_LIMITS,
  DROP_REASONS,
  type DropReason,
  OTHER,
  parseClientAddress,
} from "./rules";
import { type CountScript, loadScript, scriptResponse } from "./script";
import { NO_NAME, Visits } from "./visits";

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
  readonly hostname?: string;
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
  /** Stops listening, waits for requests in flight, then writes what waits (R27). */
  stop(): Promise<void>;
}

interface Pending {
  hits: CountedHit[];
  titles: TitleChange[];
  seen: Uint8Array[];
  day: string;
}

interface Known {
  readonly pages: Set<string>;
  readonly referrers: Set<string>;
  readonly campaigns: Set<string>;
}

export function startIngest(options: IngestOptions): Ingest {
  const { store, log, timeZone, addressHeader, countryHeader } = options;
  const clock = options.clock ?? systemClock;
  const script = options.script ?? loadScript();
  const visits = new Visits({ store, clock, timeZone });
  const limiter = new RateLimiter();

  let sites = new Map<string, number>();
  let siteHosts: string[] = [];
  let buffer: Omit<Pending, "seen" | "day"> = { hits: [], titles: [] };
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
  let known = new Map<number, Known>();
  let knownDay = "";
  function knownOf(siteId: number, on: string): Known {
    if (on !== knownDay) {
      known = new Map();
      knownDay = on;
    }
    let sets = known.get(siteId);
    if (sets === undefined) {
      const seed = (dimension: Dimension) =>
        new Set(
          store
            .dayBreakdown({ siteId, from: on, to: on }, dimension)
            .map((row) => row.name)
            .filter((name) => name !== NO_NAME && name !== OTHER),
        );
      sets = { pages: seed("page"), referrers: seed("referrer"), campaigns: seed("campaign") };
      known.set(siteId, sets);
    }
    return sets;
  }

  function capped(sets: Known, hit: ClassifiedHit): ClassifiedHit {
    const path = capDistinct(sets.pages, hit.path, DISTINCT_LIMITS.pages);
    const cap = (set: Set<string>, value: string | null, limit: number) =>
      value === null ? null : capDistinct(set, value, limit);
    return {
      ...hit,
      path,
      title: path === OTHER ? null : hit.title,
      referrer: cap(sets.referrers, hit.referrer, DISTINCT_LIMITS.referrers),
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
    if (!failing) return;
    failing = false;
    log.info("store answers again");
  }

  function refreshSites(): void {
    const next = new Map<string, number>();
    for (const site of store.sites()) next.set(site.host, site.id);
    sites = next;
    siteHosts = [...next.keys()];
  }

  function flush(): boolean {
    const seen = visits.takeSeen();
    if (buffer.hits.length === 0 && buffer.titles.length === 0 && seen.length === 0) {
      if (retry === null) return true;
    }
    const on = today();
    let batch: Pending = { ...buffer, seen, day: on };
    buffer = { hits: [], titles: [] };
    if (retry !== null) {
      batch = {
        hits: [...retry.hits, ...batch.hits],
        titles: [...retry.titles, ...batch.titles],
        // Keys of a day that has ended were deleted with its salt; they are not written back.
        seen: retry.day === on ? [...retry.seen, ...batch.seen] : batch.seen,
        day: on,
      };
    }
    try {
      store.applyBatch({ hits: batch.hits, titles: batch.titles, seen: batch.seen });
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
    const siteId = sites.get(host);
    if (siteId === undefined || origin === null || URL.parse(origin)?.hostname !== host) {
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
    try {
      const sets = knownOf(siteId, today());
      const hit = capped(sets, classified.hit);
      const visit = visits.count(siteId, hit, { address, userAgent });
      if (!visit.ok) {
        drop(visit.reason);
        return answer(pixel);
      }
      remember(sets, hit);
      buffer.hits.push(visit.hit);
      if (visit.title !== null) buffer.titles.push(visit.title);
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
    // R25: while the store refuses writes (or the day could not start), hits are not taken.
    if (retry !== null || startedDay === "" || buffer.hits.length >= BUFFER_LIMIT) {
      return empty(503, { "retry-after": "60" });
    }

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
        return empty(413);
      }
      const bytes = await readBody(req);
      if (bytes === null) {
        drop("bound");
        return empty(413);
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
  function listen() {
    return Bun.serve({
      port: options.port,
      ...(options.hostname === undefined ? {} : { hostname: options.hostname }),
      maxRequestBodySize: 16 * 1024,
      idleTimeout: 10,
      development: false,
      async fetch(req, srv): Promise<Response> {
        const url = new URL(req.url);
        const route = `${req.method} ${url.pathname}`;
        if (route === "GET /count.js") return scriptResponse(script, req.headers);
        if (route === "POST /count") return hit(req, url, srv, false);
        if (route === "GET /count.gif") return hit(req, url, srv, true);
        return empty(404);
      },
      error(): Response {
        return empty(500);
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
    async stop() {
      clearInterval(timer);
      await server.stop();
      flush();
    },
  };
}
