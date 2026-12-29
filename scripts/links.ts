// Drives the links that open in place on the seeded preview (R46, R47): the next screen replaces
// this one without a page load, the history works, and whatever the script cannot do the browser
// does itself. One PASS or FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run links

import { startPreview } from "../src/preview";
import type { Page } from "./browser";
import { columnPoint, focusGraph, LABEL, label, leaveGraph, SPOKEN, spoken } from "./graph";
import { type Check, runScreen, type Screen } from "./screen";
import { sizeTo } from "./views";

const SITE = "/sites/example.com";
/** The screen with a list to open, and the button that opens it at this width. */
const LIST = "/pages?site=example.com";
const REST = "#rest-pages-narrow summary";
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
    what: "390 touch: a site, a range, the list of sites and Overview open in place, at the top, with their title and tab",
    run: async (page, url) => {
      await start(page, url, "/");
      await page.tapOn(`a.site[href="${SITE}"]`);
      await at(page, SITE, "the site");
      if (!(await stayed(page))) return "the site was loaded as a page";
      const site = await page.evaluate<{ title: string; y: number; tab: string; screen: string }>(
        `({ title: document.title, y: scrollY, screen: document.body.dataset.screen,
          tab: document.querySelector(".tabs [aria-current]").textContent })`,
      );
      if (site.title !== "example.com, Vigia") return `the title is "${site.title}"`;
      if (site.y !== 0) return `the site opens scrolled to ${site.y}`;
      if (site.tab !== "Overview" || site.screen !== "site")
        return `the tab is ${site.tab} on ${site.screen}`;
      await page.tapOn('.lengths a[href*="r=7d"]');
      await at(page, `${SITE}?r=7d`, "7 days");
      const range = await page.evaluate<string>(
        `document.querySelector(".lengths [aria-current]").getAttribute("aria-label")`,
      );
      if (range !== "7 days") return `the range selected is ${range}`;
      await page.tapOn(".choose");
      await page.tapOn('#dialog-sites a[href="/?r=7d"]');
      await at(page, "/?r=7d", "Overview over all sites");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: back puts a screen back as it was left: scrolled, its list still open; forward returns",
    run: async (page, url) => {
      await start(page, url, LIST);
      await page.tapOn(REST);
      // The last row is Other, which leads nowhere.
      const row = "[data-part=pages] li:nth-last-child(2) a.page-row";
      const box = await page.box(row);
      const left = await page.evaluate<number>("scrollY");
      if (left === 0) return "the row is not below the fold, so nothing is proved";
      await page.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitFor(`document.body.dataset.screen === "page"`, "the page");
      const there = await page.evaluate<string>(HERE);
      await back(page);
      await at(page, LIST, "the pages again");
      await until<number>(
        page,
        "scrollY",
        (y) => Math.abs(y - left) < 2,
        "the scroll it was left at",
      );
      if (await page.evaluate<boolean>(`document.querySelector("${REST}").checkVisibility()`))
        return "the opened list is shut";
      await page.evaluate("setTimeout(() => history.forward()), true");
      await until<string>(page, HERE, (now) => now === there, "the page again");
      await page.waitFor(`document.body.dataset.screen === "page"`, "the page's screen");
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "1280 mouse: a most visited page opens in place from Overview, also after a refresh there",
    run: async (page, url) => {
      const row = "[data-part=pages] a.page-row";
      await start(page, url, "/?r=7d", 1280);
      for (const refreshed of [false, true]) {
        if (refreshed) {
          await page.evaluate(LATER());
          await page.evaluate(LOOK_AGAIN);
          await page.waitFor(
            `document.querySelector("[data-graph] .plot").dataset.total.endsWith("altogether")`,
            "the newer figures",
          );
        }
        const href = await page.evaluate<string>(
          `document.querySelector(${JSON.stringify(row)}).getAttribute("href")`,
        );
        const box = await page.box(row);
        await page.click(box.x + box.width / 2, box.y + box.height / 2);
        await at(page, href, "the page");
        if (!(await stayed(page))) return "the page was loaded";
        await back(page);
        await at(page, "/?r=7d", "Home again");
      }
      return null;
    },
  },
  {
    what: "R575: 390 touch and 1280 mouse: what stands on a screen was fetched ahead, so a tap on it waits for nothing",
    run: async (page, url) => {
      for (const width of [390, 1280] as const)
        for (const [path, rows] of [
          ["/", "a.site"],
          [SITE, "a.page-row"],
          ["/sources", "a.src"],
        ] as const) {
          await start(page, url, path, width);
          const missing = `[...document.querySelectorAll("#main ${rows}")]
            .filter((a) => a.checkVisibility() &&
              performance.getEntriesByName(a.href, "resource").length === 0)
            .map((a) => a.getAttribute("href"))`;
          await until<string[]>(
            page,
            missing,
            (left) => left.length === 0,
            `every ${rows} of ${path} at ${width} px`,
          );
        }
      return null;
    },
  },
  {
    what: "R575: 390 touch: a screen fetched ahead is read and laid out before its tap, and nothing of that is seen",
    run: async (page, url) => {
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => {
          Object.assign(window, { parsed: [], tried: 0, drawn: false, tapped: false });
          const parse = DOMParser.prototype.parseFromString;
          DOMParser.prototype.parseFromString = function (...all) {
            const doc = parse.apply(this, all);
            window.parsed.push({ title: doc.title, tapped: window.tapped });
            return doc;
          };
          addEventListener("click", () => { window.tapped = true; }, { capture: true });
          new MutationObserver((changes) => {
            for (const { addedNodes } of changes)
              for (const node of addedNodes) if (node.className === "trial") window.tried++;
          }).observe(document, { childList: true, subtree: true });
          const look = () => {
            window.drawn ||= document.querySelector(".trial") !== null;
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        })()`,
      })) as { identifier: string };
      try {
        await start(page, url, "/");
        const read = `window.parsed.filter((one) => one.title === "example.com, Vigia")`;
        await page.waitFor(`${read}.length > 0 && window.tried > 0`, "the site, read ahead");
        await page.tapOn(`a.site[href="${SITE}"]`);
        await at(page, SITE, "the site");
        const seen = await page.evaluate<{ late: number; drawn: boolean }>(
          `({ late: ${read}.filter((one) => one.tapped).length, drawn: window.drawn })`,
        );
        if (seen.late > 0) return "the tap had to read the page first";
        return seen.drawn ? "a page laid out ahead was drawn" : null;
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    },
  },
  {
    what: "390 touch: back after a reload shows the screen of the address",
    run: async (page, url) => {
      await start(page, url, "/");
      await page.tapOn(`a.site[href="${SITE}"]`);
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
        await page.evaluate(`document.querySelector(".tabs a[href='/']").click()`);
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
      await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
      await page.waitFor(
        `document.querySelector(".lengths [aria-current]").getAttribute("aria-label") === "7 days"`,
        "7 days selected while it is on the way",
        700,
      );
      await page.evaluate(`document.querySelector('.lengths a[href*="r=12m"]').click()`);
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
      await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').focus()`);
      await page.press("Enter", 13, "\r");
      await at(page, `${SITE}?r=7d`, "7 days");
      const focus = await page.evaluate<string>(
        `document.activeElement.getAttribute("aria-label") ?? "nothing"`,
      );
      if (focus !== "7 days") return `the focus is on "${focus.slice(0, 30)}"`;
      const taken = await page.evaluate<boolean>(`new Promise((done) => {
        addEventListener("click", (e) => { done(e.defaultPrevented); e.preventDefault(); }, { once: true });
        document.querySelector(".lengths a").dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, detail: 1 }));
      })`);
      return taken ? "a click with Ctrl was taken" : null;
    },
  },
];

