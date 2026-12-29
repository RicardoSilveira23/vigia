// Drives the day chart in a headless Chromium on a fixture page: with touch at 390 px and with
// mouse and keys at 1280 px (R40, R41, R58, R59, I8). One PASS or FAIL line per behaviour;
// exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run chart [--shots <dir>]
//
// `--shots <dir>` also writes the chart at both widths in both themes, for comparing with the
// graph of V3 and V4 in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addDays,
  drawnRange,
  isRangeLength,
  type RangeLength,
  rangeAt,
} from "../src/reporting/dates";
import { series } from "../src/reporting/queries/series";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { loadAssets } from "../src/reporting/ui/assets";
import { chart } from "../src/reporting/ui/chart";
import { html } from "../src/reporting/ui/html";
import { type RangeLink, renderShell } from "../src/reporting/ui/shell";
import type { DayFigures } from "../src/store";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
const TODAY = "2026-12-18";
const LENGTHS: readonly RangeLength[] = ["7d", "30d", "12m"];

/** Two years of day totals, one day standing out; `fresh` counts only the last three days, so 7 are drawn. */
function figures(): DayFigures[] {
  const out: DayFigures[] = [];
  let i = 0;
  for (let day = "2025-01-01"; day <= TODAY; day = addDays(day, 1), i += 1) {
    const visits = day === "2026-12-08" ? 1711 : 900 + ((i * 37) % 300) + (i % 7) * 40;
    out.push({ day, visits, pageViews: visits * 2 });
  }
  return out;
}

const DAYS = figures();
const href = (link: RangeLink) => `/?r=${link.length}${link.back > 0 ? `&back=${link.back}` : ""}`;

function fixture(params: URLSearchParams): string {
  const r = params.get("r") ?? "30d";
  const length: RangeLength = isRangeLength(r) ? r : "30d";
  const back = Number(params.get("back") ?? "0") || 0;
  const firstCounted = params.has("fresh") ? addDays(TODAY, -2) : "2025-01-01";
  const range = drawnRange(rangeAt(length, TODAY, back), firstCounted);
  const s = series(range, DAYS, firstCounted, null);
  const links = { overview: "/", sources: "/", pages: "/", settings: "/" };
  return renderShell({
    screen: "home",
    title: "Chart",
    nav: { place: "overview", links, host: null, sites: 6, side: null },
    preview: true,
    panel: {
      heading: { title: "Chart" },
      range: { range, today: TODAY, since: firstCounted, href },
      hero: { label: "Visits", visits: s.visits, words: html`Said of the change` },
      graph: chart({ id: "visits", range, today: TODAY, series: s }),
    },
  });
}

function serve() {
  const assets = loadAssets();
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const asset = assets.get(url.pathname);
      if (asset !== undefined) {
        return new Response(asset.body, {
          headers: { ...SECURITY_HEADERS, "content-type": asset.type },
        });
      }
      if (url.pathname !== "/") return new Response("Not found", { status: 404 });
      return new Response(fixture(url.searchParams), {
        headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8" },
      });
    },
  });
}

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

async function scheme(page: Page, value: "light" | "dark"): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}

const readout = (page: Page) =>
  page.evaluate<string>(`document.querySelector(".readout").textContent`);
const reading = (page: Page, i: number) =>
  page.evaluate<string>(`(() => { const g = document.querySelectorAll(".chart g.b")[${i}];
    return g.dataset.b + g.dataset.t; })()`);

/** The middle of bar `i` on screen. */
async function barPoint(page: Page, i: number): Promise<{ x: number; y: number }> {
  const box = await page.box(".chart");
  const n = await page.evaluate<number>(`document.querySelectorAll(".chart g.b").length`);
  return { x: box.x + ((i + 0.5) / n) * box.width, y: Math.floor(box.y + box.height) - 8 };
}

/** Where every length sits. */
const tabSpots = (page: Page) =>
  page.evaluate<string>(`JSON.stringify([...document.querySelectorAll(".lengths a")]
    .map((a) => { const r = a.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))`);

