// The real script in a real (headless) Chromium, against a test-only server that serves it and
// records what arrives. `site.example` is mapped to the loopback so that R4's local-host rule
// does not drop the hits. VIGIA_BROWSER names the browser; a few usual places are tried else.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debuggingPort, Page, pageSocket, pause } from "../../scripts/browser";
import { parseHitBody } from "./body";

const SCRIPT = join(import.meta.dir, "count.js");
const HOST = "site.example";
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) =>
  c.charCodeAt(0),
);

function findBrowser(): string {
  const named = process.env.VIGIA_BROWSER;
  if (named !== undefined && named !== "") return named;
  const usual = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = usual.find((path) => existsSync(path));
  if (found === undefined) throw new Error("VIGIA_BROWSER is not set and no browser was found");
  return found;
}

type Recorded = { method: string; path: string; body: string; referer: string | null };

let server: ReturnType<typeof Bun.serve>;
let origin = "";
const seen: Recorded[] = [];
let stop = async () => {};
let page: Page;
let profile = "";

const fixture = (head = "") =>
  `<!doctype html><title>Fixture title</title>${head}<body>hello<script src="/count.js"></script>`;

beforeAll(async () => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/count.js") {
        return new Response(readFileSync(SCRIPT), {
          headers: { "content-type": "text/javascript" },
        });
      }
      if (["/count", "/count.gif", "/elsewhere", "/elsewhere.gif"].includes(url.pathname)) {
        seen.push({
          method: request.method,
          path: url.pathname + url.search,
          body: request.method === "POST" ? await request.text() : "",
          referer: request.headers.get("referer"),
        });
        return url.pathname !== "/count"
          ? new Response(GIF, { headers: { "content-type": "image/gif" } })
          : new Response(null, { status: 204 });
      }
      if (url.pathname === "/canonical") {
        return html(fixture(`<link rel="canonical" href="http://${HOST}:${server.port}/nice">`));
      }
      if (url.pathname === "/foreign-canonical") {
        return html(fixture(`<link rel="canonical" href="https://other.example/x">`));
      }
      if (url.pathname === "/named") {
        const markup = url.searchParams.get("markup") ?? "";
        return html(`<!doctype html><title>Fixture title</title><body>${markup}
          <script defer src="/count.js"></script>${markup}`);
      }
      if (url.pathname === "/framed") {
        return html(`<!doctype html><iframe src="/page"></iframe>`);
      }
      return html(fixture());
    },
  });
  origin = `http://${HOST}:${server.port}`;

  profile = mkdtempSync(join(tmpdir(), "vigia-beacon-"));
  const run = Bun.spawn(
    [
      findBrowser(),
      "--headless",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdout: "ignore", stderr: "ignore" },
  );
  stop = async () => {
    run.kill();
    await Promise.race([run.exited, pause(3_000)]);
  };
  let port: number | null = null;
  for (let i = 0; port === null && i < 600; i++) {
    try {
      port = debuggingPort(readFileSync(join(profile, "DevToolsActivePort"), "utf8"));
    } catch {}
    if (port === null) await pause(50);
  }
  if (port === null) throw new Error("the browser did not start");
  page = await Page.open(await pageSocket(`http://127.0.0.1:${port}`));
  await page.send("Page.enable");
}, 60_000);

afterAll(async () => {
  page?.close();
  await stop();
  server?.stop(true);
  if (profile !== "") {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }
});

function html(text: string): Response {
  return new Response(text, { headers: { "content-type": "text/html" } });
}

/** Runs `setup` as a script that precedes every page of the next load, then loads `url` and settles. */
async function visit(url: string, setup: string): Promise<void> {
  seen.length = 0;
  const added = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: setup,
  })) as { identifier: string };
  try {
    await page.navigate(url);
    await pause(700);
  } finally {
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: added.identifier });
  }
}

const HUMAN = `Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });`;

