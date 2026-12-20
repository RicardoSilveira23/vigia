// Drives Home in a headless Chromium: the seeded preview, and seeded stores for first run (S1),
// a stopped and a new site (S3, S5) and no hits lately (S4); with touch at 390 px and with mouse
// at 1280 px (R42, R44, R56, R57). One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2
// without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run home [--shots <dir>]
//
// `--shots <dir>` also writes Home in each state at both widths in both themes, for comparing
// with F1, S1, S3b and S4 in tests/visual/frames/.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "bun";
import { createLogger } from "../src/errors/logger";
import { createHealth } from "../src/health/health";
import {
  PREVIEW_NOW,
  PREVIEW_SITES,
  PREVIEW_YEARS,
  type Preview,
  startPreview,
} from "../src/preview";
import { seedStore } from "../src/reporting/seed";
import { startDashboard } from "../src/reporting/server";
import { type CountedHit, openStore, type Store } from "../src/store";
import { launch, type Page } from "./browser";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Scheme = "light" | "dark";

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

async function scheme(page: Page, value: Scheme): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}

function hit(siteId: number, at: number): CountedHit {
  return {
    siteId,
    at,
    page: "/",
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  };
}

/** A dashboard on an in-memory store, its time fixed at the preview's. */
function serve(store: Store): Server<undefined> {
  const log = createLogger({ write: () => {}, now: () => new Date(PREVIEW_NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => null, dropsToday: () => ({}) },
    log,
  );
  return startDashboard(
    {
      store,
      timeZone: "UTC",
      now: () => PREVIEW_NOW,
      health,
      log,
      ingestOrigin: "https://count.example.com",
    },
    { hostname: "127.0.0.1", port: 0 },
  );
}

const seeded = (now: number) => {
  const store = openStore(":memory:");
  seedStore(store, { years: PREVIEW_YEARS, sites: PREVIEW_SITES, seed: 2026, now });
  return store;
};

/** The preview's sites, a site stopped since 23 Aug and one never hit (S3, S5). */
function stoppedStore(): Store {
  const store = seeded(PREVIEW_NOW);
  const old = store.addSite("old-blog.example.com", PREVIEW_NOW - 400 * DAY);
  store.applyBatch({ hits: [hit(old.id, Date.UTC(2026, 7, 23, 9, 40))] });
  store.addSite("new-site.example.com", PREVIEW_NOW - 2 * DAY);
  return store;
}

interface Urls {
  readonly normal: string;
  readonly empty: string;
  readonly stopped: string;
  readonly quiet: string;
}

type Check = { what: string; run: (page: Page, urls: Urls) => Promise<string | null> };

/** The computed type of every card's name, figure and change, one string per part. */
const typeOfParts = (page: Page) =>
  page.evaluate<Record<string, string[]>>(`(() => {
    const type = (el) => { const s = getComputedStyle(el);
      return [s.fontFamily, s.fontSize, s.fontWeight, s.letterSpacing, s.lineHeight].join(" "); };
    const cards = [...document.querySelectorAll(".cards .row:not(.wait)")];
    const out = {};
    for (const [part, sel] of [["name", ".nm strong"], ["figure", ".v"], ["change", ".c"]]) {
      out[part] = [...new Set(cards.map((c) => type(c.querySelector(sel))))];
    }
    return out;
  })()`);

async function opensItsSite(page: Page, url: string, touch: boolean): Promise<string | null> {
  await page.navigate(`${url}/`);
  const target = await page.evaluate<string>(
    `document.querySelector(".cards .row:nth-child(2)").getAttribute("href")`,
  );
  const box = await page.box(".cards .row:nth-child(2)");
  const loaded = page.waitFor(`location.pathname === ${JSON.stringify(target)}`, "the site");
  if (touch) await page.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.click(box.x + box.width / 2, box.y + box.height / 2);
  await loaded;
  return null;
}

const CHECKS: Check[] = [
  {
    what: "390 touch: Home shows the total, its change and a card per site; no card plots",
    run: async (page, urls) => {
      await size(page, false);
      await scheme(page, "light");
      await page.navigate(`${urls.normal}/`);
      const seen = await page.evaluate<{ big: string; chg: string; cards: number; plots: number }>(
        `({ big: document.querySelector(".total .big").textContent,
            chg: document.querySelector(".chg")?.textContent ?? "",
            cards: document.querySelectorAll(".cards .row").length,
            plots: [...document.querySelectorAll(".row .plot")].filter((p) => p.getClientRects().length > 0).length })`,
      );
      if (!/^\d[\d,]*$/.test(seen.big)) return `the total reads "${seen.big}"`;
      if (!/^[+\u2212]?\d+% · /.test(seen.chg)) return `the change line reads "${seen.chg}"`;
      if (seen.cards !== PREVIEW_SITES) return `${seen.cards} cards for ${PREVIEW_SITES} sites`;
      if (seen.plots !== 0) return `${seen.plots} card plots show on the phone`;
      return null;
    },
  },
  {
    what: "390 touch: a tapped card opens its site",
    run: (page, urls) => opensItsSite(page, urls.normal, true),
  },
  {
    what: "390 touch: every card is at least 44 px tall and the page does not scroll sideways",
    run: async (page, urls) => {
      await page.navigate(`${urls.stopped}/`);
      const seen = await page.evaluate<{ low: number; wide: boolean }>(`({
        low: [...document.querySelectorAll(".cards .row")].filter((c) => c.getBoundingClientRect().height < 44).length,
        wide: document.documentElement.scrollWidth > innerWidth })`);
      if (seen.low > 0) return `${seen.low} cards under 44 px`;
      return seen.wide ? "the page scrolls sideways" : null;
    },
  },
  {
    what: "both widths: every card's name, figure and change share one computed type",
    run: async (page, urls) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${urls.stopped}/`);
        const parts = await typeOfParts(page);
        for (const [part, types] of Object.entries(parts)) {
          if (types.length !== 1) return `${wide ? 1280 : 390}: ${part} in ${types.join(" | ")}`;
        }
      }
      return null;
    },
  },
  {
    what: "1280 mouse: every counted card carries its plot; a clicked card opens its site",
    run: async (page, urls) => {
      await size(page, true);
      await page.navigate(`${urls.normal}/`);
      const missing = await page.evaluate<number>(
        `[...document.querySelectorAll(".cards .row")].filter((c) => {
          const r = c.querySelector(".plot svg")?.getBoundingClientRect();
          return !r || r.width < 200 || r.height < 20 || c.querySelectorAll(".plot rect").length === 0; }).length`,
      );
      if (missing > 0) return `${missing} cards without a plot`;
      return opensItsSite(page, urls.normal, false);
    },
  },
  {
    what: "both widths: S1 says what to do and its Add site leads there; no last hit",
    run: async (page, urls) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${urls.empty}/`);
        const seen = await page.evaluate<{ lead: string; live: boolean; h: number }>(`({
          lead: document.querySelector(".first .lead")?.textContent ?? "",
          live: document.querySelector(".live") !== null,
          h: document.querySelector(".first .btn").getBoundingClientRect().height })`);
        if (!seen.lead.startsWith("Nothing counted yet.")) return `the lead reads "${seen.lead}"`;
        if (seen.live) return "a last-hit slot shows on first run";
        if (seen.h < 44) return `Add site is ${seen.h} px tall`;
      }
      const box = await page.box(".first .btn");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitFor(`location.pathname === "/add"`, "Add site");
      return null;
    },
  },
  {
    what: "both themes: S3 names the stopped site in the warning colour; S5 waits, last",
    run: async (page, urls) => {
      for (const theme of ["light", "dark"] as const) {
        await scheme(page, theme);
        await page.navigate(`${urls.stopped}/`);
        const seen = await page.evaluate<{
          note: string;
          warn: string;
          ink: string;
          last: string;
        }>(`(() => {
          const rows = [...document.querySelectorAll(".cards .row")];
          const stop = rows.find((r) => r.querySelector("small.warn"));
          const warn = document.createElement("i"); warn.style.color = "var(--warn)";
          document.body.append(warn); const want = getComputedStyle(warn).color; warn.remove();
          return { note: stop?.querySelector("small").textContent ?? "",
            warn: stop ? getComputedStyle(stop.querySelector("small")).color : "",
            ink: want, last: rows.at(-1).textContent };
        })()`);
        if (seen.note !== "No hits since 23 Aug") return `${theme}: stopped note "${seen.note}"`;
        if (seen.warn !== seen.ink)
          return `${theme}: stopped note is ${seen.warn}, not ${seen.ink}`;
        if (!seen.last.includes("Waiting for its first hit")) return `last card: ${seen.last}`;
      }
      return null;
    },
  },
  {
    what: "S4: the header warns when no site has had a hit for 6 hours",
    run: async (page, urls) => {
      await page.navigate(`${urls.quiet}/`);
      const text = await page.evaluate<string>(
        `document.querySelector(".live.warn")?.textContent ?? ""`,
      );
      return /^No hits since \S/.test(text) ? null : `the header reads "${text}"`;
    },
  },
  {
    what: "no blocked script or style and no foreign request in any Home state",
    run: async (page, urls) => {
      for (const url of Object.values(urls)) {
        await page.navigate(`${url}/`);
        const seen = await page.evaluate<{ blocked: number; foreign: number }>(`({
          blocked: window.__vigiaBlocked ?? -1,
          foreign: performance.getEntriesByType("resource").filter((e) => !e.name.startsWith(location.origin)).length })`);
        if (seen.blocked !== 0) return `${url}: ${seen.blocked} content security policy reports`;
        if (seen.foreign > 0) return `${url}: ${seen.foreign} foreign requests`;
      }
      return null;
    },
  },
];

