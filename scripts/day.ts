// Drives the reading of one day on the whole screen in a headless Chromium: with touch at 390 px, and
// with mouse and keys at 1440 px, on the seeded preview and on stores of the first weeks (R530 to R538,
// R551). One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run day

import type { Page } from "./browser";
import { columnPoint, focusGraph, label, leaveGraph, spoken } from "./graph";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

type Check = ScreenCheck<Urls>;

async function size(page: Page, width: number, height: number): Promise<void> {
  const touch = width < 1000;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height },
    deviceScaleFactor: touch ? 2 : 1,
    mobile: touch,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
}
const phone = (page: Page) => size(page, 390, 844);
const wide = (page: Page) => size(page, 1440, 900);

/** Every screen with a graph, and whether pointing at its rows lights their part of it. */
const SCREENS = [
  { path: "/", lights: true },
  { path: "/sites/example.com", lights: true },
  { path: "/sources", lights: false },
  { path: "/sources/referrer?name=Google", lights: true },
  { path: "/sites/example.com/referrer?name=Google", lights: true },
  { path: "/pages", lights: false },
  { path: "/sites/example.com/pages/blog", lights: true },
] as const;

/** How many requests the page made that were answered. */
const ASKED = "performance.getEntriesByType('resource').length";
/** Waits until nothing was answered for a while: what the page fetches ahead by itself is there. */
async function quiet(page: Page): Promise<number> {
  let seen = await page.evaluate<number>(ASKED);
  for (let since = Date.now(); Date.now() - since < 600; ) {
    await Bun.sleep(50);
    const now = await page.evaluate<number>(ASKED);
    if (now !== seen) since = Date.now();
    seen = now;
  }
  return seen;
}

/** A frame after the last change: rows out of sight are written some in each frame. */
const settled = (page: Page) =>
  page.evaluate(`new Promise((done) => {
    let left = 12;
    const next = () => (left-- > 0 ? requestAnimationFrame(next) : done(true));
    next(); })`);

/**
 * The screen without its graph, with everything that a day changes: once nothing is read it is the
 * same text as before, attribute by attribute.
 */
const SCREEN = `(() => {
  const copy = document.body.cloneNode(true);
  for (const graph of copy.querySelectorAll("[data-graph]")) graph.remove();
  return copy.outerHTML; })()`;
const screen = (page: Page) => page.evaluate<string>(SCREEN);

/** Where two texts part, for the message of a check. */
function apart(one: string, other: string): string {
  let i = 0;
  while (i < one.length && one[i] === other[i]) i += 1;
  return `"${other.slice(Math.max(0, i - 60), i + 60)}" was "${one.slice(Math.max(0, i - 60), i + 60)}"`;
}

/** A row as it is seen, beside what its days say of the column read. */
interface Seen {
  readonly what: string;
  readonly shown: string;
  readonly want: string;
}

/**
 * Every row, band and total against the days in the markup, worked out here on its own: figures in full
 * under 100,000, shares in whole percent, bars in percent of the widest or of the whole.
 */
