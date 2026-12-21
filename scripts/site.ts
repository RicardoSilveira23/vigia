// Drives a site's screen on the seeded preview in a headless Chromium: with touch at 390 px and
// with keys at 1280 px (R50, R64 to R66, F2). One PASS or FAIL line per behaviour; exits 1 on a
// FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run site

import { type Preview, startPreview } from "../src/preview";
import { type Page, pause } from "./browser";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };
/** A range that is not the default, so keeping it shows. */
const RANGE = "?r=7d&back=1";
const SITE = "/sites/example.com";
/** Removed by the last check; nothing after it needs it. */
const GONE = "shop.example.com";
/** The snippet line the preview shows (its ingest origin is a placeholder). */
const SNIPPET = '<script defer src="https://count.example.com/count.js"></script>';

async function size(page: Page, wide: boolean): Promise<void> {
  const s = wide ? WIDE : PHONE;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...s,
    deviceScaleFactor: wide ? 1 : 2,
    mobile: !wide,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: !wide, maxTouchPoints: 5 });
}

const count = (page: Page, selector: string) =>
  page.evaluate<number>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length > 0).length`,
  );
const focused = (page: Page) =>
  page.evaluate<string>(
    `(() => { const el = document.activeElement; return el ? el.tagName + "." + (el.closest("details")?.className ?? "") : ""; })()`,
  );

async function at(page: Page, path: string, what: string): Promise<void> {
  await page.waitFor(
    `location.pathname + location.search === ${JSON.stringify(path)} && document.readyState === "complete"`,
    what,
  );
}

type Check = ScreenCheck<string>;

const CHECKS: Check[] = [
  {
    what: "390 touch: the picker switches site and keeps the range",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn(".pick > summary");
      await page.waitFor(`document.querySelector(".pick").open`, "the picker to open");
      await page.tapOn('.pick-list a[href^="/sites/blog.example.com"]');
      await at(page, `/sites/blog.example.com${RANGE}`, "blog.example.com at the same range");
      return null;
    },
  },
  {
    what: "both widths: the chart keeps its place at every range, with or without a period before",
    run: async (page, url) => {
      for (const wide of [false, true]) {
        await size(page, wide);
        for (const path of ["/", SITE, "/sites/app.example.com", `${SITE}/pages/docs/start`]) {
          const tops = new Set<number>();
          for (const range of ["?r=7d", "?r=30d", "?r=12m", "?r=12m&back=2"]) {
            await page.navigate(`${url}${path}${range}`);
            tops.add(
              await page.evaluate<number>(
                `Math.round(document.querySelector(".chart").getBoundingClientRect().top + scrollY)`,
              ),
            );
          }
          if (tops.size > 1)
            return `${wide ? 1280 : 390} ${path}: the chart starts at ${[...tops].join(", ")} px`;
        }
      }
      return null;
    },
  },
  {
    what: "360 touch: the line under the chart says what the hatch is whole or not at all",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}`);
      const shown = (figure: string, width: number) =>
        page.evaluate<string>(`(() => {
          const out = document.querySelector(".readout"); out.style.width = "${width}px";
          out.querySelector("b").textContent = "15 Dec · ${figure} visits";
          const box = out.getBoundingClientRect(), hint = out.querySelector(".hint").getBoundingClientRect();
          const clip = parseFloat(getComputedStyle(out).lineHeight);
          return hint.top >= box.top + clip - 1 && getComputedStyle(out).clipPath !== "none" ? "none" : hint.right <= box.right + 1 && hint.bottom <= box.bottom + 1 ? "whole" : "cut"; })()`);
      const roomy = await shown("70", 358);
      const tight = await shown("9,999,999", 328);
      return roomy === "whole" && tight === "none" ? null : `roomy: ${roomy}, tight: ${tight}`;
    },
  },
  {
    what: "390 touch: Show more opens the pages in place, without scrolling",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}${RANGE}`);
      const before = await count(page, ".site-pages .cards > a");
      const box = await page.box(".site-pages .more");
      const y = await page.evaluate<number>("scrollY");
      await page.tap(box.x + box.width / 2, box.y + box.height / 2);
      await pause(100);
      const after = await count(page, ".site-pages .cards > a");
      const moved = (await page.evaluate<number>("scrollY")) - y;
      if (before !== 6) return `${before} pages before Show more`;
      if (after <= before) return `still ${after} pages after Show more`;
      return moved === 0 ? null : `the page scrolled by ${moved} px`;
    },
  },
  {
    what: "both widths: on the phone the lists after the first are rows that open in place and stay open on a refresh; wide, all are open",
    run: async (page, url) => {
      const lists = ".panels .rows";
      await size(page, false);
      await page.navigate(`${url}${SITE}`);
      const all = await page.evaluate<number>(`document.querySelectorAll("${lists}").length`);
      if ((await count(page, lists)) !== 1)
        return `${await count(page, lists)} lists open at first`;
      await page.evaluate(
        `document.querySelector("#fold-country").scrollIntoView({ block: "center" })`,
      );
      const y = await page.evaluate<number>("scrollY");
      const top = `document.querySelector("#fold-country").getBoundingClientRect().top`;
      const was = await page.evaluate<number>(top);
      await page.tapOn("#fold-country");
      await pause(100);
      const open = await page.evaluate<string>(
        `[...document.querySelectorAll("${lists}")].filter((l) => l.getClientRects().length).at(-1).closest("section").getAttribute("aria-labelledby")`,
      );
      if ((await count(page, lists)) !== 2 || open !== "sec-country") return `a tap opened ${open}`;
      if (
        (await page.evaluate<number>("scrollY")) !== y ||
        (await page.evaluate<number>(top)) !== was
      )
        return "the tapped row moved";
      await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 10_000;
        document.dispatchEvent(new Event("visibilitychange")); })()`);
      await pause(500);
      if ((await count(page, lists)) !== 2) return "a refresh closed the list";
      await page.tapOn("#fold-country");
      await pause(100);
      if ((await count(page, lists)) !== 1) return "a second tap did not close it";
      await size(page, true);
      const wide = await count(page, lists);
      const boxes = await count(page, ".fold-t");
      await size(page, false);
      return wide === all && boxes === 0 ? null : `wide: ${wide} of ${all} lists, ${boxes} boxes`;
    },
  },
  {
    what: "390 touch: Snippet opens and Copy copies the line",
    run: async (page, url) => {
      await page.send("Browser.grantPermissions", {
        origin: url,
        permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn(".tools details:not(.rm) > summary");
      await page.tapOn(".tools .snip button");
      await page.waitFor(`document.querySelector(".snip button[data-copied]")`, "Copied");
      const held = await page.evaluate<string>("navigator.clipboard.readText()");
      return held === SNIPPET ? null : `the clipboard holds "${held}"`;
    },
  },
  {
    what: "1280 keys: Enter opens the picker; Escape closes it and gives the focus back",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.evaluate(`document.querySelector(".pick > summary").focus()`);
      await page.press("Enter", 13, "\r");
      await page.waitFor(`document.querySelector(".pick").open`, "Enter to open the picker");
      await page.press("Escape", 27);
      if (await page.evaluate<boolean>(`document.querySelector(".pick").open`)) {
        return "Escape left the picker open";
      }
      const on = await focused(page);
      return on === "SUMMARY.pick" ? null : `the focus is on ${on}`;
    },
  },
  {
    what: "1280 keys: Tab reaches Remove; it asks, and Keep it closes it",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.evaluate(`document.querySelector(".tools details:not(.rm) > summary").focus()`);
      await page.press("Tab", 9);
      if ((await focused(page)) !== "SUMMARY.tool rm") return `Tab went to ${await focused(page)}`;
      await page.press("Enter", 13, "\r");
      await page.waitFor(`document.querySelector("details.rm").open`, "Enter to open Remove");
      const asks = await page.evaluate<string>(`document.querySelector("details.rm").innerText`);
      if (!asks.includes("Its counts are deleted")) return `Remove says "${asks}"`;
      await page.press("Tab", 9);
      if ((await focused(page)) !== "BUTTON.tool rm") return `Tab went to ${await focused(page)}`;
      await page.press("Tab", 9);
      await page.press("Enter", 13, "\r");
      await pause(100);
      const open = await page.evaluate<boolean>(`document.querySelector("details.rm").open`);
      if (open) return "Keep it left Remove open";
      const on = await focused(page);
      return on === "SUMMARY.tool rm" ? null : `after Keep it by key the focus is on ${on}`;
    },
  },
  {
    what: "390 touch: Keep it closes Remove and leaves no focus ring on its row",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}${SITE}${RANGE}`);
      await page.tapOn("details.rm > summary");
      await page.waitFor(`document.querySelector("details.rm").open`, "Remove to ask");
      await page.evaluate("document.activeElement.blur()");
      await page.tapOn("details.rm [data-keep]");
      await pause(100);
      if (await page.evaluate<boolean>(`document.querySelector("details.rm").open`)) {
        return "Keep it left Remove open";
      }
      const on = await focused(page);
      return on === "SUMMARY.tool rm" ? "a tap on Keep it moved the focus to the row" : null;
    },
  },
  {
    what: "1280 mouse: a disabled Remove button is dimmed like the disabled step, and stays so on hover",
    run: async (page, url) => {
      await size(page, true);
      await page.navigate(`${url}${SITE}`);
      const look = `((el) => { const s = getComputedStyle(el);
        return s.opacity + " " + s.cursor + " " + s.backgroundColor; })`;
      const step = await page.evaluate<string>(
        `getComputedStyle(document.querySelector(".step[disabled]")).opacity`,
      );
      await page.evaluate(`document.querySelector("details.rm").open = true, true`);
      const live = await page.evaluate<string>(
        `${look}(document.querySelector(".tools .btn.danger"))`,
      );
      // The demo snapshot turns every submit button off this way.
      await page.evaluate(`document.querySelector(".tools .btn.danger").disabled = true, true`);
      const off = await page.evaluate<string>(
        `${look}(document.querySelector(".tools .btn.danger"))`,
      );
      if (off === live) return `a disabled Remove looks enabled (${off})`;
      if (!off.startsWith(`${step} default `)) {
        return `a disabled Remove (${off}) is not dimmed like the disabled step (${step})`;
      }
      const box = await page.box(".tools .btn.danger");
      await page.hover(box.x + box.width / 2, box.y + box.height / 2);
      const hovered = await page.evaluate<string>(
        `${look}(document.querySelector(".tools .btn.danger"))`,
      );
      return hovered === off ? null : `hover changes a disabled Remove (${off} to ${hovered})`;
    },
  },
  {
    what: "no blocked script or style on a site's screen",
    run: async (page, url) => {
      await page.navigate(`${url}${SITE}`);
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? -1");
      return blocked === 0 ? null : `${blocked} content security policy reports`;
    },
  },
  {
    what: "390 touch: Remove asks, then removes the site and lands Home at the range",
    run: async (page, url) => {
      await size(page, false);
      await page.navigate(`${url}/sites/${GONE}${RANGE}`);
      await page.tapOn("details.rm > summary");
      await page.waitFor(`document.querySelector("details.rm").open`, "Remove to ask");
      await page.tapOn("details.rm button.danger");
      await at(page, `/${RANGE}`, "Home at the same range");
      const listed = await page.evaluate<boolean>(
        `document.body.innerHTML.includes(${JSON.stringify(GONE)})`,
      );
      return listed ? `${GONE} is still listed` : null;
    },
  },
];

/** A site's screen on the seeded preview. */
export const siteScreen: Screen<string> = {
  name: "site",
  async start(root) {
    const preview: Preview = await startPreview({ port: 0, root, quiet: true });
    return { context: preview.url, stop: () => preview.stop() };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(siteScreen);
