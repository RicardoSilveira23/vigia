// Drives what moves between two screens and ranges, and what follows a finger, in a headless Chromium:
// with touch at 390 px, and with a mouse at 1280 px, on the seeded preview and on one with many sites
// (R560 to R567). Every
// movement is held at its start, so that its times, its easing and its places are read from the
// browser and never from the clock, on a slow machine as on a fast one. One PASS or FAIL line per
// behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run motion

import type { Page } from "./browser";
import { columnPoint } from "./graph";
import { finger } from "./home";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

type Check = ScreenCheck<Urls>;

// The table of R560, as the browser says it: the wait, the time, the easing.
const OUT = "0+90 linear";
const SOFT = "cubic-bezier(0.2, 0, 0, 1)";
const IN = `70+220 ${SOFT}`;
const PLACE = "0+380 cubic-bezier(0.32, 0.72, 0, 1)";
const BAR = "0+420 cubic-bezier(0.32, 0.72, 0, 1)";
const COUNT_MS = 320;
// To and from Settings, which has no range, or a page left half-way down: the new meets the old, and a
// phone's sheet goes further.
const MEET = `45+220 ${SOFT}`;
const FAR = "0+520 cubic-bezier(0.32, 0.72, 0, 1)";

/**
 * In the page before its own script: holds each movement at its start (`motion.held`), says what moves,
 * puts it at a moment, and lets it end. Numbers count with the frames, whose time stands still too.
 */
const HOLD = `(() => {
  const animate = Element.prototype.animate;
  const nextFrame = window.requestAnimationFrame.bind(window);
  const motion = window.motion = { made: 0, held: true, clock: 1_000, start: 1_000 };
  Element.prototype.animate = function (...given) {
    const animation = animate.apply(this, given);
    motion.made += 1;
    if (motion.held) animation.pause();
    return animation;
  };
  window.requestAnimationFrame = (run) => nextFrame(() => run(motion.clock));
  motion.all = () => document.getAnimations().filter((one) => !(one instanceof CSSTransition));
  const look = ({ offset, computedOffset, easing, composite, transformOrigin, ...rest } = {}) =>
    Object.entries(rest).sort().map(([name, value]) => name + " " + value).join(", ") || "as it is";
  motion.of = (selector) => motion.all()
    .filter(({ effect }) => effect.target.matches(selector))
    .map(({ effect }) => {
      const { delay, duration, easing } = effect.getTiming();
      const frames = effect.getKeyframes();
      return delay + "+" + duration + " " + easing + (effect.pseudoElement ?? "") + ": " +
        look(frames[0]) + " > " + look(frames.at(-1));
    });
  const frames = () => new Promise((done) => nextFrame(() => nextFrame(() => nextFrame(() => done(true)))));
  motion.at = (ms) => {
    for (const one of motion.all()) one.currentTime = ms;
    motion.clock = motion.start + ms;
    return frames();
  };
  motion.finish = async () => {
    motion.held = false;
    motion.start = motion.clock += 10_000;
    for (const one of motion.all()) one.finish();
    await frames();
    motion.held = true;
  };
})()`;

async function size(page: Page, width: number): Promise<void> {
  const touch = width < 1000;
  await page.send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height: touch ? 844 : 900 },
    deviceScaleFactor: touch ? 2 : 1,
    mobile: touch,
  });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
}
const reduce = (page: Page, value: "reduce" | "no-preference") =>
  page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value }],
  });

/** A check with movement, on a page of this width; what it set in the browser is taken back after it. */
const moving =
  (width: number, run: (page: Page, urls: Urls) => Promise<string | null>): Check["run"] =>
  async (page, urls) => {
    const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: HOLD,
    });
    await size(page, width);
    await reduce(page, "no-preference");
    try {
      const seen = await run(page, urls);
      if (seen !== null) return seen;
      const blocked = await page.evaluate<number>("window.__vigiaBlocked ?? 0");
      return blocked === 0 ? null : `the policy blocked ${blocked} styles or scripts`;
    } finally {
      await page.dropScript(identifier);
      await reduce(page, "reduce");
      await page.forgetTab();
      await page.navigate("about:blank");
    }
  };

/** The screen and range the page shows. */
const HERE = "location.pathname + location.search";
/** A press on what a selector finds, without scrolling to it; ends once the page shows `to`. */
async function press(page: Page, selector: string, to: string | RegExp): Promise<void> {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  const there =
    typeof to === "string" ? `${HERE} === ${JSON.stringify(to)}` : `${to}.test(${HERE})`;
  await page.waitFor(there, `${selector} to ${to}`);
}
const at = (page: Page, ms: number) => page.evaluate(`motion.at(${ms})`);
/** Lets all that moves end: nothing of what is gone is left. */
async function finish(page: Page): Promise<void> {
  await page.evaluate("motion.finish()");
  await page.waitFor(
    `motion.all().length === 0 && !document.querySelector(".leaving, [data-count]")`,
    "the end of the movement",
  );
}

type Move = readonly [selector: string, ...wants: string[]];
/**
 * Whether all that a selector finds moves in one of the ways named, and each of those is seen; without a
 * way, nothing of it moves. The first that is off.
 */
async function moves(page: Page, all: readonly Move[]): Promise<string | null> {
  for (const [selector, ...wants] of all) {
    const seen = await page.evaluate<string[]>(`motion.of(${JSON.stringify(selector)})`);
    const off = seen.find((one) => !wants.some((want) => one.startsWith(want)));
    if (off !== undefined) return `${selector} moves as "${off}", not "${wants.join(" or ")}"`;
    const missed = wants.find((want) => !seen.some((one) => one.startsWith(want)));
    if (missed !== undefined) return `${selector} does not move as "${missed}"`;
  }
  return null;
}

/** What is gone: nobody hears it, nothing leads anywhere, and a press goes to the new screen under it. */
const MUTE = `(() => {
  const layers = [...document.querySelectorAll(".leaving")];
  if (layers.length === 0) return "nothing leaves";
  if (layers.some((layer) => !layer.inert || layer.getAttribute("aria-hidden") !== "true" || document.body.contains(layer)))
    return "what is gone is heard or in the screen";
  const named = layers.flatMap((layer) => [...layer.querySelectorAll("[id], [href], [name], [tabindex], [role], [aria-label]")]);
  if (named.length > 0) return "a copy keeps " + named[0].outerHTML.slice(0, 80);
  if (layers.some((layer) => layer.querySelector("details:not(:has(> summary))"))) return "the browser writes a line of its own";
  const { left, top, width, height } = document.querySelector("#main a[data-days], #main .sheet a").getBoundingClientRect();
  const under = document.elementFromPoint(left + width / 2, Math.min(top + height / 2, innerHeight - 120));
  return under.closest("#main") ? null : "a press on the new screen goes to " + under.outerHTML.slice(0, 80); })()`;

/** One press, and what moves on the way to the next screen. */
interface Step {
  readonly from: string;
  readonly press: string;
  readonly to: string | RegExp;
  /** Pressed before it, until all is at rest. */
  readonly first?: string;
  /** What is there after it, where the address stays the same. */
  readonly there?: string;
  /** Nothing goes. */
  readonly stays?: true;
  /** Left out where there is no such step. */
  readonly phone?: readonly Move[];
  readonly wide?: readonly Move[];
}
/** Opens the screen a step is made on, and does what comes before it. */
async function begin(page: Page, url: string, step: Step): Promise<void> {
  await open(page, url + step.from);
  if (step.first === undefined) return;
  await page.evaluate(`document.querySelector(${JSON.stringify(step.first)}).click(), true`);
  await finish(page);
}
/** Makes the step; ends once the page shows what it leads to. */
async function make(page: Page, step: Step): Promise<void> {
  await press(page, step.press, step.to);
  if (step.there !== undefined) await page.waitFor(step.there, `${step.press}: ${step.there}`);
}
/** What the main figure says, what is drawn of it, and its digits. */
const SAID = `(() => { const { firstChild, dataset, children } = document.querySelector("#main .figure");
  return [firstChild.textContent, dataset.count ?? "", [...children].find((one) => one.matches(".digits"))?.textContent ?? ""]; })()`;