async function shots(page: Page, urls: Urls, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const theme of ["light", "dark"] as const) {
      await scheme(page, theme);
      for (const [name, url] of Object.entries(urls)) {
        await page.navigate(`${url}/`);
        await page.evaluate("document.fonts.ready.then(() => true)");
        if (name === "stopped") await page.evaluate("scrollTo(0, document.body.scrollHeight)");
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `home-${name}-${wide ? 1280 : 390}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
}

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("home: set VIGIA_BROWSER to the path of a Chromium browser");
  process.exit(2);
}
const shotsAt = process.argv.indexOf("--shots");
const shotDir = shotsAt > 0 ? process.argv[shotsAt + 1] : undefined;

const profile = mkdtempSync(join(tmpdir(), "vigia-home-"));
let preview: Preview | undefined;
const servers: Server<undefined>[] = [];
const stores: Store[] = [];
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
try {
  mkdirSync(join(profile, "browser"));
  preview = await startPreview({ port: 0, root: profile, quiet: true });
  const at = (store: Store) => {
    stores.push(store);
    const server = serve(store);
    servers.push(server);
    return `http://127.0.0.1:${server.port}`;
  };
  const urls: Urls = {
    normal: preview.url,
    empty: at(openStore(":memory:")),
    stopped: at(stoppedStore()),
    quiet: at(seeded(PREVIEW_NOW - 7 * HOUR)),
  };
  const driver = await launch(browser, join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  stopBrowser = driver.stop;
  await driver.page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__vigiaBlocked = 0;
      document.addEventListener("securitypolicyviolation", () => { window.__vigiaBlocked += 1; });`,
  });
  for (const check of CHECKS) {
    let seen: string | null;
    try {
      seen = await check.run(driver.page, urls);
    } catch (error) {
      seen = error instanceof Error ? error.message : "failed";
    }
    if (seen !== null) failed = true;
    console.log(seen === null ? `PASS ${check.what}` : `FAIL ${check.what}: ${seen}`);
  }
  if (shotDir !== undefined) await shots(driver.page, urls, shotDir);
} catch (error) {
  failed = true;
  console.error(`home: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await stopBrowser?.();
  for (const server of servers) await server.stop(true);
  for (const store of stores) store.close();
  await preview?.stop();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(failed ? 1 : 0);
