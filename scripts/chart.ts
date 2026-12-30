// Drives the graph in a headless Chromium on a fixture page: with touch at 390 px and with mouse and
// keys at 1440 px, at 7, 30 and 12 columns, with few and many visits and with days that were not
// counted (R40, R40a, R525 to R528, R530, R573, I5). One PASS or FAIL line per behaviour; exits 1 on
// a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run chart [--shots <dir>]
//
// `--shots <dir>` also writes the graph at both widths in both themes, for comparing with V3, V4, V7,
// V8 and V12 in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addDays,
  type Bucket,
  isRangeLength,
  type Range,
  type RangeLength,
  rangeAt,
  rangeBefore,
} from "../src/reporting/dates";
import { bars, type Compared, series } from "../src/reporting/queries/series";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { assetHref, loadAssets } from "../src/reporting/ui/assets";
import { graph } from "../src/reporting/ui/chart";
import { comparedLine } from "../src/reporting/ui/components";
import { type Html, html } from "../src/reporting/ui/html";
import { type RangeLink, renderShell } from "../src/reporting/ui/shell";
import type { DayFigures, Mark } from "../src/store";
import type { Page } from "./browser";
import { columnPoint, focusGraph, label, spoken } from "./graph";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1440, height: 900 };
const TODAY = "2026-12-18";
const LENGTHS: readonly RangeLength[] = ["7d", "30d", "12m"];

/** The stores the fixture draws: when counting began, and the visits of the `i`th day of all. */
const STORES: Readonly<Record<string, { since: string; visits: (i: number) => number }>> = {
  usual: { since: "2025-01-01", visits: (i) => 30 + ((i * 37) % 23) + (i % 7) * 4 },
  few: { since: addDays(TODAY, -8), visits: (i) => [2, 0, 1, 1, 2, 2, 2, 1, 1][i % 9] ?? 0 },
  many: { since: "2025-01-01", visits: (i) => 98_000 + ((i * 7919) % 61_000) },
  // One day outdoes the rest a thousand times, and today has none yet.
  uneven: {
    since: "2025-01-01",
    visits: (i) => (i === 700 ? 4000 : i === 716 ? 0 : 1 + (i % 3)),
  },
  new: { since: addDays(TODAY, -2), visits: () => 12 },
};

const MARKS: readonly Mark[] = [
  { day: "2026-12-16", text: "On the front page of a news site" },
  { day: "2026-12-07", text: "Newsletter sent" },
  { day: "2026-11-24", text: "New docs published" },
  { day: "2026-11-23", text: "Prices changed" },
  { day: "2026-11-02", text: "Third" },
];

const sum = (days: readonly DayFigures[]) => ({
  visits: days.reduce((all, day) => all + day.visits, 0),
  pageViews: 0,
});

/** The days of a store in a span, with their visits. */
function daysOf(store: string, from: string, to: string): DayFigures[] {
  const { since, visits } = STORES[store] ?? (STORES.usual as (typeof STORES)[string]);
  const out: DayFigures[] = [];
  for (let day = since, i = 0; day <= to; day = addDays(day, 1), i += 1)
    if (day >= from) out.push({ day, visits: visits(i), pageViews: 0 });
  return out;
}

/** The same figures the queries would give; the running day is not cut to its hours here. */
function read(store: string, range: Range, before: Range) {
  const { since } = STORES[store] ?? (STORES.usual as (typeof STORES)[string]);
  const days = daysOf(store, range.from, range.to);
  const earlier = daysOf(store, before.from, before.to);
  const compared: Compared | null =
    since > before.from
      ? null
      : {
          now: sum(days),
          before: sum(earlier),
          earlier: bars(before, earlier, since).map((bar) => bar.visits ?? 0),
        };
  return series(range, days, since, compared);
}

const link = (length: RangeLength) => `/?r=${length}`;