/** Bars reaching above the chart box or past its sides; the busiest bar must fill it. */
async function heights(page: Page): Promise<string | null> {
  return page.evaluate<string | null>(`(() => {
    const box = document.querySelector(".chart").getBoundingClientRect();
    const svg = document.querySelector(".chart svg").getBoundingClientRect();
    if (svg.top < box.top - 0.5 || svg.bottom > box.bottom + 0.5) return "the drawing leaves the box";
    const rects = [...document.querySelectorAll(".chart g.b rect")].map((r) => r.getBoundingClientRect());
    const out = rects.filter((r) => r.top < box.top - 0.5 || r.left < box.left - 0.5 || r.right > box.right + 0.5);
    if (out.length > 0) return out.length + " bars leave the box";
    const lit = document.querySelector(".chart g.lit rect");
    if (lit && Math.abs(lit.getBoundingClientRect().top - box.top) > 0.5) return "the busiest bar does not reach the top";
    return null;
  })()`);
}

type Check = ScreenCheck<string>;

const CHECKS: Check[] = [
  {
    what: "390 touch: tapping a bar names it under the chart; tapping another names that one",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      const before = await readout(page);
      if (!before.startsWith("Busiest day 8 Dec · 1,711 visits"))
        return `default reads "${before}"`;
      for (const i of [3, 29]) {
        const p = await barPoint(page, i);
        await page.tap(p.x, p.y);
        const seen = await readout(page);
        const want = await reading(page, i);
        if (seen !== want) return `bar ${i} reads "${seen}", want "${want}"`;
      }
      if (!(await readout(page)).endsWith(" so far")) return "today's bar does not say so far";
      return null;
    },
  },
  {
    what: "both widths: days before counting began take no tap, hover or keys; a range with none counted takes no focus",
    run: async (page, url) => {
      const lit = `document.querySelectorAll(".chart .sel").length`;
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${url}/?fresh=1`);
        const before = await readout(page);
        const reach = (p: { x: number; y: number }) =>
          wide ? page.hover(p.x, p.y) : page.tap(p.x, p.y);
        await reach(await barPoint(page, 2));
        if ((await readout(page)) !== before || (await page.evaluate<number>(lit)) !== 0)
          return `${wide ? "hover" : "tap"}: a day not counted reads "${await readout(page)}"`;
        await reach(await barPoint(page, 5));
        if ((await readout(page)) !== (await reading(page, 5))) return "a counted day is not read";
        await reach(await barPoint(page, 2));
        if ((await readout(page)) !== before) return "moving to a day not counted kept the reading";
      }
      await page.evaluate(`document.querySelector(".chart").focus()`);
      for (const [key, code] of [
        ["Home", 36],
        ["ArrowLeft", 37],
      ] as const) {
        await page.press(key, code);
        if ((await readout(page)) !== (await reading(page, 4)))
          return `${key} reads "${await readout(page)}", not the first counted day`;
      }
      await page.navigate(`${url}/?fresh=1&back=1`);
      const stop = await page.evaluate<boolean>(
        `document.querySelector(".chart").tabIndex >= 0 || document.querySelector("[data-chart]") !== null`,
      );
      await size(page, false);
      return stop ? "a range with no counted day can be read" : null;
    },
  },
  {
    what: "390 and 1280: the lengths do not move when Today shows",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const length of LENGTHS) {
          await page.navigate(`${url}/?r=${length}`);
          const today = await tabSpots(page);
          await page.navigate(`${url}/?r=${length}&back=2`);
          const shown = await page.evaluate<boolean>(`!!document.querySelector(".today")`);
          if (!shown) return `${length}: no Today when stepped back`;
          const back = await tabSpots(page);
          if (today !== back) return `${wide ? 1280 : 390} ${length}: ${today} became ${back}`;
        }
      }
      return null;
    },
  },
  {
    what: "390 and 1280: bar heights stay within the chart box at every range",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const length of LENGTHS) {
          for (const q of ["", "&back=1", "&fresh=1"]) {
            await page.navigate(`${url}/?r=${length}${q}`);
            const fault = await heights(page);
            if (fault !== null) return `${wide ? 1280 : 390} ${length}${q}: ${fault}`;
          }
        }
      }
      return null;
    },
  },
  {
    what: "390 and 1280: steps, lengths and Today take at least 44 px; later is off at today",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${url}/?back=1`);
        const small = await page.evaluate<
          string[]
        >(`[...document.querySelectorAll(".step, .today, .lengths a")].filter((el) => {
            const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
            return ![[0, -21], [0, 21], [-21, 0], [21, 0]]
              .every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
          }).map((el) => el.getAttribute("aria-label") || el.textContent)`);
        if (small.length > 0) return `under 44 px: ${small.join(", ")}`;
        await page.navigate(`${url}/`);
        const off = await page.evaluate<boolean>(
          `document.querySelector('.step:last-child').disabled`,
        );
        if (!off) return "later is enabled at today";
      }
      return null;
    },
  },
  {
    what: "1280 keys: the chart takes focus and arrow keys walk the bars; Escape and leaving restore it",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}/`);
      const before = await readout(page);
      await page.evaluate(`document.querySelector(".chart").focus()`);
      const steps: [string, number, number][] = [
        ["ArrowLeft", 37, 29],
        ["ArrowLeft", 37, 28],
        ["ArrowRight", 39, 29],
        ["Home", 36, 0],
        ["ArrowRight", 39, 1],
        ["End", 35, 29],
      ];
      for (const [key, code, want] of steps) {
        await page.press(key, code);
        const seen = await readout(page);
        const bar = await reading(page, want);
        if (seen !== bar) return `${key} reads "${seen}", want bar ${want} "${bar}"`;
      }
      await page.press("Escape", 27);
      if ((await readout(page)) !== before) return "Escape did not restore the busiest day";
      await page.press("ArrowRight", 39);
      await page.evaluate(`document.activeElement.blur()`);
      if ((await readout(page)) !== before) return "leaving did not restore the busiest day";
      const reach =
        await page.evaluate<boolean>(`(() => { const c = document.querySelector(".chart");
        return c.tabIndex === 0 && c.getAttribute("aria-describedby") === "visits-read"; })()`);
      return reach ? null : "the chart cannot be reached with the keyboard";
    },
  },
  {
    what: "1280 mouse: hovering a bar names it; moving off restores the busiest day",
    run: async (page, url) => {
      await page.navigate(`${url}/?r=12m`);
      const before = await readout(page);
      if (!before.startsWith("Busiest month ")) return `default reads "${before}"`;
      const p = await barPoint(page, 4);
      await page.hover(p.x, p.y);
      const seen = await readout(page);
      if (seen !== (await reading(page, 4))) return `hover reads "${seen}"`;
      await page.evaluate(`(() => { window.written = 0;
        new MutationObserver(() => { window.written += 1; }).observe(
          document.querySelector(".readout"), { childList: true, subtree: true }); })()`);
      for (const dx of [1, 2, 3]) await page.hover(p.x + dx, p.y);
      if ((await page.evaluate<number>("window.written")) !== 0)
        return "moving within one bar wrote the readout again";
      await page.hover(p.x, p.y - 400);
      return (await readout(page)) === before ? null : "moving off did not restore it";
    },
  },
  {
    what: "no blocked script or style on the chart page",
    run: async (page, url) => {
      for (const q of ["/", "/?r=12m&back=1", "/?fresh=1"]) {
        await page.navigate(`${url}${q}`);
        const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
        if (blocked !== 0) return `${q}: ${blocked} content security policy reports`;
      }
      return null;
    },
  },
];

async function shots(page: Page, url: string, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const theme of ["light", "dark"] as const) {
      await scheme(page, theme);
      for (const [name, q] of [
        ["30d", "/"],
        ["12m-back", "/?r=12m&back=1"],
        ["fresh", "/?fresh=1"],
      ] as const) {
        await page.navigate(`${url}${q}`);
        await page.evaluate("document.fonts.ready.then(() => true)");
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `chart-${name}-${wide ? 1280 : 390}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
}

/** The day chart on a fixture page of its own. */
export const chartScreen: Screen<string> = {
  name: "chart",
  async start() {
    const server = serve();
    return { context: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
  },
  checks: CHECKS,
  shots,
};

if (import.meta.main) await runScreen(chartScreen);
