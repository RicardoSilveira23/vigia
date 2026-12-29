// Drives a source's screen on the seeded preview in a headless Chromium (P2; R414 to R417): the rows
// that lead to it, its way back, its layout from 320 to 1440 px with the longest name, and what it
// says with no connection. One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a
// browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run source

import { MAX_CAMPAIGN } from "../src/ingest/rules/campaign";
import type { Page } from "./browser";
import { type Check, runScreen, type Screen } from "./screen";
import { startStates, type Urls } from "./states";
import { sizeTo } from "./views";

const SITE = "/sites/example.com";
const DOCS = `${SITE}/pages/docs`;
const GOOGLE = `${SITE}/referrer?name=Google`;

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
/** The end of a link's row, over its figure: far from the name. */
async function rowEnd(page: Page, link: string): Promise<{ x: number; y: number }> {
  const row = await page.box(`.brow:has(${link})`);
  return { x: row.x + row.width - 6, y: row.y + 6 };
}

const CHECKS: Check<Urls>[] = [
  {
    what: "390 touch: a tap anywhere on a site's row opens its source in place; Back returns to the site as it was seen, also after another range",
    run: async (page, { normal }) => {
      await start(page, `${normal}${SITE}?r=7d`);
      const p = await rowEnd(page, `a[href="${GOOGLE}&r=7d"]`);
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
      await page.tapOn(`.brow a[href="${link}"]`);
      await at(page, link, "Google from /docs");
      await goBack(page);
      await at(page, DOCS, "/docs by Back");
      await page.tapOn(`.brow a[href="${link}"]`);
      await at(page, link, "Google again");
      await page.tapOn('.lengths a[href*="r=7d"]');
      await at(page, `${link}&r=7d`, "Google at 7 days");
      await page.tapOn(".head [data-back]");
      await at(page, DOCS, "/docs as it was");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: a row that leads nowhere has no underline and answers no tap",
    run: async (page, { normal }) => {
      await start(page, `${normal}${DOCS}`);
      const row = await page.evaluate<{ x: number; y: number; line: string } | null>(`(() => {
        const s = [...document.querySelectorAll(".brow span.nm")].find((n) => n.textContent === "This site");
        if (!s) return null; s.scrollIntoView({ block: "center" }); const r = s.getBoundingClientRect();
        return { x: r.x + 10, y: r.y + r.height / 2, line: getComputedStyle(s).textDecorationLine }; })()`);
      if (row === null) return "no row This site";
      await page.tap(row.x, row.y);
      await Bun.sleep(300);
      const here = await page.evaluate<string>("location.pathname");
      return row.line === "none" && here === DOCS ? null : `${row.line}, at ${here}`;
    },
  },
  {
    what: "1280 mouse and keys: a row's underline darkens under the pointer; Enter opens it with the ring around its name",
    run: async (page, { normal }) => {
      await start(page, `${normal}${SITE}`, 1280);
      const link = `a[href="${GOOGLE}"]`;
      const line = () =>
        page.evaluate<string>(
          `getComputedStyle(document.querySelector(${JSON.stringify(link)})).textDecorationColor`,
        );
      const before = await line();
      const p = await rowEnd(page, link);
      await page.hover(p.x, p.y);
      if ((await line()) === before) return "nothing answers the pointer";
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
    what: "320 touch: with the day it counts from beside it, the heading of the pages is one line",
    run: async (page, { upgraded }) => {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 320,
        height: 900,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await page.navigate(`${upgraded}${GOOGLE}`);
      const seen = await page.evaluate<{
        text: string;
        lines: number;
      }>(`(() => { const h = document.querySelector("#sec-pages");
        return { text: h.textContent, lines: h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).fontSize) }; })()`);
      if (!seen.text.includes("Since") || seen.lines > 1.7)
        return `320: "${seen.text}" on ${seen.lines} lines`;
      return null;
    },
  },
  {
    what: "320 to 1440 px: with the longest name nothing is wider than the window, and names end in one line",
    run: async (page, { upgraded, normal }) => {
      const wide = JSON.stringify("W".repeat(MAX_CAMPAIGN));
      for (const width of [320, 360, 390, 600, 768, 999, 1000, 1024, 1280, 1440]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 1000,
        });
        for (const path of [`${upgraded}${GOOGLE}`, `${normal}${SITE}`, `${normal}${DOCS}`]) {
          await page.navigate(path);
          const seen = await page.evaluate<{ over: number; tall: number }>(`(() => {
            const names = [...document.querySelectorAll(".title .tt, .brow .go, #sec-pages")];
            for (const n of names) if (!n.matches("h2")) n.textContent = ${wide};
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
      const place = `[...document.querySelectorAll("h1, [data-graph], .sheet .sec")].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, e.matches("h1") ? 0 : r.width].map(Math.round); }).join(" ")`;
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

/** A source's screen, and the rows that lead to it. */
export const sourceScreen: Screen<Urls> = {
  name: "source",
  async start(root) {
    const { urls, stop } = await startStates(root);
    return { context: urls, stop };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(sourceScreen);