const ROWS = `((at, running) => {
  const days = (el, name) => el.dataset[name].split(" ").map((d) => (d === "-" ? null : Number(d)));
  const seen = [];
  const add = (what, shown, want) => seen.push({ what, shown: shown.join("|"), want: want.join("|") });
  const text = (el) => el.firstChild.textContent;
  const full = (n) => (n === null ? "–" : n.toLocaleString("en-US"));
  const share = (n, all) => {
    if (n === null) return "";
    const part = all > 0 ? (n / all) * 100 : 0;
    return n > 0 && part < 1 ? "under 1%" : Math.round(part) + "%";
  };
  const near = (n, all, to = 100) => Math.round((all > 0 ? (n / all) * 100 : 0) * to) / to;
  const width = (svg) => parseFloat(svg?.getAttribute("width") ?? "0");
  const said = (diff) => (diff === 0 ? "as usual" : Math.abs(diff) + (diff > 0 ? " more" : " fewer"));
  const now = (el, visits) => (running && el.dataset.soFar ? Number(el.dataset.soFar) : visits);

  for (const el of document.querySelectorAll(".src[data-days]")) {
    const n = days(el, "days")[at], all = days(el.closest("[data-whole]"), "whole")[at] ?? 0;
    add(el.querySelector(".nm").textContent,
      [text(el.querySelector(".count")), el.querySelector(".part").textContent, width(el.querySelector(".track svg"))],
      [full(n), share(n, all), near(n ?? 0, all)]);
  }
  for (const el of document.querySelectorAll(".page-row[data-days]"))
    add(el.querySelector(".nm").textContent, [text(el.querySelector(".count b"))], [full(days(el, "days")[at])]);
  for (const band of document.querySelectorAll(".band-of")) {
    const parts = [...band.querySelectorAll("li")];
    const each = parts.map((li) => days(li, "days")[at]);
    const all = each.reduce((sum, n) => sum + (n ?? 0), 0);
    add(band.querySelector("h3").textContent,
      [...parts.map((li) => li.querySelector("b").textContent), ...[...band.querySelectorAll(".band svg")].map(width)],
      [...each.map((n) => (n === null ? "–" : share(n, all))), ...each.map((n) => near(n ?? 0, all))]);
  }
  const sites = [...document.querySelectorAll(".site[data-days]")];
  const most = Math.max(...sites.map((el) => Math.max(days(el, "days")[at], days(el, "usual")[at])));
  for (const el of sites) {
    const n = days(el, "days")[at], usual = n === null ? null : days(el, "usual")[at];
    add(el.querySelector(".nm").textContent,
      [el.querySelector(".v").textContent, el.querySelector(".c").textContent, width(el.querySelector(".bar .was"))],
      [full(n), n === null ? "not counted" : usual === null ? "" : said(now(el, n) - usual), near(usual ?? 0, most, 10)]);
  }
  const total = document.querySelector(".total");
  if (total) {
    const n = days(total.querySelector("[data-graph]"), "days")[at], usual = days(total, "usual")[at];
    const fresh = days(total, "new")[at] ?? 0;
    const change = n === null || usual === null ? "" : said((running && total.dataset.soFar ? Number(total.dataset.soFar) : n - fresh) - usual) + (fresh ? " and " + fresh + " new" : "");
    for (const line of total.querySelectorAll(".total-line, summary"))
      add("All visits", [line.querySelector(":scope > b").textContent, line.querySelector(".words").textContent], [full(n), change]);
  }
  return seen; })`;

/** The rows of a screen whose day is held; the first that does not say its day, or null. */
async function wrong(page: Page, back: number): Promise<string | null> {
  await settled(page);
  const seen = await page.evaluate<Seen[]>(`(() => {
    const columns = [...document.querySelectorAll("[data-graph] .col")];
    const at = columns.length - 1 - ${back};
    return ${ROWS}(at, columns[at].classList.contains("now")); })()`);
  if (seen.length === 0) return "no row has a day";
  const off = seen.find(({ shown, want }) => shown !== want);
  return off === undefined ? null : `${off.what} shows ${off.shown}, not ${off.want}`;
}

/** Taps or clicks a column, counted from the last one. */
async function press(page: Page, back: number, touch: boolean): Promise<void> {
  const { x, y } = await columnPoint(page, -1 - back);
  await (touch ? page.tap(x, y) : page.click(x, y));
  await settled(page);
}
/** A press on whatever shows a selector, as a click of the page itself. */
const pressOn = async (page: Page, selector: string) => {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  await settled(page);
};
/** Overview's graph on a phone, under its line. */
const unfold = (page: Page) =>
  page.evaluate(
    `(() => { const d = document.querySelector(".total details"); if (d) d.open = true; })()`,
  );