/** The same of the first site of Overview. */
const FIRST = `(() => { const { firstChild, dataset } = document.querySelector("#main .sites .v");
  return [firstChild.textContent, dataset.count ?? ""]; })()`;
/** Null once nothing moves and nothing of what is gone is there. */
const ended = (page: Page) =>
  page.evaluate<string | null>(`document.querySelector(".leaving") ? "something is still leaving"
    : motion.all().length > 0 ? "something moves" : document.querySelector("[data-count]") ? "a number counts" : null`);
const SITE = "/sites/example.com";
/** A piece that comes: see-through at first, and from a little aside. */
const from = (x: number, y = 0) =>
  `${IN}: opacity 0, translate ${x}px${y === 0 ? "" : ` ${y}px`} > `;
const FADE = `${IN}: opacity 0 > as it is`;
/** The old screen: half the way the other way. */
const gone = (x: number, y = 0) =>
  `${OUT}: opacity 1 > opacity 0, translate ${x}px${y === 0 ? "" : ` ${y}px`}`;
const slid = (x: string) => `${PLACE}::before: transform translate(${x}`;
const PIECES = "#main .label, #main .figure, #main .say";
const SHEET = `${BAR}: transform translateY(`;
const LENGTHS = ".lengths a[aria-current]";

/** Every kind of way between two screens; `nav` is the bar of a phone or the list at the side. */
const WAYS: readonly { from: string; press: string; back?: true; down?: number; phone?: true }[] = [
  ...["/", "/sources", "/pages", "/settings"].flatMap((from, _, all) =>
    all.filter((to) => to !== from).map((to) => ({ from, press: `nav > a[href='${to}']` })),
  ),
  ...[
    { from: "/", press: `a.site[href='${SITE}']` },
    { from: SITE, press: "#main .sheet a[href*='/pages/']" },
    { from: SITE, press: ".head a[href$='/settings']" },
    { from: "/settings", press: `#main a[href$='${SITE}/settings']` },
    { from: "/sources", press: "#main .sheet li a" },
    { from: "/pages", press: "#main .sheet li a" },
  ].flatMap((way) => [way, { ...way, back: true as const }]),
  { from: "/pages", press: "nav > a[href='/sources']", down: 260 },
  { from: "/pages", press: "nav > a[href='/settings']", down: 260 },
  { from: SITE, press: "nav > a[href='/']", down: 260 },
  // With the small bar over it; on a wide screen Settings fits the window.
  { from: "/settings", press: "nav > a[href='/pages']", down: 200, phone: true },
];
/** How much of the window may look different in the first frame, and how much of it is drawn at least. */
const CHANGED = 0.01;
const DRAWN_LEAST = 0.25;
/** The window as it is drawn, in base64. */
async function picture(page: Page): Promise<string> {
  const { data } = (await page.send("Page.captureScreenshot", { format: "png" }, 30_000)) as {
    data: string;
  };
  return data;
}
/**
 * In the page, of its pictures in turn: the part that differs between the first two, without the bar at the
 * foot and the list at the side, whose mark may jump; then how much is drawn in each of the next ones,
 * by the edges in it, beside the emptier of the first and the last.
 */
const READ = `async (shots) => {
  const phone = innerWidth < 1000;
  const [left, foot] = phone ? [0, 100] : [200, 0];
  const greys = await Promise.all(shots.map(async (data) => {
    // Not as an image of the page, which its policy would refuse.
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (one) => one.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [innerWidth, innerHeight];
    const ink = canvas.getContext("2d", { willReadFrequently: true });
    ink.drawImage(image, 0, 0, innerWidth, innerHeight);
    const { data: all, width, height } = ink.getImageData(left, 0, innerWidth - left, innerHeight - foot);
    return { width, height, grey: Uint8Array.from({ length: width * height }, (_, i) => (all[4 * i] + all[4 * i + 1] + all[4 * i + 2]) / 3) };
  }));
  const edges = ({ width, grey }) => grey.reduce((sum, one, i) => sum + (i % width ? Math.min(60, Math.abs(one - grey[i - 1])) : 0), 0);
  const [before, first, ...rest] = greys;
  const differs = before.grey.reduce((sum, one, i) => sum + (Math.abs(one - first.grey[i]) > 24 ? 1 : 0), 0);
  const end = rest.pop();
  const least = Math.min(edges(before), edges(end));
  return [differs / before.grey.length, ...rest.map((one) => edges(one) / least)];
}`;

/** What stands still while a range changes, or the order of a list. */
const SAME = ".tabs, .tabs *, .side > *, .choose, .title, .label, .range, .sheet, .sec, .sec-head";
const ORDER = "[popovertarget=dialog-order]";
const isOpen = (name: string) => `document.querySelector("#dialog-${name}").matches(":modal")`;
/** The sheet is closed, and its entry in the history is left. */
const isShut = (name: string) => `!${isOpen(name)} && !history.state?.sheet`;
const DIMS = "0+250 ease::backdrop: opacity 0 > as it is";
const LIGHTENS: Move = [".dimming", "0+200 cubic-bezier(0.2, 0, 0, 1): opacity 1 > opacity 0"];
const SHEET_GOES = "0+230 cubic-bezier(0.4, 0, 0.8, 0.4): transform ";
const TOTAL = "0+380 cubic-bezier(0.25, 0.8, 0.25, 1): translate ";
const TOTAL_OPEN = 'document.querySelector(".total details").open';
/** What stands still while a sheet or the total moves. */
const PAGE = "#main > *, #main .sites *, .tabs, .tabs *, .side, .side *";

/** On a phone the white sheet carries what is on it; there is one on every screen. */
const STEPS: Record<string, Step> = {
  "a tab comes from below": {
    from: "/",
    press: ".tabs a[href^='/sources'], .side a[href^='/sources']",
    to: "/sources",
    phone: [
      [PIECES, from(0, 10)],
      [".sheet > .sec", from(0, 10)],
      ["#main .sheet", SHEET],
      [".tabs a[aria-current]", slid("-")],
    ],
    wide: [
      [PIECES, from(0, 10)],
      [".sheet > .sec > *", from(0, 10)],
      ["#main .bar", `${BAR}: transform scaleY(`],
      [".side a[aria-current]", slid("0px, -")],
      [".leaving", gone(0, -5)],
    ],
  },
  "a deeper screen from the right": {
    from: "/",
    press: `a.site[href='${SITE}']`,
    to: SITE,
    phone: [
      [`${PIECES}, .choose .tt`, from(22)],
      ["#main .sheet", SHEET],
      [".choose > .letter", `${PLACE}: transform translate(`],
    ],
    wide: [
      [PIECES, from(22)],
      [".sheet > .sec > *", from(22)],
      [".leaving", gone(-11)],
    ],
  },
  "Back from the left": {
    from: `${SITE}/pages/blog`,
    press: ".head [data-back]",
    to: /^\/sites\/example.com(\/pages)?$/,
    phone: [[PIECES, from(-22)]],
    wide: [
      [PIECES, from(-22)],
      [".leaving", gone(11)],
    ],
  },
  "another range changes what is there": {
    from: SITE,
    press: ".lengths a[href*='7d']",
    to: `${SITE}?r=7d`,
    phone: [
      [SAME],
      [".days b, .say, .col small", FADE],
      ["#main .bar", `${BAR}: transform scaleY(`],
      ["#main .track svg", `${BAR}: transform scaleX(`],
      [LENGTHS, slid("")],
    ],
    wide: [
      [SAME],
      [".days b, .say, .col small", FADE],
      ["#main .bar", `${BAR}: transform scaleY(`],
      ["#main .track svg", `${BAR}: transform scaleX(`],
      ["#main .list > li[data-row]", from(0, 8)],
      [LENGTHS, slid("")],
    ],
  },
  "an earlier range comes from the left": {
    from: SITE,
    press: ".step",
    to: /back=1/,
    ...both([
      [SAME],
      [".days b", from(-14)],
      ["#main .cols", `${PLACE}: transform translateX(-`],
      [".leaving .cols", `${PLACE}: transform translateX(0px) > transform translateX(`],
      [".leaving .col small", `0+180 ${SOFT}: opacity 0`],
      [".leaving .col :is(.note, bdi)", `0+90 ${SOFT}: opacity 0`],
    ]),
  },
  "a later range comes from the right": {
    from: `${SITE}?back=1`,
    press: ".step[aria-label^='Later']",
    to: SITE,
    ...both([
      [SAME],
      [".days b", from(14)],
      ["#main .cols", `${PLACE}: transform translateX(`],
      [".leaving .cols", `${PLACE}: transform translateX(0px) > transform translateX(-`],
    ]),
  },
  "the sites go to their places in another order": {
    from: "/",
    press: "#dialog-order a[href*=order]",
    to: /order=/,
    ...both([
      [SAME],
      [PIECES],
      ["#main .bar:not(.sites *)"],
      ["#main .sites li", `${PLACE}: transform translate(0px, `, FADE],
    ]),
  },
  "a sheet opens": {
    from: "/",
    press: ORDER,
    to: "/",
    there: isOpen("order"),
    stays: true,
    phone: [[PAGE], [".dialog", `${PLACE}: transform translateY(100%) > as it is`, DIMS]],
    wide: [
      [PAGE],
      [
        ".dialog",
        "0+240 cubic-bezier(0.2, 0, 0, 1): opacity 0, transform translateY(10px) scale(0.985) > as it is",
        DIMS,
      ],
    ],
  },
  "a sheet closes": {
    from: "/",
    first: ORDER,
    press: "#dialog-order [data-close]",
    to: "/",
    there: isShut("order"),
    phone: [[PAGE], LIGHTENS, [".dialog", `${SHEET_GOES}none > transform translateY(100%)`]],
    wide: [
      [PAGE],
      LIGHTENS,
      [
        ".dialog",
        "0+140 cubic-bezier(0.2, 0, 0, 1): opacity 1, transform none > opacity 0, transform scale(0.98)",
      ],
    ],
  },
  "a tap opens the total": {
    from: "/",
    press: ".total summary",
    to: "/",
    there: TOTAL_OPEN,
    stays: true,
    phone: [[PAGE], [".total", TOTAL], [".total .graph", "0+300 ease: opacity 0 > opacity 1"]],
  },
  "a tap closes the total": {
    from: "/",
    first: ".total summary",
    press: ".total summary",
    to: "/",
    there: `!${TOTAL_OPEN}`,
    stays: true,
    phone: [[PAGE], [".total", TOTAL], [".total .graph", "0+250 ease: opacity 1 > opacity 0"]],
  },
};
function both(moves: readonly Move[]): Pick<Step, "phone" | "wide"> {
  return { phone: moves, wide: moves };
}

