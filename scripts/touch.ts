// A fast check of the pages on a touch screen (R241): the seeded preview, served in-process, is
// driven in a headless Chromium that emulates a phone, with real touch events over the DevTools
// protocol. One line per behaviour; exits 1 when one is broken.
//
//   VIGIA_BROWSER=<path of the browser> bun run touch

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreview } from "../src/preview";
import {
  debuggingPort,
  dragPoints,
  followedFinger,
  type RuleInfo,
  resultLine,
  unguardedHoverRules,
} from "./touch-checks";

const browser = process.env.VIGIA_BROWSER;
if (browser === undefined || browser === "") {
  console.error("touch: VIGIA_BROWSER is not set");
  process.exit(2);
}

const STEP_MS = 5_000;
const SITE = "example.com";
const PHONE = { width: 393, height: 852 };

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The promise, or a failure with this message when it takes longer than `ms`. */
async function within<T>(work: Promise<T>, what: string, ms = STEP_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out: ${what}`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

type Box = { x: number; y: number; width: number; height: number };

/** One page of the browser, driven over its DevTools socket. */
class Page {
  private next = 0;
  private readonly waiting = new Map<number, (message: Record<string, unknown>) => void>();
  private readonly events = new Map<string, (() => void)[]>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as Record<string, unknown>;
      if (typeof message.id === "number") {
        const reply = this.waiting.get(message.id);
        if (typeof reply === "function") reply(message);
      } else if (typeof message.method === "string") {
        for (const listener of this.events.get(message.method) ?? []) listener();
      }
    });
  }

  static async open(url: string): Promise<Page> {
    const socket = new WebSocket(url);
    await within(
      new Promise<void>((done, fail) => {
        socket.addEventListener("open", () => done());
        socket.addEventListener("error", () => fail(new Error("the browser's socket failed")));
      }),
      "connecting to the browser",
    );
    return new Page(socket);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = ++this.next;
    const answer = new Promise<Record<string, unknown>>((done, fail) => {
      this.waiting.set(id, (message) => {
        this.waiting.delete(id);
        if (message.error !== undefined) fail(new Error(`${method} failed`));
        else done((message.result ?? {}) as Record<string, unknown>);
      });
    });
    this.socket.send(JSON.stringify({ id, method, params }));
    return within(answer, method).finally(() => this.waiting.delete(id));
  }

  /** The value of an expression run in the page; a promise is awaited. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result?: { value?: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (result.exceptionDetails !== undefined) {
      throw new Error(
        `the page threw: ${result.exceptionDetails.exception?.description?.split("\n")[0] ?? "?"}`,
      );
    }
    return result.result?.value as T;
  }

  /** Waits until an expression is truthy in the page, polling every 50 ms. */
  async waitFor(expression: string, what: string, ms = STEP_MS): Promise<void> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await this.evaluate<boolean>(`Boolean(${expression})`)) return;
      await pause(50);
    }
    throw new Error(`timed out: ${what}`);
  }

  async navigate(url: string): Promise<void> {
    const loaded = new Promise<void>((done) => {
      const listeners = this.events.get("Page.loadEventFired") ?? [];
      listeners.push(done);
      this.events.set("Page.loadEventFired", listeners);
    });
    await this.send("Page.navigate", { url });
    await within(loaded, `loading ${url}`);
    await this.waitFor(`document.readyState === "complete"`, "the page to settle");
  }

  /** A point of an element, scrolled into the middle of the view first. */
  async box(selector: string): Promise<Box> {
    const box = await this.evaluate<Box | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    if (box === null) throw new Error(`nothing matches ${selector}`);
    if (box.width === 0 || box.height === 0) throw new Error(`${selector} is not shown`);
    return box;
  }

  private touch(type: string, points: { x: number; y: number }[]): Promise<unknown> {
    return this.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  }

  async tap(x: number, y: number): Promise<void> {
    await this.touch("touchStart", [{ x, y }]);
    await this.touch("touchEnd", []);
  }

  async tapOn(selector: string): Promise<void> {
    const box = await this.box(selector);
    await this.tap(box.x + box.width / 2, box.y + box.height / 2);
  }

  /** A finger down at the first point, along the rest, up at the last; `each` runs after every move. */
  async drag(points: { x: number; y: number }[], each: () => Promise<void>): Promise<void> {
    const [first, ...rest] = points;
    if (first === undefined) return;
    await this.touch("touchStart", [first]);
    for (const point of rest) {
      await this.touch("touchMove", [point]);
      await each();
    }
    await this.touch("touchEnd", []);
  }

  close(): void {
    this.socket.close();
  }
}

/** The browser, started with a profile of its own; `stop` ends it and is handed to `started` as soon as the process exists. */
async function launch(
  profile: string,
  started: (stop: () => Promise<void>) => void,
): Promise<{ page: Page; stop: () => Promise<void> }> {
  const run = Bun.spawn(
    [
      browser as string,
      "--headless",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      "--force-prefers-reduced-motion",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdout: "ignore", stderr: "ignore" },
  );
  const stop = async () => {
    run.kill();
    const gone = await Promise.race([run.exited.then(() => true), pause(2_000).then(() => false)]);
    if (!gone) {
      run.kill("SIGKILL");
      await Promise.race([run.exited, pause(2_000)]);
    }
  };
  started(stop);
  try {
    let port: number | null = null;
    // A first start on a fresh CI runner can take over 10 s; the wait ends as soon as the port is written.
    const until = Date.now() + 30_000;
    while (port === null && Date.now() < until) {
      try {
        port = debuggingPort(readFileSync(join(profile, "DevToolsActivePort"), "utf8"));
      } catch {
        // Not written yet.
      }
      if (port === null) await pause(50);
    }
    if (port === null) throw new Error("the browser did not start within 30 s");
    const list = await within(
      fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json() as Promise<unknown[]>),
      "listing the browser's pages",
    );
    const target = (list as { type: string; webSocketDebuggerUrl?: string }[]).find(
      (t) => t.type === "page" && t.webSocketDebuggerUrl !== undefined,
    );
    if (target?.webSocketDebuggerUrl === undefined) throw new Error("the browser has no page");
    const page = await Page.open(target.webSocketDebuggerUrl);
    await page.send("Page.enable");
    await page.send("Emulation.setDeviceMetricsOverride", {
      ...PHONE,
      deviceScaleFactor: 3,
      mobile: true,
    });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    return {
      page,
      stop: async () => {
        page.close();
        await stop();
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

type Scenario = {
  id: string;
  what: string;
  /** Null when the behaviour holds, else what was seen. */
  run: (page: Page, base: string) => Promise<string | null>;
};

/** Every style rule of the page, with the media conditions around it. */
const RULES = `(() => {
  const found = [];
  const walk = (rules, media) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) walk(rule.cssRules, [...media, rule.conditionText ?? rule.media.mediaText]);
      else if (rule instanceof CSSStyleRule) {
        found.push({ selector: rule.selectorText, media });
        walk(rule.cssRules, media);
      } else if (rule.cssRules) walk(rule.cssRules, media);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules, []);
  return found;
})()`;

/** The readings an element shows while a finger crosses another, drawn from 10 % to 90 % of it. */
async function readingsOnDrag(page: Page, drawing: string, readout: string): Promise<string[]> {
  const box = await page.box(drawing);
  const read = () =>
    page.evaluate<string>(`document.querySelector(${JSON.stringify(readout)})?.textContent ?? ""`);
  const readings = [await read()];
  await page.drag(dragPoints(box, 0.1, 0.9, 10), async () => {
    readings.push(await read());
  });
  return readings;
}

const scenarios: Scenario[] = [
  {
    id: "R238",
    what: "no :hover rule applies on a touch screen, and a tapped row does not stay lit",
    async run(page, base) {
      await page.navigate(base);
      const hover = await page.evaluate<boolean>(`matchMedia("(hover: hover)").matches`);
      if (hover) return "the emulated phone reports (hover: hover)";
      const rules = await page.evaluate<RuleInfo[]>(RULES);
      const loose = unguardedHoverRules(rules);
      if (loose.length > 0) {
        return `${loose.length} :hover rules outside @media (hover: hover), first ${loose[0]}`;
      }
      await page.waitFor(`document.querySelector("a.site-row")`, "a site row");
      await page.tapOn("a.site-row");
      await page.waitFor(`location.pathname !== "/"`, "the tap to open the site");
      await page.evaluate(`history.back()`);
      await page.waitFor(`location.pathname === "/"`, "going back to the overview");
      await page.waitFor(`document.querySelector("a.site-row")`, "a site row after going back");
      const seen = await page.evaluate<{ row: string; hover: string }>(`(() => {
        const probe = document.createElement("div");
        probe.style.background = "var(--hover)";
        document.body.append(probe);
        const hover = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { row: getComputedStyle(document.querySelector("a.site-row")).backgroundColor, hover };
      })()`);
      return seen.row === seen.hover ? `the row is still ${seen.hover}, the hover colour` : null;
    },
  },
  {
    id: "R237",
    what: "the bars of a path follow a finger sliding across them",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}?tab=pages`);
      const href = await page.evaluate<string | null>(
        `document.querySelector("a.page-row")?.getAttribute("href") ?? null`,
      );
      if (href === null) return "the pages tab has no link to a page";
      await page.navigate(new URL(href, base).href);
      await page.waitFor(`document.querySelector("svg.day-bars")`, "the path's bars");
      const readings = await readingsOnDrag(page, "svg.day-bars", ".path-readout");
      const different = new Set(readings).size;
      return followedFinger(readings)
        ? null
        : `${different} different readings over ${readings.length}, first "${readings[0]}", last "${readings[readings.length - 1]}"`;
    },
  },
  {
    id: "R237",
    what: "the main chart follows a finger sliding across it (the reference)",
    async run(page, base) {
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(`document.querySelector(".plot > svg")`, "the main chart");
      const readings = await readingsOnDrag(page, ".plot > svg", ".chart-readout");
      return followedFinger(readings)
        ? null
        : `${new Set(readings).size} different readings over ${readings.length}, first "${readings[0]}", last "${readings[readings.length - 1]}"`;
    },
  },
  {
    id: "R239",
    what: "a tap on a link that survives the page swap leaves no focus ring and no focus on the link",
    async run(page, base) {
      // A link whose address is still a link on the page it lands on (the tabs carry the range and
      // its end), so a script that moves focus to "the same link" would find it.
      const link = 'nav[aria-label="Range"] a.step.earlier';
      await page.navigate(`${base}site/${SITE}`);
      await page.waitFor(
        `document.querySelector(${JSON.stringify(link)})`,
        "the earlier period link",
      );
      // A tap gives a link focus in some browsers (Safari, Firefox); this one does not, so it is given.
      await page.evaluate(`document.querySelector(${JSON.stringify(link)}).focus()`);
      await page.tapOn(link);
      await page.waitFor(`location.search.includes("end=")`, "the period to change");
      await page.waitFor(
        `document.documentElement.classList.contains("swapped")`,
        "the page to be swapped in place",
      );
      await pause(300);
      const seen = await page.evaluate<{ active: string; link: boolean; ring: string }>(`(() => {
        const el = document.activeElement;
        const shown = Boolean(el && el !== document.body && el.matches(":focus-visible"));
        return {
          active: el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") : "none",
          link: Boolean(el && el.closest("a[href]")),
          ring: shown ? getComputedStyle(el).outlineStyle : "none",
        };
      })()`);
      if (seen.link) return `focus is on a link (${seen.active}) after the tap`;
      if (seen.ring !== "none")
        return `${seen.active} shows a focus ring (outline ${seen.ring}) after the tap`;
      return null;
    },
  },
  {
    id: "R240",
    what: "the range menu closes on a tap outside it",
    async run(page, base) {
      await page.navigate(base);
      await page.waitFor(`document.querySelector("details.range-menu")`, "the range menu");
      await page.tapOn("details.range-menu > summary");
      await page.waitFor(`document.querySelector("details.range-menu").open`, "the menu to open");
      await page.tapOn("h1");
      await pause(150);
      const open = await page.evaluate<boolean>(
        `document.querySelector("details.range-menu").open`,
      );
      return open ? "the menu is still open after a tap on the heading" : null;
    },
  },
];

