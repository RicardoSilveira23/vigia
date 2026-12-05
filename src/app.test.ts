import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppDeps, startApp } from "./app";
import { DATASETS, type FetchLike } from "./collection";
import { FakeClock, fakeFetch, type Reply } from "./collection/fakes";
import { STORE_FILE } from "./collection/store";
import { errorLine } from "./errors/catalogue";
import { splitCode } from "./errors/reason";

let dir = "";
let port = 0;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "vigia-app-"));
  // A free port, found by binding port 0; never the default one.
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  port = probe.port as number;
  await probe.stop(true);
  const file = {
    zoneTag: "0".repeat(32),
    accountTag: "a".repeat(32),
    sites: [{ hostname: "example.com" }],
    listen: { address: "127.0.0.1", port },
    allowedHosts: ["vigia.example.com"],
  };
  await writeFile(join(dir, "config.json"), JSON.stringify(file));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deps(lines: string[], data: string): AppDeps {
  return {
    env: {
      VIGIA_CONFIG: join(dir, "config.json"),
      VIGIA_CF_TOKEN: "token-marker-do-not-print-0000",
      VIGIA_DATA: join(dir, data),
    },
    readTextFile: (path) => readFileSync(path, "utf8"),
    fetch: () => Promise.reject(new Error("no network in tests")),
    clock: new FakeClock(),
    log: (line) => lines.push(line),
  };
}

describe("web server in the process", () => {
  test("R49: startApp serves the configured address, answers listed hosts, and stops cleanly", async () => {
    const lines: string[] = [];
    const result = startApp(deps(lines, "data-one"));
    if (!result.ok) throw new Error(result.errors.join());
    try {
      expect(lines).toContain(`listening on 127.0.0.1:${port}`);
      expect(lines.join(" ")).not.toContain("token-marker");
      const ok = await fetch(`http://127.0.0.1:${port}/status`, {
        headers: { host: "vigia.example.com" },
      });
      expect(ok.status).toBe(200);
      expect(await ok.text()).toContain("<title>Collection status - Vigia</title>");
      const refused = await fetch(`http://127.0.0.1:${port}/status`);
      expect(refused.status).toBe(421);
      const post = await fetch(`http://127.0.0.1:${port}/status`, {
        method: "POST",
        headers: { host: "vigia.example.com" },
      });
      expect(post.status).toBe(405);
    } finally {
      await result.stop();
    }
    await expect(fetch(`http://127.0.0.1:${port}/status`)).rejects.toThrow();
  });

  test("R49: a port that cannot be bound is a start error that names the setting", async () => {
    const first = startApp(deps([], "data-two"));
    if (!first.ok) throw new Error(first.errors.join());
    try {
      const second = startApp(deps([], "data-three"));
      expect(second).toEqual({
        ok: false,
        errors: [errorLine("V040", "listen: the address cannot be bound")],
      });
    } finally {
      await first.stop();
    }
  });
});

const WHAT = {
  V100: "the data store file is not a SQLite database",
  V101: "the data store is newer than this program",
  V102: "the data store cannot be opened",
} as const;

describe("store opening errors", () => {
  test("R204: a file that is not SQLite, a newer store and an unopenable folder each get their code", () => {
    const cases: [string, "V100" | "V101" | "V102", (folder: string) => void][] = [
      ["junk", "V100", (f) => writeFileSync(join(f, STORE_FILE), "not a database".repeat(40))],
      [
        "newer",
        "V101",
        (f) => {
          const db = new Database(join(f, STORE_FILE), { create: true });
          db.exec("CREATE TABLE later (x INTEGER); PRAGMA user_version = 999;");
          db.close();
        },
      ],
      // A file where the data folder should be: the store cannot be created in it.
      ["blocked", "V102", (f) => writeFileSync(join(f, "..", "blocked-file"), "x")],
    ];
    for (const [name, code, prepare] of cases) {
      const folder = join(dir, `store-${name}`);
      mkdirSync(folder, { recursive: true });
      prepare(folder);
      const data = name === "blocked" ? join("blocked-file", "data") : `store-${name}`;
      const result = startApp(deps([], data));
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.errors).toHaveLength(1);
      // R211: the line starts with the code and has the catalogued cause and fix; R212: no path.
      expect(result.errors[0]).toStartWith(`${code} VIGIA_DATA: `);
      expect(result.errors[0]).toContain(". Why: ");
      expect(result.errors[0]).toContain(". Fix: ");
      expect(result.errors[0]).toBe(errorLine(code, `VIGIA_DATA: ${WHAT[code]}`));
    }
  });

  test("R212: a store opening error holds no path", () => {
    const folder = join(dir, "store-path");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, STORE_FILE), "not a database".repeat(40));
    const result = startApp(deps([], "store-path"));
    expect(result.ok ? "" : result.errors.join()).not.toContain(dir);
  });

  test("R211: the newer-store line says to run the newer version or restore a backup", () => {
    expect(errorLine("V101", "x")).toContain("Run the newer version");
    expect(errorLine("V101", "x")).toContain("restore a backup");
  });
});