/**
 * Makes every page from here on answer with other text ("altogether" for "in all", "Lands" for "Countries"), counts the
 * answers for the screen shown in `window.asked`, and moves the clock on so that what is shown is old. `wait` holds
 * each answer that long.
 */
const LATER = (wait = 0) => `(() => {
  const real = window.fetch;
  const now = Date.now;
  window.asked = 0;
  Date.now = () => now() + 20_000;
  window.fetch = async (href, options) => {
    const answer = await real(href, options);
    const text = (await answer.text()).replaceAll("Countries", "Lands").replaceAll("in all", "altogether");
    await new Promise((done) => setTimeout(done, ${wait}));
    if (href === location.href) window.asked++;
    return new Response(text, { headers: { "content-type": "text/html" } });
  };
})()`;
const LOOK_AGAIN = `document.dispatchEvent(new Event("visibilitychange")), true`;
const NEW = `document.querySelector("main").textContent.includes("Lands")`;

/** Marks a day behind the page's back, as another device would; `text` "" takes the mark away. */
const MARK_ELSEWHERE = (
  day: string,
  text: string,
) => `fetch("${SITE}/marks${text === "" ? "/remove" : ""}", {
  method: "POST", redirect: "manual", body: new URLSearchParams({ day: "${day}", text: "${text}" }) }).then(() => true)`;