function choice(params: URLSearchParams) {
  const r = params.get("r") ?? "30d";
  const length: RangeLength = isRangeLength(r) ? r : "30d";
  const store = params.get("days") ?? "usual";
  const range = rangeAt(length, TODAY, Number(params.get("back") ?? "0") || 0);
  return {
    range,
    series: read(store in STORES ? store : "usual", range, rangeBefore(range, TODAY)),
  };
}

/** A page with the sentence and the graph on the dark panel, and what the reading of a day tells. */
function fixture(params: URLSearchParams): string {
  const { range, series: s } = choice(params);
  const colour = params.get("colour");
  const usual = s.visits === null ? null : s.visits / Math.max(1, range.buckets.length);
  const count = (bucket: Bucket) => (s.since !== null && bucket.to >= s.since ? usual : null);
  const body: Html = html`<main id="main" class="fixture"><nav>${LENGTHS.map((length) => html`<a href="${link(length)}">${length}</a> `)}</nav><section class="panel">${comparedLine(s, range, TODAY)}${graph(
    {
      range,
      today: TODAY,
      series: s,
      usual: { bars: range.buckets.map(count), soFar: null },
      before: true,
      marks: params.has("plain") ? [] : MARKS,
      ...(colour === null ? {} : { colour: Number(colour) }),
    },
  )}</section><p class="filler">Below the panel</p></main>`;
  return `<!DOCTYPE html><html lang="en" data-sample><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Graph</title>
<link rel="stylesheet" href="${assetHref("/assets/app.css")}"><link rel="stylesheet" href="/fixture.css">
<script src="${assetHref("/assets/app.js")}"></script></head><body data-screen="fixture">${body.text}</body></html>`;
}

/** The place of the graph in the frames: 350 px wide on a phone, 566 px beside a figure when wide. */
const FIXTURE_CSS = `.fixture { padding: 0; }
.panel { box-sizing: border-box; padding: 20px; background: var(--panel); }
.panel .graph { height: 180px; }
.panel .graph:not(.noted) { height: 180px; }
.filler { height: 1200px; padding: 20px; }
@media (min-width: 1000px) {
  .panel { box-sizing: content-box; width: 566px; padding: 24px 82px 30px 36px; }
  .panel .graph, .panel .graph:not(.noted) { height: 374px; }
}`;

/** The graph in the frame, under its range. */
function screen(params: URLSearchParams): string {
  const { range, series: s } = choice(params);
  const href = ({ length, back }: RangeLink) =>
    `/range?r=${length}${back > 0 ? `&back=${back}` : ""}`;
  const links = { overview: "/", sources: "/", pages: "/", settings: "/" };
  return renderShell({
    screen: "home",
    title: "Graph",
    preview: true,
    nav: { place: "overview", links, host: null, sites: 6, side: null },
    panel: {
      heading: { title: "Graph" },
      range: { range, today: TODAY, since: s.since, href },
      hero: { label: "Visits", visits: s.visits, words: comparedLine(s, range, TODAY) },
      graph: graph({ range, today: TODAY, series: s, before: true, marks: MARKS }),
    },
  });
}

function serve() {
  const assets = loadAssets();
  const answer = (body: string | Uint8Array, type: string) =>
    new Response(body, { headers: { ...SECURITY_HEADERS, "content-type": type } });
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const { pathname, searchParams } = new URL(req.url);
      const asset = assets.get(pathname);
      if (asset !== undefined) return answer(asset.body, asset.type);
      if (pathname === "/fixture.css") return answer(FIXTURE_CSS, "text/css; charset=utf-8");
      if (pathname === "/") return answer(fixture(searchParams), "text/html; charset=utf-8");
      if (pathname === "/range") return answer(screen(searchParams), "text/html; charset=utf-8");
      return new Response("Not found", { status: 404 });
    },
  });
}

async function size(page: Page, wide: boolean, width?: number): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    ...(width === undefined ? {} : { width }),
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

/** The next frame drawn: what a touch or another width changed is in the page by then. */
const frame = (page: Page) =>
  page.evaluate("new Promise((done) => requestAnimationFrame(() => setTimeout(done)))");