describe("collection log lines", () => {
  /** Runs one collection with this fetch, stops, and returns the log lines and the stored reasons. */
  async function collect(
    name: string,
    replies: readonly Reply[],
    options: { config?: string; fetch?: (query: string) => { status: number; body: unknown } } = {},
  ) {
    const lines: string[] = [];
    const clock = new FakeClock();
    const scripted = fakeFetch(clock, replies).fetch;
    const { config, fetch: byQuery } = options;
    const answer: FetchLike =
      byQuery === undefined
        ? scripted
        : (_url, init) => {
            const query = String(JSON.parse(String(init.body)).query);
            const reply = byQuery(query);
            return Promise.resolve(
              new Response(JSON.stringify(reply.body), { status: reply.status }),
            );
          };
    const base = deps(lines, name);
    const result = startApp({
      ...base,
      env: config === undefined ? base.env : { ...base.env, VIGIA_CONFIG: join(dir, config) },
      fetch: answer,
      clock,
    });
    if (!result.ok) throw new Error(result.errors.join());
    await result.stop();
    const db = new Database(join(dir, name, STORE_FILE), { readonly: true });
    const stored = (
      db
        .query("SELECT dataset, reason FROM run_log WHERE outcome = 'failed' ORDER BY id")
        .all() as {
        dataset: string;
        reason: string;
      }[]
    ).map((r) => ({ dataset: r.dataset, reason: r.reason }));
    db.close();
    // R216: every stored failure reason starts with a catalogued code.
    for (const s of stored) expect(splitCode(s.reason).code).toBeDefined();
    return { lines: lines.filter((l) => /^V\d{3} /.test(l)), stored };
  }

  const NAMES = DATASETS.map((d) => d.name);

  async function expectLines(
    name: string,
    replies: readonly Reply[],
    code: "V200" | "V203" | "V204",
    text: string,
  ) {
    const { lines, stored } = await collect(name, replies);
    // Every dataset that needs the zone fails at limits discovery with the same text.
    expect(lines.length).toBeGreaterThan(0);
    expect(stored).toHaveLength(lines.length);
    for (const [i, line] of lines.entries()) {
      const dataset = stored[i]?.dataset ?? "";
      expect(NAMES).toContain(dataset);
      // R211: the exact line, from the catalogue; R216: the stored reason is the code and the text.
      expect(line).toBe(errorLine(code, `${dataset}: ${text}`));
      expect(stored[i]?.reason).toBe(`${code} ${text}`);
    }
  }

  test("R211, R216: a fake 403 logs the token-refused line and stores its code and reason", async () => {
    await expectLines(
      "log-403",
      [{ kind: "json", status: 403, body: { errors: [{ message: "do not print" }] } }],
      "V203",
      "limits discovery: HTTP 403",
    );
  });

  test("R211, R213, R216: an access-missing answer logs the zone permission line", async () => {
    await expectLines(
      "log-authz",
      [
        {
          kind: "json",
          status: 200,
          body: {
            data: null,
            errors: [{ message: "do not print", extensions: { code: "authz" } }],
          },
        },
      ],
      "V204",
      "limits discovery: missing access reported in response body: authz",
    );
    expect(errorLine("V204", "x")).toContain("Zone > Analytics > Read");
    expect(errorLine("V204", "x")).toContain("plan may not include the dataset");
  });

  test("R211, R216: a timeout logs its line", async () => {
    await expectLines(
      "log-timeout",
      [{ kind: "hang" }],
      "V200",
      "limits discovery: no answer within 30 s",
    );
  });

  test("R212: a failure line holds neither the token nor a message from Cloudflare", async () => {
    const { lines, stored } = await collect("log-secret", [
      {
        kind: "json",
        status: 403,
        body: { errors: [{ message: "message-marker-from-cloudflare" }] },
      },
    ]);
    const all = [...lines, ...stored.map((s) => s.reason)].join("\n");
    expect(all).not.toContain("token-marker");
    expect(all).not.toContain("message-marker");
  });
  test("R211, R216: a zone or account tag Cloudflare does not know logs V216 for every dataset", async () => {
    const empty = {
      kind: "json",
      status: 200,
      body: { data: { viewer: { zones: [], accounts: [] } } },
    } as const;
    const { lines, stored } = await collect("log-unknown-tag", [empty]);
    expect(lines.length).toBeGreaterThan(0);
    for (const [i, line] of lines.entries()) {
      expect(line).toBe(
        errorLine("V216", `${stored[i]?.dataset}: limits discovery: data.viewer: missing`),
      );
    }
  });

  test("R211, R213: account discovery refused with browser tags set logs V205 for the browser datasets", async () => {
    await writeFile(
      join(dir, "config-tagged.json"),
      JSON.stringify({
        zoneTag: "0".repeat(32),
        accountTag: "a".repeat(32),
        sites: [{ hostname: "example.com", browserAnalyticsTag: "c".repeat(32) }],
        listen: { address: "127.0.0.1", port },
        allowedHosts: ["vigia.example.com"],
      }),
    );
    const fixture = (name: string) => ({
      kind: "json" as const,
      status: 200,
      body: JSON.parse(
        readFileSync(join(import.meta.dir, "..", "tests", "fixtures", "cloudflare", name), "utf8"),
      ),
    });
    const authz: Reply = {
      kind: "json",
      status: 200,
      body: { data: null, errors: [{ message: "x", extensions: { code: "authz" } }] },
    };
    const { lines, stored } = await collect("log-account-authz", [], {
      config: "config-tagged.json",
      fetch: (query) => (query.includes("SettingsAccount") ? authz : fixture("settings-zone.json")),
    });
    const browser = stored.filter((s) => s.dataset.startsWith("browser_"));
    expect(browser.length).toBeGreaterThan(0);
    for (const s of browser) {
      expect(s.reason).toBe(
        "V205 limits discovery: missing access reported in response body: authz",
      );
      expect(lines).toContain(errorLine("V205", `${s.dataset}: ${s.reason.slice(5)}`));
    }
    expect(errorLine("V205", "x")).toContain("Account > Account Analytics > Read");
  });

  test("R211, R216: an answer without the zone after discovery succeeded logs V209", async () => {
    const settings = JSON.parse(
      readFileSync(
        join(import.meta.dir, "..", "tests", "fixtures", "cloudflare", "settings-zone.json"),
        "utf8",
      ),
    );
    const account = JSON.parse(
      readFileSync(
        join(import.meta.dir, "..", "tests", "fixtures", "cloudflare", "settings-account.json"),
        "utf8",
      ),
    );
    const { stored } = await collect("log-zone-missing", [], {
      fetch: (query) => ({
        kind: "json",
        status: 200,
        body: query.includes("SettingsZone")
          ? settings
          : query.includes("SettingsAccount")
            ? account
            : { data: { viewer: { zones: [], accounts: [] } } },
      }),
    });
    const hourly = stored.find((s) => s.dataset === "hourly_totals");
    expect(hourly?.reason).toMatch(/^V209 .*data\.viewer\.zones\[0\]: missing$/);
  });

  test("R216: a server error and a body that is not JSON each store a catalogued code", async () => {
    const server = await collect("log-500", [{ kind: "json", status: 500, body: {} }]);
    expect(server.stored.length).toBeGreaterThan(0);
    expect(server.stored.every((s) => s.reason.startsWith("V202 "))).toBe(true);
    const text = await collect("log-text", [{ kind: "text", status: 200, body: "not json" }]);
    expect(text.stored.length).toBeGreaterThan(0);
    expect(text.stored.every((s) => s.reason.startsWith("V209 "))).toBe(true);
  });
});
