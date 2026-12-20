import { describe, expect, test } from "bun:test";
import { createLogger } from "../errors/logger";
import { createHealth, type HealthSources } from "./health";

const T = Date.parse("2026-12-20T09:30:00Z");

function make(over: Partial<HealthSources> = {}) {
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), now: () => new Date(T) });
  const sources: HealthSources = {
    storeReachable: () => true,
    lastHitAt: () => T,
    dropsToday: () => ({ bot: 3, spam: 1 }),
    ...over,
  };
  return { health: createHealth(sources, log), lines };
}

const get = (method = "GET") => new Request("http://localhost/health", { method });

describe("health", () => {
  test("R62: reports store reachable, last accepted hit time and today's drops as JSON", async () => {
    const res = await make().health.handler(get());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({
      status: "ok",
      store: { reachable: true },
      lastHitAt: "2026-12-20T09:30:00.000Z",
      dropsToday: { bot: 3, spam: 1 },
    });
  });

  test("R62: no hit yet reports a null time", async () => {
    const body = await make({ lastHitAt: () => null }).health.answer();
    expect(body.lastHitAt).toBeNull();
  });

  test("R28: a drop reason that jumps shows under its own name", async () => {
    const body = await make({ dropsToday: () => ({ origin: 0, limit: 900 }) }).health.answer();
    expect(body.dropsToday).toEqual({ origin: 0, limit: 900 });
  });

  test("R62: only GET and HEAD are answered; HEAD has no body", async () => {
    const { health } = make();
    expect((await health.handler(get("POST"))).status).toBe(405);
    const head = await health.handler(get("HEAD"));
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  test("R60: a store that is not reachable answers 503 and logs V100", async () => {
    const { health, lines } = make({ storeReachable: () => false });
    const res = await health.handler(get());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", store: { reachable: false } });
    expect(lines[0]).toContain(" error V100 ");
  });

  test("R60: forced store failure gives its code, its log line and shows in /health", async () => {
    const boom = () => {
      throw new Error("disk I/O error at /secret/path");
    };
    const { health, lines } = make({ lastHitAt: boom });
    const res = await health.handler(get());
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toMatchObject({ status: "degraded", store: { reachable: false } });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(" error V300 ");
    expect(lines.join("\n")).not.toContain("/secret/path");
    expect(text).not.toContain("/secret/path");
  });

  test("R60: a probe that throws is unreachable and logs V100", async () => {
    const { health, lines } = make({
      storeReachable: () => {
        throw new Error("x");
      },
    });
    expect((await health.answer()).store.reachable).toBe(false);
    expect(lines[0]).toContain(" error V100 ");
  });
});
