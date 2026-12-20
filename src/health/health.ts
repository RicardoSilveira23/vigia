// The health answer (R62, R28): built from injected sources, so it does not know the store.
import type { Logger } from "../errors/logger";

export interface HealthSources {
  /** True when the store answers; may throw or reject, which counts as unreachable. */
  readonly storeReachable: () => boolean | Promise<boolean>;
  /** Time of the last accepted hit in milliseconds, or null when there is none. */
  readonly lastHitAt: () => number | null | Promise<number | null>;
  /** Today's dropped hits: reason (origin, bot, spam, reload, limit, bound) to count. */
  readonly dropsToday: () =>
    | Readonly<Record<string, number>>
    | Promise<Readonly<Record<string, number>>>;
}

export interface HealthAnswer {
  readonly status: "ok" | "degraded";
  readonly store: { readonly reachable: boolean };
  /** ISO time of the last accepted hit, or null. */
  readonly lastHitAt: string | null;
  readonly dropsToday: Readonly<Record<string, number>>;
}

export interface Health {
  answer(): Promise<HealthAnswer>;
  /** Mountable at /health: GET and HEAD answer JSON, 503 when the store is unreachable. */
  handler(req: Request): Promise<Response>;
}

export function createHealth(sources: HealthSources, log: Logger): Health {
  async function answer(): Promise<HealthAnswer> {
    let reachable = false;
    try {
      reachable = (await sources.storeReachable()) === true;
      if (!reachable) log.fail("V100", "health probe found the store unreachable");
    } catch {
      log.fail("V100", "health probe of the store threw");
    }
    let lastHitAt: string | null = null;
    let dropsToday: Record<string, number> = {};
    if (reachable) {
      try {
        const at = await sources.lastHitAt();
        lastHitAt = at === null ? null : new Date(at).toISOString();
        dropsToday = { ...(await sources.dropsToday()) };
      } catch {
        reachable = false;
        lastHitAt = null;
        dropsToday = {};
        log.fail("V300", "health could not read the store");
      }
    }
    return { status: reachable ? "ok" : "degraded", store: { reachable }, lastHitAt, dropsToday };
  }

  async function handler(req: Request): Promise<Response> {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const body = await answer();
    return new Response(req.method === "HEAD" ? null : JSON.stringify(body), {
      status: body.store.reachable ? 200 : 503,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  return { answer, handler };
}
