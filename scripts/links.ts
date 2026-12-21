// Drives the links that open in place on the seeded preview (R46, R47): the next screen replaces
// this one without a page load, the history works, and whatever the script cannot do the browser
// does itself. One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run links

import { startPreview } from "../src/preview";
import type { Page } from "./browser";
import { type Check, runScreen, type Screen } from "./screen";
import { sizeTo } from "./views";

const SITE = "/sites/example.com";
const HERE = "location.pathname + location.search";

/** Opens an address with a mark on the window: a page load loses it, a link in place keeps it. */
async function start(page: Page, url: string, path: string, width: 390 | 1280 = 390) {
  await sizeTo(page, width, 1);
  await page.navigate(`${url}${path}`);
  await page.evaluate("window.stayed = true");
}

const at = (page: Page, path: string, what: string) =>
  page.waitFor(`${HERE} === ${JSON.stringify(path)} && document.readyState === "complete"`, what);
/** Reads a value from the page until the runner finds it right; what the page says stays data. */
async function until<T>(page: Page, read: string, right: (seen: T) => boolean, what: string) {
  const end = Date.now() + 5_000;
  while (Date.now() < end) {
    if (right(await page.evaluate<T>(read))) return;
    await Bun.sleep(50);
  }
  throw new Error(`timed out: ${what}`);
}
const stayed = (page: Page) => page.evaluate<boolean>("window.stayed === true");
const back = (page: Page) => page.evaluate("setTimeout(() => history.back()), true");