const SAID = `document.querySelector(".message")?.textContent ?? ""`;
const FORM = `JSON.stringify({ text: document.querySelector("#mark-text").value, day: document.querySelector("#mark-day").value,
  error: document.querySelector("#mark-day-err").textContent, focus: document.activeElement.id })`;

const REFRESH_CHECKS: Check<string>[] = [
  {
    what: "R506, R566: 390 touch: a screen tapped just before a sheet opened does not take it away, nor what is typed in it",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(`(() => { const real = window.fetch, now = Date.now;
        Date.now = () => now() + 600_000;
        window.fetch = (href, options) => new Promise((done) => setTimeout(() => done(real(href, options)), 700)); })()`);
      await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
      await page.evaluate(`document.querySelector("[data-part=notes] .quiet-btn").click()`);
      await page.evaluate(`document.querySelector("#mark-text").focus()`);
      await page.type("Half a tex");
      await Bun.sleep(1_200);
      const seen = await page.evaluate<string>(
        `[location.search, document.querySelector("#dialog-note").matches(":modal"), document.querySelector("#mark-text").value,
          document.querySelector(".lengths [aria-current]").getAttribute("aria-label")].join()`,
      );
      return seen === ",true,Half a tex,30 days" ? null : seen;
    },
  },
  {
    what: "R421, R566: 390 touch: the form of a note is left alone while it holds a text, a day or an error; under it the screen is brought up to date",
    run: async (page, url) => {
      for (const held of ["text", "day", "error"]) {
        await start(page, url, SITE);
        await page.tapOn("[data-part=notes] .quiet-btn");
        await page.waitFor(`document.querySelector("#dialog-note:modal") !== null`, "the form");
        await page.tapOn("#mark-text");
        if (held !== "day") await page.type("Half a tex");
        if (held !== "text")
          await page.evaluate(
            `document.querySelector("#mark-day").value = "${held === "day" ? "2026-12-01" : "2020-01-01"}", true`,
          );
        if (held === "error") {
          await page.tapOn("#mark-form .main-btn");
          await page.waitFor(
            `document.querySelector("#mark-day-err").textContent !== "" && document.activeElement.id === "mark-day"`,
            "the refusal, its field in focus",
          );
        }
        await page.evaluate("window.field = document.querySelector('#mark-text'), true");
        const before = await page.evaluate<string>(FORM);
        await page.evaluate(LATER());
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(NEW, "the newer figures under the form");
        if (
          !(await page.evaluate<boolean>(
            `document.querySelector("#dialog-note").matches(":modal")`,
          ))
        )
          return `${held}: the sheet closed`;
        const after = await page.evaluate<string>(FORM);
        if (after !== before) return `${held}: was ${before}, is ${after}`;
        if (!(await page.evaluate<boolean>("window.field.isConnected")))
          return `${held}: the form was replaced`;
      }
      return null;
    },
  },
  {
    what: "R420: 390 touch: the first note arriving and the last one going show in place; so does the site's removal",
    run: async (page, url) => {
      const other = "/sites/docs.example.com";
      await start(page, url, other);
      const again = async (what: string, until: string) => {
        await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 20_000; })()`);
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(until, what);
      };
      await page.evaluate(MARK_ELSEWHERE("2026-12-03", "First").replace(SITE, other));
      await again(
        "the first note",
        `document.querySelector("#marks-list")?.textContent.includes("First")`,
      );
      await page.evaluate(MARK_ELSEWHERE("2026-12-03", "").replace(SITE, other));
      await again("the last note to go", `!document.querySelector("#marks-list")`);
      await page.evaluate(`(() => { const real = window.fetch;
        window.fetch = () => real("/sites/nowhere.example.com"); })()`);
      await again("Not found", `document.body.dataset.screen === "missing"`);
      return (await stayed(page)) ? null : "a page was loaded";
    },
  },
  {
    what: "390 touch: an old screen is brought up to date in place: scroll, open list, held day, and the days before stay",
    run: async (page, url) => {
      for (const [path, opens] of [
        [SITE, "[data-compare]"],
        [LIST, REST],
      ] as const) {
        await start(page, url, path);
        await page.tapOn(opens);
        const day = await columnPoint(page, 15);
        await page.tap(day.x, day.y);
        await page.box("[data-part=pages] li:last-child .page-row");
        const state = `JSON.stringify({ y: scrollY, rows: [...document.querySelectorAll(".page-row")].filter((row) => row.checkVisibility()).length,
          day: document.querySelector("[data-graph]").dataset.held, on: document.querySelectorAll(".col.on").length,
          read: ${LABEL}, said: ${SPOKEN}, before: document.querySelector("[data-compare]")?.getAttribute("aria-pressed"),
          lines: [...document.querySelectorAll(".was")].filter((line) => line.checkVisibility()).length,
          heights: [...document.querySelectorAll(".bar")].map((bar) => bar.getAttribute("height")).join() })`;
        const before = await page.evaluate<string>(state);
        await page.evaluate("window.card = document.querySelector('.page-row'), true");
        await page.evaluate(LATER());
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(
          `document.querySelector("[data-graph] .plot").dataset.total.endsWith("altogether")`,
          "the newer figures",
        );
        const after = await page.evaluate<string>(state);
        if (after !== before) return `${path}: was ${before}, is ${after}`;
        if (!(await page.evaluate<boolean>("window.card.isConnected")))
          return `${path}: a row that did not change was replaced`;
        if (!(await stayed(page))) return `${path}: a page was loaded`;
      }
      return null;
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
      await page.evaluate(`document.querySelector('a[href="/"]').click()`);
      await at(page, "/", "Home");
      await Bun.sleep(1200);
      const seen = await page.evaluate<string>(
        `document.body.dataset.screen + " " + document.title + " " + document.querySelectorAll(".sites").length`,
      );
      return seen === "home All sites, Vigia 1" ? null : `Home became "${seen}"`;
    },
  },
  {
    what: "390 touch: with no answer the screen stays as it is and says nothing; Add site is never refreshed",
    run: async (page, url) => {
      await start(page, url, SITE);
      await page.evaluate(LATER());
      await page.evaluate(
        "window.fetch = async () => { window.asked++; throw new Error(); }, true",
      );
      const before = await page.evaluate<string>("document.querySelector('.sheet').textContent");
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor("window.asked > 0", "a request");
      await Bun.sleep(200);
      if ((await page.evaluate<string>("document.querySelector('.sheet').textContent")) !== before)
        return "the screen changed";
      if ((await page.evaluate<string>(SAID)) !== "") return "it speaks of the connection";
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
      const on = `[...document.querySelectorAll(".lengths [aria-current]")].map((a) => a.getAttribute("aria-label")).join()`;
      await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
      await Bun.sleep(150);
      await page.evaluate(`document.querySelector('.lengths a[href*="r=12m"]').click()`);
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
          const rows = doc.querySelectorAll(".sites li");
          rows[0].before(rows[1]);
          return new Response("<!DOCTYPE html>" + doc.documentElement.outerHTML, { headers: { "content-type": "text/html" } });
        };
        const card = document.querySelectorAll("a.site")[1];
        card.focus();
        const before = card.getAttribute("href");
        document.dispatchEvent(new Event("visibilitychange"));
        const first = () => document.querySelector("a.site").getAttribute("href");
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
    what: "1280 keys: a day read is not said again by a refresh; let go, the graph says its new total",
    run: async (page, url) => {
      await start(page, url, SITE, 1280);
      await focusGraph(page);
      await page.press("ArrowLeft", 37);
      await page.evaluate(`(() => {
        window.said = 0;
        new MutationObserver((all) => { window.said += all.length; })
          .observe(document.querySelector("[data-graph] .plot"), { attributeFilter: ["aria-valuetext", "aria-valuenow"] });
      })()`);
      await page.evaluate(LATER());
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(NEW, "the newer figures");
      if ((await page.evaluate<number>("window.said")) !== 0) return "the day was said again";
      if ((await label(page)) === "") return "the day is no longer read";
      await leaveGraph(page);
      const rest = await spoken(page);
      return rest.endsWith(" altogether") ? null : `let go, the graph says "${rest}"`;
    },
  },
  {
    what: "1280 keys: a graph read before a refresh says its new total after it",
    run: async (page, url) => {
      await start(page, url, SITE, 1280);
      // Reads the last day with the keys, lets it go, and says what the graph then says.
      const read = async () => {
        await focusGraph(page);
        await page.press("ArrowRight", 39);
        await leaveGraph(page);
        return spoken(page);
      };
      const old = await read();
      if (!old.endsWith(" in all")) return `at rest it says "${old}"`;
      await page.evaluate(LATER());
      await page.evaluate(LOOK_AGAIN);
      await page.waitFor(NEW, "the newer figures");
      const now = await read();
      return now.endsWith(" altogether") ? null : `it went back to "${now}"`;
    },
  },
  {
    what: "390 touch: Back after a tap leaves the focus alone",
    run: async (page, url) => {
      await start(page, url, "/");
      await page.tapOn(`a.site[href="${SITE}"]`);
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
          document.querySelector(".lengths [aria-current]").click(); return window.asked - was; })()`);
        return more === 1 ? null : "a tap on the tab shown did not ask";
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    },
  },
  {
    what: "R553: 390 touch: with no connection nothing is said until a tap can open nothing; it says so, the screen stays, and back online the tap opens",
    run: async (page, url) => {
      for (const path of ["/", SITE]) {
        await start(page, url, path);
        const height = await page.evaluate<number>("document.querySelector('main').offsetHeight");
        await page.evaluate(`(() => {
          window.real = window.fetch;
          const now = Date.now;
          Date.now = () => now() + 400_000;
          window.fetch = async () => { throw new TypeError("no way there"); };
        })()`);
        await page.evaluate(LOOK_AGAIN);
        await Bun.sleep(300);
        if ((await page.evaluate<string>(SAID)) !== "")
          return `${path}: it speaks before a tap needs it`;
        // Everything fetched ahead is too old by now: a tap has nothing to show.
        await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
        await until<string>(page, SAID, (s) => s === "No connection", `${path}: the message`);
        if (!(await stayed(page))) return `${path}: a tap left for the browser's error page`;
        const now = await page.evaluate<number>("document.querySelector('main').offsetHeight");
        if (now !== height) return `${path}: the screen moved, ${height} to ${now} px`;
        if (await page.evaluate<boolean>("document.documentElement.scrollWidth > innerWidth"))
          return `${path}: the screen scrolls sideways`;
        const on = await page.evaluate<string>(
          `document.querySelector(".lengths [aria-current]").getAttribute("aria-label")`,
        );
        if (on !== "30 days") return `${path}: ${on} is selected though it was not shown`;
        await page.evaluate("window.fetch = window.real, true");
        await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
        await at(page, `${path}?r=7d`, `${path}: 7 days once online`);
        if ((await page.evaluate<string>(SAID)) !== "")
          return `${path}: the message is still there`;
      }
      return null;
    },
  },
  {
    what: "390 touch: a network that drops everything is no connection too; the copies there were still open, and Back to an old screen",
    run: async (page, url) => {
      await start(page, url, SITE);
      const range = (r: string) => `document.querySelector('.lengths a[href${r}]').click()`;
      await Bun.sleep(1_000);
      await page.evaluate(`(() => {
        const now = Date.now;
        window.shift = 10_000;
        Date.now = () => now() + window.shift;
        window.fetch = async () => { throw new DOMException("late", "TimeoutError"); };
      })()`);
      await page.evaluate(LOOK_AGAIN);
      await Bun.sleep(300);
      if ((await page.evaluate<string>(SAID)) !== "") return "a refresh speaks of the connection";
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
      if ((await page.evaluate<string>(SAID)) !== "No connection") return "a lost tap says nothing";
      await page.evaluate("window.fetch = async () => { throw new TypeError(); }, true");
      await back(page);
      await at(page, `${SITE}?r=12m`, "Back to an old screen");
      await page.waitFor(
        `document.querySelector(".lengths [aria-current]").getAttribute("aria-label") === "12 months"`,
        "the old screen",
      );
      return (await stayed(page)) ? null : "a page was loaded";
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
          await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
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
      const press = `(() => { const rows = document.querySelectorAll("[data-part=pages] .page-row");
        rows[window.row = (window.row ?? -1) + 1]?.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
        dispatchEvent(new PointerEvent("pointercancel")); })()`;
      const look = `document.dispatchEvent(new Event("visibilitychange")), true`;
      const tap = `document.querySelector('.lengths a[href*="r=7d"]').click()`;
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
          options.signal.addEventListener("abort", () => { if (own) window.fresh ??= false; clearTimeout(timer); no(options.signal.reason); });
        });
        document.dispatchEvent(new Event("visibilitychange"));
      })()`);
      for (let row = 0; row < 3; row++) {
        await Bun.sleep(200);
        await page.evaluate(`document.querySelectorAll("[data-part=pages] .page-row")[${row}].dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, button: 0 })),
          dispatchEvent(new PointerEvent("pointercancel"))`);
      }
      await page.waitFor("window.fresh !== undefined", "the end of the refresh");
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
        await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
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
