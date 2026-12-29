// Drives one page's screen on the seeded preview in a headless Chromium: with touch at 390 px
// and with mouse and keys at 1280 px (R45, R58, R413, F3, P1). One PASS or FAIL line per behaviour; exits 1
// on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run page [--shots <dir>]
//
// `--shots <dir>` also writes the screen at both widths in both themes, for comparing with V7
// in tests/visual/frames/.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** A page of the seeded preview, at a range that is not the default. */
const PAGE = "/sites/example.com/pages/docs/start";
const RANGE = "?r=7d&back=1";
const SITE = `/sites/example.com${RANGE}`;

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
const shown = (page: Page, selector: string) =>
  page.evaluate<boolean>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`,
  );

/** The middle of bar `i` on screen. */
async function barPoint(page: Page, i: number): Promise<{ x: number; y: number }> {
  const box = await page.box(".chart");
  const n = await page.evaluate<number>(`document.querySelectorAll(".chart g.b").length`);
  return { x: box.x + ((i + 0.5) / n) * box.width, y: Math.floor(box.y + box.height) - 8 };
}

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
    what: "390 touch: a tapped bar reads its visits and page views, then what happened that day",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}${RANGE}`);
      const p = await barPoint(page, 2);
      await page.tap(p.x, p.y);
      const seen = await readout(page);
      return /· [\d,]+ visits? · [\d,]+ page views? · Newsletter sent$/.test(seen)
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
    what: "1280 keys: arrow keys read visits and page views",
    run: async (page, { normal: url }) => {
      await size(page, true);
      await scheme(page, "dark");
      await page.navigate(`${url}${PAGE}${RANGE}`);
      await page.evaluate(`document.querySelector(".chart").focus()`);
      await page.press("ArrowLeft", 37);
      const seen = await readout(page);
      return /· [\d,]+ visits? · [\d,]+ page views?$/.test(seen) ? null : `reads "${seen}"`;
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
    what: "390: the lists stand under one another; from 1000 px two stand side by side, from 1300 three",
    run: async (page, { normal: url }) => {
      const lists = () =>
        page.evaluate<{ top: number; left: number; right: number }[]>(
          `[...document.querySelectorAll(".sheet .rows")].filter((l) => l.getClientRects().length > 0).map((l) => {
            const b = l.closest("section").getBoundingClientRect(); return { top: Math.round(b.top), left: b.left, right: b.right }; })`,
        );
      await size(page, false);
      await page.navigate(`${url}${PAGE}`);
      for (const [width, across] of [
        [390, 1],
        [1000, 2],
        [1280, 2],
        [1300, 3],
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
    what: "no blocked script or style on the page's screen",
    run: async (page, { normal: url }) => {
      await page.navigate(`${url}${PAGE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
];

async function shots(page: Page, { normal: url }: Urls, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const wide of [false, true]) {
    await size(page, wide);
    for (const theme of ["light", "dark"] as const) {
      await scheme(page, theme);
      await page.navigate(`${url}${PAGE}`);
      await page.evaluate("document.fonts.ready.then(() => true)");
      const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
        data: string;
      };
      const file = join(dir, `page-${wide ? 1280 : 390}-${theme}.png`);
      writeFileSync(file, Buffer.from(shot.data, "base64"));
    }
  }
}

/** One page's screen on the seeded preview, and just after an upgrade. */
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
