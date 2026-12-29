// Drives Overview in a headless Chromium: the seeded preview, and seeded stores for the first run and
// the wait for a first visit (V11), a site that waits among others, few and many sites (V12) and the
// first weeks of counting; with touch at 390 px, and with mouse and keys at 1440 px (R513, R514, R520
// to R525, R541d). One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run home [--shots <dir>]
//
// `--shots <dir>` also writes Overview in each state at both widths in both themes, for comparing
// with V1, V11 and V12 in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PREVIEW_SITES } from "../src/preview";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { MANY_SITES, NEW_SITE, startStates, type Urls } from "./states";

type Scheme = "light" | "dark";
type Check = ScreenCheck<Urls>;

async function size(page: Page, width: number, height: number, touch = width < 1000) {
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height },
    deviceScaleFactor: touch ? 2 : 1,
    mobile: touch,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
}
const phone = (page: Page) => size(page, 390, 844);
const wide = (page: Page) => size(page, 1440, 900);

/** The colour scheme; without `moving` everything ends at once, as with reduced motion. */
async function media(page: Page, scheme: Scheme, moving = false): Promise<void> {
  await page.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: scheme },
      { name: "prefers-reduced-motion", value: moving ? "no-preference" : "reduce" },
    ],
  });
}

async function middle(page: Page, selector: string): Promise<[number, number]> {
  const { x, y, width, height } = await page.box(selector);
  return [x + width / 2, y + height / 2];
}
const click = async (page: Page, selector: string) => page.click(...(await middle(page, selector)));
const hover = async (page: Page, selector: string) => page.hover(...(await middle(page, selector)));

const row = (at: number) => `.sites li:nth-child(${at}) .site`;
const SUMMARY = ".total summary";

/** Whether the graph of all visits shows, and where the line over it stands. */
const total = (page: Page) =>
  page.evaluate<{ shown: boolean; top: number; bottom: number; fixed: boolean }>(`(() => {
    const line = document.querySelector("${SUMMARY}").getBoundingClientRect();
    return { shown: document.querySelector(".total .plot").checkVisibility({ contentVisibilityAuto: true, opacityProperty: true }),
      top: Math.round(line.top), bottom: Math.round(line.bottom),
      fixed: getComputedStyle(document.querySelector(".total")).position === "fixed" };
  })()`);

/** What the graph beside the list shows: its line, its colour, its days and its scale. */
interface Beside {
  readonly line: string;
  readonly own: string;
  readonly heights: string;
  readonly scale: string;
}
const beside = (page: Page) =>
  page.evaluate<Beside>(`(() => {
    const graph = document.querySelector(".total [data-graph]");
    return { line: [...document.querySelectorAll(".total-line")].filter((l) => l.checkVisibility()).map((l) => l.innerText.replace(/\\s+/g, " ")).join("|"),
      own: [...graph.classList].filter((c) => c === "own" || c.startsWith("site-")).join(" "),
      heights: [...graph.querySelectorAll(".col")].map((c) => c.className + parseFloat(c.querySelector(".bar").getAttribute("height")).toFixed(1)).join(),
      scale: [...graph.querySelectorAll(".scale text")].map((t) => t.textContent).join() };
  })()`);

