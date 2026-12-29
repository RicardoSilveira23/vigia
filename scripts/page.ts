// Drives Pages and one page's screen on the seeded preview in a headless Chromium: with touch at 390 px
// and with mouse and keys at 1280 px (R45, R413, R528, R541b, R541c). One PASS or FAIL line per behaviour;
// exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run page [--shots <dir>]
//
// `--shots <dir>` also writes the screens at both widths in both themes, for comparing with V6 and V7
// in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./browser";
import { columnPoint, focusGraph, label } from "./graph";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** A page of the seeded preview, at a range that is not the default. */
const PAGE = "/sites/example.com/pages/docs/start";
const RANGE = "?r=7d&back=1";
const SITE = `/sites/example.com${RANGE}`;
/** Pages over all sites: more of them than show at first. */
const PAGES = "/pages";
/** How many rows show, how many there are, and what the button under them says; null without one. */
const LIST = `(() => {
  const all = [...document.querySelectorAll("[data-part=pages] .page-row")];
  const button = [...document.querySelectorAll("[data-part=pages] summary")].find((b) => b.checkVisibility());
  return { all: all.length, shown: all.filter((row) => row.checkVisibility()).length, says: button?.textContent ?? null };
})()`;
interface List {
  readonly all: number;
  readonly shown: number;
  readonly says: string | null;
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

const shown = (page: Page, selector: string) =>
  page.evaluate<boolean>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`,
  );

async function landedOnSite(page: Page): Promise<string | null> {
  await page.waitFor(
    `location.pathname + location.search === ${JSON.stringify(SITE)} && document.readyState === "complete"`,
    "the site's screen at the same range",
  );
  return null;
}

type Check = ScreenCheck<Urls>;

const CHECKS: Check[] = [
  {
    what: "390 touch: the heading has Back, the page's name and its site; how often it was opened stands by the figure",
    run: async (page, { normal: url }) => {
      await size(page, false);
      await scheme(page, "light");
      await page.navigate(`${url}${PAGE}${RANGE}`);
      if (await shown(page, ".head .mark")) return "the mark shows on a page's screen";
      if (!(await shown(page, ".head [data-back]"))) return "no Back";
      const under = await page.evaluate<string>(
        `document.querySelector(".title .under").textContent`,
      );
      if (!under.startsWith("example.com/")) return `under the name it says "${under}"`;
      const note = await page.evaluate<string>(`document.querySelector(".label span").textContent`);
      return /^opened (once|[\d,]+ times)$/.test(note) ? null : `beside Visits it says "${note}"`;
    },
  },
  {
    what: "390 touch: a tapped day reads its visits, their share of the site's and the note of that day",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const p = await columnPoint(page, 2);
      await page.tap(p.x, p.y);
      const seen = await label(page);
      return /^Mon 7 Dec, [\d,]+ visits?, (under )?\d+% of [\d,]+, Newsletter sent$/.test(seen)
        ? null
        : `reads "${seen}"`;
    },
  },
  {
    what: "390 touch: back returns to the site at the same range",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      await page.tapOn(".head [data-back]");
      return landedOnSite(page);
    },
  },
  {
    what: "1280 keys: arrow keys read a day",
    run: async (page, { normal: url }) => {
      await size(page, true);
      await scheme(page, "dark");
      await page.navigate(`${url}${PAGE}${RANGE}`);
      await focusGraph(page);
      await page.press("ArrowLeft", 37);
      const seen = await label(page);
      return /^Fri 11 Dec, [\d,]+ visits?, (under )?\d+% of [\d,]+$/.test(seen)
        ? null
        : `reads "${seen}"`;
    },
  },
  {
    what: "1280 mouse: back returns to the site at the same range",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const box = await page.box(".head [data-back]");
      await page.click(box.x + box.width / 2, box.y + box.height / 2);
      return landedOnSite(page);
    },
  },
  {
    what: "390: the lists stand under one another; from 1000 px two stand side by side",
    run: async (page, { normal: url }) => {
      const lists = () =>
        page.evaluate<{ top: number; left: number; right: number }[]>(
          `[...document.querySelectorAll(".sheet .sec:has(.src)")].filter((l) => l.getClientRects().length > 0).map((l) => {
            const b = l.getBoundingClientRect(); return { top: Math.round(b.top), left: b.left, right: b.right }; })`,
        );
      await size(page, false);
      await page.navigate(`${url}${PAGE}`);
      for (const [width, across] of [
        [390, 1],
        [1000, 2],
        [1280, 2],
        [1440, 2],
      ] as const) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          ...{ width, height: 900, deviceScaleFactor: 1, mobile: width < 1000 },
        });
        const seen = await lists();
        if (seen.length !== 3) return `${width}: ${seen.length} lists`;
        const beside = seen.filter((l) => l.top === seen[0]?.top).length;
        if (beside !== across) return `${width}: ${beside} lists side by side`;
      }
      return null;
    },
  },
  {
    what: "320 to 1440 px: just after an upgrade nothing is wider than the window and no heading wraps",
    run: async (page, { upgraded }) => {
      for (const width of [320, 360, 390, 600, 768, 999, 1000, 1024, 1280, 1440]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: width < 1000,
        });
        await page.navigate(`${upgraded}${PAGE}`);
        const wrapped = await page.evaluate<number>(
          `[...document.querySelectorAll(".sec h2")].filter((h) =>
            h.getBoundingClientRect().height > 1.6 * parseFloat(getComputedStyle(h).fontSize)).length`,
        );
        if (wrapped > 0) return `${width} px: ${wrapped} headings on two lines`;
        const over = await page.evaluate<number>(
          "document.documentElement.scrollWidth - document.documentElement.clientWidth",
        );
        if (over > 0) return `${width} px: ${over} px too wide`;
      }
      return null;
    },
  },
  {
    what: "Pages, 390 touch and 1280 mouse, with and without script: the button opens the rest in place and goes",
    run: async (page, { normal: url }) => {
      for (const [wide, script, first] of [
        [false, true, 8],
        [false, false, 8],
        [true, true, 10],
      ] as const) {
        await size(page, wide);
        await page.send("Emulation.setScriptExecutionDisabled", { value: !script });
        try {
          await page.navigate(`${url}${PAGES}`);
          const before = await page.evaluate<List>(LIST);
          const says = `Show ${before.all - first} more pages`;
          if (before.shown !== first || before.says !== says)
            return `${first} expected: ${JSON.stringify(before)}`;
          const box = await page.box(`#rest-pages-${wide ? "wide" : "narrow"} summary`);
          const y = await page.evaluate<number>("scrollY");
          const [x, middle] = [box.x + box.width / 2, box.y + box.height / 2];
          if (wide) await page.click(x, middle);
          else await page.tap(x, middle);
          await Bun.sleep(100);
          const after = await page.evaluate<List>(LIST);
          if (after.shown !== after.all || after.says !== null) return JSON.stringify(after);
          const moved = (await page.evaluate<number>("scrollY")) - y;
          if (moved !== 0) return `the page scrolled by ${moved} px`;
        } finally {
          await page.send("Emulation.setScriptExecutionDisabled", { value: false });
        }
      }
      return null;
    },
  },
  {
    what: "Pages, 1280 keys: Enter on the button leads on to the first page it opened",
    run: async (page, { normal: url }) => {
      await size(page, true);
      await page.navigate(`${url}${PAGES}`);
      await page.evaluate(`document.querySelector("#rest-pages-wide summary").focus()`);
      await page.press("Enter", 13, "\r");
      await Bun.sleep(100);
      const at = await page.evaluate<number>(
        `[...document.querySelectorAll("[data-part=pages] .page-row")].indexOf(document.activeElement)`,
      );
      return at === 10 ? null : `the focus is on row ${at + 1}`;
    },
  },
  {
    what: "Pages, 390 touch: a row opens the page at the same range, and Back returns to the row",
    run: async (page, { normal: url }) => {
      await size(page, false);
      await page.navigate(`${url}${PAGES}${RANGE}`);
      const row = "[data-part=pages] li:nth-child(6) .page-row";
      const href = await page.evaluate<string>(
        `document.querySelector(${JSON.stringify(row)}).getAttribute("href")`,
      );
      if (!href.endsWith(RANGE)) return `the row leads to ${href}`;
      await page.tapOn(row);
      await page.waitFor(`document.body.dataset.screen === "page"`, "the page");
      await page.tapOn(".head [data-back]");
      await page.waitFor(
        `location.pathname + location.search === ${JSON.stringify(PAGES + RANGE)} && document.body.dataset.screen === "pages"`,
        "Pages at the same range",
      );
      return null;
    },
  },
  {
    what: "Pages, 320 to 1760 px: nothing is too wide, a name ends in one line, and what rose and fell has its place",
    run: async (page, { normal: url }) => {
      const long = JSON.stringify("W".repeat(200));
      for (const [width, place] of [
        [320, "under"],
        [390, "under"],
        [820, "under"],
        [1000, "side by side"],
        [1280, "side by side"],
        [1300, "beside"],
        [1760, "beside"],
      ] as const) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          ...{ width, height: 900, deviceScaleFactor: 1, mobile: width < 1000 },
        });
        await page.navigate(`${url}${PAGES}`);
        const seen = await page.evaluate<{ over: number; tall: number; place: string }>(`(() => {
          const names = [...document.querySelectorAll(".page-row .nm > *")];
          for (const name of names) name.textContent = ${long};
          const [pages, rose, fell] = ["pages", "rose", "fell"].map((part) =>
            document.querySelector("[data-part=" + part + "]").getBoundingClientRect());
          return {
            over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            tall: names.filter((n) => n.getBoundingClientRect().height > 1.7 * parseFloat(getComputedStyle(n).fontSize)).length,
            place: rose.left >= pages.right ? "beside" : rose.top === fell.top ? "side by side" : "under",
          };
        })()`);
        if (seen.over > 0) return `${width} px: ${seen.over} px too wide`;
        if (seen.tall > 0) return `${width} px: ${seen.tall} names on two lines`;
        if (seen.place !== place) return `${width} px: what rose stands ${seen.place}`;
      }
      return null;
    },
  },
  {
    what: "R518: from 1000 to 1440 px a page's name stays whole as long as its address can be shorter",
    run: async (page, { normal: url }) => {
      for (const width of [1000, 1240, 1280, 1300, 1380, 1440]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        for (const path of ["docs", "blog/first-post"])
          for (const back of [0, 1]) {
            await page.navigate(`${url}/sites/example.com/pages/${path}?back=${back}`);
            const cut = await page.evaluate<string | null>(`(() => {
              const name = [...document.querySelectorAll(".head .tt")].find((el) => el.checkVisibility());
              const under = document.querySelector(".head .under");
              if (name.scrollWidth <= name.clientWidth || under.clientWidth < 1) return null;
              return name.clientWidth + " of " + name.scrollWidth + " px, beside " + under.clientWidth; })()`);
            if (cut !== null) return `${width} px, ${path}, ${back} back: ${cut}`;
          }
      }
      return null;
    },
  },
  {
    what: "no blocked script or style on Pages and on the page's screen",
    run: async (page, { normal: url }) => {
      for (const path of [PAGES, PAGE]) {
        await page.navigate(`${url}${path}`);
        const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
        if (blocked !== 0) return `${path}: ${blocked} content security policy reports`;
      }
      return null;
    },
  },
];

async function shots(page: Page, { normal: url }: Urls, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const theme of ["light", "dark"] as const) {
      await scheme(page, theme);
      for (const [name, path] of [
        ["page", PAGE],
        ["pages", `${PAGES}?site=example.com`],
        ["pages-all", PAGES],
      ] as const) {
        await page.navigate(`${url}${path}`);
        await page.evaluate("document.fonts.ready.then(() => true)");
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `${name}-${wide ? 1280 : 390}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
}

/** Pages and one page's screen on the seeded preview, and just after an upgrade. */
export const pageScreen: Screen<Urls> = {
  name: "page",
  async start(root) {
    const { urls, stop } = await startStates(root);
    return { context: urls, stop };
  },
  checks: CHECKS,
  shots,
};

if (import.meta.main) await runScreen(pageScreen);
