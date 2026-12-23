// Integration: the whole process, both listeners on one real store.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "./errors/logger";
import { type Running, start } from "./main";
import { openStore } from "./store";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

let dir: string;
let running: Running | null;
let lines: string[];

/** A port free right now: bound on 0, then let go. */
function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(null) });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-main-"));
  const store = openStore(join(dir, "vigia.db"));
  store.addSite("example.com", 0);
  store.close();
  running = null;
  lines = [];
});

afterEach(async () => {
  await running?.stop();
  rmSync(dir, { recursive: true, force: true });
});

function hit(port: number, page: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/count`, {
    method: "POST",
    headers: { origin: "https://example.com", "user-agent": UA, "content-type": "text/plain" },
    body: new URLSearchParams({
      p: `https://example.com${page}`,
      t: "",
      r: "",
      w: "1280",
    }).toString(),
  });
}

test("R27, R62: start serves both listeners; a hit shows in /health and a stop writes the rest", async () => {
  const ingestPort = freePort();
  const dashboardPort = freePort();
  running = await start(
    {
      VIGIA_STORE: join(dir, "vigia.db"),
      VIGIA_INGEST_PORT: String(ingestPort),
      VIGIA_INGEST_HOST: "127.0.0.1",
      VIGIA_DASHBOARD_PORT: String(dashboardPort),
      VIGIA_INGEST_ORIGIN: "https://count.example.com",
    },
    createLogger({ write: (l) => lines.push(l), now: () => new Date() }),
  );
  expect(running).not.toBeNull();
  const before = Date.now();
  expect((await hit(ingestPort, "/one")).status).toBe(204);
  running?.ingest.tick();

  const res = await fetch(`http://127.0.0.1:${dashboardPort}/health`);
  expect(res.status).toBe(200);
  const health = (await res.json()) as {
    status: string;
    lastHitAt: string | null;
    dropsToday: Record<string, number>;
  };
  expect(health.status).toBe("ok");
  expect(Date.parse(health.lastHitAt ?? "")).toBeGreaterThanOrEqual(before - 1000);
  expect(health.dropsToday).toMatchObject({ origin: 0, bot: 0 });

  // The ingest port answers only its routes; the dashboard is not reachable through it (I3).
  expect((await fetch(`http://127.0.0.1:${ingestPort}/health`)).status).toBe(404);

  expect((await hit(ingestPort, "/two")).status).toBe(204);
  await running?.stop();
  running = null;
  const store = openStore(join(dir, "vigia.db"));
  try {
    const [site] = store.sites();
    const day = new Date().toISOString().slice(0, 10);
    const pages = store.dayBreakdown({ siteId: site?.id ?? 0, from: day, to: day }, "page");
    expect(pages.map((p) => p.name).sort()).toEqual(["/one", "/two"]);
  } finally {
    store.close();
  }
  expect(lines.some((l) => l.includes(" error "))).toBe(false);
});

test("R60: a wrong ingest setting stops the start with its code and the setting's name", async () => {
  running = await start(
    {
      VIGIA_STORE: join(dir, "vigia.db"),
      VIGIA_INGEST_HOST: "not-an-address",
      VIGIA_INGEST_ORIGIN: "https://count.example.com",
    },
    createLogger({ write: (l) => lines.push(l), now: () => new Date() }),
  );
  expect(running).toBeNull();
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("V002");
  expect(lines[0]).toContain("VIGIA_INGEST_HOST");
  expect(lines[0]).not.toContain("not-an-address");
});

test("R459i: a malformed push setting stops the start with V002 and its name, not its value", async () => {
  const good = {
    VIGIA_STORE: join(dir, "vigia.db"),
    VIGIA_INGEST_ORIGIN: "https://count.example.com",
  };
  for (const name of ["VIGIA_PUSH_PROXY", "VIGIA_PUSH_CONTACT"]) {
    lines = [];
    const log = createLogger({ write: (line) => lines.push(line), now: () => new Date(0) });
    running = await start({ ...good, [name]: "ftp://user:secret@push-example" }, log);
    expect(running).toBeNull();
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain(`V002 setting ${name} is wrong`);
    expect(lines[0]).not.toMatch(/secret|push-example/);
  }
});
