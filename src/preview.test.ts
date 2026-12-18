import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATALOGUE } from "./errors/catalogue";
import {
  PreviewPortError,
  PreviewScaleError,
  previewFailed,
  previewPort,
  previewScale,
  startPreview,
} from "./preview";

const roots: string[] = [];
function newRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "vigia-preview-test-"));
  roots.push(root);
  return root;
}
const leftover = (root: string) => readdirSync(root).filter((n) => n.startsWith("vigia-preview-"));

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("the preview command", () => {
  test("R88: the preview answers every page with no token and no setting but its port", async () => {
    const saved = { ...process.env };
    for (const key of Object.keys(process.env))
      if (key.startsWith("VIGIA_")) delete process.env[key];
    const root = newRoot();
    const preview = await startPreview({ port: 0, root });
    try {
      for (const path of ["/", "/site/example.com", "/status", "/health"]) {
        const response = await fetch(`${preview.url}${path.slice(1)}`);
        await response.arrayBuffer();
        expect(response.status).toBe(200);
      }
    } finally {
      await preview.stop();
      Object.assign(process.env, saved);
    }
  });

  test("R88: the preview listens on 127.0.0.1 only", async () => {
    const preview = await startPreview({ port: 0, root: newRoot() });
    try {
      expect(new URL(preview.url).hostname).toBe("127.0.0.1");
    } finally {
      await preview.stop();
    }
  });

  test("R88: the preview makes no outbound request and imports nothing of the collector", async () => {
    const realFetch = globalThis.fetch;
    const hosts: string[] = [];
    globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      hosts.push(url.hostname);
      if (url.hostname !== "127.0.0.1") return Promise.reject(new Error("outbound request"));
      return realFetch(input, init);
    }) as typeof fetch;
    const preview = await startPreview({ port: 0, root: newRoot() });
    try {
      for (const path of ["", "site/example.com", "status"]) {
        expect((await fetch(`${preview.url}${path}`)).status).toBe(200);
      }
    } finally {
      globalThis.fetch = realFetch;
      await preview.stop();
    }
    expect(hosts.every((host) => host === "127.0.0.1")).toBe(true);
    const source = readFileSync(join(import.meta.dir, "preview.ts"), "utf8");
    // The whole source, so that an import split over several lines is caught too.
    for (const needle of [
      'from "./app',
      'from "./config',
      "createAnalyticsClient",
      "startScheduler",
      "runDatasets",
    ]) {
      expect(source.includes(needle)).toBe(false);
    }
  });

  test("R88: the temporary store is removed on stop and when the port is taken", async () => {
    const root = newRoot();
    const first = await startPreview({ port: 0, root });
    expect(leftover(root)).toHaveLength(1);
    const port = Number(new URL(first.url).port);
    const error = await startPreview({ port, root }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PreviewPortError);
    expect((error as Error).message).toContain("VIGIA_PREVIEW_PORT");
    expect((error as Error).message).not.toContain("\n");
    expect(leftover(root)).toHaveLength(1);
    await first.stop();
    expect(leftover(root)).toHaveLength(0);
  });

  test("R88: a start removes the directory of a preview that was killed and leaves a running one alone", async () => {
    const root = newRoot();
    const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    await new Promise((resolve) => dead.once("exit", resolve));
    const killed = join(root, "vigia-preview-killed");
    mkdirSync(killed);
    writeFileSync(join(killed, "preview.pid"), String(dead.pid));
    const running = join(root, "vigia-preview-running");
    mkdirSync(running);
    writeFileSync(join(running, "preview.pid"), String(process.pid));
    const young = join(root, "vigia-preview-young");
    mkdirSync(young);
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const stale = join(root, "vigia-preview-stale");
    mkdirSync(stale);
    utimesSync(stale, old, old);
    // Outside the name pattern nothing is touched, whatever it holds and however old it is.
    const other = join(root, "not-a-preview");
    mkdirSync(other);
    writeFileSync(join(other, "preview.pid"), String(dead.pid));
    utimesSync(other, old, old);
    const preview = await startPreview({ port: 0, root });
    try {
      expect(existsSync(killed)).toBe(false);
      expect(existsSync(stale)).toBe(false);
      expect(existsSync(running)).toBe(true);
      expect(existsSync(young)).toBe(true);
      expect(existsSync(other)).toBe(true);
    } finally {
      await preview.stop();
    }
  });

  test("R88: the preview port is the one asked for when it is a port, and 4173 otherwise", () => {
    expect(previewPort(undefined)).toBe(4173);
    expect(previewPort("8080")).toBe(8080);
    for (const bad of ["", "0", "65536", "-1", "80.5", "abc", "1e3", "0x50", " 80", "+80"]) {
      expect(previewPort(bad)).toBe(4173);
    }
  });
});

describe("the preview's failed run (R368)", () => {
  test("R368: VIGIA_PREVIEW_FAILED takes a collection code of the catalogue and nothing else", () => {
    expect(previewFailed("V204")).toBe("V204");
    expect(previewFailed("V203")).toBe("V203");
    for (const value of [undefined, "", "v204", "V299", "V306", "V001", " V204", "V204 ", "yes"]) {
      expect(previewFailed(value)).toBeUndefined();
    }
  });
});

describe("preview error lines", () => {
  test("R204: the port and scale errors start with their code and read as R211", () => {
    expect(new PreviewPortError().message).toBe(
      `V401 VIGIA_PREVIEW_PORT: the preview port is not available. Why: ${CATALOGUE.V401.cause}. Fix: ${CATALOGUE.V401.fix}.`,
    );
    let scale: unknown;
    try {
      previewScale("0");
    } catch (error) {
      scale = error;
    }
    expect(scale).toBeInstanceOf(PreviewScaleError);
    expect((scale as Error).message).toStartWith(
      "V402 VIGIA_PREVIEW_SCALE: must be a whole number from 1 to 100000. Why: ",
    );
    expect((scale as Error).message).toContain(`Fix: ${CATALOGUE.V402.fix}.`);
  });

  test("R204: the V404 line names what is concerned and holds no value", async () => {
    const proc = Bun.spawn([process.execPath, join(import.meta.dir, "preview.ts")], {
      env: {
        ...process.env,
        VIGIA_PREVIEW_PORT: "47391",
        TMPDIR: join(import.meta.dir, "no-such-folder"),
        TEMP: join(import.meta.dir, "no-such-folder"),
        TMP: join(import.meta.dir, "no-such-folder"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(code).toBe(1);
    expect(stderr.trim()).toBe(
      `V404 preview: could not start. Why: ${CATALOGUE.V404.cause}. Fix: ${CATALOGUE.V404.fix}.`,
    );
    expect(stderr).not.toContain("no-such-folder");
  });

  test("R211: the preview program prints a V4xx line for a bad scale and exits 1", async () => {
    const proc = Bun.spawn([process.execPath, join(import.meta.dir, "preview.ts")], {
      env: { ...process.env, VIGIA_PREVIEW_SCALE: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(code).toBe(1);
    expect(stderr).toStartWith("V402 ");
    expect(stderr).not.toContain("vigia-preview-");
  });
});
