// Drives Sources and a source's screen on the seeded preview in a headless Chromium (R414 to R417,
// R541): the lists and the button that opens the rest of one, the rows that lead to a source, its way
// back, the layout from 320 to 1760 px with the longest name, and what it says with no connection. One
// PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run source

import { MAX_CAMPAIGN } from "../src/ingest/rules/campaign";
import type { Page } from "./browser";
import { type Check, runScreen, type Screen } from "./screen";
import { STOPPED_SITE, startStates, type Urls } from "./states";
import { sizeTo } from "./views";

const SITE = "/sites/example.com";
const DOCS = `${SITE}/pages/docs`;
const GOOGLE = `${SITE}/referrer?name=Google`;
/** Lists with more rows than they first show: 13 referrers, 12 countries, 9 campaigns. */
const LONG = `/sources?site=${STOPPED_SITE}&r=12m`;

const at = (page: Page, path: string, what: string) =>
  page.waitFor(
    `location.pathname + location.search === ${JSON.stringify(path)} && document.readyState === "complete"
      && (document.body.dataset.screen !== "source" || document.querySelector("h1 .tt").textContent === "Google")`,
    what,
  );
const stayed = (page: Page) => page.evaluate<boolean>("window.stayed === true");
const goBack = (page: Page) => page.evaluate("setTimeout(() => history.back()), true");
/** Opens an address with a mark on the window, which a page load loses. */
async function start(page: Page, url: string, width: 390 | 1280 = 390) {
  await sizeTo(page, width, 1);
  await page.navigate(url);
  await page.evaluate("window.stayed = true");
}
/** The end of a row, over its share: far from the name. */
async function rowEnd(page: Page, href: string): Promise<{ x: number; y: number }> {
  const row = await page.box(`a.src[href="${href}"]`);
  return { x: row.x + row.width - 6, y: row.y + 6 };
}
/** How many rows of a list are drawn. */
const drawn = (page: Page, part: string) =>
  page.evaluate<number>(
    `[...document.querySelectorAll("[data-part=${part}] .src")].filter((r) => r.checkVisibility()).length`,
  );
/** What the button of a list says; null without one. */
const button = (page: Page, part: string) =>
  page.evaluate<string | null>(
    `(() => { const s = document.querySelector("[data-part=${part}] .rest summary");
      return s?.checkVisibility() ? s.textContent : null; })()`,
  );