const started = performance.now();
const profile = mkdtempSync(join(tmpdir(), "vigia-touch-"));
let preview: Awaited<ReturnType<typeof startPreview>> | undefined;
let driver: Awaited<ReturnType<typeof launch>> | undefined;
// Set while the browser is still starting, so a signal then still ends it.
let stopBrowser: (() => Promise<void>) | undefined;
let failed = false;
let cleaning: Promise<void> | undefined;

/** Ends the browser and the server and removes the folder; once, however often it is asked for. */
function cleanUp(): Promise<void> {
  cleaning ??= (async () => {
    await stopBrowser?.();
    await preview?.stop();
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      console.error("touch: could not remove the temporary folder");
    }
  })();
  return cleaning;
}

const onSignal = () => void cleanUp().finally(() => process.exit(130));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
  process.once(signal, onSignal);
}
try {
  mkdirSync(join(profile, "browser"));
  mkdirSync(join(profile, "store"));
  preview = await startPreview({ port: 0, root: join(profile, "store") });
  driver = await launch(join(profile, "browser"), (stop) => {
    stopBrowser = stop;
  });
  for (const scenario of scenarios) {
    let seen: string | null;
    try {
      seen = await scenario.run(driver.page, preview.url);
    } catch (error) {
      seen = error instanceof Error ? error.message : "failed";
    }
    if (seen !== null) failed = true;
    console.log(resultLine(scenario.id, scenario.what, seen));
  }
} catch (error) {
  failed = true;
  console.error(`touch: ${error instanceof Error ? error.message : "failed"}`);
} finally {
  await cleanUp();
}
console.log(`touch: ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