const held = (page: Page) =>
  page.evaluate<string | null>(`document.querySelector("[data-graph]").dataset.held ?? null`);
/** The tops and heights of all rows. */
const places = (page: Page) =>
  page.evaluate<string>(`[...document.querySelectorAll(".site, .src, .page-row, .band-of, .sec-head")]
    .map((el) => { const r = el.getBoundingClientRect(); return [r.top + scrollY, r.height].map(Math.round).join("+"); }).join()`);
/** Asks for the screen's figures again, as coming back to the tab does. */
const lookAgain = async (page: Page) => {
  const before = await quiet(page);
  await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 10_000;
    document.dispatchEvent(new Event("visibilitychange")); })()`);
  await page.waitFor(`${ASKED} > ${before}`, "the refresh");
  await Bun.sleep(150);
  await settled(page);
};

const CHECKS: Check[] = [
  {
    what: "R531: 390 touch: a day held shows in every row, band and total of every screen, 7, 30 and 12 columns; let go, all is as it was",
    run: async (page, urls) => {
      await phone(page);
      for (const { path } of SCREENS) {
        for (const range of ["7d", "30d", "12m"]) {
          await page.navigate(`${urls.normal}${path}${path.includes("?") ? "&" : "?"}r=${range}`);
          await unfold(page);
          await settled(page);
          const before = await screen(page);
          for (const back of [3, 0]) {
            await press(page, back, true);
            const off = await wrong(page, back);
            if (off !== null) return `${path} ${range}, ${back} back: ${off}`;
          }
          await press(page, 0, true);
          const after = await screen(page);
          if (after !== before) return `${path} ${range}: ${apart(before, after)}`;
        }
      }
      return null;
    },
  },
  {
    what: "R532: both widths: no row moves or changes its height while a day is read, and nothing steps back by opacity",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        await set(page);
        for (const { path } of SCREENS) {
          await page.navigate(`${urls.normal}${path}`);
          await unfold(page);
          await settled(page);
          const before = await places(page);
          await press(page, 11, set === phone);
          const after = await places(page);
          if (after !== before) return `${path}: ${apart(before, after)}`;
          const faint = await page.evaluate<string[]>(
            `[...document.querySelectorAll(".hero, .hero *, .sec, .sec-head, .sec-head *, .list *")].filter((el) => el.checkVisibility() && getComputedStyle(el).opacity !== "1").map((el) => el.className)`,
          );
          if (faint.length > 0) return `${path}: ${faint.join()} is seen through`;
        }
      }
      return null;
    },
  },
  {
    what: "R530, R551: 390 touch: every list with days names the day; its cross, the small bar and the legend follow, the cross lets go",
    run: async (page, urls) => {
      await phone(page);
      await page.navigate(`${urls.normal}/`);
      await unfold(page);
      const caption = `document.querySelector(".caption").innerText.replace(/\\s+/g, " ").trim()`;
      const bar = `[...document.querySelectorAll(".top-bar .when, .top-bar b")].map((el) => el.textContent).join()`;
      const before = await screen(page);
      const none = await page.evaluate<string>(caption);
      if (none !== "Visits the 30 days before") return `the legend says "${none}"`;
      for (const [back, want] of [
        [11, "Mon 7 Dec a usual Mon"],
        [0, "Today usual by now"],
      ] as const) {
        await press(page, back, true);
        const seen = await page.evaluate<string>(caption);
        if (seen !== want) return `the legend says "${seen}", not "${want}"`;
      }
      await pressOn(page, ".caption [data-let-go]");
      if ((await screen(page)) !== before) return apart(before, await screen(page));

      await page.navigate(`${urls.normal}/sources`);
      const back = 11;
      await press(page, back, true);
      const heads = await page.evaluate<string>(
        `[...new Set([...document.querySelectorAll(".sec-head")].map((h) => [...h.children].filter((el) => el.tagName !== "H2" && el.checkVisibility()).map((el) => el.innerText.trim() + "/" + el.getAttribute("aria-label")).join()))].join("|")`,
      );
      if (heads !== "7 Dec/7 Dec, back to all 30 days") return `the lists are headed "${heads}"`;
      const figure = (await label(page)).split(" visits")[0]?.split(", ")[1];
      const small = await page.evaluate<string>(bar);
      if (small !== `7 Dec,${figure}`) return `the small bar says "${small}", the graph ${figure}`;
      const { width, height } = await page.evaluate<{ width: number; height: number }>(`(() => {
        const button = document.querySelector(".sec-head [data-let-go]"), box = button.getBoundingClientRect();
        const area = getComputedStyle(button, "::after");
        return { width: box.width - parseFloat(area.left) - parseFloat(area.right), height: box.height - parseFloat(area.top) - parseFloat(area.bottom) }; })()`);
      if (width < 44 || height < 43.9) return `the cross takes ${width} by ${height} px`;
      await page.tapOn(".sec-head [data-let-go]");
      await settled(page);
      return (await label(page)) === "" ? null : "the cross leaves the day held";
    },
  },
  {
    what: "R531: 390 touch: a finger along the graph takes the rows along, day by day; lifted, all is as it was",
    run: async (page, urls) => {
      await phone(page);
      for (const url of [`${urls.many}/`, `${urls.normal}/sources`]) {
        await page.navigate(url);
        await unfold(page);
        await settled(page);
        const points: { back: number; x: number; y: number }[] = [];
        for (const back of [16, 15, 14, 9, 4, 8, 13])
          points.push({ back, ...(await columnPoint(page, -1 - back)) });
        const before = await screen(page);
        const off: string[] = [];
        let i = 0;
        await page.drag(points, async () => {
          i += 1;
          const seen = await wrong(page, points[i]?.back ?? 0);
          if (seen !== null) off.push(seen);
        });
        if (off[0] !== undefined) return off[0];
        await settled(page);
        const after = await screen(page);
        if (after !== before) return apart(before, after);
      }
      return null;
    },
  },
  {
    what: "R531, R532, R540a: both widths: the usual week keeps its figures and all seven days step back by colour",
    run: async (page, urls) => {
      const week = (page: Page) =>
        page.evaluate<{ text: string; bar: string; words: string }[]>(
          `[...document.querySelectorAll(".week li")].map((li) => ({ text: li.textContent,
            bar: getComputedStyle(li.querySelector("svg")).backgroundColor, words: getComputedStyle(li.querySelector("b")).color }))`,
        );
      for (const set of [phone, wide]) {
        await set(page);
        await page.navigate(`${urls.normal}/sites/example.com`);
        const before = await week(page);
        if (before.length !== 7) return `${before.length} weekdays`;
        await press(page, 11, set === phone);
        await Bun.sleep(300);
        const after = await week(page);
        if (after.some(({ text }, i) => text !== before[i]?.text)) return "a figure changed";
        const alike = (part: "bar" | "words") => new Set(after.map((one) => one[part])).size === 1;
        if (!alike("bar") || !alike("words")) return "one weekday stands out";
        if (after[0]?.bar === before[0]?.bar || after[0]?.words === before[0]?.words)
          return "the week does not step back";
      }
      return null;
    },
  },
  {
    what: "R515, R528: 390 touch: Sources, a source and a page say a day's share of all visits; a site and Overview what is usual",
    run: async (page, urls) => {
      await phone(page);
      const shares =
        /^(Mon 7 Dec|Today so far), [\d,]+ visits?, (under )?\d+% of [\d,]+(, Newsletter sent)?$/;
      const usuals =
        /^(Mon 7 Dec|Today so far), [\d,]+ visits?, usual (by now )?(under )?[\d,]+(, Newsletter sent)?$/;
      for (const [path, want] of [
        ["/sources", shares],
        ["/sources/referrer?name=Google", shares],
        ["/sites/example.com/referrer?name=Google", shares],
        ["/sites/example.com/pages/blog", shares],
        ["/sites/example.com", usuals],
        ["/", usuals],
      ] as const) {
        await page.navigate(`${urls.normal}${path}`);
        await unfold(page);
        for (const back of [11, 0]) {
          await press(page, back, true);
          const said = await spoken(page);
          if (!want.test(said)) return `${path} says "${said}"`;
          const seen = await label(page);
          if (path !== "/" && seen !== said) return `${path} shows "${seen}" and says "${said}"`;
        }
      }
      return null;
    },
  },
  {
    what: "R535: 390 touch: on a day a site was not counted its row and its lists read a dash, and it is said in words",
    run: async (page, urls) => {
      await phone(page);
      await page.navigate(`${urls.mixed}/`);
      await unfold(page);
      const before = await screen(page);
      await press(page, 11, true);
      const off = await wrong(page, 11);
      if (off !== null) return off;
      const young = await page.evaluate<{ shown: string; said: string; bars: number }[]>(
        `[...document.querySelectorAll(".site[data-days]")].filter((el) => el.querySelector(".v").textContent === "–").map((el) => ({ shown: el.querySelector(".c").textContent, said: el.getAttribute("aria-label"), bars: el.querySelectorAll(".bar svg").length }))`,
      );
      if (young.length !== 1) return `${young.length} sites were not counted`;
      if (young[0]?.shown !== "not counted" || !young[0].said.endsWith(", not counted"))
        return `it says ${JSON.stringify(young[0])}`;
      if (young[0].bars !== 0) return "it has a bar";
      await press(page, 11, true);
      if ((await screen(page)) !== before) return apart(before, await screen(page));

      await page.navigate(`${urls.day4}/sites/example.com`);
      await press(page, 11, true);
      const rows = await page.evaluate<string>(
        `[...new Set([...document.querySelectorAll(".src, .page-row")].map((el) => [...el.querySelectorAll(".src .count, .count b, .part")].map((e) => e.textContent).join()))].join("|")`,
      );
      return rows.split("|").every((one) => /^–not counted,?$/.test(one))
        ? null
        : `its lists read "${rows}"`;
    },
  },
  {
    what: "R536: both widths: another range lets the day go; Back finds it held in every row, and it lets go to the figures of the range",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        await set(page);
        await page.navigate(`${urls.normal}/sources`);
        const before = await screen(page);
        await press(page, 11, set === phone);
        const day = await held(page);
        const away = `.src[href*="Google"]`;
        await pressOn(page, away);
        await page.waitFor(
          `document.querySelector("h1").textContent.includes("Google")`,
          "the source",
        );
        await settled(page);
        const other = await page.evaluate<boolean>(`document.body.hasAttribute("data-day")`);
        if (other) return "the next screen reads the day too";
        await page.evaluate("history.back()");
        await page.waitFor(`document.querySelector("h1").textContent.includes("S")`, "Sources");
        await page.waitFor(`location.pathname === "/sources"`, "Sources");
        await settled(page);
        if ((await held(page)) !== day) return `Back holds ${await held(page)}, not ${day}`;
        const off = await wrong(page, 11);
        if (off !== null) return `after Back ${off}`;
        await press(page, 11, set === phone);
        await page.evaluate("document.activeElement?.blur()");
        const after = await screen(page);
        if (after !== before) return `after Back ${apart(before, after)}`;
        await press(page, 11, set === phone);
        await pressOn(page, `.lengths a[aria-label="7 days"]`);
        await page.waitFor(`document.querySelectorAll("[data-graph] .col").length === 7`, "7 days");
        await settled(page);
        if ((await held(page)) !== null) return "7 days hold the day";
        if (await page.evaluate<boolean>(`document.body.hasAttribute("data-day")`))
          return "7 days show the day";
      }
      return null;
    },
  },
  {
    what: "R531: both widths: a refresh, a list opened and another order while a day is held leave its figures; let go, those of the range",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        const touch = set === phone;
        await set(page);
        await page.navigate(`${urls.stopped}/sources?r=12m`);
        await settled(page);
        const before = await screen(page);
        const opener = "details:not([open]) > summary";
        const rest = await page.evaluate<number>(
          `document.querySelectorAll(".list ${opener}").length`,
        );
        if (rest === 0) return "no list has more rows";
        await press(page, 4, touch);
        await pressOn(page, `.list ${opener}`);
        const opened = await wrong(page, 4);
        if (opened !== null) return `a list opened: ${opened}`;
        await lookAgain(page);
        const again = await wrong(page, 4);
        if (again !== null) return `after a refresh ${again}`;
        await press(page, 4, touch);
        await page.evaluate(
          `(() => { document.activeElement?.blur(); for (const d of document.querySelectorAll(".list details[open]")) d.open = false; })()`,
        );
        const after = await screen(page);
        if (after !== before) return `after a refresh ${apart(before, after)}`;

        await page.navigate(`${urls.normal}/?order=name`);
        await unfold(page);
        await settled(page);
        const named = await screen(page);
        await press(page, 4, touch);
        const off = await wrong(page, 4);
        if (off !== null) return `by name: ${off}`;
        await lookAgain(page);
        await press(page, 4, touch);
        await page.evaluate("document.activeElement?.blur()");
        const then = await screen(page);
        if (then !== named) return `by name: ${apart(named, then)}`;
      }
      return null;
    },
  },
  {
    what: "R530, R531: 1440 keys: each key reads the next day in every row; Escape gives the range back, and the cross gives the focus back",
    run: async (page, urls) => {
      await wide(page);
      await page.navigate(`${urls.normal}/sites/example.com`);
      const before = await screen(page);
      await focusGraph(page);
      for (const back of [0, 1, 2]) {
        await page.press("ArrowLeft", 37);
        const off = await wrong(page, back);
        if (off !== null) return off;
      }
      await page.press("Escape", 27);
      await settled(page);
      if ((await screen(page)) !== before) return apart(before, await screen(page));
      await page.press("ArrowLeft", 37);
      await page.press("Enter", 13, "\r");
      await settled(page);
      await page.evaluate(`document.querySelector(".sec-head [data-let-go]").focus()`);
      await page.press("Enter", 13, "\r");
      await settled(page);
      if ((await label(page)) !== "") return "Enter on the cross leaves the day";
      const on = await page.evaluate<string>("document.activeElement.className");
      await leaveGraph(page);
      return on === "plot" ? null : `the focus is on "${on}"`;
    },
  },
  {
    what: "R523, R531: 1440 mouse: a site pointed at while a day is held shows that day over its own graph; then all sites again",
    run: async (page, urls) => {
      await wide(page);
      await page.navigate(`${urls.normal}/`);
      const before = await screen(page);
      await press(page, 11, false);
      const row = await page.box(".sites li:nth-child(2) .site");
      await page.hover(row.x + 60, row.y + row.height / 2);
      await page.waitFor(`document.querySelector(".total .own") !== null`, "the site's graph");
      const { line, own } = await page.evaluate<{ line: string; own: string }>(`(() => {
        const row = document.querySelector(".sites li:nth-child(2) .site");
        const line = [...document.querySelectorAll(".total-line")].find((l) => l.checkVisibility());
        return { line: [...line.children].map((el) => el.textContent).join(),
          own: [".nm", ".v", ".c"].map((q) => row.querySelector(q).textContent).join() }; })()`);
      if (line !== own) return `the graph says "${line}", the row "${own}"`;
      const off = await wrong(page, 11);
      if (off !== null && !off.startsWith("All visits")) return off;
      await page.hover(5, 5);
      await page.waitFor(`document.querySelector(".total .own") === null`, "all sites");
      const all = await wrong(page, 11);
      if (all !== null) return all;
      await press(page, 11, false);
      await page.hover(5, 5);
      await settled(page);
      const after = await screen(page);
      return after === before ? null : apart(before, after);
    },
  },
  {
    what: "R538: 1440 mouse and keys: a row pointed at lights its part of every column where rows are parts of the graph, without a request",
    run: async (page, urls) => {
      await wide(page);
      /** Each column's lit part against the row's share of it. */
      const lit = `((row) => {
        const own = row.dataset.days.split(" ").map(Number);
        const all = document.querySelector("[data-graph]").dataset.days.split(" ").map(Number);
        return [...document.querySelectorAll("[data-graph] .col")].map((column, i) => {
          const part = column.querySelector(".lit")?.getBoundingClientRect().height ?? 0;
          const bar = column.querySelector(".bar").getBoundingClientRect().height;
          return Math.abs(part - (all[i] ? (bar * own[i]) / all[i] : 0)) < 1; }).every(Boolean)
          && document.querySelectorAll(".lit").length > 0; })`;
      const parts = `document.querySelectorAll(".lit").length`;
      for (const { path, lights } of SCREENS) {
        await page.navigate(`${urls.normal}${path}`);
        await settled(page);
        const before = await quiet(page);
        const rows = `:is(.src, .page-row)[data-days]`;
        const box = await page.box(rows);
        await page.hover(box.x + 20, box.y + box.height / 2);
        await settled(page);
        const right = lights
          ? await page.evaluate<boolean>(`${lit}(document.querySelector("${rows}"))`)
          : (await page.evaluate<number>(parts)) === 0;
        if (!right) return `${path}: the parts are not the row's`;
        if ((await page.evaluate<number>(ASKED)) !== before)
          return `${path}: it asked for something`;
        await page.hover(5, 5);
        await settled(page);
        if ((await page.evaluate<number>(parts)) !== 0) return `${path}: a part stays lit`;
      }
      await page.navigate(`${urls.normal}/sites/example.com`);
      await page.press("Tab", 9);
      await page.evaluate(`document.querySelector("a.src").focus()`);
      if ((await page.evaluate<number>(parts)) === 0) return "a row reached by keys lights nothing";
      await press(page, 4, false);
      const { x, y, width, height } = await page.box("a.src");
      await page.hover(x + width / 2, y + height / 2);
      return (await page.evaluate<number>(parts)) === 0
        ? null
        : "a part is lit beside the day read";
    },
  },
  {
    what: "R530, R532: 390 touch: the label of a day covers no words that show, beside sites that are new too",
    run: async (page, urls) => {
      await phone(page);
      for (const { path } of SCREENS) {
        if (path === "/") continue;
        await page.navigate(`${urls.normal}${path}`);
        await settled(page);
        for (const back of [0, 11, 29]) {
          await press(page, back, true);
          const covered = await page.evaluate<string | null>(`(() => {
            const tag = document.querySelector("[data-graph] .tag").getBoundingClientRect();
            if (tag.width === 0) return "no label";
            const words = document.createTreeWalker(document.querySelector(".hero"), NodeFilter.SHOW_TEXT);
            while (words.nextNode()) {
              const { textContent, parentElement } = words.currentNode;
              if (textContent.trim() === "" || !parentElement.checkVisibility({ visibilityProperty: true })) continue;
              const range = document.createRange();
              range.selectNodeContents(words.currentNode);
              for (const r of range.getClientRects())
                if (r.width > 1 && r.left < tag.right && r.right > tag.left && r.top + 2 < tag.bottom && r.bottom - 2 > tag.top) return textContent;
            }
            return null; })()`);
          if (covered !== null) return `${path}, ${back} back: it covers "${covered}"`;
          await press(page, back, true);
        }
      }
      return null;
    },
  },
];

export const dayScreen: Screen<Urls> = {
  name: "day",
  start: async (root) => {
    const states = await startStates(root);
    return { context: states.urls, stop: states.stop };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(dayScreen);