const CHECKS: Check<string>[] = [
  {
    what: "390 touch: a site, a range and Home open in place, at the top, with their title and tab",
    run: async (page, url) => {
      await start(page, url, "/");
      await page.tapOn(`nav.cards a[href="${SITE}"]`);
      await at(page, SITE, "the site");
      if (!(await stayed(page))) return "the site was loaded as a page";
      const site = await page.evaluate<{ title: string; y: number; tab: string; screen: string }>(
        `({ title: document.title, y: scrollY, screen: document.body.dataset.screen,
          tab: document.querySelector(".tabbar [aria-current]").textContent })`,
      );
      if (site.title !== "example.com · Vigia") return `the title is "${site.title}"`;
      if (site.y !== 0) return `the site opens scrolled to ${site.y}`;
      if (site.tab !== "Pages" || site.screen !== "site")
        return `the tab is ${site.tab} on ${site.screen}`;
      await page.tapOn('.tabs a[href*="r=7d"]');
      await at(page, `${SITE}?r=7d`, "7 days");
      const range = await page.evaluate<string>(
        `document.querySelector(".tabs [aria-current]").textContent`,
      );
      if (range !== "7 days") return `the range selected is ${range}`;
      await page.tapOn(".tabbar a");
      await at(page, "/?r=7d", "Home");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: back puts a screen back as it was left: scrolled, its list still open; forward returns",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(`document.querySelector("#more-pages").click()`);
      const row = `.site-pages .card:nth-child(8)`;
      const box = await page.box(row);
      const left = await page.evaluate<number>("scrollY");
      if (left === 0) return "the row is not below the fold, so nothing is proved";
      await page.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitFor(`document.body.dataset.screen === "page"`, "the page");
      const there = await page.evaluate<string>(HERE);
      await back(page);
      await at(page, SITE, "the site again");
      await until<number>(
        page,
        "scrollY",
        (y) => Math.abs(y - left) < 2,
        "the scroll it was left at",
      );
      if (!(await page.evaluate<boolean>(`document.querySelector("#more-pages").checked`)))
        return "the opened list is shut";
      await page.evaluate("setTimeout(() => history.forward()), true");
      await until<string>(page, HERE, (now) => now === there, "the page again");
      await page.waitFor(`document.body.dataset.screen === "page"`, "the page's screen");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: back after a reload shows the screen of the address",
    run: async (page, url) => {
      await start(page, url, "/");
      await page.tapOn(`nav.cards a[href="${SITE}"]`);
      await at(page, SITE, "the site");
      await page.navigate(`${url}${SITE}`);
      await back(page);
      await page.waitFor(
        `location.pathname === "/" && document.body.dataset.screen === "home"`,
        "Home",
      );
      return null;
    },
  },
  {
    what: "390 touch: with no answer, or files of another version, the browser loads the page itself",
    run: async (page, url) => {
      for (const [what, spoil] of [
        ["no answer", "window.fetch = () => Promise.reject(new Error())"],
        [
          "another version",
          `document.querySelector("link[rel=stylesheet]").setAttribute("href", "/assets/app.css?v=old")`,
        ],
      ] as const) {
        await sizeTo(page, 390, 1);
        // The spoiled page has nothing fetched ahead when it is left at once.
        await start(page, url, "/add");
        await page.evaluate(`${spoil}, true`);
        await page.evaluate(`document.querySelector(".tabbar a[href='/']").click()`);
        await page.waitFor(
          `document.body.dataset.screen === "home" && window.stayed === undefined`,
          `${what}: Home loaded as a page`,
        );
      }
      return null;
    },
  },
  {
    what: "390 touch: two quick taps end on the second; a slow one shows its tab selected at once",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = (href, options) => new Promise((done) =>
          setTimeout(() => done(real(href, options)), String(href).includes("7d") ? 900 : 400));
        // Tapped again after its minute: nothing at hand is fresh.
        const now = Date.now;
        Date.now = () => now() + 120_000;
      })()`);
      await page.evaluate(`document.querySelector('.tabs a[href*="r=7d"]').click()`);
      await page.waitFor(
        `document.querySelector(".tabs [aria-current]").textContent === "7 days"`,
        "7 days selected while it is on the way",
        700,
      );
      await page.evaluate(`document.querySelector('.tabs a[href*="r=12m"]').click()`);
      await at(page, `${SITE}?r=12m`, "12 months");
      await Bun.sleep(900);
      const end = await page.evaluate<string>(HERE);
      return end === `${SITE}?r=12m` ? null : `ended on ${end}`;
    },
  },
  {
    what: "1280 mouse and keys: Enter keeps the focus on the range; a click with Ctrl is the browser's",
    run: async (page, url) => {
      await start(page, url, SITE, 1280);
      await page.evaluate(`document.querySelector('.tabs a[href*="r=7d"]').focus()`);
      await page.press("Enter", 13, "\r");
      await at(page, `${SITE}?r=7d`, "7 days");
      const focus = await page.evaluate<string>(`document.activeElement.textContent`);
      if (focus !== "7 days") return `the focus is on "${focus.slice(0, 30)}"`;
      const taken = await page.evaluate<boolean>(`new Promise((done) => {
        addEventListener("click", (e) => { done(e.defaultPrevented); e.preventDefault(); }, { once: true });
        document.querySelector(".tabs a").dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, detail: 1 }));
      })`);
      return taken ? "a click with Ctrl was taken" : null;
    },
  },
];

/**
 * Makes every page from here on answer with other text ("Newest hit" for "Last hit"), counts the
 * answers in `window.asked`, and moves the clock on so that what is shown is old. `wait` holds
 * each answer that long.
 */
const LATER = (wait = 0) => `(() => {
  const real = window.fetch;
  const now = Date.now;
  window.asked = 0;
  Date.now = () => now() + 20_000;
  window.fetch = async (href, options) => {
    const answer = await real(href, options);
    const text = (await answer.text()).replaceAll("Last hit", "Newest hit").replaceAll("Busiest", "Fullest");
    await new Promise((done) => setTimeout(done, ${wait}));
    window.asked++;
    return new Response(text, { headers: { "content-type": "text/html" } });
  };
})()`;
const LOOK_AGAIN = `document.dispatchEvent(new Event("visibilitychange")), true`;
const NEW = `document.querySelector("main").textContent.includes("Newest hit")`;

const REFRESH_CHECKS: Check<string>[] = [
  {
    what: "390 touch: an old screen is brought up to date in place: scroll, open list, read bar and theme button stay",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(`document.querySelector("#more-pages").click()`);
      const chart = await page.box("[data-chart]");
      await page.tap(chart.x + chart.width / 2, chart.y + chart.height / 2);
      await page.box(".site-pages .card:nth-child(8)");
      const state = `JSON.stringify({ y: scrollY, more: document.querySelector("#more-pages").checked,
        bar: document.querySelector("[data-chart]").dataset.at, sel: document.querySelectorAll("g.b.sel").length,
        read: document.getElementById(document.querySelector("[data-chart]").getAttribute("aria-describedby")).textContent,
        theme: document.querySelector("[data-theme-flip]").getAttribute("aria-label") })`;
      const before = await page.evaluate<string>(state);
      await page.evaluate("window.card = document.querySelector('.site-pages .card'), true");
      await page.evaluate(LATER());
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(NEW, "the newer figures");
      const after = await page.evaluate<string>(state);
      if (after !== before) return `was ${before}, is ${after}`;
      if (!(await page.evaluate<boolean>("window.card.isConnected")))
        return "a row that did not change was replaced";
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: with a finger down nothing changes under it; it changes after the lift",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(LATER());
      await page.evaluate(`document.querySelector("h1").dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true })), true`);
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor("window.asked > 0", "an answer");
      await Bun.sleep(300);
      if (await page.evaluate<boolean>(NEW)) return "it changed under the finger";
      await page.evaluate(`dispatchEvent(new PointerEvent("pointerup")), true`);
      await page.waitFor(NEW, "the newer figures after the lift");
      return null;
    },
  },
  {
    what: "390 touch: a late answer for a screen that was left does not land on the next one",
    run: async (page, url) => {
      await start(page, url, SITE);
      await Bun.sleep(600);
      await page.evaluate(LATER(500));
      await page.evaluate(LOOK_AGAIN);
      await page.evaluate(`document.querySelector(".tabbar a").click()`);
      await at(page, "/", "Home");
      await Bun.sleep(1200);
      const seen = await page.evaluate<string>(
        `document.body.dataset.screen + " " + document.title + " " + document.querySelectorAll("nav.cards").length`,
      );
      return seen === "home Home · Vigia 1" ? null : `Home became "${seen}"`;
    },
  },
  {
    what: "390 touch: with no answer the screen stays as it is; Add site is never refreshed",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(LATER());
      await page.evaluate(
        "window.fetch = async () => { window.asked++; throw new Error(); }, true",
      );
      const before = await page.evaluate<string>("document.querySelector('main').textContent");
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor("window.asked > 0", "a request");
      await Bun.sleep(200);
      if ((await page.evaluate<string>("document.querySelector('main').textContent")) !== before)
        return "the screen changed";
      if (!(await stayed(page))) return "the page was loaded again";
      await start(page, url, "/add");
      await page.evaluate(`document.querySelector("#host").value = "half.typ"`);
      await page.evaluate("window.main = document.querySelector('main').innerHTML, true");
      await page.evaluate(LATER());
      await page.evaluate(LOOK_AGAIN);
      await Bun.sleep(500);
      return (await page.evaluate<boolean>(
        `document.querySelector("#host").value === "half.typ" && document.querySelector("main").innerHTML === window.main`,
      ))
        ? null
        : "Add site changed";
    },
  },
  {
    what: "390 touch: a second tap moves the mark: one tab selected all along, and again after Back",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(`(() => {
        const real = window.fetch;
        const now = Date.now;
        window.shift = 600_000;
        Date.now = () => now() + window.shift;
        window.fetch = (href, options) => new Promise((done) =>
          setTimeout(() => done(real(href, options)), String(href).includes("7d") ? 300 : 900));
      })()`);
      const on = `[...document.querySelectorAll(".tabs [aria-current]")].map((a) => a.textContent).join()`;
      await page.evaluate(`document.querySelector('.tabs a[href*="r=7d"]').click()`);
      await Bun.sleep(150);
      await page.evaluate(`document.querySelector('.tabs a[href*="r=12m"]').click()`);
      await Bun.sleep(450);
      const waiting = await page.evaluate<string>(on);
      if (waiting !== "12 months") return `while it is on the way, selected: ${waiting}`;
      await at(page, `${SITE}?r=12m`, "12 months");
      // Back within its five minutes: the screen as it was kept.
      await page.evaluate("window.shift = 0");
      await back(page);
      await at(page, SITE, "the site again");
      const again = await page.evaluate<string>(on);
      return again === "30 days" ? null : `after Back, selected: ${again}`;
    },
  },
  {
    what: "1280 keys: rows that swap places on a refresh keep the focus on the same site",
    run: async (page, url) => {
      await start(page, url, "/", 1280);
      const seen = await page.evaluate<{
        before: string;
        after: string;
        first: string;
      }>(`(async () => {
        const real = window.fetch;
        const now = Date.now;
        Date.now = () => now() + 20_000;
        window.fetch = async (href, options) => {
          const doc = new DOMParser().parseFromString(await (await real(href, options)).text(), "text/html");
          const cards = doc.querySelectorAll("nav.cards a.card");
          cards[0].before(cards[1]);
          return new Response("<!DOCTYPE html>" + doc.documentElement.outerHTML, { headers: { "content-type": "text/html" } });
        };
        const card = document.querySelectorAll("nav.cards a.card")[1];
        card.focus();
        const before = card.getAttribute("href");
        document.dispatchEvent(new Event("visibilitychange"));
        const first = () => document.querySelector("nav.cards a.card").getAttribute("href");
        for (let i = 0; i < 60 && first() !== before; i++) await new Promise((r) => setTimeout(r, 50));
        return { before, after: document.activeElement.getAttribute("href") ?? "nothing", first: first() };
      })()`);
      if (seen.first !== seen.before) return "the rows did not swap";
      return seen.after === seen.before
        ? null
        : `the focus went from ${seen.before} to ${seen.after}`;
    },
  },
  {
    what: "1280 keys: a read bar is not said again by a refresh; put down, the readout is the new one",
    run: async (page, url) => {
      await start(page, url, SITE, 1280);
      await page.evaluate(`document.querySelector("[data-chart]").focus()`);
      await page.press("ArrowLeft", 37);
      await page.evaluate(`(() => {
        window.said = 0;
        new MutationObserver((all) => { window.said += all.length; })
          .observe(document.querySelector("#site-read"), { childList: true, subtree: true, characterData: true });
      })()`);
      await page.evaluate(LATER());
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(NEW, "the newer figures");
      const said = await page.evaluate<number>("window.said");
      if (said !== 0) return "the readout was written again";
      // Read before the next refresh but not during it: it must not bring the old text back.
      const read = `document.querySelector("#site-read").textContent.slice(0, 7)`;
      await page.evaluate(`document.querySelector("[data-chart]").blur()`);
      const down = await page.evaluate<string>(read);
      return down === "Fullest" ? null : `put down, the readout starts "${down}"`;
    },
  },
  {
    what: "1280 keys: a bar read before a refresh does not bring the old readout back after it",
    run: async (page, url) => {
      await start(page, url, SITE, 1280);
      // Reads the first bar with the keys, puts it down, and says how the readout then starts.
      const read = async () => {
        await page.evaluate(`document.querySelector("[data-chart]").focus()`);
        await page.press("ArrowRight", 39);
        await page.evaluate(`document.querySelector("[data-chart]").blur()`);
        return page.evaluate<string>(
          `document.querySelector("#site-read").textContent.slice(0, 7)`,
        );
      };
      const old = await read();
      if (old !== "Busiest") return `the readout starts "${old}"`;
      await page.evaluate(LATER());
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(NEW, "the newer figures");
      const now = await read();
      return now === "Fullest" ? null : `the readout went back to "${now}"`;
    },
  },
  {
    what: "390 touch: Back after a tap leaves the focus alone",
    run: async (page, url) => {
      await start(page, url, "/");
      await page.tapOn(`nav.cards a[href="${SITE}"]`);
      await at(page, SITE, "the site");
      await back(page);
      await at(page, "/", "Home");
      const focus = await page.evaluate<string>("document.activeElement.tagName");
      return focus === "BODY" ? null : `the focus is on ${focus}`;
    },
  },
  {
    what: "390 touch: a screen left open with no answer asks once a minute, not at every look at the clock",
    run: async (page, url) => {
      // Fifty times the pace: a minute is 1.2 s, the clock is looked at every 100 ms.
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => {
          const now = Date.now, every = window.setInterval, from = now();
          Date.now = () => from + (now() - from) * 50;
          window.setInterval = (run, ms) => every(run, ms / 50);
        })()`,
      })) as { identifier: string };
      try {
        await start(page, url, SITE);
        await page.evaluate(
          `window.asked = 0, window.fetch = async (href) => {
            if (href === location.href) window.asked++; throw new Error(); }, true`,
        );
        await Bun.sleep(3_000);
        const asked = await page.evaluate<number>("window.asked");
        return asked >= 1 && asked <= 3 ? null : `asked ${asked} times in two and a half minutes`;
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    },
  },
];

/** The links that open in place, on the seeded preview. */
export const linksScreen: Screen<string> = {
  name: "links",
  async start(root) {
    const preview = await startPreview({ port: 0, root, quiet: true });
    return { context: preview.url, stop: () => preview.stop() };
  },
  checks: [...CHECKS, ...REFRESH_CHECKS],
};

if (import.meta.main) await runScreen(linksScreen);