describe("beacon in a browser", () => {
  test("R464: the served script is at most 2,304 bytes", async () => {
    const served = new Uint8Array(
      await (await fetch(`http://127.0.0.1:${server.port}/count.js`)).arrayBuffer(),
    );
    expect(served.length).toBeGreaterThan(0);
    expect(served.length).toBeLessThanOrEqual(2_304);
  });

  test("R1: one hit lands with path, title, referrer and width", async () => {
    await visit(`${origin}/some/page?a=1`, HUMAN);
    expect(seen).toHaveLength(1);
    const hit = seen[0];
    expect(hit?.method).toBe("POST");
    expect(hit?.path).toBe("/count");
    const parsed = parseHitBody(hit?.body ?? "");
    const width = await page.evaluate<number>("screen.width");
    expect(parsed).toEqual({
      page: `${origin}/some/page`,
      title: "Fixture title",
      referrer: "",
      width,
    });
  });

  test("R1: the referrer is sent", async () => {
    const setup = `${HUMAN} Object.defineProperty(Document.prototype, "referrer", { get: () => "https://ref.example/from" });`;
    await visit(`${origin}/r`, setup);
    expect(seen).toHaveLength(1);
    expect(parseHitBody(seen[0]?.body ?? "")?.referrer).toBe("https://ref.example/from");
  });

  test("R1: a canonical link on the same host replaces the location, another host does not", async () => {
    await visit(`${origin}/canonical?a=1`, HUMAN);
    expect(parseHitBody(seen[0]?.body ?? "")?.page).toBe(`${origin}/nice`);
    await visit(`${origin}/foreign-canonical`, HUMAN);
    expect(parseHitBody(seen[0]?.body ?? "")?.page).toBe(`${origin}/foreign-canonical`);
  });

  test("R401: the page address is sent without its fragment and its query, but for the campaign", async () => {
    await visit(`${origin}/frag?a=1&ref=News#section-2`, HUMAN);
    expect(seen).toHaveLength(1);
    expect(new URLSearchParams(seen[0]?.body ?? "").get("p")).toBe(`${origin}/frag?ref=news`);
  });

  test("R401: with a canonical link the campaign of the location is sent with the canonical path", async () => {
    await visit(`${origin}/canonical?a=1&source=s&utm_campaign=Spring%20Sale`, HUMAN);
    expect(seen).toHaveLength(1);
    expect(parseHitBody(seen[0]?.body ?? "")?.page).toBe(`${origin}/nice?utm_campaign=spring+sale`);
  });

  test("R401a: a 200-character title of 3 bytes each and a long campaign land under their page", async () => {
    const setup = `${HUMAN} Object.defineProperty(Document.prototype, "title", { get: () => "文".repeat(200) });`;
    const name = encodeURIComponent("春".repeat(80));
    await visit(`${origin}/canonical?utm_campaign=${name}`, setup);
    expect(seen.map((s) => s.method)).toEqual(["POST"]);
    const hit = parseHitBody(seen[0]?.body ?? "");
    const address = new URL(hit?.page ?? "");
    expect(address.pathname).toBe("/nice");
    expect(address.searchParams.get("utm_campaign")).toBe("春".repeat(64));
    expect(hit?.title).toMatch(/^文{30,}$/);
  });

  test("R1: elements of the page named like document properties change nothing", async () => {
    const other = `${origin}/elsewhere.js`;
    for (const markup of [
      `<img name="currentScript" src="${other}">`,
      `<embed name="currentScript" src="${other}">`,
      `<form name="currentScript"></form>`,
      ...["title", "referrer", "visibilityState", "querySelector", "addEventListener"].map(
        (name) => `<img name="${name}">`,
      ),
    ]) {
      await visit(`${origin}/named?markup=${encodeURIComponent(markup)}`, HUMAN);
      expect(seen.map((s) => s.path)).toEqual(["/count"]);
      const hit = parseHitBody(seen[0]?.body ?? "");
      expect(hit?.title).toBe("Fixture title");
      expect(hit?.referrer).toBe("");
    }
  }, 30_000);

  test("R4: nothing is sent from a frame", async () => {
    await visit(`${origin}/framed`, HUMAN);
    expect(seen).toHaveLength(0);
  });

  test("R4: nothing is sent from a local host", async () => {
    await visit(`http://localhost:${server.port}/page`, HUMAN);
    expect(seen).toHaveLength(0);
    await visit(`http://127.0.0.1:${server.port}/page`, HUMAN);
    expect(seen).toHaveLength(0);
  });

  test("R4: nothing is sent while navigator.webdriver is true", async () => {
    expect(await visit(`${origin}/page`, "").then(() => seen.length)).toBe(0);
  });

  test("R5: a page that is not visible sends once it is, and not before", async () => {
    const setup = `${HUMAN}
      let shown = "hidden";
      Object.defineProperty(Document.prototype, "visibilityState", { get: () => shown });
      window.__show = () => { shown = "visible"; document.dispatchEvent(new Event("visibilitychange")); };`;
    await visit(`${origin}/page`, setup);
    expect(seen).toHaveLength(0);
    await page.evaluate("window.__show(); window.__show()");
    await pause(500);
    expect(seen).toHaveLength(1);
  });

  test("R5: a page that is never shown sends nothing", async () => {
    const setup = `${HUMAN} Object.defineProperty(Document.prototype, "visibilityState", { get: () => "hidden" });`;
    await visit(`${origin}/page`, setup);
    expect(seen).toHaveLength(0);
  });

  test("R6: with sendBeacon removed the hit lands through the image", async () => {
    await visit(
      `${origin}/img`,
      `${HUMAN} Object.defineProperty(Navigator.prototype, "sendBeacon", { value: undefined });`,
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.path.startsWith("/count.gif?")).toBe(true);
    const query = seen[0]?.path.slice("/count.gif?".length) ?? "";
    expect(parseHitBody(query)?.page).toBe(`${origin}/img`);
    expect(seen[0]?.referer).toBe(`${origin}/img`);
  });

  test("R6: when sendBeacon refuses the hit lands through the image, once", async () => {
    await visit(
      `${origin}/img2`,
      `${HUMAN} Object.defineProperty(Navigator.prototype, "sendBeacon", { value: () => false });`,
    );
    expect(seen.map((s) => s.method)).toEqual(["GET"]);
  });

  test("R6: a throwing sendBeacon does not throw out of the script", async () => {
    await visit(
      `${origin}/img3`,
      `${HUMAN} Object.defineProperty(Navigator.prototype, "sendBeacon", { value: () => { throw new Error("no"); } });`,
    );
    expect(seen.map((s) => s.method)).toEqual(["GET"]);
  });

  test("R2: the script reads and writes no cookie and no storage", async () => {
    await visit(`${origin}/cookie`, HUMAN);
    const kept = await page.evaluate<string>(
      `JSON.stringify([document.cookie, localStorage.length, sessionStorage.length])`,
    );
    expect(kept).toBe(`["",0,0]`);
    expect(readFileSync(SCRIPT, "utf8")).not.toMatch(
      /cookie|localStorage|sessionStorage|indexedDB/i,
    );
  });
});