/** Opens the page anew at once, as it does when it is seen again after a while. */
const refresh = (page: Page) =>
  page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 10_000;
    document.dispatchEvent(new Event("visibilitychange")); })()`);

const CHECKS: Check<Urls>[] = [
  {
    what: "R541c: 390 touch: a list shows its first rows; a tap on the button opens the rest in place, and a refresh leaves it open",
    run: async (page, { stopped }) => {
      await start(page, `${stopped}${LONG}`);
      const lists = [
        ["referrer", 8, 13, "Show 5 more"],
        ["country", 8, 12, "Show 4 more"],
        ["campaign", 6, 9, "Show 3 more"],
      ] as const;
      for (const [part, first, all, words] of lists) {
        const before = [await drawn(page, part), await button(page, part)];
        if (before[0] !== first || before[1] !== words) return `${part}: ${before.join(", ")}`;
        const box = await page.box(`[data-part=${part}] .rest summary`);
        if (box.height < 44) return `${part}: a button of ${box.height} px`;
        const y = await page.evaluate<number>("scrollY");
        await page.tap(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitFor(
          `document.querySelector("[data-part=${part}] .rest details").open`,
          part,
        );
        if ((await page.evaluate<number>("scrollY")) !== y) return `${part}: the page scrolled`;
        const after = [await drawn(page, part), await button(page, part)];
        if (after[0] !== all || after[1] !== null) return `${part} opened: ${after.join(", ")}`;
      }
      await refresh(page);
      await Bun.sleep(500);
      for (const [part, , all] of lists)
        if ((await drawn(page, part)) !== all) return `a refresh closed ${part}`;
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "R541c, R506: 1280: Enter on the button puts the focus on the first row it opened; without script it opens too",
    run: async (page, { stopped }) => {
      await start(page, `${stopped}${LONG}`, 1280);
      const summary = `document.querySelector("[data-part=country] .rest summary")`;
      await page.evaluate(`${summary}.focus()`);
      await page.press("Enter", 13, "\r");
      const name = await page.evaluate<string>(
        `document.activeElement.querySelector(".nm")?.textContent ?? document.activeElement.tagName`,
      );
      if (name !== "Poland") return `the focus is on ${name}`;
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        await page.navigate(`${stopped}${LONG}`);
        const box = await page.box("[data-part=country] .rest summary");
        await page.click(box.x + box.width / 2, box.y + box.height / 2);
        const rows = await drawn(page, "country");
        return rows === 12 ? null : `${rows} rows without script`;
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
    },
  },
  {
    what: "R541: the parts of Sources stand as the frames have them at each width",
    run: async (page, { normal }) => {
      const layouts = [
        [390, "referrer / campaign / country / devices"],
        [820, "referrer / campaign / country / devices"],
        [1000, "referrer country / devices / campaign"],
        [1280, "referrer country / devices / campaign"],
        [1440, "referrer country devices / campaign"],
        [1760, "referrer country devices / campaign"],
      ] as const;
      for (const [width, want] of layouts) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 1000,
        });
        await page.navigate(`${normal}/sources`);
        const seen = await page.evaluate<string>(`(() => {
          const rows = new Map();
          for (const s of document.querySelectorAll(".sheet > [data-part]")) {
            const { x, y } = s.getBoundingClientRect();
            rows.set(y, [...(rows.get(y) ?? []), [x, s.dataset.part]]);
          }
          return [...rows].sort((a, b) => a[0] - b[0])
            .map(([, row]) => row.sort((a, b) => a[0] - b[0]).map(([, part]) => part).join(" ")).join(" / ");
        })()`);
        if (seen !== want) return `${width} px: ${seen}`;
      }
      return null;
    },
  },
  {
    what: "390 touch: a tap anywhere on a site's row opens its source in place; Back returns to the site as it was seen, also after another range",
    run: async (page, { normal }) => {
      await start(page, `${normal}${SITE}?r=7d`);
      const p = await rowEnd(page, `${GOOGLE}&r=7d`);
      await page.tap(p.x, p.y);
      await at(page, `${GOOGLE}&r=7d`, "Google at 7 days");
      if ((await page.evaluate<number>("scrollY")) !== 0) return "it does not open at the top";
      await page.tapOn('.lengths a[href*="r=12m"]');
      await at(page, `${GOOGLE}&r=12m`, "Google at 12 months");
      await page.tapOn(".head [data-back]");
      await at(page, `${SITE}?r=7d`, "the site at 7 days");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: from a page's row, the heading's Back and the browser's both return to the page",
    run: async (page, { normal }) => {
      await start(page, `${normal}${DOCS}`);
      const link = `${GOOGLE}&page=%2Fdocs`;
      await page.tapOn(`a.src[href="${link}"]`);
      await at(page, link, "Google from /docs");
      await goBack(page);
      await at(page, DOCS, "/docs by Back");
      await page.tapOn(`a.src[href="${link}"]`);
      await at(page, link, "Google again");
      await page.tapOn('.lengths a[href*="r=7d"]');
      await at(page, `${link}&r=7d`, "Google at 7 days");
      await page.tapOn(".head [data-back]");
      await at(page, DOCS, "/docs as it was");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: a row that leads nowhere answers no tap",
    run: async (page, { normal }) => {
      await start(page, `${normal}${DOCS}`);
      const row = await page.evaluate<{ x: number; y: number } | null>(`(() => {
        const s = [...document.querySelectorAll("div.src .nm")].find((n) => n.textContent === "This site");
        if (!s) return null; s.scrollIntoView({ block: "center" }); const r = s.getBoundingClientRect();
        return { x: r.x + 10, y: r.y + r.height / 2 }; })()`);
      if (row === null) return "no row This site";
      await page.tap(row.x, row.y);
      await Bun.sleep(300);
      const here = await page.evaluate<string>("location.pathname");
      return here === DOCS ? null : `at ${here}`;
    },
  },
  {
    what: "1280 mouse and keys: a row lights up under the pointer, one that leads nowhere does not; Enter opens it with the ring around it",
    run: async (page, { normal }) => {
      await start(page, `${normal}/sources?site=example.com`, 1280);
      const link = `a[href="${GOOGLE}"]`;
      const ground = (row: string) =>
        page.evaluate<string>(
          `getComputedStyle(document.querySelector(${JSON.stringify(row)})).backgroundColor`,
        );
      const before = await ground(link);
      const p = await rowEnd(page, GOOGLE);
      await page.hover(p.x, p.y);
      if ((await ground(link)) === before) return "nothing answers the pointer";
      const other = await page.box("[data-part=referrer] div.src");
      await page.hover(other.x + 20, other.y + 10);
      if ((await ground("[data-part=referrer] div.src")) !== before) return "Other answers it too";
      await page.evaluate(`document.querySelector(".lengths a").focus()`);
      await page.press("Tab", 9);
      await page.evaluate(`document.querySelector(${JSON.stringify(link)}).focus()`);
      const ring = await page.evaluate<string>(
        "getComputedStyle(document.activeElement).outlineStyle",
      );
      if (ring !== "solid") return `the ring is ${ring}`;
      await page.press("Enter", 13, "\r");
      await at(page, GOOGLE, "Google by key");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "both widths: the graph keeps its place at every range",
    run: async (page, { normal }) => {
      for (const width of [390, 1280] as const) {
        await sizeTo(page, width, 1);
        const tops = new Set<number>();
        for (const range of ["r=7d", "r=30d", "r=12m", "r=12m&back=2"]) {
          await page.navigate(`${normal}${GOOGLE}&${range}`);
          tops.add(
            await page.evaluate<number>(
              `Math.round(document.querySelector("[data-graph]").getBoundingClientRect().top + scrollY)`,
            ),
          );
        }
        if (tops.size > 1) return `${width}: the graph starts at ${[...tops].join(", ")} px`;
      }
      return null;
    },
  },
  {
    what: "320 to 1760 px: with the longest name nothing is wider than the window, and names end in one line",
    run: async (page, { normal, stopped }) => {
      const wide = JSON.stringify("W".repeat(MAX_CAMPAIGN));
      for (const width of [
        320, 360, 390, 600, 768, 820, 999, 1000, 1024, 1280, 1299, 1300, 1440, 1760,
      ]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 1000,
        });
        for (const path of [
          `${normal}${GOOGLE}`,
          `${normal}/sources/referrer?name=Google`,
          `${normal}/sources`,
          `${stopped}${LONG}`,
          `${normal}${SITE}`,
          `${normal}${DOCS}`,
        ]) {
          await page.navigate(path);
          const seen = await page.evaluate<{ over: number; tall: number }>(`(() => {
            const names = [...document.querySelectorAll(".title .tt, .src .nm")];
            for (const n of names) n.textContent = ${wide};
            return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              tall: names.filter((n) => n.getBoundingClientRect().height > 1.7 * parseFloat(getComputedStyle(n).fontSize)).length };
          })()`);
          if (seen.over > 0) return `${width} px: ${seen.over} px too wide`;
          if (seen.tall > 0) return `${width} px: ${seen.tall} names on two lines`;
        }
      }
      return null;
    },
  },
  {
    what: "R553: 390 touch: with no connection a tap that can open nothing says so, nothing moves and the screen stays",
    run: async (page, { normal }) => {
      await start(page, `${normal}${GOOGLE}`);
      const place = `[...document.querySelectorAll("h1, [data-graph], [data-part=pages]")].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, e.matches("h1") ? 0 : r.width].map(Math.round); }).join(" ")`;
      const before = await page.evaluate<string>(place);
      await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 400_000;
        window.fetch = async () => { throw new TypeError("no way there"); };
        document.dispatchEvent(new Event("visibilitychange")); })()`);
      await Bun.sleep(300);
      if (await page.evaluate<boolean>(`document.querySelector(".message") !== null`))
        return "it speaks before anything was asked of it";
      await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
      await page.waitFor(
        `document.querySelector(".message[role=status]")?.textContent === "No connection"`,
        "the message",
      );
      const after = await page.evaluate<string>(place);
      if (after !== before) return `the screen moved: ${before} to ${after}`;
      return (await stayed(page)) ? null : "a tap left for the browser's error page";
    },
  },
  {
    what: "no blocked script or style on a source's screen",
    run: async (page, { normal }) => {
      await page.navigate(`${normal}${GOOGLE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
];

/** Sources, a source's screen, and the rows that lead to it. */
export const sourceScreen: Screen<Urls> = {
  name: "source",
  async start(root) {
    const { urls, stop } = await startStates(root);
    return { context: urls, stop };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(sourceScreen);
