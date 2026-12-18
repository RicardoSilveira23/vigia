import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../preview";
import { SECURITY_HEADERS } from "../reporting/security-headers";
import { NOT_FOUND_KEY } from "./key";
import type { Manifest } from "./manifest";
import worker, { BEACON_ORIGIN, DEMO_CSP, DEMO_HEADERS, type Env } from "./worker";

const HTML = "text/html; charset=utf-8";
const RECORDED = {
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const ORIGIN = "https://demo.example.com";

const page = (theme: string, title: string) =>
  `<html lang="en"${theme === "" ? "" : ` class="${theme}"`}><title>${title}</title></html>`;

/** A snapshot in memory: the manifest and the body files it names, as the assets binding serves them. */
function snapshot() {
  const files = new Map<string, string>();
  const entries: Manifest["entries"] = {};
  function html(key: string, n: number, status: number, title: string) {
    const names = {
      none: `b/${n}.html`,
      light: `b/${n}.light.html`,
      dark: `b/${n}.dark.html`,
    };
    files.set(names.none, page("", title));
    files.set(names.light, page("light", title));
    files.set(names.dark, page("dark", title));
    entries[key] = { status, headers: { ...RECORDED, "Content-Type": HTML }, files: names };
  }
  html("/", 1, 200, "Overview");
  html("/site/a.example.com?range=7d&tab=pages", 2, 200, "Pages");
  html(NOT_FOUND_KEY, 3, 404, "Not found");
  html("/status", 7, 200, "Collection status");
  files.set("b/4.csv", "day,views\n");
  entries["/site/a.example.com/export.csv"] = {
    status: 200,
    headers: {
      ...RECORDED,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="a.csv"',
    },
    files: { none: "b/4.csv" },
  };
  files.set("b/5.txt", "Found");
  entries["/status-old"] = {
    status: 302,
    headers: { ...RECORDED, "Content-Type": "text/plain; charset=utf-8", Location: "/status" },
    files: { none: "b/5.txt" },
  };
  files.set("b/6.svg", "<svg/>");
  entries["/assets/icon.0a1b2c3d.svg"] = {
    status: 200,
    headers: {
      ...RECORDED,
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
    files: { none: "b/6.svg" },
  };
  files.set("manifest.json", JSON.stringify({ version: 1, entries } satisfies Manifest));
  return files;
}

interface Fake {
  readonly env: Env;
  readonly seen: Request[];
}

/** The binding: answers a path from the files, with headers of its own that must never reach the reader. */
function binding(files: Map<string, string>, status = 200): Fake {
  const seen: Request[] = [];
  const env: Env = {
    ASSETS: {
      async fetch(request) {
        seen.push(request);
        const body = files.get(new URL(request.url).pathname.slice(1));
        if (body === undefined) return new Response("missing", { status: 404 });
        return new Response(body, {
          status,
          headers: { ETag: '"abc"', "Content-Type": "application/octet-stream", "X-Asset": "1" },
        });
      },
    },
  };
  return { env, seen };
}

const get = (path: string, init: RequestInit = {}) => new Request(`${ORIGIN}${path}`, init);
const cookie = (theme: string) => ({ headers: { cookie: `vigia-theme=${theme}` } });

describe("the edge function", () => {
  test("R53: the demo's policy is the server's with only Cloudflare's beacon script added", () => {
    expect(DEMO_CSP).toBe(
      `${SECURITY_HEADERS["Content-Security-Policy"]}; script-src 'self' ${BEACON_ORIGIN}`,
    );
    expect(BEACON_ORIGIN).toBe("https://static.cloudflareinsights.com");
    // The beacon reports to the demo's own /cdn-cgi/rum, which default-src 'self' allows: no other connect-src.
    expect(DEMO_CSP).not.toContain("connect-src");
    expect({ ...DEMO_HEADERS, "Content-Security-Policy": "" }).toEqual({
      ...SECURITY_HEADERS,
      "Content-Security-Policy": "",
    });
    // The server itself keeps the strict policy.
    expect(SECURITY_HEADERS["Content-Security-Policy"]).not.toContain("cloudflareinsights");
  });

  test("R191: a key in the manifest gets the stored body, status and recorded headers", async () => {
    const { env } = binding(snapshot());
    const response = await worker.fetch(get("/site/a.example.com?tab=pages&range=7d"), env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(page("", "Pages"));
    expect(response.headers.get("content-type")).toBe(HTML);
    // The demo's policy replaces the recorded one.
    expect(response.headers.get("content-security-policy")).toBe(DEMO_CSP);
    expect(response.headers.get("x-asset")).toBeNull();
    expect(response.headers.get("etag")).toBeNull();
  });

  test("R376: a font or an icon replays its recorded cache header; a page keeps no-store", async () => {
    const { env } = binding(snapshot());
    const icon = await worker.fetch(get("/assets/icon.0a1b2c3d.svg"), env);
    expect(icon.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(icon.headers.get("content-security-policy")).toBe(DEMO_CSP);
    const pageAnswer = await worker.fetch(get("/site/a.example.com?tab=pages&range=7d"), env);
    expect(pageAnswer.headers.get("cache-control")).toBe("no-store");
  });

  test("R191: a CSV keeps its type and file name, and a redirect its status and Location", async () => {
    const { env } = binding(snapshot());
    const csv = await worker.fetch(get("/site/a.example.com/export.csv"), env);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toBe('attachment; filename="a.csv"');
    const moved = await worker.fetch(get("/status-old"), env);
    expect(moved.status).toBe(302);
    expect(moved.headers.get("location")).toBe("/status");
    expect(await moved.text()).toBe("Found");
  });

  test("R191: assets are fetched with a fresh GET that carries none of the request's headers", async () => {
    const { env, seen } = binding(snapshot());
    await worker.fetch(
      get("/", {
        headers: {
          cookie: "vigia-theme=dark; session=x",
          "if-none-match": '"abc"',
          range: "bytes=0-1",
        },
      }),
      env,
    );
    expect(seen.length).toBeGreaterThan(0);
    for (const request of seen) {
      expect(request.method).toBe("GET");
      expect([...request.headers]).toEqual([]);
    }
  });

  test("R191: an asset answer other than 200 is a 500 with no body", async () => {
    for (const status of [304, 206, 404]) {
      const { env } = binding(snapshot(), status);
      const response = await worker.fetch(get("/"), env);
      expect(response.status).toBe(500);
      expect(await response.text()).toBe("");
    }
  });

  test("R191: the manifest is read once, and a failed read is tried again", async () => {
    const files = snapshot();
    const { env, seen } = binding(files);
    await worker.fetch(get("/"), env);
    await worker.fetch(get("/"), env);
    expect(seen.filter((r) => r.url.endsWith("/manifest.json"))).toHaveLength(1);

    const late = new Map<string, string>();
    const broken = binding(late);
    expect((await worker.fetch(get("/"), broken.env)).status).toBe(500);
    for (const [name, body] of files) late.set(name, body);
    expect((await worker.fetch(get("/"), broken.env)).status).toBe(200);
  });

  test("R192: a dark cookie gets the page whose root has the dark class", async () => {
    const { env } = binding(snapshot());
    const dark = await (await worker.fetch(get("/", cookie("dark")), env)).text();
    expect(dark).toContain('<html lang="en" class="dark">');
    const light = await (await worker.fetch(get("/", cookie("light")), env)).text();
    expect(light).toContain('class="light"');
    const none = await (await worker.fetch(get("/"), env)).text();
    expect(none).not.toContain("class=");
  });

  test("R192: a cookie value that is not a pick, and a file with one variant, get the plain one", async () => {
    const { env } = binding(snapshot());
    const odd = await worker.fetch(get("/", cookie("blue")), env);
    expect(await odd.text()).toBe(page("", "Overview"));
    const csv = await worker.fetch(get("/site/a.example.com/export.csv", cookie("dark")), env);
    expect(await csv.text()).toBe("day,views\n");
  });

  test("R312: a chart pick gets the line file of the reader's theme, and a view without one gets the plain file", async () => {
    const files = snapshot();
    const manifest = JSON.parse(files.get("manifest.json") ?? "") as Manifest;
    const entry = manifest.entries["/"];
    if (entry === undefined) throw new Error("no entry");
    const names = {
      line: "b/1.line.html",
      lightLine: "b/1.lightLine.html",
      darkLine: "b/1.darkLine.html",
    };
    files.set(names.line, "<p>line</p>");
    files.set(names.lightLine, "<p>light line</p>");
    files.set(names.darkLine, "<p>dark line</p>");
    manifest.entries["/"] = { ...entry, files: { ...entry.files, ...names } };
    files.set("manifest.json", JSON.stringify(manifest));
    const { env } = binding(files);
    const as = async (path: string, cookies: string) =>
      (await worker.fetch(get(path, { headers: { cookie: cookies } }), env)).text();
    expect(await as("/", "vigia-chart=line")).toBe("<p>line</p>");
    expect(await as("/", "vigia-chart=line; vigia-theme=light")).toBe("<p>light line</p>");
    expect(await as("/", "vigia-theme=dark; vigia-chart=line")).toBe("<p>dark line</p>");
    // Bars, an unknown value, and no pick get the files of the theme alone.
    expect(await as("/", "vigia-chart=bars; vigia-theme=dark")).toBe(page("dark", "Overview"));
    expect(await as("/", "vigia-chart=area")).toBe(page("", "Overview"));
    // A view with no line files (no chart on it) gets its plain file.
    expect(await as("/site/a.example.com?range=7d&tab=pages", "vigia-chart=line")).toBe(
      page("", "Pages"),
    );
  });

  test("R191, R368: Collection status opened from any page gets the one stored status page", async () => {
    const { env } = binding(snapshot());
    for (const path of [
      "/status",
      "/status?from=%2Fx",
      "/status?from=%2Fsite%2Fa.example.com%3Ftab%3Dpages&y=2",
    ]) {
      const response = await worker.fetch(get(path, cookie("dark")), env);
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).toBe(page("dark", "Collection status"));
    }
  });

  test("R194: a miss gets the stored Not found page of the reader's theme, status 404", async () => {
    const { env } = binding(snapshot());
    for (const path of ["/nope", "/site/a.example.com?end=2026-01-01", "/__proto__", "/b/1.html"]) {
      const response = await worker.fetch(get(path, cookie("dark")), env);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(page("dark", "Not found"));
      expect(response.headers.get("content-type")).toBe(HTML);
    }
  });

  test("R195: only GET and HEAD are answered; anything else is 405 with no body", async () => {
    const { env, seen } = binding(snapshot());
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const response = await worker.fetch(get("/", { method }), env);
      expect(response.status).toBe(405);
      expect(await response.text()).toBe("");
    }
    const theme = await worker.fetch(get("/theme?to=dark", { method: "POST" }), env);
    expect(theme.status).toBe(405);
    expect(theme.headers.get("set-cookie")).toBeNull();
    expect(seen).toEqual([]);
  });

  test("R195: HEAD gets the headers of GET and no body", async () => {
    const { env } = binding(snapshot());
    for (const path of ["/", "/nope", "/theme?to=dark&back=/x"]) {
      const full = await worker.fetch(get(path), env);
      const head = await worker.fetch(get(path, { method: "HEAD" }), env);
      expect(head.status).toBe(full.status);
      expect(await head.text()).toBe("");
      for (const [name, value] of full.headers) expect(head.headers.get(name)).toBe(value);
      expect(head.headers.get("content-length")).toBe(
        String(new TextEncoder().encode(await full.text()).byteLength),
      );
    }
  });

  test("R191: a manifest of another version is not read", async () => {
    const files = snapshot();
    const manifest = JSON.parse(files.get("manifest.json") as string);
    files.set("manifest.json", JSON.stringify({ ...manifest, version: 2 }));
    const response = await worker.fetch(get("/"), binding(files).env);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
  });

  test("R196: no request leaves the binding, whatever the path", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("outbound request");
    }) as unknown as typeof fetch;
    try {
      const { env } = binding(snapshot());
      const paths = [
        "/",
        "/nope",
        "/theme?to=dark&back=https://example.org/",
        "/robots.txt",
        "//example.org/",
        "/https://example.org/",
        "/b/1.html",
        "/manifest.json",
        "/site/a.example.com?tab=pages&range=7d",
      ];
      for (const path of paths) {
        for (const method of ["GET", "HEAD", "POST"]) {
          const response = await worker.fetch(get(path, { method, ...cookie("dark") }), env);
          expect(response.status).not.toBe(500);
        }
      }
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("the edge function against the preview", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function withPreview<T>(run: (url: string) => Promise<T>): Promise<T> {
    const root = mkdtempSync(join(tmpdir(), "vigia-worker-test-"));
    roots.push(root);
    const preview = await startPreview({ port: 0, root });
    try {
      return await run(preview.url.replace(/\/$/, ""));
    } finally {
      await preview.stop();
    }
  }

  const THEME_CASES = [
    "/theme",
    "/theme?to=dark",
    "/theme?to=light&back=/site/a.example.com?tab=pages",
    "/theme?to=bogus",
    "/theme?to=dark&back=https://example.org/",
    "/theme?to=dark&back=//example.org",
    "/theme?to=dark&back=/%5C%5Cexample.org",
    "/theme?to=light&back=%2F.%2F%2Fexample.org",
    "/theme?back=/status",
    "/theme?to=dark&to=light",
    `/theme?to=dark&back=${"a".repeat(3000)}`,
  ];

  test("R193: /theme answers as the server does: status, Location, cookie, headers and body", async () => {
    const { env } = binding(snapshot());
    await withPreview(async (base) => {
      for (const path of THEME_CASES) {
        for (const method of ["GET", "HEAD"]) {
          const live = await fetch(`${base}${path}`, { method, redirect: "manual" });
          const edge = await worker.fetch(get(path, { method }), env);
          expect(edge.status).toBe(live.status);
          expect(await edge.text()).toBe(await live.text());
          // The server transport adds Date; the edge adds its own.
          const headers = (r: Response) => {
            const all = Object.fromEntries(r.headers);
            delete all.date;
            return all;
          };
          expect(headers(edge)).toEqual({
            ...headers(live),
            "content-security-policy": DEMO_CSP,
          });
          expect(edge.headers.get("set-cookie")).toBe(live.headers.get("set-cookie"));
        }
      }
    });
  });

  test("R229: GET /robots.txt answers 200 with the fixed body, type and security headers", async () => {
    const { env, seen } = binding(snapshot());
    const response = await worker.fetch(get("/robots.txt"), env);
    const body = "User-agent: *\nDisallow: /theme\nDisallow: /*?\n";
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(body);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("content-length")).toBe(String(body.length));
    for (const [name, value] of Object.entries(DEMO_HEADERS)) {
      expect(response.headers.get(name)).toBe(value);
    }
    expect(seen).toEqual([]);
  });

  test("R229: HEAD /robots.txt gets the headers of GET and no body", async () => {
    const { env, seen } = binding(snapshot());
    const full = await worker.fetch(get("/robots.txt"), env);
    const head = await worker.fetch(get("/robots.txt", { method: "HEAD" }), env);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    for (const [name, value] of full.headers) expect(head.headers.get(name)).toBe(value);
    expect(seen).toEqual([]);
  });

  test("R229: another method on /robots.txt stays 405", async () => {
    const { env, seen } = binding(snapshot());
    const response = await worker.fetch(get("/robots.txt", { method: "POST" }), env);
    expect(response.status).toBe(405);
    expect(await response.text()).toBe("");
    expect(seen).toEqual([]);
  });

  test("R312: /chart answers as the server does: status, Location, cookie, headers and body", async () => {
    const { env } = binding(snapshot());
    await withPreview(async (base) => {
      for (const path of [
        "/chart?to=line&back=/site/a.example.com?tab=pages",
        "/chart?to=bars",
        "/chart?to=bogus&back=/status",
        "/chart?to=line&back=//example.org",
        "/chart?back=/status",
      ]) {
        const live = await fetch(`${base}${path}`, { redirect: "manual" });
        const edge = await worker.fetch(get(path), env);
        expect(edge.status).toBe(live.status);
        expect(edge.headers.get("location")).toBe(live.headers.get("location"));
        expect(edge.headers.get("set-cookie")).toBe(live.headers.get("set-cookie"));
        expect(await edge.text()).toBe(await live.text());
      }
    });
  });

  test("R193: back=https://example.org/ is not followed", async () => {
    const { env } = binding(snapshot());
    const response = await worker.fetch(get("/theme?to=dark&back=https://example.org/"), env);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    const protocolRelative = await worker.fetch(get("/theme?back=//example.org"), env);
    expect(protocolRelative.headers.get("location")).toBe("/");
  });

  test("R191: headers of a replayed page equal the preview's", async () => {
    await withPreview(async (base) => {
      const files = new Map<string, string>();
      const entries: Manifest["entries"] = {};
      const paths = ["/", "/status", "/health", "/assets/vigia.css", "/nope"];
      const live = new Map<string, Response>();
      for (const [n, path] of paths.entries()) {
        const response = await fetch(`${base}${path}`, { redirect: "manual" });
        live.set(path, response);
        const headers: Record<string, string> = {};
        for (const name of [
          "Content-Type",
          "Content-Security-Policy",
          "Referrer-Policy",
          "X-Content-Type-Options",
        ]) {
          const value = response.headers.get(name);
          if (value !== null) headers[name] = value;
        }
        files.set(`b/${n}.bin`, await response.clone().text());
        entries[path === "/nope" ? NOT_FOUND_KEY : path] = {
          status: response.status,
          headers,
          files: { none: `b/${n}.bin` },
        };
      }
      files.set("manifest.json", JSON.stringify({ version: 1, entries }));
      const { env } = binding(files);
      // The asset is served, so the comparison below covers a stylesheet, not a second 404.
      expect(live.get("/assets/vigia.css")?.status).toBe(200);
      for (const path of paths) {
        const expected = live.get(path) as Response;
        const edge = await worker.fetch(get(path), env);
        expect(edge.status).toBe(expected.status);
        expect(await edge.text()).toBe(await expected.text());
        expect(edge.headers.get("content-security-policy")).toBe(DEMO_CSP);
        for (const name of [
          "content-type",
          "referrer-policy",
          "x-content-type-options",
          "cache-control",
          "content-length",
        ]) {
          expect(edge.headers.get(name)).toBe(expected.headers.get(name));
        }
      }
    });
  });
});
