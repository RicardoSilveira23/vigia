// The real script in a real (headless) Chromium, against a test-only server that serves it and
// records what arrives. `site.example` is mapped to the loopback so that R4's local-host rule
// does not drop the hits. VIGIA_BROWSER names the browser; a few usual places are tried else.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debuggingPort, Page, pageSocket, pause } from "../../scripts/browser";
import { parseHitBody } from "./body";

const SCRIPT = join(import.meta.dir, "count.js");
const HOST = "site.example";

// A busy machine needs room. A test outlasts its slowest step, so that the step fails by name: at a
// test's own limit Bun also ends the browser, and every test after it fails.
const STEP_MS = 15_000;
setDefaultTimeout(60_000);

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

type Recorded = {
  method: string;
  path: string;
  body: string;
  origin: string | null;
  referer: string | null;
};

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
          origin: request.headers.get("origin"),
          referer: request.headers.get("referer"),
        });
        return url.pathname !== "/count"
          ? new Response(GIF, { headers: { "content-type": "image/gif" } })
          : new Response(null, { status: 204 });
      }
      if (url.pathname === "/canonical") {
        return html(fixture(`<link rel="canonical" href="http://${HOST}:${server.port}/nice">`));
      }
      if (url.pathname === "/broken-canonical") {
        return html(fixture(url.searchParams.get("link") ?? ""));
      }
      if (url.pathname === "/foreign-canonical") {
        return html(fixture(`<link rel="canonical" href="https://other.example/x">`));
      }
      if (url.pathname === "/named") {
        const markup = url.searchParams.get("markup") ?? "";
        return html(`<!doctype html><title>Fixture title</title><body>${markup}
          <script defer src="/count.js"></script>${url.searchParams.has("once") ? "" : markup}`);
      }
      if (url.pathname === "/policy") {
        const policy = url.searchParams.get("is") ?? "";
        return new Response(fixture(), {
          headers: { "content-type": "text/html", "referrer-policy": policy },
        });
      }
      if (url.pathname === "/images-only") {
        return new Response(fixture(), {
          headers: { "content-type": "text/html", "content-security-policy": "connect-src 'none'" },
        });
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
  page = await Page.open(await pageSocket(`http://127.0.0.1:${port}`), STEP_MS);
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

/** Time for a hit that should not come to show itself. */
const quiet = () => pause(200);

/** Waits until `count` hits have reached the server, then for any beyond them. */
async function arrive(count: number): Promise<void> {
  const until = Date.now() + STEP_MS;
  while (seen.length < count) {
    if (Date.now() >= until) throw new Error(`timed out: hit ${count} to reach the server`);
    await pause(10);
  }
  await quiet();
}

/**
 * Runs `setup` as a script that precedes every page of the next load, then loads `url` and waits for
 * the `count` hits the load itself sends.
 */
async function visit(url: string, setup: string, count = 1): Promise<void> {
  seen.length = 0;
  const added = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: setup,
  })) as { identifier: string };
  try {
    await page.navigate(url);
    // Nothing marks the moment a hit was not sent, so its absence gets longer to prove itself.
    await (count === 0 ? pause(700) : arrive(count));
  } finally {
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: added.identifier });
  }
}

/** The hits so far: path and campaign, title, referrer. */
const hits = () =>
  seen.map((s) => {
    const hit = parseHitBody(s.body);
    return hit === null ? null : [hit.page.replace(origin, ""), hit.title, hit.referrer];
  });

/** Code for a page that navigates in place, then sets its title. */
const go = (path: string, title = path, call = "pushState") =>
  `history.${call}(null, "", ${JSON.stringify(path)}); document.title = ${JSON.stringify(title)};`;

const HUMAN = `Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });`;