/** Everything a movement writes into the screen while it goes on. */
const LEFT = `[...document.querySelectorAll("body [style], body [data-count], body [data-sliding], body [data-passing], body [data-growing], body [data-flown], body [data-pull], html[data-gliding]")]
  .map((el) => el.cloneNode(false).outerHTML).join()`;
/** The body once all has ended and it is drawn: the words of the notes find their side just before that. */
const body = async (page: Page) => {
  await page.evaluate(
    "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))",
  );
  return page.evaluate<string>("document.body.outerHTML");
};
/** Where the screen is not the one without movement, or null. */
function apart(want: string, got: string): string | null {
  if (got === want) return null;
  let at = 0;
  while (got[at] === want[at]) at += 1;
  const near = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 100), at + 100));
  return `the screen is not the one without movement: ${near(got)}, not ${near(want)}`;
}
/** Opens a screen and waits until its script is done with it. */
async function open(page: Page, url: string): Promise<void> {
  await page.forgetTab();
  await page.navigate(url);
  await page.waitFor("document.querySelector('#main') !== null", url);
}
const made = (page: Page) => page.evaluate<number>("motion.made");
/** Asks for the figures again, as coming back to the tab does; `change` is a change of the answer. */
const lookAgain = (page: Page, change: string) =>
  page.evaluate(`(() => {
    const real = window.fetch, now = Date.now;
    Date.now = () => now() + 20_000;
    window.fetch = async (href, options) => {
      const text = await (await real(href, options)).text();
      window.answered = true;
      return new Response((${change})(text), { headers: { "content-type": "text/html" } });
    };
    document.dispatchEvent(new Event("visibilitychange")); })()`);

/** Where all is drawn that goes on from one range to the next: the mark, the rows, their bars, the figure. */
const DRAWN = `(() => {
  const on = document.querySelector("${LENGTHS}");
  const { a, e } = new DOMMatrix(getComputedStyle(on, "::before").transform);
  const seen = { mark: on.offsetLeft + e, wide: on.offsetWidth * a };
  for (const row of document.querySelectorAll("#main [data-part=referrer] [data-row]")) {
    seen[row.dataset.row] = row.getBoundingClientRect().top;
    seen[row.dataset.row + " bar"] = row.querySelector(".track svg").getBoundingClientRect().width;
  }
  const { dataset, firstChild } = document.querySelector("#main .figure");
  return { ...seen, figure: Number((dataset.count ?? firstChild.textContent).replaceAll(",", "")) }; })()`;
type Drawn = Record<string, number>;
/** The first thing that is not where it was, or null. */
function jumped(before: Drawn, now: Drawn): string | null {
  const off = Object.keys(now).find(
    (name) => Math.abs((before[name] ?? now[name] ?? 0) - (now[name] ?? 0)) > 1,
  );
  return off === undefined ? null : `${off} jumps from ${before[off]} to ${now[off]}`;
}

const CHECKS: Check[] = [];
const WIDTHS = [
  [390, "phone", "390 touch"],
  [1280, "wide", "1280 mouse"],
] as const;
const stepsAt = (name: "phone" | "wide") =>
  Object.entries(STEPS).filter(([, step]) => step[name] !== undefined);
for (const [width, name, where] of WIDTHS)
  for (const [what, step] of Object.entries(STEPS)) {
    const wants = step[name];
    if (wants === undefined) continue;
    CHECKS.push({
      what: `R560, R561: ${where}: ${what}; it leaves nothing behind`,
      run: moving(width, async (page, urls) => {
        await reduce(page, "reduce");
        await begin(page, urls.normal, step);
        await make(page, step);
        const want = await body(page);
        await reduce(page, "no-preference");
        await begin(page, urls.normal, step);
        await make(page, step);
        await at(page, 0);
        const off =
          (await moves(page, wants)) ??
          (step.stays ? null : await page.evaluate<string | null>(MUTE));
        if (off !== null) return off;
        await finish(page);
        const left = await page.evaluate<string>(LEFT);
        if (left !== "") return `it leaves ${left}`;
        return apart(want, await body(page));
      }),
    });
  }

