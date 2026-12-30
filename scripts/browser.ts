// A headless Chromium driven over the DevTools protocol, shared by `bun run touch` and
// `bun run visual`: one page, its socket, and the start and stop of the browser.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const STEP_MS = 5_000;

/** The port in the first line of the browser's `DevToolsActivePort` file, or null while it is not there. */
export function debuggingPort(file: string): number | null {
  const first = file.split("\n")[0]?.trim() ?? "";
  if (!/^[0-9]+$/.test(first)) return null;
  const port = Number(first);
  return port >= 1 && port <= 65535 ? port : null;
}

export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The promise, or a failure with this message when it takes longer than `ms`. */
export async function within<T>(work: Promise<T>, what: string, ms = STEP_MS): Promise<T> {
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

/** A refused call: its name and the reason the browser gives, when it gives one. */
const refusal = (method: string, error: unknown): string => {
  const said = (error as { message?: unknown } | null)?.message;
  return `${method} failed${typeof said === "string" ? `: ${said}` : ""}`;
};

export type Box = { x: number; y: number; width: number; height: number };

/** One page of the browser, driven over its DevTools socket. */
export class Page {
  private next = 0;
  private readonly waiting = new Map<number, (message: Record<string, unknown>) => void>();
  private readonly events = new Map<string, ((params: Record<string, unknown>) => void)[]>();

  private constructor(
    private readonly socket: WebSocket,
    /** How long a step may take when it names no limit of its own. */
    public stepMs: number,
  ) {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as Record<string, unknown>;
      if (typeof message.id === "number") {
        const reply = this.waiting.get(message.id);
        if (typeof reply === "function") reply(message);
      } else if (typeof message.method === "string") {
        const params = (message.params ?? {}) as Record<string, unknown>;
        for (const listener of this.events.get(message.method) ?? []) listener(params);
      }
    });
  }

  /** `stepMs` is also how long connecting may take. */
  static async open(url: string, stepMs = STEP_MS): Promise<Page> {
    const socket = new WebSocket(url);
    await within(
      new Promise<void>((done, fail) => {
        socket.addEventListener("open", () => done());
        socket.addEventListener("error", () => fail(new Error("the browser's socket failed")));
      }),
      "connecting to the browser",
      stepMs,
    );
    return new Page(socket, stepMs);
  }

  /** `ms` is how long to wait for the answer; a long one suits a screenshot or a comparison. */
  send(
    method: string,
    params: Record<string, unknown> = {},
    ms = this.stepMs,
  ): Promise<Record<string, unknown>> {
    const id = ++this.next;
    const answer = new Promise<Record<string, unknown>>((done, fail) => {
      this.waiting.set(id, (message) => {
        this.waiting.delete(id);
        if (message.error !== undefined) fail(new Error(refusal(method, message.error)));
        else done((message.result ?? {}) as Record<string, unknown>);
      });
    });
    this.socket.send(JSON.stringify({ id, method, params }));
    return within(answer, method, ms).finally(() => this.waiting.delete(id));
  }

  /** The value of an expression run in the page; a promise is awaited. */
  async evaluate<T = unknown>(expression: string, ms = this.stepMs): Promise<T> {
    const result = (await this.send(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      ms,
    )) as { result?: { value?: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (result.exceptionDetails !== undefined) {
      throw new Error(
        `the page threw: ${result.exceptionDetails.exception?.description?.split("\n")[0] ?? "?"}`,
      );
    }
    return result.result?.value as T;
  }

  /**
   * Waits until an expression is truthy in the page, polling every 50 ms. While a navigation (a
   * submitted form, a followed link) replaces the document, an evaluation can fail with no page to
   * run in: that counts as not yet, and the last such failure is named if time runs out.
   */
  async waitFor(expression: string, what: string, ms = this.stepMs): Promise<void> {
    const until = Date.now() + ms;
    let failure = "";
    while (Date.now() < until) {
      try {
        if (await this.evaluate<boolean>(`Boolean(${expression})`)) return;
      } catch (error) {
        failure = error instanceof Error ? ` (${error.message})` : "";
      }
      await pause(50);
    }
    throw new Error(`timed out: ${what}${failure}`);
  }

  /** Calls `listener` with what the browser says of each event of this name. */
  on(method: string, listener: (params: Record<string, unknown>) => void): void {
    this.events.set(method, [...(this.events.get(method) ?? []), listener]);
  }

  /**
   * Takes away a script that ran before every load. While a page is replaced the browser can hand the
   * same call to the old page and the new one, and the second finds the script gone (#480): that is
   * what was asked for. Any other refusal fails.
   */
  async dropScript(identifier: unknown): Promise<void> {
    try {
      await this.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    } catch (error) {
      if (!(error instanceof Error && error.message.endsWith(": Script not found"))) throw error;
    }
  }

  /** Takes back what the page noted for its tab, so that the next one comes as in a new tab. */
  async forgetTab(): Promise<void> {
    // An empty page has nothing to note in.
    await this.evaluate("try { sessionStorage.clear(); } catch {} true");
  }

  async navigate(url: string): Promise<void> {
    const loaded = new Promise<void>((done) => {
      this.on("Page.loadEventFired", () => done());
    });
    await this.send("Page.navigate", { url });
    await within(loaded, `loading ${url}`, this.stepMs);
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

  /** A left mouse click at a point, as a mouse sends it. */
  async click(x: number, y: number): Promise<void> {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    const press = { x, y, button: "left", clickCount: 1 };
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", ...press });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...press });
  }

  /** The mouse pointer moved to a point, as a mouse does before a hover rule applies. */
  async hover(x: number, y: number): Promise<void> {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  }

  /** One key pressed and released; `text` is what the key types, as for Enter. */
  async press(key: string, code: number, text?: string): Promise<void> {
    const event = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    await this.send("Input.dispatchKeyEvent", {
      type: text === undefined ? "rawKeyDown" : "keyDown",
      ...event,
      ...(text === undefined ? {} : { text }),
    });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  /** Text typed into the focused field. */
  async type(text: string): Promise<void> {
    await this.send("Input.insertText", { text });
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

  /** The running service worker whose script is at `url`, driven as a page is; close it after use. */
  async worker(url: string): Promise<Page> {
    const list = (await (
      await fetch(`http://${new URL(this.socket.url).host}/json/list`)
    ).json()) as { type: string; url: string; webSocketDebuggerUrl?: string }[];
    const found = list.find((target) => target.type === "service_worker" && target.url === url);
    if (found?.webSocketDebuggerUrl === undefined) throw new Error("no such worker is running");
    return Page.open(found.webSocketDebuggerUrl, this.stepMs);
  }

  /** Another tab of the same browser, driven as this one is; `end` closes the tab. */
  async tab(): Promise<{ page: Page; end: () => Promise<void> }> {
    const origin = `http://${new URL(this.socket.url).host}`;
    const made = (await (
      await fetch(`${origin}/json/new?about:blank`, { method: "PUT" })
    ).json()) as {
      id: string;
      webSocketDebuggerUrl: string;
    };
    const page = await Page.open(made.webSocketDebuggerUrl, this.stepMs);
    await page.send("Page.enable");
    return {
      page,
      end: async () => {
        page.close();
        await fetch(`${origin}/json/close/${made.id}`);
      },
    };
  }

  close(): void {
    this.socket.close();
  }
}

const STDERR_FILE = "browser-stderr.log";

/** The last lines the browser wrote to stderr, as a block to append to an error; empty when there are none. */
export function tailOf(path: string, lines = 15): string {
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return "";
  }
  const last = text.trimEnd().split(/\r?\n/).slice(-lines).join("\n");
  return last === "" ? "" : `; its last output:\n${last}`;
}

/**
 * The socket of the browser's page, asked of its DevTools endpoint until it names one. A browser that
 * has just written its port may not answer yet, or answer without a page: each ask gets `stepMs`,
 * and the asking stops at `ms` or when the browser is gone.
 */
export async function pageSocket(
  origin: string,
  {
    ms = 30_000,
    stepMs = STEP_MS,
    gone = () => false,
  }: { ms?: number; stepMs?: number; gone?: () => boolean } = {},
): Promise<string> {
  const until = Date.now() + ms;
  let last = "no answer";
  for (;;) {
    const left = Math.max(1, Math.min(stepMs, until - Date.now()));
    try {
      const list = await within(
        fetch(`${origin}/json/list`, { signal: AbortSignal.timeout(left) }).then(
          (r) => r.json() as Promise<unknown[]>,
        ),
        "listing the browser's pages",
        left,
      );
      const target = (list as { type: string; webSocketDebuggerUrl?: string }[]).find(
        (t) => t.type === "page" && t.webSocketDebuggerUrl !== undefined,
      );
      if (target?.webSocketDebuggerUrl !== undefined) return target.webSocketDebuggerUrl;
      last = "no page yet";
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    if (gone() || Date.now() >= until) {
      throw new Error(
        `the browser did not list a page within ${Math.round(ms / 1000)} s (${last})`,
      );
    }
    await pause(100);
  }
}

/** The browser, started with a profile of its own; `stop` ends it and is handed to `started` as soon as the process exists. */
export async function launch(
  browser: string,
  profile: string,
  started: (stop: () => Promise<void>) => void,
  { backForwardCache = false }: { backForwardCache?: boolean } = {},
): Promise<{ page: Page; stop: () => Promise<void> }> {
  const run = Bun.spawn(
    [
      browser,
      "--headless",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      "--force-prefers-reduced-motion",
      // With the back-forward cache, Chrome on Linux may move a same-site navigation to a new
      // renderer; the emulated colour scheme reaches it only after the page's first script ran,
      // which reads as the device turning and forgets a theme pick. One renderer keeps it applied.
      ...(backForwardCache ? [] : ["--disable-back-forward-cache"]),
      // A headless browser on a server has no mouse, so it would report (hover: none) even where no
      // touch is emulated; this gives it the mouse a desktop has. Touch emulation still overrides it.
      "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
      // Headless or not, Chrome on Windows hands a notification to the system, which shows it on the desktop
      // of whoever runs the checks. Without this it stays in the browser, where the checks read it.
      "--disable-features=NativeNotifications",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    // The browser writes why it failed to stderr; it goes to a file in its profile, read on a failed start.
    { stdout: "ignore", stderr: Bun.file(join(profile, STDERR_FILE)) },
  );
  let exitedWith: number | null = null;
  void run.exited.then((code) => {
    exitedWith = code;
  });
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
    while (port === null && exitedWith === null && Date.now() < until) {
      try {
        port = debuggingPort(readFileSync(join(profile, "DevToolsActivePort"), "utf8"));
      } catch {
        // Not written yet.
      }
      if (port === null) await pause(50);
    }
    if (port === null) {
      const why =
        exitedWith === null ? "did not start within 30 s" : `exited with code ${exitedWith}`;
      throw new Error(`the browser ${why}${tailOf(join(profile, STDERR_FILE))}`);
    }
    const socket = await pageSocket(`http://127.0.0.1:${port}`, {
      gone: () => exitedWith !== null,
    });
    const page = await Page.open(socket);
    await page.send("Page.enable");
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