const attribute = (page: Page, name: string) =>
  page.evaluate<string | null>(
    `document.querySelector("[data-graph]").getAttribute(${JSON.stringify(name)})`,
  );

/** What is wrong with what is shown and said of a day, or null. */
async function reads(page: Page, want: string, held: string | null): Promise<string | null> {
  const seen = { shown: await label(page), said: await spoken(page) };
  if (seen.shown !== want || seen.said !== want)
    return `shows "${seen.shown}" and says "${seen.said}", want "${want}"`;
  const faint =
    await page.evaluate<boolean>(`[...document.querySelectorAll("[data-graph] .tag, .tag span, .tag bdi")]
    .some((el) => getComputedStyle(el).opacity !== "1" || !el.checkVisibility({ visibilityProperty: true }))`);
  if (faint) return "a part of the label is not seen";
  const kept = await attribute(page, "data-held");
  return kept === held ? null : `holds ${kept}, want ${held}`;
}

/** What is wrong when no day is read, or null: no label, and the range's total is said. */
async function atRest(page: Page): Promise<string | null> {
  const seen = { shown: await label(page), said: await spoken(page) };
  if (seen.shown !== "") return `still shows "${seen.shown}"`;
  return /^[\d,]+ visits? in all$/.test(seen.said) ? null : `at rest it says "${seen.said}"`;
}

/** The drawing measured: every column and line against the plot, in pixels. */
interface Drawn {
  plot: { top: number; bottom: number; left: number; right: number };
  columns: {
    left: number;
    right: number;
    top: number;
    foot: number;
    cls: string;
    radius: string;
  }[];
  lines: { top: number; shown: boolean }[];
}
const drawn = (page: Page) =>
  page.evaluate<Drawn>(`(() => {
    const plot = document.querySelector("[data-graph] .plot").getBoundingClientRect();
    const box = (el) => el.getBoundingClientRect();
    return { plot: { top: plot.top, bottom: plot.bottom, left: plot.left, right: plot.right },
      columns: [...document.querySelectorAll("[data-graph] .bar")].map((bar) => ({ left: box(bar).left,
        right: box(bar).right, top: box(bar).top, foot: box(bar).bottom,
        cls: bar.parentElement.className, radius: getComputedStyle(bar).borderRadius })),
      lines: [...document.querySelectorAll("[data-graph] .was")].map((line) => ({ top: box(line).top,
        shown: line.checkVisibility() })) }; })()`);

/** What is wrong with the drawing, or null: every column in the plot, alike, the highest at its top. */
function fault({ plot, columns, lines }: Drawn): string | null {
  const off = (a: number, b: number) => Math.abs(a - b) > 0.6;
  const [first, second] = columns;
  if (first === undefined || second === undefined) return "no columns";
  const gap = second.left - first.right;
  for (const [i, column] of columns.entries()) {
    if (off(column.right - column.left, first.right - first.left))
      return `column ${i} is not as wide`;
    const next = columns[i + 1];
    if (next !== undefined && off(next.left - column.right, gap)) return `another gap at ${i}`;
    if (column.top < plot.top - 0.6) return `column ${i} leaves the plot`;
    if (off(column.foot, plot.bottom) && !column.cls.includes("none")) return `${i} has no foot`;
  }
  if (off(first.left, plot.left) || off(columns.at(-1)?.right ?? 0, plot.right))
    return "the columns do not fill the plot";
  const shown = lines.filter((line) => line.shown);
  if (shown.some((line) => line.top < plot.top - 0.6)) return "an earlier day leaves the plot";
  const counted = columns.filter((column) => !/none|zero/.test(column.cls));
  if (counted.length === 0) return null;
  const top = Math.min(...counted.map((column) => column.top), ...shown.map((line) => line.top));
  return off(top, plot.top) ? `the highest stands ${top - plot.top} px under the top` : null;
}