/** What the graph should show for a row, from the days the row carries. */
const ofRow = (page: Page, selector: string) =>
  page.evaluate<Beside>(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    const days = row.dataset.days.split(" ");
    const most = Math.max(1, ...days.map((d) => Number(d) || 0));
    const text = (part) => row.querySelector(part).textContent;
    const last = days.length - 1;
    return { line: [text(".nm"), text(".v"), text(".c")].filter(Boolean).join(" "),
      own: ["own", [...row.classList].find((c) => c.startsWith("site-"))].sort().join(" "),
      heights: days.map((d, i) => ["col", d === "-" ? "none" : d === "0" ? "zero" : "", i === last ? "now" : ""].filter(Boolean).sort().join(" ") + ((Number(d) || 0) / most * 100).toFixed(1)).join(),
      scale: row.dataset.scale.split(" ").filter(Boolean).map((l) => l.split(":")[0]).join() };
  })()`);
/** Classes in one order: the page adds them as they come. */
const sorted = (seen: Beside): Beside => ({
  ...seen,
  own: seen.own.split(" ").sort().join(" "),
  heights: seen.heights
    .split(",")
    .map((one) => {
      const [, cls = "", height = ""] = /^([a-z ]+?)([\d.]+)$/.exec(one) ?? [];
      return cls.split(" ").sort().join(" ") + height;
    })
    .join(),
});
const same = (a: Beside, b: Beside) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** Waits until the graph shows something; null once it does, else what it shows. */
async function turned(page: Page, want: Beside, what: string): Promise<string | null> {
  const end = Date.now() + 3_000;
  let seen = await beside(page);
  while (!same(seen, want) && Date.now() < end) {
    await Bun.sleep(40);
    seen = await beside(page);
  }
  return same(seen, want) ? null : `${what}: the graph shows ${JSON.stringify(sorted(seen))}`;
}

/** The first letters of the sites, in order. */
const order = (page: Page) =>
  page.evaluate<string>(
    `[...document.querySelectorAll(".site .nm")].map((n) => n.textContent).join()`,
  );
const HERE = "location.pathname + location.search";
const at = (page: Page, path: string) =>
  page.waitFor(`${HERE} === ${JSON.stringify(path)} && document.readyState === "complete"`, path);
const visible = (page: Page, selector: string) =>
  page.evaluate<number>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.checkVisibility()).length`,
  );

