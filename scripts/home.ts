// Drives Home in a headless Chromium: the seeded preview, and seeded stores for first run (S1),
// a stopped and a new site (S3, S5) and no hits lately (S4); with touch at 390 px and with mouse
// at 1280 px (R42, R44, R56, R57). One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2
// without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run home [--shots <dir>]
//
// `--shots <dir>` also writes Home in each state at both widths in both themes, for comparing
// with F1, S1, S3b and S4 in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PREVIEW_SITES } from "../src/preview";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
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

type Check = ScreenCheck<Urls>;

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

/** Home in each of its states. */
export const homeScreen: Screen<Urls> = {
  name: "home",
  async start(root) {
    const states = await startStates(root);
    return { context: states.urls, stop: states.stop };
  },
  checks: CHECKS,
  shots,
};

if (import.meta.main) await runScreen(homeScreen);
