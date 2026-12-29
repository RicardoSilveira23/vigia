// Drives what moves between two screens and ranges in a headless Chromium: with touch at 390 px, and
// with a mouse at 1280 px, on the seeded preview and on one with many sites (R560 to R567). Every
// movement is held at its start, so that its times, its easing and its places are read from the
// browser and never from the clock, on a slow machine as on a fast one. One PASS or FAIL line per
// behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run motion

import type { Page } from "./browser";
import { columnPoint } from "./graph";
import { runScreen, type Screen, type Check as ScreenCheck } from "./screen";
import { startStates, type Urls } from "./states";

type Check = ScreenCheck<Urls>;

// The table of R560, as the browser says it: the wait, the time, the easing.
const OUT = "0+90 linear";
const IN = "70+220 cubic-bezier(0.2, 0, 0, 1)";
const PLACE = "0+380 cubic-bezier(0.32, 0.72, 0, 1)";
const BAR = "0+420 cubic-bezier(0.32, 0.72, 0, 1)";
const COUNT_MS = 320;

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
      await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      await reduce(page, "reduce");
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
  readonly phone: readonly Move[];
  readonly wide: readonly Move[];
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

/** What stands still while a range changes, or the order of a list. */
const SAME = ".tabs, .tabs *, .side > *, .choose, .title, .label, .range, .sheet, .sec, .sec-head";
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
      [`${PIECES}, #main [data-back], .choose .tt`, from(22)],
      ["#main .sheet", SHEET],
      [".choose > .letter", `${PLACE}: transform translate(`],
    ],
    wide: [
      [`${PIECES}, #main [data-back]`, from(22)],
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
};
function both(moves: readonly Move[]): Pick<Step, "phone" | "wide"> {
  return { phone: moves, wide: moves };
}

/** Everything a movement writes into the screen while it goes on. */
const LEFT = `[...document.querySelectorAll("body [style], body [data-count], body [data-sliding], body [data-passing], body [data-growing], body [data-flown], html[data-gliding]")]
  .map((el) => el.cloneNode(false).outerHTML).join()`;
/** The body once all has ended. */
const body = (page: Page) => page.evaluate<string>("document.body.outerHTML");
/** Opens a screen and waits until its script is done with it. */
async function open(page: Page, url: string): Promise<void> {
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
for (const [width, name, where] of WIDTHS)
  for (const [what, step] of Object.entries(STEPS))
    CHECKS.push({
      what: `R560, R561: ${where}: ${what}; it leaves nothing behind`,
      run: moving(width, async (page, urls) => {
        await reduce(page, "reduce");
        await open(page, urls.normal + step.from);
        await press(page, step.press, step.to);
        const want = await body(page);
        await reduce(page, "no-preference");
        await open(page, urls.normal + step.from);
        await press(page, step.press, step.to);
        await at(page, 0);
        const off = (await moves(page, step[name])) ?? (await page.evaluate<string | null>(MUTE));
        if (off !== null) return off;
        await finish(page);
        const left = await page.evaluate<string>(LEFT);
        if (left !== "") return `it leaves ${left}`;
        return (await body(page)) === want ? null : "the screen is not the one without movement";
      }),
    });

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
  ...WIDTHS.map(([width, , where]) => ({
    what: `R563: ${where}: with reduced motion nothing moves, and nothing of the old is seen`,
    run: moving(width, async (page: Page, urls: Urls) => {
      await reduce(page, "reduce");
      for (const [what, step] of Object.entries(STEPS)) {
        await open(page, urls.normal + step.from);
        await press(page, step.press, step.to);
        const off = await ended(page);
        if (off !== null || (await made(page)) > 0) return `${what}: ${off ?? "it moves"}`;
      }
      return null;
    }),
  })),
  ...WIDTHS.map(([width, , where]) => ({
    what: `R565: ${where}: a movement that throws leaves the new screen, whole`,
    run: moving(width, async (page: Page, urls: Urls) => {
      for (const [what, step] of Object.entries(STEPS)) {
        await open(page, urls.normal + step.from);
        await page.evaluate(
          `Element.prototype.animate = () => { window.thrown = true; throw new Error("no movement"); }, true`,
        );
        await press(page, step.press, step.to);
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
      const off = await moves(page, [["#main .sheet > .sec", from(-22)]]);
      await finish(page);
      return (
        off ?? ((await page.evaluate<number>("scrollY")) === now ? null : "the page moved after it")
      );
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