const CHECKS: Check[] = [
  {
    what: "R520: 390 touch: a row for each site with letter, name, visits, bar and change; the change stands at the end, every bar ends on one line, as far under its name with a change as without",
    run: async (page, urls) => {
      await phone(page);
      await media(page, "light");
      await page.navigate(`${urls.normal}/`);
      const seen = await page.evaluate<{
        rows: number;
        ends: number[];
        edges: number[];
        low: number;
      }>(`(() => {
        const rows = [...document.querySelectorAll(".site")];
        const right = (e) => Math.round(e.getBoundingClientRect().right);
        return { rows: rows.filter((r) => ["letter", "nm", "v", "bar", "c"].every((c) => r.querySelector("." + c)?.checkVisibility())).length,
          ends: [...new Set(rows.map((r) => right(r.querySelector(".bar"))))],
          edges: [...new Set(rows.flatMap((r) => [right(r.querySelector(".v")), right(r.querySelector(".c"))]))],
          low: Math.min(...rows.map((r) => r.getBoundingClientRect().height)) };
      })()`);
      if (seen.rows !== PREVIEW_SITES) return `${seen.rows} whole rows for ${PREVIEW_SITES} sites`;
      if (seen.ends.length !== 1) return `bars end at ${seen.ends.join()} px`;
      if (seen.edges.length !== 1) return `figures and changes end at ${seen.edges.join()} px`;
      if (seen.low < 62) return `a row is ${seen.low} px high`;
      // Some of these have no change to say.
      await page.navigate(`${urls.many}/`);
      const under = await page.evaluate<
        number[]
      >(`[...new Set([...document.querySelectorAll(".site")]
        .filter((r) => r.checkVisibility())
        .map((r) => Math.round(r.querySelector(".bar").getBoundingClientRect().top - r.querySelector(".nm").getBoundingClientRect().top)))]`);
      return under.length === 1 ? null : `bars stand ${under.join(" and ")} px under their names`;
    },
  },
  {
    what: "R514: both widths: a bar is as wide as its visits against the largest figure, and its mark stands at the visits before",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        await set(page);
        await page.navigate(`${urls.normal}/`);
        const fault = await page.evaluate<string | null>(`(() => {
          const figure = (text) => Number(text.replace(/\\D/g, "")) || 0;
          const rows = [...document.querySelectorAll(".site[data-days]")].map((r) => {
            const now = figure(r.querySelector(".v").textContent);
            const width = (c) => r.querySelector(".bar ." + c)?.getBoundingClientRect().width ?? 0;
            return { name: r.querySelector(".nm").textContent, now, all: r.querySelector(".bar").getBoundingClientRect().width,
              drawn: Math.max(width("kept"), width("gained")), mark: width("was"), change: r.querySelector(".c").textContent };
          });
          const most = rows[0].now / (rows[0].drawn / rows[0].all);
          for (const r of rows) {
            if (Math.abs(r.drawn - r.all * r.now / most) > 1) return r.name + ": the bar is " + r.drawn + " px";
            if ((r.mark > 0) !== /more|fewer|same/.test(r.change)) return r.name + ": a mark beside " + r.change;
          }
          return null;
        })()`);
        if (fault !== null) return fault;
      }
      return null;
    },
  },
  {
    what: "R522: 390 touch: the line of the total stands at the foot; a tap opens the graph under it and the rows move up, a second one closes it",
    run: async (page, urls) => {
      await phone(page);
      await media(page, "dark");
      await page.navigate(`${urls.normal}/`);
      const heights = () =>
        page.evaluate<number>(`document.querySelector(".site").getBoundingClientRect().height`);
      const closed = await total(page);
      const tall = await heights();
      if (closed.shown || closed.top !== 702) return `closed: ${JSON.stringify(closed)}`;
      await page.tapOn(SUMMARY);
      await page.waitFor(`document.querySelector(".total details").open`, "the graph to open");
      const open = await total(page);
      if (!open.shown || open.top !== 425) return `open: ${JSON.stringify(open)}`;
      if ((await heights()) >= tall) return "the rows keep their height";
      // The last row comes up over the line.
      await page.evaluate("scrollTo(0, document.body.scrollHeight)");
      const last = await page.evaluate<number>(
        `document.querySelector(".sites li:last-child").getBoundingClientRect().bottom`,
      );
      if (last > open.top) return `the last row ends at ${last} px, the line starts at ${open.top}`;
      await page.tapOn(SUMMARY);
      const again = await total(page);
      return again.shown || again.top !== closed.top ? `again: ${JSON.stringify(again)}` : null;
    },
  },
  {
    what: "R522: 390 keys: Enter opens and closes the graph; closed, nothing in it is reached",
    run: async (page, urls) => {
      await phone(page);
      await page.navigate(`${urls.normal}/`);
      const on = () =>
        page.evaluate<string>(
          `document.activeElement.className + document.activeElement.localName`,
        );
      await page.evaluate(`document.querySelector("${SUMMARY}").focus()`);
      await page.press("Tab", 9);
      if ((await on()).includes("plot")) return "the closed graph has the focus";
      await page.evaluate(`document.querySelector("${SUMMARY}").focus()`);
      await page.press("Enter", 13, "\r");
      if (!(await total(page)).shown) return "Enter did not open it";
      await page.press("Tab", 9);
      if (!(await on()).includes("plot")) return `after Tab the focus is on ${await on()}`;
      await page.evaluate(`document.querySelector("${SUMMARY}").focus()`);
      await page.press("Enter", 13, "\r");
      return (await total(page)).shown ? "Enter did not close it" : null;
    },
  },
  {
    what: "R522: with fewer than 4 sites the graph comes open above 620 px of height and closed up to there; from 4 on closed",
    run: async (page, urls) => {
      for (const [url, height, open] of [
        [urls.day4, 844, true],
        [urls.day4, 621, true],
        [urls.day4, 620, false],
        [urls.day4, 390, false],
        [urls.mixed, 844, false],
      ] as const) {
        await size(page, 390, height);
        await page.navigate(`${url}/`);
        const { shown } = await total(page);
        if (shown !== open) return `${height} px high: ${shown ? "open" : "closed"}`;
      }
      return null;
    },
  },
  {
    what: "R522: opened or closed by the reader it stays so on the way through the app, until that is loaded again",
    run: async (page, urls) => {
      await phone(page);
      await page.navigate(`${urls.normal}/`);
      await page.tapOn(SUMMARY);
      await page.tapOn('.tabs a[href="/sources"]');
      await at(page, "/sources");
      await page.tapOn(".tabs a:first-child");
      await at(page, "/");
      if (!(await total(page)).shown) return "closed after Sources";
      await page.tapOn('.lengths a[href*="r=7d"]');
      await at(page, "/?r=7d");
      if (!(await total(page)).shown) return "closed with another range";
      await page.navigate(`${urls.normal}/`);
      return (await total(page)).shown ? "open after a load" : null;
    },
  },
  {
    what: "R522a: under 500 px of height the line stands under the sites and moves with them; from 500 on at the foot",
    run: async (page, urls) => {
      for (const [height, fixed] of [
        [499, false],
        [500, true],
      ] as const) {
        await size(page, 852, height);
        await page.navigate(`${urls.normal}/`);
        const seen = await total(page);
        if (seen.fixed !== fixed) return `${height} px: ${JSON.stringify(seen)}`;
        const last = await page.evaluate<number>(
          `document.querySelector(".sites").getBoundingClientRect().bottom`,
        );
        if (!fixed && seen.top < last) return `${height} px: the line covers the sites`;
      }
      return null;
    },
  },
  {
    what: "R506: without script the rows lead to their sites, the graph opens and closes, the order can be chosen and all sites shown",
    run: async (page, urls) => {
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        await phone(page);
        await page.navigate(`${urls.many}/`);
        await page.tapOn(SUMMARY);
        if ((await total(page)).top > 500) return "the graph did not open";
        await page.tapOn(SUMMARY);
        await page.tapOn("[popovertarget=dialog-order]");
        await page.tapOn('#dialog-order .choice[href*="order=name"]');
        await at(page, "/?order=name");
        const names = (await order(page)).split(",");
        if (names.join() !== [...names].sort((a, b) => a.localeCompare(b)).join())
          return `by name: ${names.join()}`;
        await wide(page);
        await page.navigate(`${urls.many}/`);
        if ((await visible(page, ".total .plot")) !== 1) return "a wide screen has no graph";
        await click(page, ".more-sites summary");
        const rows = await visible(page, ".site");
        if (rows !== MANY_SITES) return `${rows} rows of ${MANY_SITES}`;
        await click(page, row(2));
        await page.waitFor(`document.body.dataset.screen === "site"`, "the site");
        return null;
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
    },
  },
  {
    what: "R520: past 8 rows one button shows all sites and is gone; by keys the focus goes on to the first row it opened",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        await set(page);
        await page.navigate(`${urls.many}/`);
        const button = ".more-sites summary";
        const words = await page.evaluate<string>(`document.querySelector("${button}").innerText`);
        if (words !== `Show all ${MANY_SITES} sites`) return `the button reads "${words}"`;
        if ((await visible(page, ".site")) !== 8) return `${await visible(page, ".site")} rows`;
        await page.evaluate(`document.querySelector("${button}").focus()`);
        await page.press("Enter", 13, "\r");
        if ((await visible(page, ".site")) !== MANY_SITES) return "not all of them show";
        if ((await visible(page, button)) !== 0) return "the button is still there";
        const on = await page.evaluate<number>(
          `[...document.querySelectorAll(".site")].indexOf(document.activeElement)`,
        );
        if (on !== 8) return `the focus is on row ${on + 1}`;
      }
      // When wide the graph stays in sight beside the long list.
      await page.evaluate("scrollTo(0, 500)");
      const top = await page.evaluate<number>(
        `document.querySelector(".total").getBoundingClientRect().top`,
      );
      return top === 20 ? null : `the graph stands at ${top} px`;
    },
  },
  {
    what: "R521: the order chosen stays on the way through the other screens and back, with another range too, until the app is loaded again",
    run: async (page, urls) => {
      await phone(page);
      await page.navigate(`${urls.normal}/`);
      const first = await order(page);
      await page.tapOn("[popovertarget=dialog-order]");
      await page.tapOn('#dialog-order .choice[href*="order=name"]');
      await at(page, "/?order=name");
      const named = await order(page);
      if (named === first) return "the order did not change";
      if ((await visible(page, "#dialog-order")) !== 0) return "the choice is still open";
      await page.tapOn(".tabs a:nth-child(2)");
      await at(page, "/sources");
      await page.tapOn('.lengths a[href*="r=7d"]');
      await at(page, "/sources?r=7d");
      await page.tapOn(".tabs a:first-child");
      await at(page, "/?order=name&r=7d");
      if ((await order(page)) !== named) return `after Sources: ${await order(page)}`;
      await page.tapOn(row(2));
      await page.waitFor(`document.body.dataset.screen === "site"`, "the site");
      await page.tapOn(".head [data-back]");
      await at(page, "/?order=name&r=7d");
      // The most visits again: the address is plain, and so are the links to it.
      await page.tapOn("[popovertarget=dialog-order]");
      await page.tapOn('#dialog-order .choice:not([href*="order="])');
      await at(page, "/?r=7d");
      await page.tapOn(".tabs a:nth-child(3)");
      await at(page, "/pages?r=7d");
      await page.tapOn(".tabs a:first-child");
      await at(page, "/?r=7d");
      await page.navigate(`${urls.normal}/?order=change`);
      await page.navigate(`${urls.normal}/pages`);
      const href = await page.evaluate<string>(
        `document.querySelector(".tabs a").getAttribute("href")`,
      );
      return href === "/" ? null : `loaded again, Overview is at ${href}`;
    },
  },
  {
    what: "R523: 1440 mouse: a row pointed at has the graph, with its line, colour and scale and no request; leaving it gives the graph back",
    run: async (page, urls) => {
      await wide(page);
      await media(page, "light", true);
      await page.navigate(`${urls.normal}/`);
      await page.hover(5, 895);
      const all = await beside(page);
      if (!all.line.startsWith("All visits ")) return `the line reads "${all.line}"`;
      await Bun.sleep(1_500);
      const asked = `performance.getEntriesByType("resource").length`;
      const before = await page.evaluate<number>(asked);
      for (const n of [2, 3]) {
        const want = await ofRow(page, row(n));
        await hover(page, row(n));
        const fault = await turned(page, want, `row ${n}`);
        if (fault !== null) return fault;
      }
      await hover(page, ".caption");
      const fault = await turned(page, all, "after leaving");
      if (fault !== null) return fault;
      if ((await page.evaluate<number>(asked)) !== before) return "something was asked for";
      // Only passed over: nothing turns.
      await hover(page, row(4));
      await page.hover(5, 895);
      await Bun.sleep(30);
      if (!same(await beside(page), all)) return "passing over a row turned the graph";
      await hover(page, row(2));
      await Bun.sleep(150);
      await click(page, row(2));
      await page.waitFor(`document.body.dataset.screen === "site"`, "the site");
      await page.hover(5, 895);
      await page.evaluate("setTimeout(() => history.back()), true");
      await at(page, "/");
      return turned(page, all, "after Back");
    },
  },
  {
    what: "R523: 1440 keys: a row in focus has the graph; the focus gone, it is that of all sites again",
    run: async (page, urls) => {
      await wide(page);
      await media(page, "dark");
      await page.navigate(`${urls.normal}/`);
      await page.hover(5, 895);
      const all = await beside(page);
      await page.evaluate(`document.querySelector("[popovertarget=dialog-order]").focus()`);
      for (let i = 0; i < 12; i += 1) {
        await page.press("Tab", 9);
        if (await page.evaluate<boolean>(`document.activeElement.matches(".site")`)) break;
      }
      const first = await turned(page, await ofRow(page, row(1)), "row 1");
      if (first !== null) return first;
      await page.press("Tab", 9);
      const second = await turned(page, await ofRow(page, row(2)), "row 2");
      if (second !== null) return second;
      await page.evaluate("document.activeElement.blur()");
      return turned(page, all, "after the focus");
    },
  },
  {
    what: "R523: a site that waits, a wide touch screen and a phone turn nothing; a tap opens the site",
    run: async (page, urls) => {
      await wide(page);
      await page.navigate(`${urls.stopped}/`);
      await page.hover(5, 895);
      const all = await beside(page);
      const last = await page.evaluate<string>(
        `[...document.querySelectorAll(".site")].at(-1).textContent`,
      );
      if (!last.includes(NEW_SITE) || !last.includes("Waiting for its first visit"))
        return `the last row reads "${last}"`;
      await hover(page, ".site.waits");
      await Bun.sleep(200);
      if (!same(await beside(page), all)) return "the site that waits turned the graph";
      for (const [width, height] of [
        [1180, 820],
        [390, 844],
      ] as const) {
        await size(page, width, height, true);
        await page.navigate(`${urls.normal}/`);
        await page.tapOn(row(2));
        await page.waitFor(`document.body.dataset.screen === "site"`, `${width}: the site`);
      }
      return null;
    },
  },
  {
    what: "R523: 1440 mouse: newer figures keep the graph on the site pointed at, and all visits come back after it",
    run: async (page, urls) => {
      await wide(page);
      await page.navigate(`${urls.normal}/`);
      await hover(page, row(2));
      const want = await ofRow(page, row(2));
      const before = await turned(page, want, "row 2");
      if (before !== null) return before;
      await page.evaluate(`(() => {
        const real = window.fetch, now = Date.now;
        Date.now = () => now() + 20_000;
        window.fetch = async (href, options) => {
          const text = await (await real(href, options)).text();
          return new Response(text.replaceAll(">All visits<", ">All of them<"), { headers: { "content-type": "text/html" } });
        };
        document.dispatchEvent(new Event("visibilitychange"));
      })()`);
      await page.waitFor(
        `document.querySelector("${SUMMARY} .name").textContent === "All of them"`,
        "the newer figures",
      );
      const after = await turned(page, want, "after the refresh");
      if (after !== null) return after;
      await page.hover(5, 895);
      await page.waitFor(
        `document.querySelector(".total-line").innerText.startsWith("All of them")`,
        "all visits again",
      );
      return (await visible(page, ".total-line")) === 1 ? null : "two lines stand over the graph";
    },
  },
  {
    what: "V1: from 1,000 px on the graph stands beside the list, both on one ground, and nothing is wider than the screen or runs into the next thing",
    run: async (page, urls) => {
      for (const width of [320, 360, 390, 820, 999, 1000, 1100, 1180, 1280, 1440, 1760]) {
        await size(page, width, width < 600 ? 780 : 900);
        for (const url of [urls.normal, urls.many, urls.stopped]) {
          await page.navigate(`${url}/`);
          const seen = await page.evaluate<{
            over: number;
            list: number;
            plot: number;
            clash: string;
          }>(`(() => {
            const box = (s) => document.querySelector(s).getBoundingClientRect();
            const clash = [...document.querySelectorAll(".site")].find((r) => {
              const [name, value] = [r.querySelector(".nm"), r.querySelector(".v")];
              return value && name.getBoundingClientRect().right > value.getBoundingClientRect().left;
            });
            const words = [...document.querySelectorAll(".total .col small")].filter((s) => s.checkVisibility()).map((s) => s.getBoundingClientRect());
            const dates = words.some((w, i) => i > 0 && w.left < words[i - 1].right + 4);
            return { over: document.documentElement.scrollWidth - innerWidth,
              list: Math.round(box(".sites").right), plot: Math.round(box(".total .plot").left),
              clash: clash ? clash.textContent : dates ? "the dates" : "" };
          })()`);
          if (seen.over > 0) return `${width}: ${seen.over} px too wide`;
          if (seen.clash !== "") return `${width}: ${seen.clash} run into each other`;
          if (width >= 1000 !== seen.plot > seen.list)
            return `${width}: the list ends at ${seen.list}, the graph starts at ${seen.plot}`;
        }
      }
      return null;
    },
  },
  {
    what: "V1: a long name is cut before its figure, at both widths",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        await set(page);
        await page.navigate(`${urls.normal}/`);
        const fault = await page.evaluate<string | null>(`(() => {
          const row = document.querySelector("${row(1)}");
          row.querySelector(".nm").textContent = "a".repeat(60) + ".example.com";
          const [name, value, change] = [".nm", ".v", ".c"].map((s) => row.querySelector(s).getBoundingClientRect());
          if (name.right > value.left) return "the name runs into the figure";
          if (innerWidth >= 1000 && name.right > change.left) return "the name runs into the change";
          return document.documentElement.scrollWidth > innerWidth ? "the page is too wide" : null;
        })()`);
        if (fault !== null) return fault;
      }
      return null;
    },
  },
  {
    what: "V1: the two lists under the graph are there when wide and not on a phone; a page opens at the same range",
    run: async (page, urls) => {
      await phone(page);
      await page.navigate(`${urls.normal}/?r=7d`);
      if ((await visible(page, ".sheet")) !== 0) return "a phone has the lists";
      await wide(page);
      await page.navigate(`${urls.normal}/?r=7d`);
      const seen = await page.evaluate<{
        cards: string[];
        list: number;
        second: number;
        plot: number;
      }>(`(() => {
        const cards = [...document.querySelectorAll(".sheet > .sec")];
        return { cards: cards.map((c) => c.dataset.part), list: cards.length,
          second: cards[1].querySelector("h2").getBoundingClientRect().left,
          plot: document.querySelector(".total .plot").getBoundingClientRect().left };
      })()`);
      if (seen.cards.join() !== "referrer,pages") return `the cards are ${seen.cards.join()}`;
      if (Math.abs(seen.second - seen.plot) > 1)
        return "the second card does not stand under the graph";
      const link = "[data-part=pages] a.page-row";
      const href = await page.evaluate<string>(
        `document.querySelector("${link}").getAttribute("href")`,
      );
      await click(page, link);
      await at(page, href);
      return href.endsWith("?r=7d") ? null : `it leads to ${href}`;
    },
  },
  {
    what: "R524: without a site and before the first visit each place says so, at both widths; the button leads on, the code is copied",
    run: async (page, urls) => {
      for (const set of [phone, wide]) {
        await set(page);
        for (const path of ["/", "/sources", "/pages"]) {
          for (const [url, words] of [
            [urls.empty, "No sites yet"],
            [urls.waiting, "Waiting for the first visit"],
          ] as const) {
            await page.navigate(`${url}${path}`);
            const said = await page.evaluate<string>(
              `document.querySelector(".notice-words").textContent`,
            );
            if (said !== words) return `${path}: it says "${said}"`;
          }
        }
        await page.evaluate(`(() => {
          Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } }, configurable: true });
        })()`);
        await page.evaluate(`document.querySelector(".to-paste [data-copy]").click()`);
        await page.waitFor(
          `document.querySelector(".to-paste .main-btn").innerText === "Copied"`,
          "Copied",
        );
        const copied = await page.evaluate<string>("window.copied");
        if (!/^<script defer src="[^"]+\/count\.js"><\/script>$/.test(copied))
          return `copied "${copied}"`;
      }
      await page.navigate(`${urls.empty}/`);
      await click(page, ".notice .main-btn");
      await page.waitFor(`document.querySelector("#dialog-add:modal") !== null`, "Add a site");
      return null;
    },
  },
  {
    what: "R525: from the first day on the graph has the whole range, the days before it not counted",
    run: async (page, urls) => {
      for (const [url, bars, counted] of [
        [`${urls.day1}/`, 30, 1],
        [`${urls.day4}/`, 30, 4],
        [`${urls.week3}/`, 30, 19],
        [`${urls.week3}/?r=12m`, 12, 1],
        [`${urls.mixed}/`, 30, 30],
      ] as const) {
        await page.navigate(url);
        const seen = await page.evaluate<{ bars: number; counted: number; off: boolean }>(`({
          bars: document.querySelectorAll(".col").length,
          counted: document.querySelectorAll(".col:not(.none)").length,
          off: document.querySelector(".step:first-child").matches("[disabled]") })`);
        const { pathname, search } = new URL(url);
        const where = `${pathname}${search}`;
        if (seen.bars !== bars) return `${where}: ${seen.bars} bars, want ${bars}`;
        if (seen.counted !== counted) return `${where}: ${seen.counted} counted, want ${counted}`;
        if (seen.off !== (counted !== 30)) return `${where}: earlier is ${seen.off ? "off" : "on"}`;
      }
      return null;
    },
  },
  {
    what: "R573: no blocked script or style and no foreign request in any state of Overview",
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
  for (const width of [390, 1440]) {
    await (width === 390 ? phone : wide)(page);
    for (const theme of ["light", "dark"] as const) {
      await media(page, theme);
      for (const [name, url] of Object.entries(urls)) {
        await page.navigate(`${url}/`);
        await page.evaluate("document.fonts.ready.then(() => true)");
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `home-${name}-${width}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
}

/** Overview in each of its states. */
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
