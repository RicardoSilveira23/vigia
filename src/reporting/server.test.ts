import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import type { Server } from "bun";
import { createLogger } from "../errors/logger";
import { createHealth } from "../health/health";
import { start } from "../main";
import { startPreview } from "../preview";
import { openStore, type Store, withPairs } from "../store";
import {
  CONTENT_SECURITY_POLICY,
  createDashboard,
  hostName,
  proxyOrigins,
  startDashboard,
} from "./server";

/** The status line's code of a request written by hand to the listener. */
function rawStatus(port: number, request: string): Promise<number> {
  return new Promise((done, fail) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(request));
    let text = "";
    socket.on("data", (chunk) => {
      text += chunk.toString("latin1");
      const m = /^HTTP\/1\.[01] (\d{3})/.exec(text);
      if (m) {
        socket.destroy();
        done(Number(m[1]));
      }
    });
    socket.on("error", fail);
    socket.on("end", () => fail(new Error(`no status line: ${text.slice(0, 40)}`)));
  });
}

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const INGEST = "https://count.example.com";
const lines: string[] = [];
const log = createLogger({ write: (l) => lines.push(l), now: () => new Date(NOW) });

let dir: string;
let store: Store;
let server: Server<undefined>;
let base: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-dashboard-test-"));
  store = openStore(join(dir, "store.db"));
  const site = store.addSite("example.com", NOW - 86_400_000);
  store.addSite("quiet.example.com", NOW - 86_400_000);
  store.applyBatch({
    hits: [
      withPairs({
        siteId: site.id,
        at: NOW - 3 * 60_000,
        siteVisit: true,
        pageVisit: true,
        page: "/docs",
        referrer: "",
        campaign: "",
        browser: "Firefox",
        system: "Linux",
        size: "Laptop",
        country: "PT",
      }),
    ],
    titles: [{ siteId: site.id, page: "/docs", title: `<img src=x onerror="alert(1)">` }],
  });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({ bot: 2 }) },
    log,
  );
  server = startDashboard(
    { store, timeZone: "UTC", now: () => NOW, health, log, ingestOrigin: INGEST },
    { hostname: "127.0.0.1", port: 0 },
  );
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(async () => {
  await server.stop(true);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const PAGES = [
  "/",
  "/add",
  "/sites/example.com",
  "/sites/example.com/pages/docs",
  "/?r=12m&back=1",
];
const get = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);

describe("dashboard listener", () => {
  test("R48: it listens on loopback when started from the default settings", async () => {
    const data = mkdtempSync(join(tmpdir(), "vigia-main-test-"));
    // A port that was free a moment ago: the setting takes 1 to 65535, not 0.
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = String(probe.port);
    await probe.stop(true);
    try {
      const running = await start(
        {
          VIGIA_STORE: join(data, "vigia.db"),
          VIGIA_DASHBOARD_PORT: port,
          VIGIA_INGEST_ORIGIN: "https://count.example.com",
        },
        log,
      );
      expect(running).not.toBeNull();
      expect(running?.dashboard.hostname).toBe("127.0.0.1");
      const answer = await fetch(`http://127.0.0.1:${running?.dashboard.port}/health`);
      expect(answer.status).toBe(200);
      await running?.stop();
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  });

  test("R60: a wrong setting stops the start with its code", async () => {
    const before = lines.length;
    expect(await start({}, log)).toBeNull();
    expect(lines.slice(before).join("\n")).toContain("V001");
  });

  test("R46: every screen is a complete page with the shell", async () => {
    for (const path of PAGES) {
      const answer = await get(path);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe("text/html; charset=utf-8");
      const page = await answer.text();
      expect(page).toStartWith("<!DOCTYPE html>");
      expect(page).toContain('<nav class="tabbar" aria-label="Main">');
      expect(page).toContain('<aside class="rail">');
      expect(page).toContain("data-theme-flip");
      expect(page).not.toContain("Sample data");
    }
  });

  test("R52: every answer carries the content security policy; pages hold no inline script or style", async () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe-inline");
    for (const path of [...PAGES, "/assets/app.css", "/health", "/nope"]) {
      const answer = await get(path);
      expect(answer.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
      expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
      if (!PAGES.includes(path)) continue;
      const page = await answer.text();
      for (const tag of page.match(/<script\b[^>]*>/g) ?? []) {
        expect(tag).toMatch(/^<script src="\/assets\/app\.js\?v=[a-z0-9]+">$/);
      }
      // Every tag: no handler or style attribute and no script link (escaped text holds no "<").
      for (const tag of page.match(/<[a-z][^>]*>/gi) ?? []) {
        expect(tag).not.toMatch(/^<style|\son[a-z]+=|\sstyle=|javascript:/i);
      }
    }
  });

  test("R52: a stored name is escaped on output", async () => {
    const page = await (await get("/sites/example.com/pages/docs")).text();
    expect(page).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; · example.com");
    expect(page).not.toContain("<img");
  });

  test("R51: a POST from another origin, or with no origin at all, gets 403", async () => {
    for (const headers of [
      { origin: "https://evil.example.com" },
      { origin: "null" },
      { origin: base.replace("127.0.0.1", "localhost") },
      { "sec-fetch-site": "cross-site" },
      {},
    ]) {
      const answer = await get("/add", { method: "POST", headers, body: "host=example.org" });
      expect(answer.status).toBe(403);
    }
  });

  test("R51: a POST from the dashboard's own origin passes the check", async () => {
    const own = await get("/add", { method: "POST", headers: { origin: base }, body: "" });
    expect(own.status).not.toBe(403);
    const fetchSite = await get("/add", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
      body: "",
    });
    expect(fetchSite.status).not.toBe(403);
    // A form posted under the referrer policy no-referrer carries "Origin: null"; the browser still
    // marks it same-origin. Cross-site with a null origin stays refused (the test above).
    const nullOrigin = await get("/add", {
      method: "POST",
      headers: { origin: "null", "sec-fetch-site": "same-origin" },
      body: "",
    });
    expect(nullOrigin.status).not.toBe(403);
    const nullCrossSite = await get("/add", {
      method: "POST",
      headers: { origin: "null", "sec-fetch-site": "cross-site" },
      body: "host=null-origin.example",
    });
    expect(nullCrossSite.status).toBe(403);
    expect((await get("/", { method: "PUT" })).status).toBe(405);
  });

  test("R56: the header shows the last hit; a site never hit says so; Add site shows none", async () => {
    expect(await (await get("/")).text()).toContain('<p class="live">Last hit 14:02</p>');
    expect(await (await get("/sites/quiet.example.com")).text()).toContain("No hits yet");
    expect(await (await get("/add")).text()).not.toContain('class="live');
  });

  test("R40: an unknown address is a 404 page in the shell, with a way back to Home and no tab selected", async () => {
    for (const path of ["/elsewhere", "/sites/unknown.example.com?r=12m"]) {
      const answer = await get(path);
      expect(answer.status).toBe(404);
      expect(answer.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(answer.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
      const page = await answer.text();
      expect(page).toContain("<title>Not found");
      expect(page).toContain("<h1>Not found</h1>");
      expect(page).not.toContain('aria-current="page"');
      expect(page).toMatch(/<a class="lnk" href="\/(\?r=12m)?">Go to Home<\/a>/);
    }
    expect(await get("/sites/unknown.example.com?r=12m").then((r) => r.text())).toContain(
      '<a class="lnk" href="/?r=12m">Go to Home</a>',
    );
    expect((await (await get("/elsewhere", { method: "HEAD" })).arrayBuffer()).byteLength).toBe(0);
  });

  test("R40: an unknown site or address is 404; a range is kept in the nav links", async () => {
    expect((await get("/sites/unknown.example.com")).status).toBe(404);
    expect((await get("/elsewhere")).status).toBe(404);
    const page = await (await get("/sites/example.com?r=7d&back=2")).text();
    expect(page).toContain('href="/?r=7d&amp;back=2"');
    expect(page).toContain('href="/sites/example.com?r=7d&amp;back=2" aria-current="page"');
  });

  test("R62: /health is mounted on the dashboard listener", async () => {
    const answer = await get("/health");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("application/json");
    expect(await answer.json()).toMatchObject({ status: "ok", dropsToday: { bot: 2 } });
  });

  test("R53: fonts, style, script and icons are served by the dashboard itself, with an ETag", async () => {
    const types: Record<string, string> = {
      "/assets/app.css": "text/css; charset=utf-8",
      "/assets/app.js": "text/javascript; charset=utf-8",
      "/assets/fonts/inter-latin-400-normal.woff2": "font/woff2",
      "/assets/fonts/inter-latin-600-normal.woff2": "font/woff2",
      "/favicon.svg": "image/svg+xml",
    };
    for (const [path, type] of Object.entries(types)) {
      const answer = await get(path);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe(type);
      const etag = answer.headers.get("etag") ?? "";
      expect(etag).not.toBe("");
      expect((await get(path, { headers: { "if-none-match": etag } })).status).toBe(304);
    }
    const css = await (await get("/assets/app.css")).text();
    expect(css).not.toMatch(/url\((["']?)(https?:)?\/\//);
  });

  test("R53: a page names its files by version, and only that version is kept without asking", async () => {
    const page = await (await get("/")).text();
    const named = [...page.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)].map((m) => m[1] ?? "");
    expect(named).toHaveLength(4);
    for (const href of named) {
      expect(href).toMatch(/\?v=[a-z0-9]+$/);
      const answer = await get(href);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("cache-control")).toBe("max-age=31536000, immutable");
      // Another version, or none, may change under its address: it is asked for each time.
      const path = href.split("?")[0] ?? "";
      for (const other of [path, `${path}?v=old`, `${path}?v=`]) {
        expect((await get(other)).headers.get("cache-control")).toBe("no-cache");
      }
    }
    // The style sheet names the very font addresses the page preloads, so each loads once.
    const css = await (await get(named.find((h) => h.includes("app.css")) ?? "")).text();
    const fonts = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(fonts.sort()).toEqual(named.filter((h) => h.includes("/fonts/")).sort());
  });

  test("R53: text files and pages are sent compressed when the client accepts it, plain otherwise", async () => {
    const raw = (path: string, accept: string, method = "GET") =>
      fetch(`${base}${path}`, {
        method,
        headers: { "accept-encoding": accept },
        decompress: false,
      });
    const decoded = (body: Uint8Array, encoding: string | null) =>
      new TextDecoder().decode(
        encoding === "br"
          ? brotliDecompressSync(body)
          : encoding === "gzip"
            ? gunzipSync(body)
            : body,
      );
    for (const path of [
      "/assets/app.css",
      "/assets/app.js",
      "/favicon.svg",
      "/sites/example.com",
    ]) {
      const plain = await raw(path, "identity");
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(plain.headers.get("vary")).toBe("Accept-Encoding");
      const text = await plain.text();
      for (const [accept, encoding] of [
        ["gzip, deflate, br", "br"],
        ["gzip", "gzip"],
        ["br;q=0, gzip", "gzip"],
        ["br;q=0, gzip;q=0", null],
      ] as const) {
        const answer = await raw(path, accept);
        expect(answer.headers.get("content-encoding")).toBe(encoding);
        const body = new Uint8Array(await answer.arrayBuffer());
        if (encoding !== null) expect(body.byteLength).toBeLessThan(text.length);
        expect(decoded(body, encoding)).toBe(text);
      }
    }
    // A font is compressed already: sent as it is. HEAD has no body; a 304 has none either.
    const font = await raw("/assets/fonts/inter-latin-400-normal.woff2", "br");
    expect(font.headers.get("content-encoding")).toBeNull();
    expect(font.headers.get("vary")).toBeNull();
    expect((await (await raw("/", "br", "HEAD")).arrayBuffer()).byteLength).toBe(0);
    const etag = (await raw("/assets/app.css", "br")).headers.get("etag") ?? "";
    const again = await fetch(`${base}/assets/app.css`, {
      headers: { "accept-encoding": "br", "if-none-match": etag },
      decompress: false,
    });
    expect(again.status).toBe(304);
    expect(again.headers.get("vary")).toBe("Accept-Encoding");
  });

  test("R55: the manifest names the mark on Graphite as the icon, and every icon is served", async () => {
    const manifest = (await (await get("/manifest.webmanifest")).json()) as {
      display: string;
      background_color: string;
      icons: { src: string; sizes: string; type: string; purpose: string }[];
    };
    expect(manifest.display).toBe("standalone");
    // The icon's ground is the card colour of the dark theme (Graphite), as is the manifest's.
    const ground = /<rect [^>]*fill="([^"]+)"/.exec(await (await get("/icon.svg")).text())?.[1];
    const tokens = await Bun.file(join(import.meta.dir, "ui", "tokens.css")).text();
    const graphite = /--card: light-dark\([^,]+, ([^)]+)\)/.exec(tokens)?.[1];
    expect(graphite).toBeDefined();
    expect(ground?.toLowerCase()).toBe(graphite ?? "");
    expect(manifest.background_color.toLowerCase()).toBe(graphite ?? "");
    expect(manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable")).toBe(
      true,
    );
    for (const icon of [...manifest.icons, { src: "/apple-touch-icon.png", type: "image/png" }]) {
      const answer = await get(icon.src);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe(icon.type);
    }
    const favicon = await (await get("/favicon.svg")).text();
    expect(favicon).not.toContain('r=".8"');
  });
});

describe("dashboard host check", () => {
  const PROXY = "vigia.example.com";
  const handler = () =>
    createDashboard({
      store,
      timeZone: "UTC",
      now: () => NOW,
      health: createHealth(
        { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
        log,
      ),
      log,
      address: "127.0.0.1",
      proxyHosts: [PROXY],
      ingestOrigin: INGEST,
    });
  const ask = (url: string, init: RequestInit = {}) => handler()(new Request(url, init));

  test("R48: a GET under a name the dashboard does not answer to gets 421, empty, with the headers", async () => {
    const answer = await ask("http://rebound.example.net:8081/", {
      headers: { host: "rebound.example.net:8081" },
    });
    expect(answer.status).toBe(421);
    expect(await answer.text()).toBe("");
    expect(answer.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
  });

  test("R51: a POST from a rebound name gets 421 before the origin check", async () => {
    const answer = await ask("http://rebound.example.net:8081/add", {
      method: "POST",
      headers: { host: "rebound.example.net:8081", origin: "http://rebound.example.net:8081" },
      body: "",
    });
    expect(answer.status).toBe(421);
  });

  test("R48: loopback names, the address and a listed proxy name are answered", async () => {
    for (const host of ["localhost:8081", "127.0.0.1:8081", "[::1]:8081", PROXY]) {
      const answer = await ask(`http://${host}/`, { headers: { host } });
      expect(answer.status).toBe(200);
    }
  });

  test("R51: a POST from the proxy name passes; another local port or name does not", async () => {
    const post = (origin: string) =>
      ask(`https://${PROXY}/add`, { method: "POST", headers: { host: PROXY, origin }, body: "" });
    // Past the origin check: the empty form comes back with its error.
    expect((await post(`https://${PROXY}`)).status).toBe(422);
    expect((await post("http://localhost:3000")).status).toBe(403);
    expect((await post("https://other.example.com")).status).toBe(403);
    // Only the proxy name's own origins: no other port, and no port the Host did not carry.
    expect((await post(`http://${PROXY}`)).status).toBe(422);
    expect((await post(`http://${PROXY}:9999`)).status).toBe(403);
    expect((await post(`https://${PROXY}:8443`)).status).toBe(403);
    const withPort = (origin: string) =>
      ask(`https://${PROXY}:8443/add`, {
        method: "POST",
        headers: { host: `${PROXY}:8443`, origin },
        body: "",
      });
    expect((await withPort(`https://${PROXY}:8443`)).status).toBe(422);
    expect((await withPort(`https://${PROXY}:9999`)).status).toBe(403);
    // The Host carries a port: a page on the name's default port is another service.
    expect((await withPort(`https://${PROXY}`)).status).toBe(403);
    expect((await withPort(`http://${PROXY}`)).status).toBe(403);
  });

  test("R51: a proxy name that no URL can hold gives no origin and breaks no other", () => {
    expect([...proxyOrigins(["256.1.1.1", PROXY], PROXY)]).toEqual([
      `https://${PROXY}`,
      `http://${PROXY}`,
    ]);
  });

  test("R51: the browser's own mark decides over a proxy name's Origin", async () => {
    const post = (origin: string, site: string, host = PROXY) =>
      ask(`https://${host}/add`, {
        method: "POST",
        headers: { host, origin, "sec-fetch-site": site },
        body: "",
      });
    expect((await post(`https://${PROXY}`, "same-origin")).status).toBe(422);
    for (const site of ["same-site", "cross-site", "none"]) {
      expect((await post(`https://${PROXY}`, site)).status).toBe(403);
      expect((await post(`http://${PROXY}`, site)).status).toBe(403);
    }
    // Behind a proxy that passes on its own inner port, the mark still tells.
    expect((await post(`https://${PROXY}`, "same-origin", `${PROXY}:8081`)).status).toBe(422);
    expect((await post("https://other.example.com", "same-origin")).status).toBe(403);
  });
});

describe("garbled host", () => {
  test("R48: a host name is a name or bracketed address with at most a port up to 65535", () => {
    expect(hostName("LocalHost:8081")).toBe("localhost");
    expect(hostName("[::1]:8081")).toBe("[::1]");
    expect(hostName("127.0.0.1")).toBe("127.0.0.1");
    for (const bad of [
      "localhost:abc",
      "localhost:99999",
      "[::1]evil.example",
      "::1",
      "a b",
      "",
      "x:",
    ]) {
      expect(hostName(bad)).toBeNull();
    }
  });

  test("R48: a missing or garbled Host gets 400 over a real socket, with no error logged", async () => {
    const port = server.port ?? 0;
    const before = lines.length;
    for (const host of ["localhost:abc", "localhost:99999", "[::1]evil.example"]) {
      expect(
        await rawStatus(port, `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`),
      ).toBe(400);
    }
    expect(await rawStatus(port, "GET / HTTP/1.0\r\n\r\n")).toBe(400);
    expect(
      await rawStatus(port, "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"),
    ).toBe(200);
    expect(lines.slice(before).join("\n")).not.toContain("V301");
  });
});

describe("preview", () => {
  test("R46: a preview whose seeding fails closes its store, removes it and rethrows that error", async () => {
    const root = mkdtempSync(join(tmpdir(), "vigia-preview-fail-"));
    try {
      await expect(startPreview({ port: 0, root, quiet: true, years: 0 })).rejects.toThrow(
        "years must be above 0",
      );
      expect(readdirSync(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("R46: the preview serves a seeded store, says Sample data and removes the store on stop", async () => {
    const root = mkdtempSync(join(tmpdir(), "vigia-preview-test-"));
    try {
      const preview = await startPreview({ port: 0, root, quiet: true });
      expect(preview.url).toStartWith("http://127.0.0.1:");
      const page = await (await fetch(`${preview.url}/`)).text();
      expect(page).toContain('<p class="sample">Sample data</p>');
      expect(page).toMatch(/Last hit \d\d:\d\d/);
      expect(readdirSync(root).length).toBe(1);
      await preview.stop();
      expect(readdirSync(root)).toEqual([]);
    } finally {
      if (existsSync(root)) rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Add site", () => {
  const post = (host: string, headers: Record<string, string> = { origin: base }) =>
    get("/add", {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams({ host }).toString(),
    });

  test("R49: the form posts the hostname to /add and shows the hint", async () => {
    const page = await (await get("/add")).text();
    expect(page).toContain('<form class="form" method="post" action="/add" novalidate>');
    expect(page).toContain('<label for="host">Hostname</label>');
    expect(page).toContain('placeholder="blog.example.com"');
    expect(page).toContain("The site’s address without https:// or a path.");
    expect(page).not.toContain('class="live');
  });

  test("R49: a valid host is added and leads to its snippet step", async () => {
    const answer = await post("  Cork-Oak.Example ");
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe("/add/snippet/cork-oak.example");
    expect(store.sites().map((s) => s.host)).toContain("cork-oak.example");
    const step = await get("/add/snippet/cork-oak.example");
    expect(step.status).toBe(200);
    const page = await step.text();
    expect(page).toContain('<strong class="host">cork-oak.example</strong> is added.');
    expect(page).toContain(
      "<code>&lt;script defer src=&quot;https://count.example.com/count.js&quot;&gt;&lt;/script&gt;</code>",
    );
    expect(page).toContain('<a class="btn" href="/sites/cork-oak.example">Open site</a>');
    expect(page).toContain('<a class="btn alt" href="/add">Add another</a>');
    expect(page).toContain("data-copy");
  });

  test("R49: the snippet step of a site not listed is 404", async () => {
    expect((await get("/add/snippet/never-added.example")).status).toBe(404);
  });

  test("R49: an invalid host comes back in the form with the error in place of the hint", async () => {
    const before = store.sites().length;
    const answer = await post(`x.example.com"><script>alert(1)</script>`);
    expect(answer.status).toBe(422);
    expect(answer.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    const page = await answer.text();
    expect(page).toContain("That is not an address. Try blog.example.com.");
    expect(page).toContain('aria-describedby="host-err" aria-invalid="true" autofocus');
    expect(page).not.toContain("The site’s address without https:// or a path.");
    expect(page).toContain('value="x.example.com&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(page).not.toContain("<script>alert");
    expect(store.sites()).toHaveLength(before);
  });

  test("R49: a host already listed comes back in the form with its error", async () => {
    const answer = await post("EXAMPLE.com");
    expect(answer.status).toBe(422);
    const page = await answer.text();
    expect(page).toContain("This site is already counted.");
    expect(page).toContain('value="EXAMPLE.com"');
  });

  test("R545: a pasted address adds its hostname", async () => {
    const answer = await post("https://www.pasted.example/a/b?c=d#e");
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe("/add/snippet/www.pasted.example");
    expect(store.sites().map((s) => s.host)).toContain("www.pasted.example");
  });

  test("R51: a POST from another origin, or with none, adds nothing", async () => {
    const before = store.sites().length;
    const refused: Record<string, string>[] = [
      { origin: "https://evil.example.com" },
      { origin: "null" },
      { origin: "null", "sec-fetch-site": "cross-site" },
      { origin: base, "sec-fetch-site": "same-site" },
      {},
    ];
    for (const headers of refused) {
      const answer = await post("https://evil-added.example/x", headers);
      expect(answer.status).toBe(403);
    }
    expect(store.sites()).toHaveLength(before);
  });

  test("R49: a body larger than a form is refused without adding", async () => {
    const answer = await post(`${"a".repeat(5000)}.example.com`);
    expect(answer.status).toBe(413);
  });

  /** A body sent in chunks, with no length: the listener learns its size only while reading. */
  const chunked = (text: string, times: number) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode(text);
        for (let i = 0; i < times; i++) controller.enqueue(chunk);
        controller.close();
      },
    });

  test("R49: an oversized chunked body gets 413, adds nothing and logs no failure", async () => {
    const before = store.sites().length;
    const logged = lines.length;
    const answer = await get("/add", {
      method: "POST",
      headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
      body: chunked(`host=${"a".repeat(1019)}`, 64),
    });
    expect(answer.status).toBe(413);
    expect(store.sites()).toHaveLength(before);
    expect(lines.slice(logged).join("\n")).not.toContain("V301");
  });

  test("R49: the form limit counts bytes, not characters", async () => {
    const handle = createDashboard({
      store,
      timeZone: "UTC",
      now: () => NOW,
      health: createHealth(
        { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
        log,
      ),
      log,
      ingestOrigin: INGEST,
    });
    // 3,000 characters of two bytes each: under the limit in characters, over it in bytes.
    const answer = await handle(
      new Request(`${base}/add`, {
        method: "POST",
        headers: { host: new URL(base).host, origin: base },
        body: chunked(`host=${"é".repeat(3000)}`, 1),
      }),
    );
    expect(answer.status).toBe(413);
  });
});

describe("ranges far back", () => {
  test.each([
    "/?r=12m&back=1926",
    "/sites/example.com?r=12m&back=1926",
    "/sites/example.com/pages/docs?r=12m&back=9999",
    "/?back=2027",
    "/?r=7d&back=9999",
    "/sites/example.com?r=30d&back=5000",
  ])("R40: %s is answered with the range ending today", async (path) => {
    const res = await get(path);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("Back to today");
    expect(body).toContain('aria-label="Earlier range"');
  });

  test.each([
    ["7d", 2970],
    ["30d", 691],
    ["12m", 55],
  ] as const)(
    "R40: %s at back %p is shown with earlier disabled; one more gives today's range",
    async (length, last) => {
      const at = await get(`/sites/example.com?r=${length}&back=${last}`);
      expect(at.status).toBe(200);
      const body = await at.text();
      expect(body).toContain(
        '<button type="button" class="step" disabled aria-label="Earlier range">',
      );
      expect(body).toContain("Back to today");
      const past = await get(`/?r=${length}&back=${last + 1}`);
      expect(past.status).toBe(200);
      const today = await past.text();
      expect(today).not.toContain("Back to today");
      expect(today).toContain('disabled aria-label="Later range"');
    },
  );
});