/** The page's timers on a clock that only `pass` moves, so a slow machine cannot run a second out. */
const CLOCK = `{
  let now = 0;
  let last = 0;
  const due = new Map();
  window.setTimeout = (run, ms = 0) => { due.set(++last, { run, at: now + ms }); return last; };
  window.clearTimeout = (id) => { due.delete(id); };
  window.__pass = (ms) => {
    now += ms;
    for (const [id, timer] of [...due]) if (timer.at <= now && due.delete(id)) timer.run();
  };
}`;
const pass = (ms: number) => page.evaluate(`window.__pass(${ms})`);

const FROM = "https://ref.example/from";
const REFERRED = `Object.defineProperty(Document.prototype, "referrer", { get: () => "${FROM}" });`;
const HIDDEN = `${HUMAN} ${REFERRED}
  let shown = "hidden";
  Object.defineProperty(Document.prototype, "visibilityState", { get: () => shown });
  window.__show = (state = "visible") => {
    shown = state;
    document.dispatchEvent(new Event("visibilitychange"));
  };`;

describe("beacon in a browser", () => {
  test("R464: the served script is at most 2,560 bytes", async () => {
    const served = new Uint8Array(
      await (await fetch(`http://127.0.0.1:${server.port}/count.js`)).arrayBuffer(),
    );
    expect(served.length).toBeGreaterThan(0);
    expect(served.length).toBeLessThanOrEqual(2_560);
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

  test("R1: a canonical link with no usable address leaves the location to count", async () => {
    for (const link of [`<link rel="canonical">`, `<link rel="canonical" href="https://">`]) {
      await visit(`${origin}/broken-canonical?link=${encodeURIComponent(link)}`, HUMAN);
      expect(hits()).toEqual([["/broken-canonical", "Fixture title", ""]]);
    }
  });

  test("R460, R461: a new path sends one hit, a second later, with its own path and title", async () => {
    await visit(`${origin}/canonical?a=1&ref=News`, `${HUMAN} ${REFERRED} ${CLOCK}`);
    await page.evaluate(`history.pushState(null, "", "/two?b=2&ref=Other#top")`);
    await pass(999);
    await quiet();
    expect(hits()).toHaveLength(1);
    await page.evaluate(`document.title = "Two"`);
    await pass(1);
    await arrive(2);
    await page.evaluate(go("/three", "Three", "replaceState"));
    await pass(1_000);
    await arrive(3);
    expect(hits()).toEqual([
      ["/nice?ref=news", "Fixture title", FROM],
      ["/two?ref=other", "Two", `${origin}/canonical`],
      ["/three", "Three", `${origin}/two`],
    ]);
  });

  // On the browser's own timers, as is "a hit that fails in the timer": the rest use CLOCK.
  test("R460: Back and Forward send one hit each", async () => {
    await visit(`${origin}/one`, HUMAN);
    await page.evaluate(go("/two"));
    await arrive(2);
    await page.evaluate("history.back()");
    await arrive(3);
    await page.evaluate("history.forward()");
    await arrive(4);
    expect(hits().map((hit) => [hit?.[0], hit?.[2]])).toEqual([
      ["/one", ""],
      ["/two", `${origin}/one`],
      ["/one", `${origin}/two`],
      ["/two", `${origin}/one`],
    ]);
  });

  test("R461: a page hidden within the second is sent then, once", async () => {
    await visit(`${origin}/one`, `${HIDDEN} ${CLOCK}`, 0);
    await page.evaluate("window.__show()");
    await arrive(1);
    await page.evaluate(`${go("/two")} window.__show("hidden")`);
    await arrive(2);
    expect(hits().slice(1)).toEqual([["/two", "/two", `${origin}/one`]]);
    await page.evaluate("window.__show()");
    await pass(1_000);
    await quiet();
    expect(seen).toHaveLength(2);
  });

  test("R461a: a path left within the second is sent at once with the title it has", async () => {
    await visit(`${origin}/one`, `${HUMAN} ${CLOCK}`);
    await page.evaluate(`${go("/two", "Two")} ${go("/three", "Three")}`);
    await arrive(2);
    expect(hits().slice(1)).toEqual([["/two", "Two", `${origin}/one`]]);
    await pass(1_000);
    await arrive(3);
    expect(hits().slice(2)).toEqual([["/three", "Three", `${origin}/two`]]);
  });

  test("R461a: a tab changed before it is seen sends only the page open then", async () => {
    await visit(`${origin}/canonical?ref=News`, `${HIDDEN} ${CLOCK}`, 0);
    await page.evaluate(`${go("/two?ref=skipped")} ${go("/three")}`);
    await pass(1_000);
    await quiet();
    expect(seen).toHaveLength(0);
    await page.evaluate("window.__show()");
    await arrive(1);
    await pass(1_000);
    await quiet();
    expect(hits()).toEqual([["/three?ref=news", "/three", FROM]]);
    // What follows carries no campaign of the first address.
    await page.evaluate(go("/four"));
    await pass(1_000);
    await arrive(2);
    expect(hits().slice(1)).toEqual([["/four", "/four", `${origin}/three`]]);
  });

  test("R461a: in a tab not yet seen the address's own campaign wins, and a lost one is kept", async () => {
    for (const [change, expected] of [
      ["/two?ref=Own", "/two?ref=own"],
      ["/canonical?ref=Own", "/nice?ref=own"],
      ["/canonical", "/nice?ref=news"],
    ] as const) {
      await visit(`${origin}/canonical?ref=News`, HIDDEN, 0);
      await page.evaluate(`${go(change, "T", "replaceState")} window.__show()`);
      await arrive(1);
      expect(hits()).toEqual([[expected, "T", FROM]]);
    }
  });

  test("R460: a page that wrapped its history calls before the script ran is counted", async () => {
    for (const target of ["history", "History.prototype"]) {
      const patch = `for (const name of ["pushState", "replaceState"]) {
        const native = history[name];
        ${target}[name] = function (...args) { window.__calls = (window.__calls ?? 0) + 1; return native.apply(history, args); };
      }`;
      await visit(`${origin}/one`, `${HUMAN} ${CLOCK} ${patch}`);
      await page.evaluate(`${go("/two")} ${go("/three", "T", "replaceState")}`);
      await arrive(2);
      await pass(1_000);
      await arrive(3);
      expect(hits().map((hit) => hit?.[0])).toEqual(["/one", "/two", "/three"]);
      expect(await page.evaluate<number>("window.__calls")).toBe(2);
    }
  });

  test("R460: a page that runs the script again on each new path sends one hit for each", async () => {
    await visit(`${origin}/one`, `${HUMAN} ${CLOCK}`);
    for (const [before, path] of ["/two", "/three", "/four"].entries()) {
      await page.evaluate(
        `${go(path)} new Promise((onload, onerror) => {
          document.body.append(Object.assign(document.createElement("script"), { src: "/count.js", onload, onerror }));
        }).then(() => {})`,
      );
      // The change sent the path before it; its own is still to come.
      await arrive(before + 1);
    }
    await pass(1_000);
    await arrive(4);
    expect(hits().map((hit) => hit?.[0])).toEqual(["/one", "/two", "/three", "/four"]);
  });

  test("R461: the second runs from the last change of path, whatever the query does", async () => {
    await visit(`${origin}/one`, `${HUMAN} ${CLOCK}`);
    await page.evaluate(go("/two", "Two"));
    await pass(600);
    await page.evaluate(`${go("/three", "Old")} ${go("/three?tab=1", "Old", "replaceState")}`);
    await arrive(2);
    await pass(600);
    await quiet();
    expect(hits().map((hit) => hit?.[1])).toEqual(["Fixture title", "Two"]);
    await page.evaluate(`document.title = "Three"`);
    await pass(400);
    await arrive(3);
    expect(hits().map((hit) => hit?.[1])).toEqual(["Fixture title", "Two", "Three"]);
  });

  test("R462: a change of query, fragment or state alone sends nothing", async () => {
    await visit(`${origin}/one`, `${HUMAN} ${CLOCK}`);
    await page.evaluate(
      `${go("/one?ref=x")} ${go("/one?b=2#c", "t", "replaceState")} location.hash = "d"; history.pushState(1, "");`,
    );
    await page.evaluate(`new Promise((done) => {
      addEventListener("popstate", () => done(), { once: true });
      history.back();
    })`);
    await pass(1_000);
    await quiet();
    expect(seen).toHaveLength(1);
  });

  test("R463: the page's history calls do, return and throw what they did", async () => {
    // What a page can observe of the calls, read before the script runs and again after it.
    const probe = `(() => {
      const out = [];
      const attempt = (run) => {
        const entries = history.length;
        try { out.push(String(run())); } catch (e) { out.push(e.name + (e instanceof DOMException)); }
        out.push(JSON.stringify(history.state), history.length - entries, location.pathname + location.search);
      };
      for (const name of ["pushState", "replaceState"]) {
        const f = history[name];
        const at = Object.getOwnPropertyDescriptor(History.prototype, name);
        out.push(typeof f, f.name, f.length, at.writable, at.enumerable, at.configurable);
        out.push(Object.hasOwn(history, name), "prototype" in f);
        attempt(() => history.replaceState({ n: 1 }, "", "/start"));
        attempt(() => history[name]({ n: 2 }, "", "/start?x"));
        attempt(() => history[name]());
        attempt(() => history[name](() => {}, ""));
        attempt(() => history[name](null, "", "https://other.example/"));
        attempt(() => f.call({}, null, ""));
        attempt(() => new f(null, ""));
      }
      return JSON.stringify(out);
    })()`;
    await visit(
      `${origin}/start`,
      `${HUMAN} window.__native = history.pushState; window.__before = ${probe};`,
    );
    const [before, after, replaced] = await page.evaluate<[string, string, boolean]>(
      `[window.__before, ${probe}, history.pushState !== window.__native]`,
    );
    expect(replaced).toBe(true);
    expect(before).toContain("SecurityErrortrue");
    expect(after).toBe(before);
  });

  test("R463: a hit that fails in the timer raises no error in the page", async () => {
    await visit(`${origin}/one`, HUMAN);
    await page.evaluate(`
      window.__errors = 0;
      addEventListener("error", () => { window.__errors += 1; });
      Object.defineProperty(Document.prototype, "title", { get: () => { window.__read = true; throw new Error("no"); } });
      history.pushState(1, "", "/two");`);
    await page.waitFor("window.__read", "the timer to read the title");
    expect(await page.evaluate("[window.__read, window.__errors]")).toEqual([true, 0]);
  });

  test("R463: a hit that fails does not reach the page's call", async () => {
    await visit(`${origin}/one`, HUMAN);
    const result = await page.evaluate<string>(`(() => {
      Object.defineProperty(Document.prototype, "title", { get: () => { throw new Error("no"); } });
      history.pushState(1, "", "/two");
      return String(history.pushState(2, "", "/three")) + history.state + location.pathname;
    })()`);
    expect(result).toBe("undefined2/three");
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
      // Named like the mark the script leaves on the document. Once: two of a name are a collection.
      `<img name="${origin}/count">`,
      `<form name="${origin}/count"><input name="valueOf"><input name="toString"></form>`,
    ]) {
      const once = markup.includes(`"${origin}/count"`) ? "&once" : "";
      await visit(`${origin}/named?markup=${encodeURIComponent(markup)}${once}`, HUMAN);
      expect(seen.map((s) => s.path)).toEqual(["/count"]);
      const hit = parseHitBody(seen[0]?.body ?? "");
      expect(hit?.title).toBe("Fixture title");
      expect(hit?.referrer).toBe("");
    }
  });

  test("R4: nothing is sent from a frame", async () => {
    await visit(`${origin}/framed`, HUMAN, 0);
    expect(seen).toHaveLength(0);
  });

  test("R4: nothing is sent from a local host", async () => {
    await visit(`http://localhost:${server.port}/page`, HUMAN, 0);
    expect(seen).toHaveLength(0);
    await visit(`http://127.0.0.1:${server.port}/page`, HUMAN, 0);
    expect(seen).toHaveLength(0);
  });

  test("R4: nothing is sent while navigator.webdriver is true", async () => {
    expect(await visit(`${origin}/page`, "", 0).then(() => seen.length)).toBe(0);
  });

  test("R5: a page that is not visible sends once it is, and not before", async () => {
    const setup = `${HUMAN}
      let shown = "hidden";
      Object.defineProperty(Document.prototype, "visibilityState", { get: () => shown });
      window.__show = () => { shown = "visible"; document.dispatchEvent(new Event("visibilitychange")); };`;
    await visit(`${origin}/page`, setup, 0);
    expect(seen).toHaveLength(0);
    await page.evaluate("window.__show(); window.__show()");
    await arrive(1);
    expect(seen).toHaveLength(1);
  });

  test("R5: a page that is never shown sends nothing", async () => {
    const setup = `${HUMAN} Object.defineProperty(Document.prototype, "visibilityState", { get: () => "hidden" });`;
    await visit(`${origin}/page`, setup, 0);
    expect(seen).toHaveLength(0);
  });

  // Chromium sends the origin under every policy, Safari and Firefox do not: the referrer, which is
  // the origin alone, shows that the hit has a policy of its own.
  for (const policy of ["no-referrer", "same-origin", "unsafe-url"]) {
    test(`R11: a page with the referrer policy ${policy} still says its origin, and no more`, async () => {
      await visit(`${origin}/policy?is=${policy}`, HUMAN);
      expect(seen.map((s) => [s.method, s.origin, s.referer])).toEqual([
        ["POST", origin, `${origin}/`],
      ]);
    });

    test(`R11: so does the image on a page with ${policy}`, async () => {
      await visit(`${origin}/policy?is=${policy}`, `${HUMAN} window.fetch = undefined;`);
      expect(seen.map((s) => [s.method, s.referer])).toEqual([["GET", `${origin}/`]]);
    });
  }

  test("R6: with fetch removed the hit lands through the image", async () => {
    await visit(`${origin}/img`, `${HUMAN} window.fetch = undefined;`);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.path.startsWith("/count.gif?")).toBe(true);
    const query = seen[0]?.path.slice("/count.gif?".length) ?? "";
    expect(parseHitBody(query)?.page).toBe(`${origin}/img`);
    expect(seen[0]?.referer).toBe(`${origin}/`);
  });

  test("R6: a throwing fetch does not throw out of the script; the image is sent, once", async () => {
    await visit(`${origin}/img3`, `${HUMAN} window.fetch = () => { throw new Error("no"); };`);
    expect(seen.map((s) => s.method)).toEqual(["GET"]);
  });

  test("R6: a hit that fails on its way lands through the image, once, and is no error of the page", async () => {
    const setup = `${HUMAN} window.lost = 0; addEventListener("unhandledrejection", () => window.lost++);`;
    const failing = "window.fetch = () => Promise.reject(new TypeError('no'));";
    await visit(`${origin}/lost`, `${setup} ${failing}`);
    expect(seen.map((s) => s.method)).toEqual(["GET"]);
    expect(await page.evaluate<number>("window.lost")).toBe(0);
    await visit(`${origin}/lost`, `${setup} ${failing} window.Image = undefined;`, 0);
    expect(await page.evaluate<number>("window.lost")).toBe(0);
  });

  test("R6: on a page that allows images alone the hit lands through the image", async () => {
    await visit(`${origin}/images-only`, HUMAN);
    expect(seen.map((s) => [s.method, s.referer])).toEqual([["GET", `${origin}/`]]);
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