/** Notes whose words lie over another line, over other words or past an edge; and how many show. */
const words = (page: Page) =>
  page.evaluate<{ shown: number; wrong: string }>(`(() => {
    const plot = document.querySelector("[data-graph] .plot").getBoundingClientRect();
    const boxes = [...document.querySelectorAll("[data-graph] .col bdi")]
      .filter((w) => w.checkVisibility({ visibilityProperty: true })).map((w) => w.getBoundingClientRect());
    const lines = [...document.querySelectorAll("[data-graph] .note")].map((n) => n.getBoundingClientRect());
    const wrong = [];
    for (const [i, box] of boxes.entries()) {
      if (box.left < plot.left - 0.6 || box.right > plot.right + 0.6) wrong.push("past an edge");
      if (lines.some((line) => line.left > box.left && line.left < box.right && line.top < box.bottom)) wrong.push("over a line");
      if (boxes.some((other, k) => k !== i && other.left < box.right && box.left < other.right)) wrong.push("over words");
    }
    return { shown: boxes.length, wrong: wrong.join(", ") }; })()`);

/** Where every length sits. */
const tabSpots = (page: Page) =>
  page.evaluate<string>(`JSON.stringify([...document.querySelectorAll(".lengths a")]
    .map((a) => { const r = a.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))`);

/** Notes every event by which the graph tells the screen of the day read. */
const LISTEN = `window.told = []; document.addEventListener("vigia:day", (e) =>
  window.told.push(e.detail.day + (e.detail.held ? " held" : "")))`;
const told = (page: Page) => page.evaluate<string>(`window.told.splice(0).join(", ")`);

type Check = ScreenCheck<string>;