CHECKS.push(
  {
    what: "R560: 390 touch: a number counts 320 ms, fast and then slow; what it says is its end from the start",
    run: moving(390, async (page, urls) => {
      await open(page, urls.normal + SITE);
      const [was] = await page.evaluate<string[]>(SAID);
      await press(page, ".lengths a[href*='7d']", `${SITE}?r=7d`);
      const number = (text = "") => Number(text.replaceAll(",", ""));
      let end = "";
      for (const part of [0, 0.25, 0.5, 0.9]) {
        await at(page, part * COUNT_MS);
        const [says = "", drawn, over] = await page.evaluate<string[]>(SAID);
        end ||= says;
        const want = number(was) + (number(end) - number(was)) * (1 - (1 - part) ** 3);
        if (says !== end || number(says) === number(was)) return `it says ${says}`;
        if (Math.abs(number(drawn) - want) > 1 || over !== drawn)
          return `after ${part * COUNT_MS} ms it shows ${drawn} and ${over}, not ${Math.round(want)}`;
      }
      await at(page, COUNT_MS);
      const [, drawn] = await page.evaluate<string[]>(SAID);
      return drawn === "" ? null : `it still shows ${drawn}`;
    }),
  },
  ...WIDTHS.map(([width, , where]) => ({
    what: `R564: ${where}: a second range half-way is there at once, and all goes on from where it is drawn`,
    run: moving(width, async (page: Page, urls: Urls) => {
      await open(page, urls.normal + SITE);
      await press(page, ".lengths a[href*='7d']", `${SITE}?r=7d`);
      await at(page, 190);
      const before = await page.evaluate<Drawn>(DRAWN);
      await press(page, ".lengths a[href*='12m']", `${SITE}?r=12m`);
      const now = await page.evaluate<Drawn>(DRAWN);
      const off = jumped(before, now) ?? (await page.evaluate<string | null>(MUTE));
      if (off !== null) return off;
      await finish(page);
      const end = await page.evaluate<Drawn>(DRAWN);
      return jumped(now, end) === null ? "nothing moved" : null;
    }),
  })),
  {
    what: "R560: 390 touch: a day read counts and stretches what is there, and so does the way back",
    run: moving(390, async (page, urls) => {
      await open(page, urls.normal + SITE);
      const { x, y } = await columnPoint(page, -4);
      for (const what of ["read", "let go"]) {
        await page.tap(x, y);
        await page.waitFor("motion.all().length > 0", `the day ${what}`);
        await at(page, 0);
        const off = await moves(page, [
          ["#main .track svg", `${BAR}: transform scaleX(`],
          ["#main .sec, #main li, #main .sheet"],
        ]);
        if (off !== null) return `${what}: ${off}`;
        if (!(await page.evaluate("document.querySelector('.src [data-count]') !== null")))
          return `${what}: no number counts`;
        await finish(page);
      }
      return null;
    }),
  },
  {
    what: "R530, R560: 390 touch: a day read on Overview counts in the rows of the sites; the total is there at once",
    run: moving(390, async (page, urls) => {
      await open(page, `${urls.normal}/`);
      await page.evaluate("document.querySelector('.total summary').click(), true");
      await finish(page);
      const { x, y } = await columnPoint(page, -4);
      await page.tap(x, y);
      await page.waitFor("document.querySelector('.sites [data-count]')", "a site that counts");
      return page.evaluate<string | null>(
        "document.querySelector('.total [data-count]') ? 'the total counts' : null",
      );
    }),
  },
  ...["closed", "open"].map((total) => ({
    what: `R561: 390 touch: the sites leave Overview from where they stand, the total ${total}`,
    run: moving(390, async (page: Page, urls: Urls) => {
      await open(page, `${urls.normal}/`);
      if (total === "open") {
        await page.evaluate("document.querySelector('.total summary').click(), true");
        await finish(page);
        // The rows make room for the graph.
        await page.waitFor("document.getAnimations().length === 0", "the rows in their places");
      }
      const where = (parent: string) =>
        page.evaluate<number[]>(
          `[...document.querySelectorAll("${parent} .sites li")].slice(0, 5).map((row) => Math.round(row.getBoundingClientRect().top))`,
        );
      const stood = await where("#main");
      await press(page, ".tabs a[href^='/sources']", "/sources");
      await at(page, 0);
      const now = await where(".leaving");
      if (now.length < 5) return `only ${now.length} rows leave`;
      if (now.some((top, i) => Math.abs(top - (stood[i] ?? 0)) > 1))
        return `the rows go from ${stood} to ${now}`;
      return page.evaluate<string | null>(
        `getComputedStyle(document.querySelector(".leaving summary"), "::before").content === "none" ? null : "the grip of the total stays"`,
      );
    }),
  })),
  ...WIDTHS.map(([width, , where]) => ({
    what: `R560: ${where}: between Settings and the other places the window is never empty, the mark stands still and nothing flies over the heading`,
    run: moving(width, async (page: Page, urls: Urls) => {
      const phone = width < 1000;
      for (const [from, to] of [
        ["/", "/settings"],
        ["/settings", "/"],
        ["/pages", "/settings"],
        ["/settings", "/pages"],
      ] as const) {
        const trip = `${from} to ${to}`;
        await open(page, urls.normal + from);
        await press(page, `${phone ? ".tabs" : ".side"} > a[href='${to}']`, to);
        await at(page, 0);
        const off = await moves(page, [
          ["#main .mark, .leaving .sites, .leaving .hero, .leaving .head"],
          [
            phone ? "#main .title .tt" : "#main .title > .tt:not(.narrow), #main .title > .whole",
            `${MEET}: opacity 0`,
          ],
          ...(phone
            ? [["#main .sheet, #main .total", `${FAR}: transform translateY(`] as const]
            : []),
        ]);
        if (off !== null) return `${trip}: ${off}`;
        if (
          from !== "/settings" &&
          !(await page.evaluate(
            `document.querySelector(".leaving .lengths [aria-current]") !== null`,
          ))
        )
          return `${trip}: the range that goes no longer shows which one was chosen`;
        // How strong the old screen and the new one are drawn, together.
        for (const ms of [45, 60, 75, 90]) {
          await at(page, ms);
          const drawn =
            await page.evaluate<number>(`[".leaving", "#main .title .tt, #main .title > .whole"]
            .map((what) => Math.max(0, ...[...document.querySelectorAll(what)]
              .filter((el) => el.matches(".leaving") || el.getClientRects().length > 0)
              .map((el) => Number(getComputedStyle(el).opacity))))
            .reduce((sum, one) => sum + one)`);
          if (drawn < 0.3) return `${trip}: after ${ms} ms only ${drawn.toFixed(2)} is drawn`;
        }
        await finish(page);
      }
      return null;
    }),
  })),
  ...WIDTHS.map(([width, , where]) => ({
    what: `R560: ${where}: on every way between two screens the first frame shows the old one as it was, and none after it is empty`,
    run: moving(width, async (page: Page, urls: Urls) => {
      // The browser draws its own mark of how far a page is scrolled, and takes it away when it likes.
      await page.send("Emulation.setScrollbarsHidden", { hidden: true });
      for (const way of WAYS) {
        if (way.phone && width >= 1000) continue;
        const { from, press: pressed, back, down = 0 } = way;
        const name = `${from}${down > 0 ? " half-way down" : ""}, ${back ? "back from " : ""}${pressed}`;
        const selector = pressed.replace("nav", width < 1000 ? ".tabs" : ".side");
        const find = JSON.stringify(selector);
        await open(page, urls.normal + from);
        const go = async (run: string) => {
          const here = await page.evaluate<string>(HERE);
          await page.evaluate(`${run}, true`);
          await page.waitFor(`${HERE} !== ${JSON.stringify(here)}`, name);
        };
        // As by a finger or a mouse: no focus ring, and the bar grows again.
        await page.evaluate("dispatchEvent(new PointerEvent('pointerdown')), true");
        if (back) {
          await go(`document.querySelector(${find}).click()`);
          await finish(page);
          await page.evaluate("motion.held = true");
        }
        if (down > 0) {
          await page.evaluate(`scrollTo(0, ${down}), true`);
          await page.waitFor(
            "document.documentElement.hasAttribute('data-scrolled') && document.getAnimations().length === 0",
            "the bars at rest",
          );
        }
        await page.evaluate("document.activeElement?.blur(), true");
        const shots = [await picture(page)];
        await go(back ? "history.back()" : `document.querySelector(${find}).click()`);
        await page.evaluate("document.activeElement?.blur(), true");
        for (const ms of [0, 60, 80, 100]) {
          await at(page, ms);
          shots.push(await picture(page));
        }
        await finish(page);
        await page.evaluate("motion.held = true");
        shots.push(await picture(page));
        const [changed = 1, ...inks] = await page.evaluate<number[]>(
          `(${READ})(${JSON.stringify(shots)})`,
        );
        if (changed > CHANGED)
          return `${name}: ${(100 * changed).toFixed(1)} % of it changes at once`;
        const least = Math.min(...inks);
        if (least < DRAWN_LEAST)
          return `${name}: only ${least.toFixed(2)} of what is drawn is there half-way`;
      }
      return null;
    }),
  })),
  {
    what: "R560: 390 touch: with fewer sites in an earlier range the rows get higher, and go on from where their names stood",
    run: moving(390, async (page, urls) => {
      const names = () =>
        page.evaluate<Record<string, number>>(
          `Object.fromEntries([...document.querySelectorAll("#main .sites li .nm")].map((name) => [name.textContent, name.getBoundingClientRect().top]))`,
        );
      await open(page, `${urls.normal}/`);
      const before = await names();
      await press(page, ".days a", /back=1/);
      await at(page, 0);
      const first = await names();
      await finish(page);
      const end = await names();
      if (Object.keys(end).length >= Object.keys(before).length) return "no site is gone";
      // The rows that keep their order: the others are gone from one place and come in another.
      const off = Object.keys(end)
        .slice(0, 3)
        .find((name) => Math.abs((first[name] ?? 0) - (before[name] ?? 0)) > 1);
      return off === undefined ? null : `${off} goes from ${before[off]} to ${first[off]} at once`;
    }),
  },
  {
    what: "R561: 390 touch: the graph that goes stays behind the sheet that comes over it",
    run: moving(390, async (page, urls) => {
      await open(page, `${urls.normal}/pages`);
      await press(page, ".tabs a[href^='/settings']", "/settings");
      for (const ms of [0, 40, 80]) {
        await at(page, ms);
        const off = await page.evaluate<string | null>(`(() => {
          const layer = document.querySelector(".leaving:has(.cols)");
          if (!layer) return "no graph goes";
          const cut = innerHeight - Number(/([\\d.]+)px\\)/.exec(getComputedStyle(layer).clipPath)?.[1] ?? 0);
          const { top } = document.querySelector("#main .sheet").getBoundingClientRect();
          return Math.abs(cut - top) > 1 ? "it is drawn down to " + cut + ", the sheet begins at " + top : null; })()`);
        if (off !== null) return `after ${ms} ms ${off}`;
      }
      return null;
    }),
  },
  {
    what: "R560: 1280 mouse: the graph turns into that of the site pointed at in 280 ms, its words with it",
    run: moving(1280, async (page, urls) => {
      await open(page, `${urls.normal}/`);
      await page.evaluate(`document.addEventListener("transitionrun", ({ target, propertyName }) => {
        if (!target.matches(".total .bar")) return;
        const { effect } = target.getAnimations().find((one) => one.transitionProperty === propertyName);
        const { delay, duration, easing } = effect.getTiming();
        window.ran = propertyName + " " + delay + "+" + duration + " " + easing;
      }), true`);
      const box = await page.box("a.site");
      await page.hover(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitFor(
        "window.ran && document.querySelector('.leaving')",
        "the graph of the site",
      );
      const ran = await page.evaluate<string>("window.ran");
      if (ran !== "height 0+280 cubic-bezier(0.25, 0.8, 0.25, 1)")
        return `a column goes as "${ran}"`;
      return moves(page, [
        [".total-line, .total .scale", FADE],
        [".leaving", `${OUT}: opacity 1 > opacity 0`],
      ]);
    }),
  },
  ...WIDTHS.map(([width, , where]) => ({
    what: `R560: ${where}: "Show more" fades its rows in, and what holds them grows along`,
    run: moving(width, async (page: Page, urls: Urls) => {
      await open(page, `${urls.many}/`);
      const box = await page.box(".more-sites summary");
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await (width < 1000 ? page.tap(x, y) : page.click(x, y));
      await page.waitFor("motion.all().length > 0", "the rest of the sites");
      await at(page, 0);
      return moves(page, [
        ["#main .sites li", from(0, 8)],
        ["#main .sites, .side > *"],
        width < 1000 ? ["#main .sheet"] : ["#main .panel", `${PLACE}: height `],
      ]);
    }),
  })),
  ...WIDTHS.map(([width, , where]) => ({
    what: `R562: ${where}: the first drawing of a screen does not move`,
    run: moving(width, async (page: Page, urls: Urls) => {
      for (const path of ["/", SITE, "/sources", "/pages", `${SITE}/settings`]) {
        await open(page, urls.normal + path);
        await at(page, 0);
        if ((await made(page)) > 0) return `${path} moves`;
      }
      return null;
    }),
  })),
  {
    what: "R562: 390 touch: a hidden page moves nothing, and what moved when it was hidden has ended",
    run: moving(390, async (page, urls) => {
      await open(page, urls.normal + SITE);
      await press(page, ".lengths a[href*='7d']", `${SITE}?r=7d`);
      await page.evaluate(`(() => {
        Object.defineProperty(document, "hidden", { get: () => true });
        Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange")); })()`);
      const off = await ended(page);
      if (off !== null) return off;
      const before = await made(page);
      await press(page, ".lengths a[href*='12m']", `${SITE}?r=12m`);
      return (await made(page)) === before ? ended(page) : "a hidden page moves";
    }),
  },
  {
    what: "R562: crossing 1,000 px ends what moves, and moves nothing",
    run: moving(390, async (page, urls) => {
      await open(page, urls.normal + SITE);
      for (const [width, length] of [
        [1280, "7d"],
        [390, "12m"],
      ] as const) {
        await press(page, `.lengths a[href*='${length}']`, `${SITE}?r=${length}`);
        const before = await made(page);
        await size(page, width);
        await page.waitFor(`innerWidth === ${width}`, `${width} px`);
        await at(page, 0);
        const off = await ended(page);
        if (off !== null) return `at ${width} px ${off}`;
        if ((await made(page)) !== before) return `something moves at ${width} px`;
      }
      return null;
    }),
  },
  ...WIDTHS.map(([width, name, where]) => ({
    what: `R563: ${where}: with reduced motion nothing moves, and nothing of the old is seen`,
    run: moving(width, async (page: Page, urls: Urls) => {
      await reduce(page, "reduce");
      for (const [what, step] of stepsAt(name)) {
        await begin(page, urls.normal, step);
        await make(page, step);
        const off = await ended(page);
        if (off !== null || (await made(page)) > 0) return `${what}: ${off ?? "it moves"}`;
      }
      return null;
    }),
  })),
  ...WIDTHS.map(([width, name, where]) => ({
    what: `R565: ${where}: a movement that throws leaves the new screen, whole`,
    run: moving(width, async (page: Page, urls: Urls) => {
      for (const [what, step] of stepsAt(name)) {
        await begin(page, urls.normal, step);
        await page.evaluate(
          `Element.prototype.animate = () => { window.thrown = true; throw new Error("no movement"); }, true`,
        );
        await make(page, step);
        const off = (await ended(page)) ?? ((await page.evaluate<string>(LEFT)) || null);
        if (off !== null) return `${what}: ${off}`;
        if (!(await page.evaluate("window.thrown === true"))) return `${what}: nothing was thrown`;
      }
      return null;
    }),
  })),
  {
    what: "R560, R566: 390 touch: a refresh counts from what was there and leaves the rest alone, an open total too",
    run: moving(390, async (page, urls) => {
      await open(page, `${urls.normal}/`);
      await page.tapOn(".total summary");
      await page.waitFor("document.querySelector('.total details').open", "the open total");
      await finish(page);
      await page.waitFor("document.getAnimations().length === 0", "the total at rest");
      const [was] = await page.evaluate<string[]>(FIRST);
      await lookAgain(page, `(text) => text.replaceAll(">${was}<", ">${was}9<")`);
      await page.waitFor(`(${FIRST})[0] === "${was}9"`, "the newer figure");
      const [, drawn] = await page.evaluate<string[]>(FIRST);
      if (drawn !== was) return `it counts from ${drawn}, not from ${was}`;
      if (!(await page.evaluate("document.querySelector('.total details').open")))
        return "the total is shut";
      return moves(page, [
        ["#main .sites, #main .sites li, #main .total, #main .bar:not(.sites *), .tabs *"],
      ]);
    }),
  },
  {
    what: "R566: 1280 mouse: a refresh keeps the day held, the open sheet and the words half typed in it",
    run: moving(1280, async (page, urls) => {
      await open(page, urls.normal + SITE);
      const { x, y } = await columnPoint(page, -4);
      await page.click(x, y);
      await page.waitFor(
        "document.querySelector('[data-graph]').dataset.held !== undefined",
        "the day",
      );
      await finish(page);
      const button = await page.box("[data-part=notes] .quiet-btn");
      await page.click(button.x + button.width / 2, button.y + button.height / 2);
      await page.waitFor(
        "document.querySelector('#dialog-note').matches(':popover-open, [open]')",
        "the sheet",
      );
      await page.evaluate("document.querySelector('#mark-text').focus(), true");
      await page.type("Half a no");
      await finish(page);
      const held = `[document.querySelector("[data-graph]").dataset.held, document.querySelector("#mark-text").value,
        document.querySelector("#dialog-note").matches(":popover-open, [open]"), document.activeElement.id].join("|")`;
      const before = await page.evaluate<string>(held);
      await lookAgain(page, `(text) => text.replaceAll("Countries", "Lands")`);
      await page.waitFor(
        "document.querySelector('#main').textContent.includes('Lands')",
        "the newer figures",
      );
      const now = await page.evaluate<string>(held);
      if (!before.includes("|Half a no|true|mark-text")) return `it was ${before}`;
      return now === before ? null : `${before} became ${now}`;
    }),
  },
  ...([390, 1280] as const).map((width) => ({
    what: `R507, R560: ${width}: a note that is saved comes into the list and on the graph once its sheet has closed`,
    run: moving(width, async (page, urls) => {
      await open(page, `${urls.normal}${SITE}`);
      const button = await page.box("[data-part=notes] .quiet-btn");
      await page.click(button.x + button.width / 2, button.y + button.height / 2);
      await page.waitFor("document.querySelector('#dialog-note').matches('[open]')", "the sheet");
      await finish(page);
      // The answer comes while the sheet still closes, as it does for a reader.
      await page.evaluate("motion.held = false, true");
      const day = width === 390 ? "2026-12-15" : "2026-12-16";
      await page.evaluate(`(() => { const form = document.querySelector("#mark-form");
        form.elements.day.value = "${day}"; form.elements.text.value = "Saved at ${width}"; form.requestSubmit(); return true; })()`);
      const has = (where: string) =>
        `document.querySelector("${where}").textContent.includes("Saved at ${width}")`;
      await page.waitFor(
        `${has("[data-part=notes]")} && ${has(".panel")}`,
        "the note in the list and on the graph",
      );
      return null;
    }),
  })),
  {
    what: "R505, R561: 390 touch: Back comes from the left, to the place that was left",
    run: moving(390, async (page, urls) => {
      await open(page, `${urls.normal}/pages`);
      const box = await page.box("[data-part=pages] li:nth-child(8) a");
      const left = await page.evaluate<number>("scrollY");
      if (left < 100) return "the row is in sight at once, so nothing is proved";
      await page.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitFor("document.body.dataset.screen === 'page'", "the page");
      await finish(page);
      await page.evaluate("setTimeout(() => history.back()), true");
      await page.waitFor(`${HERE} === "/pages"`, "the pages again");
      await at(page, 0);
      const now = await page.evaluate<number>("scrollY");
      if (Math.abs(now - left) > 1) return `it stands at ${now}, not at ${left}`;
      // Nothing keeps its place on this way, so the new meets the old.
      const off = await moves(page, [
        ["#main .sheet > .sec", `${MEET}: opacity 0, translate -22px > as it is`],
      ]);
      await finish(page);
      return (
        off ?? ((await page.evaluate<number>("scrollY")) === now ? null : "the page moved after it")
      );
    }),
  },
);

// ----- what follows a finger

/** Where the top of the open sheet is drawn, or of what is left of one, and how dark it is behind it. */
interface Sheet {
  readonly top: number;
  readonly height: number;
  readonly dim: number;
  readonly open: boolean;
}
const sheet = (page: Page) =>
  page.evaluate<Sheet>(`(() => {
    const open = document.querySelector("dialog:modal");
    const drawn = open ?? document.querySelector(".closing .dialog");
    const { top, height } = drawn?.getBoundingClientRect() ?? { top: innerHeight, height: 0 };
    const behind = open ? getComputedStyle(open, "::backdrop") : drawn ? getComputedStyle(document.querySelector(".dimming")) : null;
    return { top, height, dim: Number(behind?.opacity ?? 0), open: open !== null }; })()`);
/** Waits until the sheet is drawn there; null once it is. */
async function sheetAt(page: Page, top: number): Promise<string | null> {
  const end = Date.now() + page.stepMs;
  let seen = await sheet(page);
  while (Math.abs(seen.top - top) > 1 && Date.now() < end) {
    await Bun.sleep(20);
    seen = await sheet(page);
  }
  return Math.abs(seen.top - top) > 1 ? `the sheet is at ${seen.top} px, not at ${top}` : null;
}
/** Opens the sheet of the sites, which is at rest then. */
async function openSites(page: Page, url: string): Promise<Sheet> {
  await open(page, `${url}/sources`);
  await page.evaluate("document.querySelector('.choose').click(), true");
  await page.waitFor(isOpen("sites"), "the sheet");
  await finish(page);
  return sheet(page);
}
/** Where a finger takes a sheet: its grip, over its name, and the name itself. */
const GRIPS = { "its grip": 14, "its name": 50 };
const FAST = { ms: 40, steps: 4 };
/** Where the line of the total is, how far it goes, and how much of its graph shows. */
interface Total {
  readonly top: number;
  readonly way: number;
  readonly shows: number;
  readonly open: boolean;
}
const total = (page: Page) =>
  page.evaluate<Total>(`(() => {
    const graph = document.querySelector(".total .graph");
    return { top: document.querySelector(".total summary").getBoundingClientRect().top,
      way: graph.getBoundingClientRect().height, shows: Number(getComputedStyle(graph).opacity),
      open: ${TOTAL_OPEN} }; })()`);
/** The first thing that jumped, or null. */
const went = (before: Total, now: Total) =>
  Math.abs(before.top - now.top) > 1 || Math.abs(before.shows - now.shows) > 0.02
    ? `it jumps from ${JSON.stringify(before)} to ${JSON.stringify(now)}`
    : null;
/** What a press on a control that is there does, without a finger. */
const click = (page: Page, selector: string) =>
  page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
/** Notes every transition that starts: what of which element, its wait, its time, its easing. */
const RUNS = `(() => { window.runs = [];
  document.addEventListener("transitionrun", ({ target, propertyName, pseudoElement }) => {
    const one = document.getAnimations().find(({ effect, transitionProperty }) => transitionProperty === propertyName &&
      effect.target === target && (effect.pseudoElement ?? "") === pseudoElement);
    const { delay, duration, easing } = one?.effect.getTiming() ?? {};
    runs.push((target.id && "#" + target.id || "." + (target.className.baseVal ?? target.className)) + pseudoElement + " " + propertyName + " " + delay + "+" + duration + " " + easing);
  }, true); })()`;
/** Null once each of these transitions has started. */
async function ran(page: Page, wants: readonly string[]): Promise<string | null> {
  for (const want of wants)
    try {
      await page.waitFor(`runs.includes(${JSON.stringify(want)})`, want);
    } catch {
      return `no "${want}" in ${await page.evaluate<string>("[...new Set(runs)].join(', ')")}`;
    }
  return null;
}
const EASE = "cubic-bezier(0.25, 0.8, 0.25, 1)";
const SPRING = "cubic-bezier(0.22, 1.2, 0.36, 1)";

CHECKS.push(
  {
    what: "R560: 390 touch: a sheet follows the finger from its grip and its name, the page behind it gets lighter, and let go early it goes back from there in 260 ms",
    run: moving(390, async (page, urls) => {
      const rest = await openSites(page, urls.normal);
      for (const [grip, y] of Object.entries(GRIPS)) {
        const hand = await finger(page, 150, rest.top + y);
        const off = await hand.by(0, 90, {}, (went) => sheetAt(page, rest.top + went));
        if (off !== null) return `from ${grip}: ${off}`;
        const pulled = await sheet(page);
        const dim = 1 - 0.7 * (90 / rest.height);
        if (Math.abs(pulled.dim - dim) > 0.01)
          return `pulled, the dimming is ${pulled.dim}, not ${dim}`;
        await hand.up();
        await page.waitFor("motion.all().length > 0", "the way back");
        await at(page, 0);
        const back = "0+260 cubic-bezier(0.32, 0.72, 0, 1)";
        const moved =
          (await moves(page, [
            [PAGE],
            [
              ".dialog",
              `${back}: transform matrix(1, 0, 0, 1, 0, 90)`,
              `${back}::backdrop: opacity `,
            ],
          ])) ?? (await sheetAt(page, pulled.top));
        if (moved !== null) return `from ${grip}: ${moved}`;
        await finish(page);
        const now = await sheet(page);
        if (!now.open || now.top !== rest.top || now.dim !== 1)
          return `from ${grip}: it ends at ${JSON.stringify(now)}`;
        const left = await page.evaluate<string>(
          "document.querySelector('#dialog-sites').getAttribute('style') || ''",
        );
        if (left !== "") return `it leaves ${left}`;
      }
      return null;
    }),
  },
  {
    what: "R560, R506: 390 touch: pulled far or thrown down a sheet closes from where the finger left it; the focus and the history are as after Close",
    run: moving(390, async (page, urls) => {
      const rest = await openSites(page, urls.normal);
      const far = Math.ceil(Math.min(140, rest.height * 0.3)) + 8;
      const length = await page.evaluate<number>("history.length");
      for (const [what, by, how, rested] of [
        ["pulled far", far, {}, 120],
        ["thrown", 40, FAST, 8],
      ] as const) {
        const { top } = await openSites(page, urls.normal);
        const hand = await finger(page, 150, top + GRIPS["its name"]);
        await hand.by(0, by, how);
        await hand.up(rested);
        await page.waitFor(isShut("sites"), `${what}: the closed sheet`);
        await at(page, 0);
        const off =
          (await moves(page, [
            [PAGE],
            [".dialog", `${SHEET_GOES}matrix(1, 0, 0, 1, 0, ${by}) > transform translateY(100%)`],
            [".dimming", "0+200 cubic-bezier(0.2, 0, 0, 1): opacity 0."],
          ])) ??
          (await sheetAt(page, top + by)) ??
          (await page.evaluate<string | null>(
            `document.activeElement.matches(".choose") ? null : "the focus is lost"`,
          ));
        if (off !== null) return `${what}: ${off}`;
        await finish(page);
      }
      // Two sheets were opened on two loads of one address, and each took its entry back.
      return (await page.evaluate<number>("history.length")) <= length + 2
        ? null
        : "entries are left";
    }),
  },
  {
    what: "R560: 390 touch: a finger up, a slow and short pull, one on the list and one on a sheet that is scrolled do not take it away",
    run: moving(390, async (page, urls) => {
      const rest = await openSites(page, urls.many);
      const list = "document.querySelector('#dialog-sites .dialog-body').scrollTop";
      const up = await finger(page, 150, rest.top + GRIPS["its name"]);
      await up.by(0, -60);
      const high = await sheetAt(page, rest.top);
      await up.up();
      if (high !== null) return `pulled up, ${high}`;
      const drag = await finger(page, 150, 700);
      await drag.by(0, -200, { steps: 8 });
      await page.waitFor(`${list} > 50`, "the list to scroll");
      await drag.up();
      if ((await sheet(page)).top !== rest.top) return "the list takes the sheet along";
      const hand = await finger(page, 150, rest.top + GRIPS["its name"]);
      await hand.by(0, 200);
      await page.evaluate("motion.at(0)");
      const now = await sheet(page);
      await hand.up();
      if (now.top !== rest.top || !now.open) return "scrolled, it follows";
      await page.evaluate(
        "document.querySelector('#dialog-sites .dialog-body').scrollTop = 0, true",
      );
      const again = await finger(page, 150, rest.top + GRIPS["its name"]);
      const off = await again.by(0, 60, {}, (went) => sheetAt(page, rest.top + went));
      await again.up();
      return off;
    }),
  },
  {
    what: "R564: 390 touch: a sheet on its way is taken, closed and opened again from where it is drawn",
    run: moving(390, async (page, urls) => {
      const rest = await openSites(page, urls.normal);
      await click(page, "#dialog-sites [data-close]");
      await page.waitFor(isShut("sites"), "the closed sheet");
      await at(page, 120);
      const going = await sheet(page);
      if (going.top < rest.top + 20) return `it is still at ${going.top}`;
      await click(page, ".choose");
      await at(page, 0);
      const coming = await sheet(page);
      if (
        !coming.open ||
        Math.abs(coming.top - going.top) > 1 ||
        Math.abs(coming.dim - going.dim) > 0.02
      )
        return `opened again it jumps from ${JSON.stringify(going)} to ${JSON.stringify(coming)}`;
      if (await page.evaluate("document.querySelector('.leaving') !== null"))
        return "there are two of it";
      // A finger on its name stops it there, and takes it from there.
      await at(page, 60);
      const { top, dim } = await sheet(page);
      const hand = await finger(page, 150, top + GRIPS["its name"]);
      await page.waitFor("motion.all().length === 0", "the sheet to stand still");
      const taken = await sheetAt(page, top);
      if (taken !== null) return `taken, ${taken}`;
      if (Math.abs((await sheet(page)).dim - dim) > 0.02) return "taken, the dimming jumps";
      const off = await hand.by(0, 20, { steps: 2 }, (went) => sheetAt(page, top + went));
      if (off !== null) return `pulled on, ${off}`;
      await hand.up();
      await page.waitFor("motion.all().length > 0", "the way back");
      await at(page, 100);
      const back = await sheet(page);
      await click(page, "#dialog-sites [data-close]");
      await at(page, 0);
      const closing = await sheet(page);
      if (closing.open || Math.abs(closing.top - back.top) > 1)
        return `closed at ${back.top} it goes from ${closing.top}`;
      await finish(page);
      return null;
    }),
  },
  {
    what: "R522, R564: 390 touch: the total goes on from where the finger left it; a tap and a finger on its way turn it round from where it is drawn",
    run: moving(390, async (page, urls) => {
      await open(page, `${urls.normal}/`);
      const closed = await total(page);
      const hand = await finger(page, 180, closed.top + 36);
      await hand.by(0, -120);
      await page.waitFor(
        `Math.abs(document.querySelector(".total summary").getBoundingClientRect().top - ${closed.top - 120}) < 1`,
        "the line under the finger",
      );
      const left = await total(page);
      await hand.up();
      await page.waitFor(`${TOTAL_OPEN} && motion.all().length > 0`, "the way up");
      await at(page, 0);
      const { top, way } = await total(page);
      const jumped =
        went(left, { ...left, top, shows: (await total(page)).shows }) ??
        (await moves(page, [
          [PAGE],
          [".total", `${TOTAL}0px ${Math.floor(way - 120)}`],
          [".total .graph", "0+300 ease: opacity 0."],
        ]));
      if (jumped !== null) return `let go: ${jumped}`;
      await at(page, 100);
      const half = await total(page);
      // The tap: the finger stops it, and the click sends it back.
      const [x, y] = [180, half.top + 36];
      const tap = await finger(page, x, y);
      await page.waitFor("motion.all().length === 0", "the total to stand still");
      const held = went(half, await total(page));
      if (held !== null) return `under a finger: ${held}`;
      await tap.up(8);
      await page.waitFor(`!${TOTAL_OPEN}`, "the tap");
      await at(page, 0);
      const turned = went(half, await total(page));
      if (turned !== null) return `tapped: ${turned}`;
      await at(page, 100);
      const down = await total(page);
      const again = await finger(page, 180, down.top + 36);
      await again.by(0, -40, { ms: 40, steps: 4 });
      await again.up(8);
      await page.waitFor(`${TOTAL_OPEN} && motion.all().length > 0`, "the throw up");
      await at(page, 0);
      const thrown = await total(page);
      if (Math.abs(thrown.top - (down.top - 40)) > 1)
        return `thrown from ${down.top - 40}, it starts at ${thrown.top}`;
      await finish(page);
      const end = await total(page);
      const rest = await page.evaluate<string>(LEFT);
      return end.open &&
        Math.abs(end.top - (closed.top - way)) < 1 &&
        end.shows === 1 &&
        rest === ""
        ? null
        : `it ends at ${JSON.stringify(end)} with ${rest}`;
    }),
  },
  {
    what: "R563: 390 touch: with reduced motion a sheet follows the finger, and once let go it is at its end",
    run: moving(390, async (page, urls) => {
      await reduce(page, "reduce");
      const rest = await openSites(page, urls.normal);
      const hand = await finger(page, 150, rest.top + GRIPS["its name"]);
      const off = await hand.by(0, 80, {}, (went) => sheetAt(page, rest.top + went));
      await hand.up();
      const back = off ?? (await sheetAt(page, rest.top));
      if (back !== null) return back;
      const again = await finger(page, 150, rest.top + GRIPS["its name"]);
      await again.by(0, 200);
      await again.up();
      await page.waitFor(isShut("sites"), "the closed sheet");
      return (await made(page)) > 0 ? "it moves" : ended(page);
    }),
  },
  {
    what: "R565: 390 touch: where a movement throws, a sheet that is let go is back or closed, and the total at its end",
    run: moving(390, async (page, urls) => {
      const rest = await openSites(page, urls.normal);
      await page.evaluate(
        `Element.prototype.animate = () => { window.thrown = (window.thrown ?? 0) + 1; throw new Error("no movement"); }, true`,
      );
      for (const by of [60, 200]) {
        const hand = await finger(page, 150, rest.top + GRIPS["its name"]);
        await hand.by(0, by);
        await hand.up();
        if (by === 60) {
          const back = await sheetAt(page, rest.top);
          if (back !== null) return back;
        } else await page.waitFor(isShut("sites"), "the closed sheet");
      }
      await click(page, ".tabs a:first-child");
      await page.waitFor(`${HERE} === "/"`, "Overview");
      const closed = await total(page);
      const hand = await finger(page, 180, closed.top + 36);
      await hand.by(0, -200);
      await hand.up();
      await page.waitFor(TOTAL_OPEN, "the open total");
      if ((await page.evaluate<number>("window.thrown ?? 0")) < 3) return "nothing was thrown";
      return (await ended(page)) ?? ((await page.evaluate<string>(LEFT)) || null);
    }),
  },
  {
    what: "R562: a hidden page and crossing 1,000 px end what a sheet and the total still do",
    run: moving(390, async (page, urls) => {
      const hide = (hidden: boolean) =>
        page.evaluate(`(() => {
          Object.defineProperty(document, "hidden", { get: () => ${hidden}, configurable: true });
          document.dispatchEvent(new Event("visibilitychange")); })()`);
      const starts: Record<string, () => Promise<unknown>> = {
        "a sheet that opens": () => click(page, ORDER),
        "a sheet that closes": async () => {
          await click(page, ORDER);
          await finish(page);
          await click(page, "#dialog-order [data-close]");
        },
        "the total": () => click(page, ".total summary"),
      };
      for (const [what, start] of Object.entries(starts))
        for (const how of ["hidden", "at 1280 px"]) {
          await size(page, 390);
          await open(page, `${urls.normal}/`);
          await start();
          if ((await ended(page)) === null) return `${what} does not move`;
          if (how === "hidden") await hide(true);
          else {
            await size(page, 1280);
            await page.waitFor("innerWidth === 1280", "1280 px");
            await at(page, 0);
          }
          const off = (await ended(page)) ?? ((await page.evaluate<string>(LEFT)) || null);
          if (off !== null) return `${what}, ${how}: ${off}`;
        }
      return null;
    }),
  },
  ...WIDTHS.map(([width, , where]) => ({
    what: `R560, R543: ${where}: a message rises 24 px in 350 ms; over a sheet it keeps its place while the sheet moves`,
    run: moving(width, async (page: Page, urls: Urls) => {
      const RISES = `0+350 ${SPRING}: opacity 0, translate -50% 24px > as it is`;
      await open(page, `${urls.normal}${SITE}/settings`);
      await page.evaluate(
        "navigator.clipboard.writeText = async () => {}, document.querySelector('[data-copy]').click(), true",
      );
      await page.waitFor("document.querySelector('.message') !== null", "the message");
      const off = await moves(page, [[".message", RISES], [PAGE]]);
      if (off !== null || width >= 1000) return off;
      await finish(page);
      await open(page, `${urls.normal}/`);
      await click(page, ".choose");
      await page.waitFor(isOpen("sites"), "the sheet");
      await click(page, "#dialog-sites a[href='/add']");
      await page.waitFor(isOpen("add"), "the sheet of a new site");
      await finish(page);
      await page.evaluate(
        `document.querySelector("#dialog-add [name=host]").value = "motion.example.com", document.querySelector("#dialog-add form").requestSubmit(), true`,
      );
      await page.waitFor("document.querySelector('#dialog-add [data-copy]') !== null", "the code");
      await click(page, "#dialog-add [data-copy]");
      await page.waitFor(
        "document.querySelector('dialog .message') !== null",
        "the message over the sheet",
      );
      await finish(page);
      const place = "document.querySelector('.message').getBoundingClientRect().top";
      const [stood, { top }] = [await page.evaluate<number>(place), await sheet(page)];
      const hand = await finger(page, 100, top + GRIPS["its grip"]);
      const pulled = await hand.by(0, 80, {}, (went) => sheetAt(page, top + went));
      const now = await page.evaluate<number>(place);
      await hand.by(0, 120);
      await hand.up();
      if (pulled !== null) return pulled;
      if (now !== stood) return `it goes from ${stood} to ${now} with the sheet`;
      await page.waitFor(`!${isOpen("add")}`, "the closed sheet");
      if (await page.evaluate("document.querySelector('.closing .message') !== null"))
        return "it leaves with the sheet";
      return moves(page, [["body > .message", RISES]]);
    }),
  })),
  {
    what: "R550, R551: 390 touch: the bar and the small top bar take the times of the frames, and a page loaded again half-way down moves nothing",
    run: moving(390, async (page, urls) => {
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: RUNS,
      });
      try {
        await open(page, `${urls.normal}/pages`);
        await page.waitFor("document.readyState === 'complete'", "the page");
        await page.press("Shift", 16);
        await page.evaluate("scrollTo(0, 400), true");
        const off = await ran(page, [
          `.top-bar transform 0+320 ${EASE}`,
          `.tabs scale 0+300 ${EASE}`,
          `.i translate 0+300 ${EASE}`,
          `.i scale 0+300 ${EASE}`,
          ". opacity 0+200 ease",
        ]);
        if (off !== null) return off;
        // Without a clock to stand behind it has no height here: only what it would do is read.
        const strip = await page.evaluate<string>(
          "getComputedStyle(document.querySelector('#main'), '::before').transition",
        );
        if (strip !== "opacity 0.2s") return `the strip at the top moves as "${strip}"`;
        await page.evaluate("window.old = true, setTimeout(() => location.reload()), true");
        await page.waitFor(
          "!window.old && document.readyState === 'complete' && scrollY > 300",
          "the page again",
        );
        await page.waitFor(
          "document.documentElement.hasAttribute('data-past')",
          "the small top bar",
        );
        await page.evaluate("motion.at(0)");
        // One that was ended as it started is told of, but is not there any more.
        const again = await page.evaluate<string>(
          "runs.filter((run) => !run.includes('undefined')).join(', ')",
        );
        return again === "" ? null : `loaded again, ${again} moves`;
      } finally {
        await page.dropScript(identifier);
      }
    }),
  },
  {
    what: "R560: 1280 mouse: a switch slides in 300 ms once it is pressed and not when it is first read, and the thumb of the theme in 380 ms",
    run: moving(1280, async (page, urls) => {
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: RUNS,
      });
      try {
        await open(page, `${urls.normal}/settings`);
        // The browser here grants no notifications, so what a press sets is set.
        const set = (on: boolean, used: boolean) =>
          page.evaluate(`(() => { const row = document.querySelector("#notifications");
            row.toggleAttribute("data-used", ${used});
            row.querySelector(".toggle").setAttribute("aria-checked", "${on}"); })()`);
        await set(true, false);
        await page.evaluate("motion.at(0)");
        const first = await page.evaluate<string>("runs.join(', ')");
        if (first !== "") return `first read, ${first} moves`;
        await set(false, true);
        const off = await ran(page, [
          `.toggle::after translate 0+300 ${SPRING}`,
          ".toggle::before background-color 0+200 ease",
        ]);
        if (off !== null) return off;
        await click(page, ".seg [value=dark]");
        const thumb = await ran(page, [`.seg::before translate ${PLACE}`]);
        await click(page, ".seg [value=auto]");
        return thumb;
      } finally {
        await page.dropScript(identifier);
      }
    }),
  },
);

export const motionScreen: Screen<Urls> = {
  name: "motion",
  start: async (root) => {
    const states = await startStates(root);
    return { context: states.urls, stop: states.stop };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(motionScreen);
