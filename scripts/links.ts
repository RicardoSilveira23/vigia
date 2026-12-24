// Drives the links that open in place on the seeded preview (R46, R47): the next screen replaces
// this one without a page load, the history works, and whatever the script cannot do the browser
// does itself. One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run links

import { startPreview } from "../src/preview";
import type { Page } from "./browser";
import { pause } from "./browser";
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
    what: "390 touch: a most read page opens in place from Home, also after a refresh there",
    run: async (page, url) => {
      const row = `nav[aria-label="Most read"] a`;
      await start(page, url, "/?r=7d");
      for (const refreshed of [false, true]) {
        if (refreshed) {
          await page.evaluate(LATER());
          await page.evaluate(LOOK_AGAIN);
          await page.waitFor(
            `document.querySelector("#home-read").textContent.includes("Fullest")`,
            "the newer figures",
          );
        }
        const href = await page.evaluate<string>(
          `document.querySelector(${JSON.stringify(row)}).getAttribute("href")`,
        );
        await page.tapOn(row);
        await at(page, href, "the page");
        if (!(await stayed(page))) return "the page was loaded";
        await back(page);
        await at(page, "/?r=7d", "Home again");
      }
      return null;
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
    what: "390 touch: with an answer that is no page, or files of another version, the browser loads the page itself",
    run: async (page, url) => {
      for (const [what, spoil] of [
        ["no page", "window.fetch = async () => new Response('', { status: 502 })"],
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

/** Marks a day behind the page's back, as another device would; `text` "" takes the mark away. */
const MARK_ELSEWHERE = (
  day: string,
  text: string,
) => `fetch("${SITE}/marks${text === "" ? "/remove" : ""}", {
  method: "POST", redirect: "manual", body: new URLSearchParams({ day: "${day}", text: "${text}" }) }).then(() => true)`;
const FORM = `JSON.stringify({ text: document.querySelector("#mark-text").value, day: document.querySelector("#mark-day").value,
  error: document.querySelector(".err")?.textContent ?? "", open: document.querySelector("#mark-form").closest("details").open,
  focus: document.activeElement.id })`;

const REFRESH_CHECKS: Check<string>[] = [
  {
    what: "390 touch: a refresh leaves the form of marked days alone while it holds text, a day or an error; the marks and figures around it are new",
    run: async (page, url) => {
      const refresh = async () => {
        await page.evaluate(LATER());
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(NEW, "the newer figures");
        await pause(100);
      };
      const listed = (day: string) =>
        page.evaluate<boolean>(
          `document.querySelector("#mark-${day}") !== null && document.querySelector(".dots") !== null`,
        );
      for (const held of ["text", "day", "error"]) {
        await start(page, url, SITE);
        await page.tapOn("details:has(#mark-form) > summary");
        await page.tapOn("#mark-text");
        if (held !== "day") await page.type("Half a tex");
        if (held !== "text")
          await page.evaluate(
            `document.querySelector("#mark-day").value = "${held === "day" ? "2026-12-01" : "2020-01-01"}", true`,
          );
        if (held === "error") {
          await page.tapOn("#mark-form .btn");
          // The browser focuses the refused field (autofocus) a moment after the page is loaded.
          await page.waitFor(
            `document.readyState === "complete" && document.querySelector(".err") &&
              document.activeElement.id === "mark-day"`,
            "the refusal, its field in focus",
          );
        }
        await page.evaluate("window.field = document.querySelector('#mark-text'), true");
        const before = await page.evaluate<string>(FORM);
        await page.evaluate(MARK_ELSEWHERE("2026-12-03", "From elsewhere"));
        await refresh();
        const after = await page.evaluate<string>(FORM);
        if (after !== before) return `${held}: was ${before}, is ${after}`;
        if (!(await page.evaluate<boolean>("window.field.isConnected")))
          return `${held}: the form was replaced`;
        if (!(await listed("2026-12-03"))) return `${held}: the new mark is not shown`;
        await page.evaluate(MARK_ELSEWHERE("2026-12-03", ""));
      }
      return null;
    },
  },
  {
    what: "390 touch: the first mark arriving and the last one going leave a half-written text; a removed site does not take it",
    run: async (page, url) => {
      const other = "/sites/docs.example.com";
      await start(page, url, other);
      await page.tapOn("details:has(#mark-form) > summary");
      await page.tapOn("#mark-text");
      await page.type("Half a tex");
      const text = () =>
        page.evaluate<string>(`document.querySelector("#mark-text")?.value ?? "gone"`);
      await page.evaluate("window.fetched = 0; window.real = fetch; true");
      const again = async (what: string, until: string) => {
        await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 20_000; })()`);
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(until, what);
      };
      await page.evaluate(MARK_ELSEWHERE("2026-12-03", "First").replace(SITE, other));
      await again("the first mark", `document.querySelector(".notes")`);
      if ((await text()) !== "Half a tex") return `after the first mark: ${await text()}`;
      await page.evaluate(MARK_ELSEWHERE("2026-12-03", "").replace(SITE, other));
      await again("the last mark to go", `!document.querySelector(".notes")`);
      if ((await text()) !== "Half a tex") return `after the last one went: ${await text()}`;
      await page.evaluate(`(() => { const real = window.fetch; window.asked = 0;
        window.fetch = async () => { const a = await real("/sites/nowhere.example.com"); setTimeout(() => { window.asked++; }, 100); return a; }; })()`);
      await again("the answer of a removed site", "window.asked > 0");
      await pause(100);
      if ((await text()) !== "Half a tex") return `after the site was removed: ${await text()}`;
      // Emptied again, nothing is held: the screen follows.
      await page.evaluate(
        `document.querySelector("#mark-text").value = "", window.asked = 0, true`,
      );
      await again("Not found", `document.body.textContent.includes("Nothing is at this address")`);
      return null;
    },
  },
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
      return seen === "home Home · Vigia 2" ? null : `Home became "${seen}"`;
    },
  },
  {
    what: "390 touch: with no answer the screen stays as it is, but for the last-hit slot; Add site is never refreshed",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(LATER());
      await page.evaluate(
        "window.fetch = async () => { window.asked++; throw new Error(); }, true",
      );
      const before = await page.evaluate<string>(
        "document.querySelector('.site-body').textContent",
      );
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor("window.asked > 0", "a request");
      await Bun.sleep(200);
      if (
        (await page.evaluate<string>("document.querySelector('.site-body').textContent")) !== before
      )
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
    what: "390 touch: a screen left open asks once a minute when its page cannot be used, every 3 s with no connection; a tap on the tab shown asks at once",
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
        for (const [what, answer, least, most] of [
          ["no page", "return new Response('', { status: 502 })", 1, 3],
          ["no connection", "throw new TypeError()", 25, 70],
        ] as const) {
          await start(page, url, SITE);
          await page.evaluate(
            `window.asked = 0, window.fetch = async (href) => {
              if (href === location.href) window.asked++; ${answer}; }, true`,
          );
          await Bun.sleep(3_000);
          const asked = await page.evaluate<number>("window.asked");
          if (asked < least || asked > most)
            return `${what}: asked ${asked} times in two and a half minutes`;
        }
        const more = await page.evaluate<number>(`(() => { const was = window.asked;
          document.querySelector(".tabs [aria-current]").click(); return window.asked - was; })()`);
        return more === 1 ? null : "a tap on the tab shown did not ask";
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    },
  },
  {
    what: "390 touch: with no connection the last-hit slot says so in grey and a tap stays here; back online it is the last hit",
    run: async (page, url) => {
      const slots = `[...document.querySelectorAll(".live")].filter((s) => s.getClientRects().length > 0)
        .map((s) => s.textContent + (s.classList.contains("warn") ? " (warn)" : ""))`;
      for (const [path, tab] of [
        ["/", ""],
        [SITE, ""],
      ] as const) {
        await start(page, url, `${path}${tab}`);
        const [before = ""] = await page.evaluate<string[]>(slots);
        const height = await page.evaluate<number>("document.querySelector('main').offsetHeight");
        await page.evaluate(`(() => {
          window.real = window.fetch;
          const now = Date.now;
          Date.now = () => now() + window.shift;
          window.shift = 400_000;
          window.fetch = async () => { throw new TypeError("no way there"); };
        })()`);
        await page.evaluate(LOOK_AGAIN);
        await until<string[]>(
          page,
          slots,
          (seen) => seen.length === 1 && /^No connection · \d\d:\d\d$/.test(seen[0] ?? ""),
          `${path}: the slot to say so`,
        );
        const now = await page.evaluate<number>("document.querySelector('main').offsetHeight");
        if (now !== height) return `${path}: the screen moved, ${height} to ${now} px`;
        if (await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth"))
          return `${path}: the screen scrolls sideways`;
        // Everything fetched ahead is too old by now: a tap has nothing to show.
        await page.evaluate(`document.querySelector('.tabs a[href*="r=7d"]').click()`);
        await Bun.sleep(300);
        if (!(await stayed(page))) return `${path}: a tap left for the browser's error page`;
        const on = await page.evaluate<string>(
          `document.querySelector(".tabs [aria-current]").textContent`,
        );
        if (on !== "30 days") return `${path}: ${on} is selected though it was not shown`;
        await page.evaluate("window.fetch = window.real, dispatchEvent(new Event('online'))");
        await until<string[]>(
          page,
          slots,
          (seen) => seen[0] === before,
          `${path}: the last hit again`,
        );
      }
      return null;
    },
  },
  {
    what: "390 touch: a warning slot turns grey with no connection and is a warning again after; a screen put back follows",
    run: async (page, url) => {
      await start(page, url, "/");
      const slot = `(() => { const s = document.querySelector(".live"); return s.textContent + "|" + s.className; })()`;
      await page.evaluate(`(() => {
        const s = document.querySelector(".live");
        s.textContent = "No hits since 04:10"; s.classList.add("warn");
        window.real = window.fetch;
        const now = Date.now;
        Date.now = () => now() + 10_000;
      })()`);
      await Bun.sleep(600);
      await page.evaluate("window.fetch = async () => { throw new TypeError(); }, true");
      await page.evaluate(LOOK_AGAIN);
      await until<string>(page, slot, (s) => /^No connection · .*\|live$/.test(s), "the grey slot");
      // The site was fetched ahead: it opens, says so too, and Home is put back when online.
      await page.evaluate(`document.querySelector('nav.cards a[href="${SITE}"]').click()`);
      await at(page, SITE, "the site");
      await page.waitFor(
        `document.querySelector(".lines .live").textContent.startsWith("No connection")`,
        "the site's slot",
      );
      await page.evaluate("window.fetch = window.real, dispatchEvent(new Event('online'))");
      await page.waitFor(
        `document.querySelector(".lines .live").textContent.startsWith("Last hit")`,
        "the site's last hit",
      );
      await page.evaluate("window.fetch = () => new Promise(() => {}), true");
      await back(page);
      await at(page, "/", "Home");
      const seen = await page.evaluate<string>(slot);
      return seen === "No hits since 04:10|live warn" ? null : `Home's slot is "${seen}"`;
    },
  },
  {
    what: "390 touch: a network that drops everything is no connection too; the copies there were still open, and Back to an old screen",
    run: async (page, url) => {
      await start(page, url, SITE);
      const slot = `document.querySelector(".lines .live").textContent`;
      const range = (r: string) => `document.querySelector('.tabs a[href${r}]').click()`;
      await Bun.sleep(1_000);
      await page.evaluate(`(() => {
        const now = Date.now;
        window.shift = 10_000;
        Date.now = () => now() + window.shift;
        window.fetch = async () => { throw new DOMException("late", "TimeoutError"); };
      })()`);
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(`${slot}.startsWith("No connection")`, "the slot after a time-out");
      // Each opens from its copy while the refresh that follows, asked twice, waits for no one.
      await page.evaluate("window.fetch = () => new Promise(() => {}), true");
      for (const [link, path] of [
        ['*="r=7d"', `${SITE}?r=7d`],
        ['*="r=12m"', `${SITE}?r=12m`],
        ['*="r=7d"', `${SITE}?r=7d`],
      ] as const) {
        await page.evaluate(range(link));
        await at(page, path, `${path} from its copy`);
        await Bun.sleep(300);
        await page.evaluate("dispatchEvent(new Event('online')), true");
      }
      // Every copy is too old: a tap finds no one though others were answered since, and stays.
      await page.evaluate("window.shift = 900_000");
      await page.evaluate(`window.fetch = async (href) => {
        if (String(href).includes("r=12m")) { await new Promise((r) => setTimeout(r, 300)); throw new TypeError(); }
        return new Response("", { status: 500 });
      }, true`);
      await page.evaluate(range('*="r=12m"'));
      await page.evaluate("document.dispatchEvent(new Event('visibilitychange')), true");
      await Bun.sleep(600);
      if (!(await stayed(page))) return "a lost tap left for the browser's error page";
      await page.evaluate("window.fetch = async () => { throw new TypeError(); }, true");
      await back(page);
      await at(page, `${SITE}?r=12m`, "Back to an old screen");
      await page.waitFor(
        `document.querySelector(".tabs [aria-current]").textContent === "12 months"`,
        "the old screen",
      );
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: figures that arrive as the connection goes keep the new last hit; a stopped site's line says so too",
    run: async (page, url) => {
      await start(page, url, SITE);
      await Bun.sleep(1_000);
      const slot = `document.querySelector(".lines .live").textContent`;
      await page.evaluate(`(async () => {
        const text = (await (await fetch(location.href)).text()).replaceAll(/Last hit [^<]*/g, "Last hit 23:59");
        const now = Date.now;
        Date.now = () => now() + 10_000;
        window.real = window.fetch;
        window.fetch = async () => ({ status: 200, headers: new Headers({ "content-type": "text/html" }),
          text: () => new Promise((done) => { window.finish = () => done(text); }) });
      })()`);
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor("window.finish !== undefined", "the answer to begin");
      // An address not fetched yet, so that the finger asks for it.
      const press = (
        q: string,
      ) => `(() => { const a = document.querySelector(".tabs a:not([aria-current])");
        a.href = "${SITE}?${q}"; a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        dispatchEvent(new PointerEvent("pointerup")); })()`;
      await page.evaluate("window.fetch = async () => { throw new TypeError(); }, true");
      await page.evaluate(press("back=8"));
      await Bun.sleep(50);
      await page.evaluate("window.finish()");
      await until<string>(page, slot, (s) => s.startsWith("No connection"), "the slot to say so");
      await Bun.sleep(300);
      const seen = await page.evaluate<string>(slot);
      if (!seen.startsWith("No connection")) return `offline, the slot says "${seen}"`;
      await page.evaluate("window.fetch = window.real, true");
      await page.evaluate(press("back=9"));
      await until<string>(page, slot, (s) => !s.startsWith("No connection"), "the last hit");
      const last = await page.evaluate<string>(slot);
      if (last !== "Last hit 23:59") return `back online the slot says "${last}"`;
      await page.evaluate(`(() => {
        document.querySelector(".lines").innerHTML = '<p class="chg warn" data-last>No hits since 04:10</p>';
        window.fetch = async () => { throw new TypeError(); };
        const now = Date.now;
        Date.now = () => now() + 10_000;
      })()`);
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(
        `document.querySelector("[data-last]:not(.warn)")?.textContent.startsWith("No connection")`,
        "the stopped site's line",
      );
      return null;
    },
  },
  {
    what: "390 touch: a tap whose request is lost is asked again and opens once the network is back; tapped again and again too",
    run: async (page, url) => {
      for (const taps of [1, 12]) {
        await start(page, url, SITE);
        await Bun.sleep(1_000);
        // Copies are too old and what is sent now is never answered, until the network is back.
        await page.evaluate(`(() => {
          const now = Date.now, real = window.fetch;
          Date.now = () => now() + 400_000;
          window.held = 0, window.most = 0;
          window.fetch = (_, { signal }) => new Promise((_, no) => {
            window.most = Math.max(window.most, ++window.held);
            signal.addEventListener("abort", () => { window.held--; no(signal.reason); });
          });
          document.dispatchEvent(new Event("visibilitychange"));
          setTimeout(() => { window.fetch = real; }, 3_000);
        })()`);
        const from = Date.now();
        for (let i = 0; i < taps; i++) {
          if ((await page.evaluate<string>(HERE)) === `${SITE}?r=7d`) break;
          await page.evaluate(`document.querySelector('.tabs a[href*="r=7d"]').click()`);
          if (taps > 1) await Bun.sleep(500);
        }
        await at(page, `${SITE}?r=7d`, `${taps} taps: 7 days`);
        const took = Date.now() - from;
        if (!(await stayed(page))) return `${taps} taps: a page was loaded`;
        if (took > 6_000) return `${taps} taps: it took ${took} ms`;
        // A browser has six connections to a server: lost requests must not hold them all.
        const most = await page.evaluate<number>("window.most");
        if (most > 4) return `${taps} taps: ${most} requests waited at once`;
      }
      return null;
    },
  },
  {
    what: "390 touch: on a slow network a tap is not given up for what comes after it: scrolling, a refresh, more taps",
    run: async (page, url) => {
      const press = `(() => { const rows = document.querySelectorAll(".site-pages a.card");
        rows[window.row = (window.row ?? -1) + 1]?.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        dispatchEvent(new PointerEvent("pointercancel")); })()`;
      const look = `document.dispatchEvent(new Event("visibilitychange")), true`;
      const tap = `document.querySelector('.tabs a[href*="r=7d"]').click()`;
      for (const [what, latency, after, times, every] of [
        ["scrolling", 1_800, press, 5, 180],
        ["a refresh", 1_500, look, 1, 300],
        ["more taps", 8_800, tap, 21, 400],
      ] as const) {
        await start(page, url, SITE);
        await Bun.sleep(1_000);
        await page.evaluate(`(() => {
          const now = Date.now, real = window.fetch;
          Date.now = () => now() + 400_000;
          window.fetch = (href, options) => new Promise((done, no) => {
            const timer = setTimeout(() => done(real(href, options)), ${latency});
            options.signal.addEventListener("abort", () => { clearTimeout(timer); no(options.signal.reason); });
          });
        })()`);
        await page.evaluate(tap);
        for (let i = 0; i < times; i++) {
          await Bun.sleep(every);
          await page.evaluate(after);
        }
        await at(page, `${SITE}?r=7d`, `${what}: 7 days`);
        if (!(await stayed(page))) return `${what}: a page was loaded`;
      }
      return null;
    },
  },
  {
    what: "390 touch: on a slow network, scrolling at once does not stop the refresh of a page looked at again",
    run: async (page, url) => {
      await start(page, url, SITE);
      await Bun.sleep(1_000);
      await page.evaluate(`(() => {
        const now = Date.now, real = window.fetch;
        Date.now = () => now() + 400_000;
        window.fetch = (href, options) => new Promise((done, no) => {
          const own = new URL(href, location.href).href === location.href;
          const timer = setTimeout(() => { if (own) window.fresh = true; done(real(href, options)); }, 1_500);
          options.signal.addEventListener("abort", () => { clearTimeout(timer); no(options.signal.reason); });
        });
        document.dispatchEvent(new Event("visibilitychange"));
      })()`);
      for (let row = 0; row < 3; row++) {
        await Bun.sleep(200);
        await page.evaluate(`document.querySelectorAll(".site-pages a.card")[${row}].dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, button: 0 })),
          dispatchEvent(new PointerEvent("pointercancel"))`);
      }
      await Bun.sleep(1_800);
      return (await page.evaluate<boolean>("window.fresh === true"))
        ? null
        : "the refresh was given up";
    },
  },
  {
    what: "390 touch: on a slow network, tapping again does not lose the answer already on its way",
    run: async (page, url) => {
      await start(page, url, SITE);
      await Bun.sleep(1_000);
      await page.evaluate(`(() => {
        const now = Date.now, real = window.fetch;
        Date.now = () => now() + 400_000;
        window.fetch = async (...of) => { await new Promise((r) => setTimeout(r, 2_800)); return real(...of); };
      })()`);
      const from = Date.now();
      while (Date.now() - from < 8_000) {
        if ((await page.evaluate<string>(HERE)) === `${SITE}?r=7d`) break;
        await page.evaluate(`document.querySelector('.tabs a[href*="r=7d"]').click()`);
        await Bun.sleep(400);
      }
      await at(page, `${SITE}?r=7d`, "7 days");
      const took = Date.now() - from;
      return took < 4_500 ? null : `it took ${took} ms`;
    },
  },
  {
    what: "390 touch: back online, a refresh still waiting on the old network does not hold up the next",
    run: async (page, url) => {
      await start(page, url, SITE);
      await Bun.sleep(1_000);
      await page.evaluate(`(() => {
        const now = Date.now;
        Date.now = () => now() + 10_000;
        window.asked = 0;
        window.fetch = () => { window.asked += 1; return new Promise((_, no) => { window.fail = no; }); };
      })()`);
      await page.evaluate("document.dispatchEvent(new Event('visibilitychange')), true");
      await page.waitFor("window.asked > 0", "the refresh");
      const before = await page.evaluate<number>("window.asked");
      await page.evaluate("dispatchEvent(new Event('online')), true");
      return (await page.evaluate<number>("window.asked")) === before + 1
        ? null
        : "online asked for nothing";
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