const CHECKS: Check[] = [
  {
    what: "390 touch: a tap holds a day, another one moves it, the same one and a tap beside the graph let go; the screen is told",
    run: async (page, url) => {
      await size(page, false);
      await scheme(page, "light");
      await page.navigate(`${url}/`);
      await page.evaluate(LISTEN);
      const tap = async (i: number) => {
        const p = await columnPoint(page, i);
        await page.tap(p.x, p.y);
      };
      const wrong = await atRest(page);
      if (wrong !== null) return wrong;
      await tap(18);
      const note = await reads(
        page,
        "Mon 7 Dec, 53 visits, usual 52, Newsletter sent",
        "2026-12-07",
      );
      if (note !== null) return note;
      await tap(-1);
      const today = await reads(page, "Today so far, 57 visits, usual by now 52", TODAY);
      if (today !== null) return today;
      await tap(-1);
      const again = await atRest(page);
      if (again !== null) return `tapped again: ${again}`;
      await tap(3);
      const panel = await page.box(".panel");
      await page.tap(panel.x + 8, panel.y + panel.height - 8);
      const beside = await atRest(page);
      if (beside !== null) return `a tap beside it: ${beside}`;
      const said = await told(page);
      const want = `2026-12-07, 2026-12-07 held, ${TODAY}, ${TODAY} held, null, 2026-11-22, 2026-11-22 held, null`;
      return said === want ? null : `the screen was told "${said}", want "${want}"`;
    },
  },
  {
    what: "390 touch: a finger drawn along reads day after day and lets go when lifted; a vertical move scrolls the page",
    run: async (page, url) => {
      await page.navigate(`${url}/`);
      const from = await columnPoint(page, 4);
      const to = await columnPoint(page, 9);
      const along = Array.from({ length: 11 }, (_, i) => ({
        x: from.x + ((to.x - from.x) * i) / 10,
        y: from.y,
      }));
      const seen = new Set<string>();
      await page.drag(along, async () => {
        await frame(page);
        seen.add((await label(page)).split(",")[0] ?? "");
      });
      const days = [...seen].join(" ");
      if (days !== "Mon 23 Nov Tue 24 Nov Wed 25 Nov Thu 26 Nov Fri 27 Nov Sat 28 Nov")
        return `drawing along read ${days}`;
      const lifted = await atRest(page);
      if (lifted !== null) return `lifted: ${lifted}`;
      const p = await columnPoint(page, 12);
      const before = await page.evaluate<number>("scrollY");
      const down = Array.from({ length: 12 }, (_, i) => ({ x: p.x, y: p.y - 12 * i }));
      await page.drag(down, async () => {
        await frame(page);
      });
      await page.waitFor(`scrollY > ${before + 40}`, "the page to scroll");
      return atRest(page);
    },
  },
  {
    what: "both widths: 7, 30 and 12 columns fill the plot, alike and undistorted, with few and many visits, with and without the days before",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const length of LENGTHS) {
          const corners = new Set<string>();
          for (const q of ["", "&back=1", "&days=few", "&days=many", "&days=uneven", "&days=new"]) {
            const where = `${wide ? 1440 : 390} ${length}${q}`;
            await page.navigate(`${url}/?r=${length}${q}`);
            const alone = await drawn(page);
            const count = { "7d": 7, "30d": 30, "12m": 12 }[length];
            if (alone.columns.length !== count) return `${where}: ${alone.columns.length} columns`;
            const wrong = fault(alone);
            if (wrong !== null) return `${where}: ${wrong}`;
            for (const { cls, radius } of alone.columns)
              if (!/none|zero/.test(cls)) corners.add(radius);
            if (await page.evaluate<boolean>(`document.querySelector("[data-compare]") === null`))
              continue;
            await page.evaluate(`document.querySelector("[data-compare]").click()`);
            const beside = fault(await drawn(page));
            if (beside !== null) return `${where}, the days before shown: ${beside}`;
          }
          if (corners.size !== 1) return `${length}: corners of ${[...corners].join(" and ")}`;
        }
      }
      return null;
    },
  },
  {
    what: "both widths: a day not counted, a day of 0, a small day and today are told apart, and each is read",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${url}/?days=few&plain`);
        const { columns, plot } = await drawn(page);
        const [none, zero] = [columns[20], columns[22]];
        if (!none?.cls.includes("none") || !zero?.cls.includes("zero")) return "not drawn apart";
        const tall = (c: typeof none) => Math.round((c.foot - c.top) * 10) / 10;
        if (tall(none) !== 2 || Math.round(plot.bottom - none.foot) !== 10)
          return `a day not counted is ${tall(none)} px, ${plot.bottom - none.foot} px over the foot`;
        if (tall(zero) !== 3) return `a day of 0 has a foot of ${tall(zero)} px`;
        const reach = async (i: number) => {
          const p = await columnPoint(page, i);
          await (wide ? page.click(p.x, p.y) : page.tap(p.x, p.y));
          return label(page);
        };
        const seen = [await reach(0), await reach(20), await reach(22), await reach(-1)];
        const want = [
          "Thu 19 Nov, not counted",
          "Wed 9 Dec, not counted",
          "Fri 11 Dec, 0 visits, usual under 1",
          "Today so far, 1 visit, usual by now under 1",
        ];
        if (seen.join("|") !== want.join("|")) return `reads ${seen.join("; ")}`;
        await page.navigate(`${url}/?days=uneven&plain`);
        const small = (await drawn(page)).columns.filter((c) => !c.cls.includes("zero"));
        if (small.some((c) => c.foot - c.top < 2.9)) return "a day of 1 is lower than one of 0";
      }
      return null;
    },
  },
  {
    what: "both widths: the days before show on a press with their dates, stay on for the next range, and are gone after a load",
    run: async (page, url) => {
      const button = `document.querySelector("[data-compare]")`;
      const state = () =>
        page.evaluate<string>(`${button}.innerText.trim() + " " + ${button}.getAttribute("aria-pressed") + " " +
          [...document.querySelectorAll(".was")].filter((line) => line.checkVisibility()).length`);
      for (const wide of [false, true]) {
        await size(page, wide);
        await page.navigate(`${url}/`);
        const before = JSON.stringify(await drawn(page));
        if ((await state()) !== "the 30 days before false 0") return `at first: ${await state()}`;
        const press = async () => {
          const b = await page.box("[data-compare]");
          await (wide
            ? page.click(b.x + b.width / 2, b.y + b.height / 2)
            : page.tap(b.x + b.width / 2, b.y + b.height / 2));
        };
        await press();
        if ((await state()) !== "20 Oct – 18 Nov true 30") return `pressed: ${await state()}`;
        const p = await columnPoint(page, 18);
        await (wide ? page.click(p.x, p.y) : page.tap(p.x, p.y));
        const seen = await reads(
          page,
          "Mon 7 Dec, 53 visits, usual 52, Sat 7 Nov: 62, Newsletter sent",
          "2026-12-07",
        );
        if (seen !== null) return seen;
        await page.evaluate(`document.querySelector('a[href="/?r=12m"]').click()`);
        await page.waitFor(`document.querySelectorAll(".col").length === 12`, "12 months");
        if ((await state()) !== "Jan – Dec 2025 true 12") return `next range: ${await state()}`;
        await page.evaluate(`history.back()`);
        await page.waitFor(`document.querySelectorAll(".col").length === 30`, "30 days again");
        if ((await attribute(page, "data-held")) !== "2026-12-07") return "Back lost the held day";
        await press();
        if ((await state()) !== "the 30 days before false 0") return `put away: ${await state()}`;
        await page.evaluate(`document.querySelector(".plot").focus()`);
        await page.press("Escape", 27);
        if (JSON.stringify(await drawn(page)) !== before) return "the graph is not as it was";
        await press();
        await page.navigate(`${url}/`);
        if ((await state()) !== "the 30 days before false 0") return "a load kept them";
      }
      return null;
    },
  },
  {
    what: "320 to 1440 px: a note's words show where they fit, never over a line, over words or past an edge; a reading names every note",
    run: async (page, url) => {
      const seen = new Set<number>();
      for (const length of LENGTHS) {
        await size(page, false);
        await page.navigate(`${url}/?r=${length}`);
        for (let width = 320; width <= 1440; width += 40) {
          await size(page, width >= 1000, width);
          await frame(page);
          const { shown, wrong } = await words(page);
          if (wrong !== "") return `${width} ${length}: ${wrong}`;
          const past = await page.evaluate<number>(
            `document.documentElement.scrollWidth - ${width}`,
          );
          if (past > 0) return `${width} ${length}: ${past} px wider than the window`;
          seen.add(shown);
        }
      }
      if (seen.size < 2) return `always ${[...seen].join()} notes with words`;
      await page.navigate(`${url}/?r=12m`);
      await focusGraph(page);
      await page.press("End", 35);
      await page.press("ArrowLeft", 37);
      const months = await label(page);
      return /^Nov, [\d,]+ visits, usual [\d,]+, Third, Prices changed, New docs published$/.test(
        months,
      )
        ? null
        : `November reads "${months}"`;
    },
  },
  {
    what: "1440 keys: Left, Right, Home and End read, Enter and Space hold, Escape and leaving let go; what is said is what is shown",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}/?plain`);
      const control =
        await page.evaluate<string>(`(() => { const plot = document.querySelector(".plot");
        return [plot.getAttribute("role"), plot.tabIndex, plot.getAttribute("aria-label"),
          plot.getAttribute("aria-valuemin"), plot.getAttribute("aria-valuemax")].join("|"); })()`);
      if (control !== "slider|0|Visits by day. Arrow keys read one.|1|30") return control;
      await focusGraph(page);
      const steps: [string, number, string][] = [
        ["ArrowLeft", 37, "2026-12-18"],
        ["ArrowLeft", 37, "2026-12-17"],
        ["ArrowRight", 39, "2026-12-18"],
        ["ArrowRight", 39, "2026-12-18"],
        ["Home", 36, "2026-11-19"],
        ["ArrowLeft", 37, "2026-11-19"],
        ["ArrowRight", 39, "2026-11-20"],
        ["End", 35, "2026-12-18"],
      ];
      for (const [key, code, want] of steps) {
        await page.press(key, code);
        const at = await attribute(page, "data-at");
        if (at !== want) return `${key} reads ${at}, want ${want}`;
        if ((await label(page)) !== (await spoken(page))) return `${key}: it says something else`;
      }
      await page.press("Escape", 27);
      const gone = await atRest(page);
      if (gone !== null) return `Escape: ${gone}`;
      for (const [key, code, text] of [
        ["Enter", 13, "\r"],
        [" ", 32, " "],
      ] as const) {
        await page.press("Home", 36);
        await page.press(key, code, text);
        await page.press("ArrowRight", 39);
        await page.evaluate(`document.activeElement.blur()`);
        if ((await attribute(page, "data-at")) !== "2026-11-20")
          return `"${key}" does not hold a day that moves with the keys`;
        await focusGraph(page);
        await page.press(key, code, text);
        await page.evaluate(`document.activeElement.blur()`);
        const left = await atRest(page);
        if (left !== null) return `"${key}" again: ${left}`;
        await focusGraph(page);
      }
      const y = await page.evaluate<number>("scrollY");
      return y === 0 ? null : `the keys scrolled the page by ${y} px`;
    },
  },
  {
    what: "1440 mouse: pointing reads, a click holds, pointing on shows another for the moment; the label stays over the plot's width",
    run: async (page, url) => {
      await page.navigate(`${url}/`);
      const spots = [
        await columnPoint(page, 0),
        await columnPoint(page, 20),
        await columnPoint(page, -1),
      ];
      for (const p of spots) {
        await page.hover(p.x, p.y);
        const off = await page.evaluate<number>(`(() => {
          const plot = document.querySelector(".plot").getBoundingClientRect();
          const tag = document.querySelector(".tag span").getBoundingClientRect();
          const col = document.querySelector(".col.on").getBoundingClientRect();
          const x = Math.max(plot.left, Math.min(plot.right - tag.width, col.left + col.width / 2 - tag.width / 2));
          return Math.max(Math.abs(tag.left - x), Math.abs(tag.bottom - plot.top)); })()`);
        if (off > 1) return `the label is ${off} px off its place`;
      }
      const [first, middle] = spots as [{ x: number; y: number }, { x: number; y: number }];
      await page.hover(middle.x, 5);
      const away = await atRest(page);
      if (away !== null) return `off the graph: ${away}`;
      await page.click(middle.x, middle.y);
      await page.hover(first.x, first.y);
      if ((await attribute(page, "data-at")) !== "2026-11-19") return "pointing on reads nothing";
      await page.hover(middle.x, 5);
      if ((await attribute(page, "data-at")) !== "2026-12-09")
        return "the held day did not come back";
      await page.evaluate(`(() => { window.written = 0;
        new MutationObserver(() => { window.written += 1; }).observe(document.querySelector("[data-graph]"),
          { childList: true, subtree: true, attributes: true }); })()`);
      for (const dx of [0, 1, 2]) await page.hover(middle.x + dx, middle.y);
      if ((await page.evaluate<number>("window.written")) !== 0)
        return "moving within the day read wrote it again";
      await page.click(middle.x, middle.y);
      return atRest(page);
    },
  },
  {
    what: "a site's graph has its colour, by class; the bright column is today, or the day read",
    run: async (page, url) => {
      const fills = (selector: string) =>
        page.evaluate<string>(
          `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundImage`,
        );
      await page.navigate(`${url}/?plain`);
      const brass = await fills(".col .bar");
      if ((await fills(".now .bar")) === brass) return "today is not bright";
      const seen = new Set([brass]);
      for (let colour = 0; colour < 12; colour += 1) {
        await page.navigate(`${url}/?plain&colour=${colour}`);
        seen.add(await fills(".col .bar"));
      }
      if (seen.size !== 13) return `${seen.size} colours for brass and 12 sites`;
      await focusGraph(page);
      await page.press("Home", 36);
      const lit = await page.evaluate<string>(`JSON.stringify([...document.querySelectorAll(".bar")]
        .map((bar) => getComputedStyle(bar).opacity).slice(0, 2))`);
      return lit === '["1","0.6"]' ? null : `the opacities are ${lit}`;
    },
  },
  {
    what: "without script the graph is a picture with its total, its lines stand, and nothing offers to be pressed",
    run: async (page, url) => {
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        await page.navigate(`${url}/`);
        const seen =
          await page.evaluate<string>(`(() => { const plot = document.querySelector(".plot");
          return [plot.getAttribute("role"), plot.hasAttribute("tabindex"), plot.getAttribute("aria-label"),
            document.querySelector(".say").innerText.trim(),
            [...document.querySelectorAll("button")].filter((b) => b.checkVisibility()).length,
            [...document.querySelectorAll(".bar, .note")].filter((b) => b.getBoundingClientRect().height > 0).length].join("|"); })()`);
        const want =
          /^img\|false\|Visits by day, [\d,]+ visits in all\|\d+ (more|fewer) than the 30 days before\|0\|34$/;
        return want.test(seen) ? null : seen;
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
    },
  },
  {
    what: "390 and 1280: the lengths do not move when Today shows; steps, lengths and Today take at least 44 px; later is off at today",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide, wide ? 1280 : 390);
        for (const length of LENGTHS) {
          await page.navigate(`${url}/range?r=${length}`);
          const today = await tabSpots(page);
          const off = await page.evaluate<boolean>(
            `document.querySelector(".step:last-child").disabled`,
          );
          if (!off) return "later is enabled at today";
          await page.navigate(`${url}/range?r=${length}&back=2`);
          const shown = await page.evaluate<boolean>(`!!document.querySelector(".today")`);
          if (!shown) return `${length}: no Today when stepped back`;
          const back = await tabSpots(page);
          if (today !== back) return `${wide ? 1280 : 390} ${length}: ${today} became ${back}`;
          const small = await page.evaluate<
            string[]
          >(`[...document.querySelectorAll(".step, .today, .lengths a")].filter((el) => {
            const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
            return ![[0, -21], [0, 21], [-21, 0], [21, 0]]
              .every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)));
          }).map((el) => el.getAttribute("aria-label") || el.textContent)`);
          if (small.length > 0) return `under 44 px: ${small.join(", ")}`;
        }
      }
      return null;
    },
  },
  {
    what: "no blocked script or style, and no style attribute, on the page as it is answered",
    run: async (page, url) => {
      for (const q of ["/", "/?r=12m&back=1", "/?days=few", "/?colour=3&r=7d"]) {
        await page.navigate(`${url}${q}`);
        await focusGraph(page);
        await page.press("Home", 36);
        const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
        if (blocked !== 0) return `${q}: ${blocked} content security policy reports`;
        const styled = await page.evaluate<number>(`document.querySelectorAll("[style]").length`);
        if (styled !== 0) return `${q}: ${styled} style attributes`;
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
      for (const [name, q, day] of [
        ["30d", "/", false],
        ["day", "/", true],
        ["7d", "/?r=7d", false],
        ["12m", "/?r=12m", false],
        ["few", "/?days=few&plain", false],
        ["many", "/?days=many", false],
        ["site", "/?colour=0&plain", false],
      ] as const) {
        await page.navigate(`${url}${q}`);
        await page.evaluate("document.fonts.ready.then(() => true)");
        if (day) {
          await page.evaluate(`document.querySelector("[data-compare]").click()`);
          await focusGraph(page);
          for (let i = 0; i < 12; i += 1) await page.press("ArrowLeft", 37);
        }
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `graph-${name}-${wide ? 1440 : 390}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
}

/** The graph on a fixture page of its own. */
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
