import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppDeps, startApp } from "./app";
import { FakeClock } from "./collection/fakes";
import { errorLine } from "./errors/catalogue";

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
