// Drives the screens kept on the device (R470 to R476, R552, R553) in a headless Chromium: the
// seeded sites, not marked as sample data, behind a stand-in for a reverse proxy that can be stopped,
// slowed, or made to answer in the dashboard's place. One PASS or FAIL line per behaviour; exits 1 on
// a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run kept

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "bun";
import { PREVIEW_NOW } from "../src/preview";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { loadAssets } from "../src/reporting/ui/assets";
import type { Store } from "../src/store";
import { type Page, pause } from "./browser";
import { drawnSwitches, PUSH_STAND_IN } from "./push-stand-in";
import { type Check, runScreen, type Screen } from "./screen";
import { seeded, serve } from "./states";
import { sizeTo, themeTo } from "./views";

const DAY = 24 * 3_600_000;
const SITE = "/sites/example.com";

type Answer = (req: Request, url: URL, pass: () => Promise<Response>) => Promise<Response>;

/** A stand-in for a reverse proxy: it passes everything on, until told otherwise. */
class Between {
  /** Answers in the dashboard's place, or changes what it answers; null passes on. */
  answer: Answer | null = null;
  /** Every request seen: its method, address, and how the browser says it was made. */
  seen: { method: string; path: string; mode: string; dest: string; site: string }[] = [];
  private server: Server<undefined> | null = null;
  private port = 0;

  constructor(public target: string) {
    this.start();
  }

  start(): void {
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: this.port,
      fetch: async (req) => {
        const url = new URL(req.url);
        const says = (name: string) => req.headers.get(`sec-fetch-${name}`) ?? "";
        const path = url.pathname + url.search;
        const how = { mode: says("mode"), dest: says("dest"), site: says("site") };
        this.seen.push({ method: req.method, path, ...how });
        const body = req.method === "POST" ? await req.arrayBuffer() : undefined;
        const pass = () =>
          fetch(`${this.target}${path}`, {
            method: req.method,
            headers: req.headers,
            redirect: "manual",
            decompress: false,
            ...(body === undefined ? {} : { body }),
          });
        return this.answer === null ? pass() : this.answer(req, url, pass);
      },
    });
    this.port = this.server.port ?? 0;
  }

  /** Refuses connections until `start`, on the same port. */
  async stop(): Promise<void> {
    await this.server?.stop(true);
    this.server = null;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }
}

interface Context {
  readonly store: Store;
  readonly proxy: Between;
  /** The dashboard itself, behind the proxy. */
  readonly own: string;
  /** The same sites as sample data, on an origin of its own. */
  readonly sample: string;
  /** Version 2.2.1, from its tag. */
  readonly older: string;
  /** A sign-in on another origin. */
  readonly away: string;
}

/** Runs `work` on the browser's own store of kept screens; what it gives is awaited. */
const inKept = (work: string) => `(async () => {
  if (!(await indexedDB.databases()).some((d) => d.name === "vigia")) return [];
  const got = (r) => new Promise((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
  const db = await got(indexedDB.open("vigia"));
  try {
    if (db.objectStoreNames.length < 3) return [];
    const all = db.transaction(["screens", "files", "notes"], "readwrite");
    const [screens, files, notes] = ["screens", "files", "notes"].map((n) => all.objectStore(n));
    ${work}
  } finally { db.close(); }
})()`;

interface Kept {
  readonly path: string;
  readonly at: number;
  readonly text: string;
  readonly files: string[];
}
const keptIn = (page: Page) =>
  page.evaluate<Kept[]>(
    inKept(
      `return (await got(screens.getAll())).map(({ href, at, text, files }) => ({ path: href.slice(location.origin.length), at, text, files }));`,
    ),
  );

/** Reads the kept screens until the runner finds them right. */
async function untilKept(
  page: Page,
  right: (kept: Kept[]) => boolean,
  what: string,
): Promise<Kept[]> {
  const end = Date.now() + 5_000;
  let paths = "";
  while (Date.now() < end) {
    // The page may be on its way to another one.
    const kept = await keptIn(page).catch(() => []);
    if (right(kept)) return kept;
    paths = kept.map((k) => k.path).join(" ");
    await pause(50);
  }
  throw new Error(`timed out: ${what} (kept: ${paths})`);
}
const holds =
  (path: string, since = 0) =>
  (kept: Kept[]) =>
    kept.some((k) => k.path === path && k.at >= since);

/** The page shown came from a kept screen. */
const FROM_KEPT = `document.documentElement.hasAttribute("data-read")`;
const fromKept = (page: Page) => page.evaluate<boolean>(FROM_KEPT);
/** What the message at the foot of the screen says, "" without one (R543, R553). */
const SAID = `(document.querySelector(".message")?.textContent ?? "")`;

/** Loads an address and waits until its screen is kept, asked for since then. */
async function visit(page: Page, context: Context, path: string): Promise<void> {
  const since = Date.now();
  await page.navigate(`${context.proxy.url}${path}`);
  await untilKept(page, holds(path, since), `${path} to be kept`);
}

/** Loads an address and says whether the browser got a page. */
async function opens(page: Page, url: string): Promise<boolean> {
  const { errorText } = (await page.send("Page.navigate", { url }, 15_000)) as {
    errorText?: string;
  };
  await page.waitFor(`document.readyState === "complete"`, "the page to settle");
  return errorText === undefined;
}

/** A browser that never saw this dashboard: no worker, nothing kept, the proxy passing on. */
async function fresh(page: Page, context: Context): Promise<void> {
  context.proxy.answer = null;
  context.proxy.target = context.own;
  await page.navigate("about:blank");
  await page.send(
    "Storage.clearDataForOrigin",
    { origin: context.proxy.url, storageTypes: "all" },
    15_000,
  );
  await sizeTo(page, 390, 1);
  context.proxy.seen = [];
}

const check = (
  what: string,
  run: (page: Page, context: Context) => Promise<string | null>,
): Check<Context> => ({
  what,
  run: async (page, context) => {
    await fresh(page, context);
    try {
      return await run(page, context);
    } finally {
      context.proxy.answer = null;
      context.proxy.target = context.own;
    }
  },
});

/** The next answer that is a document, as the browser reports it. */
function nextDocument(page: Page) {
  type Seen = { fromServiceWorker: boolean; headers: Record<string, string> };
  return new Promise<Seen>((done) => {
    page.on("Network.responseReceived", (params) => {
      if (params.type === "Document") done(params.response as Seen);
    });
  });
}

/** A plain page of another origin, or of a proxy, that is not the dashboard's. */
const other = (status = 200, headers: Record<string, string> = {}) =>
  new Response("<!DOCTYPE html><title>Sign in</title><h1>Sign in</h1>", {
    status,
    headers: { "content-type": "text/html", ...headers },
  });

const isPage = (req: Request) =>
  !/^\/(assets\/|worker|notifications)|\.(svg|png|webmanifest)$/.test(new URL(req.url).pathname);

/** A site added for one check, so that it can be removed. */
const GONE_HOST = "gone.example.com";
const GONE = `/sites/${GONE_HOST}`;
const addGone = ({ store }: Context) => {
  if (!store.sites().some((s) => s.host === GONE_HOST))
    store.addSite(GONE_HOST, PREVIEW_NOW - 2 * DAY);
};
const removeGone = ({ store }: Context) => {
  const site = store.sites().find((s) => s.host === GONE_HOST);
  if (site) store.removeSite(site.id);
};

/** The page, or the reader's browser, asks for the address itself. */
const byBrowser = (req: Request) => req.headers.get("sec-fetch-mode") === "navigate";

/** The next version: another style sheet and script, each under an address of its own. */
const upgraded: Answer = async (req, url, pass) => {
  const answer = await pass();
  const headers = new Headers(answer.headers);
  if (url.searchParams.get("v") === "next") {
    headers.set("etag", '"next"');
    return new Response(answer.body, { headers });
  }
  if (!isPage(req)) return answer;
  headers.delete("content-encoding");
  headers.delete("content-length");
  const plain = await fetch(answer.url, { headers: { "accept-encoding": "identity" } });
  const text = (await plain.text()).replaceAll(/(app\.(?:css|js)\?v=)[^"]+/g, "$1next");
  return new Response(text, { status: answer.status, headers });
};

/** One case of R472: what the proxy does, and what the reader and the store are left with. */
interface Case {
  readonly what: string;
  readonly begin: (context: Context) => void;
  /** True in the page once it has settled. */
  readonly ends: string;
  /** Whether the screens of other addresses stay kept. */
  readonly others: boolean;
}
const SIGN_IN = `document.title === "Sign in"`;
const answers =
  (answer: Answer) =>
  ({ proxy }: Context) => {
    proxy.answer = async (req, url, pass) => (isPage(req) ? answer(req, url, pass) : pass());
  };
const LOADED: readonly Case[] = [
  {
    what: "upgraded",
    begin: ({ proxy }) => {
      proxy.answer = upgraded;
    },
    ends: `document.body.dataset.screen === "site" && document.querySelector('link[href*="v=next"]')`,
    others: false,
  },
  {
    what: "gone back to 2.2.1",
    begin: ({ proxy, older }) => {
      proxy.target = older;
    },
    // Its sites are the preview's: it knows nothing of the one added here.
    ends: `!document.querySelector('script[src="${[...loadAssets()].map(([path, asset]) => (path.endsWith("app.js") ? `${path}?v=${asset.version}` : "")).join("")}"]') && document.body.dataset.screen`,
    others: false,
  },
  {
    what: "a removed site",
    begin: removeGone,
    ends: `document.body.dataset.screen === "missing"`,
    others: true,
  },
  {
    what: "a redirect to another origin",
    begin: (context) => answers(async () => Response.redirect(context.away, 302))(context),
    ends: `${SIGN_IN} && location.hostname === "localhost"`,
    others: false,
  },
  { what: "401", begin: answers(async () => other(401)), ends: SIGN_IN, others: false },
  { what: "403", begin: answers(async () => other(403)), ends: SIGN_IN, others: false },
  {
    what: "a page of the proxy's own",
    begin: answers(async () => other(200)),
    ends: SIGN_IN,
    others: false,
  },
];

/** Nothing is fetched ahead and no refresh comes by itself: each check asks when it means to. */
const SAVE_DATA = `Object.defineProperty(navigator, "connection", { value: { saveData: true } })`;
async function quietly<T>(page: Page, run: () => Promise<T>): Promise<T> {
  const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: SAVE_DATA,
  })) as { identifier: string };
  try {
    return await run();
  } finally {
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
}

/** Moves the page's clock on. */
const LATER = (ms: number) => `(() => { const now = Date.now; Date.now = () => now() + ${ms}; })()`;
/** The page is looked at again: its figures are old enough to be asked for. */
const LOOK_AGAIN = `${LATER(20_000)}, setTimeout(() => document.dispatchEvent(new Event("visibilitychange"))), true`;
const goBack = (page: Page) => page.evaluate("setTimeout(() => history.back()), true");
/** How often the browser itself asked for an address. */
const loadsOf = ({ proxy }: Context, path: string) =>
  proxy.seen.filter((r) => r.path === path && r.mode === "navigate").length;
/** How often the script asked for an address. */
const asksOf = ({ proxy }: Context, path: string) =>
  proxy.seen.filter((r) => r.path === path && r.method === "GET" && r.mode !== "navigate").length;
/** Waits until the runner finds something true. */
async function until(right: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 5_000;
  while (Date.now() < end) {
    if (await right()) return;
    await pause(50);
  }
  throw new Error(`timed out: ${what}`);
}
/** Asks for the screen shown once more, and waits for the answer to have had its effect. */
async function askAgain(page: Page, context: Context, path: string): Promise<void> {
  const before = asksOf(context, path);
  await page.evaluate(LOOK_AGAIN);
  await until(() => asksOf(context, path) > before, `${path} to be asked for again`);
  await pause(300);
}
/** Puts a form of its own page among the cards of the screen shown. */
const borrow = (page: Page, path: string, form: string) =>
  page.evaluate(`fetch("${path}").then((a) => a.text()).then((text) => {
    const doc = new DOMParser().parseFromString(text, "text/html");
    // The page's own sheet has the same form: this one is another.
    const other = document.adoptNode(doc.querySelector('${form}'));
    other.id = "borrowed";
    document.querySelector("main").append(other);
    return true; })`);
const REMOVE_FORM = 'form[action*="/remove"]:not(#marks-list)';
/** Follows the link to Overview over all sites, which a site's screen has beside its three places. */
const TO_ALL = `document.querySelector('a[href="/"]').click()`;
const TYPED = (text: string) => `(() => { const field = document.querySelector("#mark-text");
  field.value = "${text}"; field.dispatchEvent(new Event("input", { bubbles: true })); })()`;
const shows = (path: string) =>
  `location.pathname + location.search === "${path}" && document.readyState === "complete"`;

const CHECKS: readonly Check<Context>[] = [
  ...(["opening", "a refresh", "a tapped link", "Back"] as const).map((way) =>
    check(
      `R472, R472a: ${way}: each answer that is not this version's page deletes what it says, then the browser loads the address once`,
      (page, context) =>
        quietly(page, async () => {
          const { proxy } = context;
          for (const { what, begin, ends, others } of LOADED) {
            await fresh(page, context);
            addGone(context);
            await visit(page, context, "/");
            if (way !== "opening") await visit(page, context, GONE);
            if (way === "a tapped link") await visit(page, context, "/");
            if (way === "opening") {
              await visit(page, context, GONE);
              await page.navigate("about:blank");
            }
            if (way === "Back") {
              await page.evaluate(TO_ALL);
              await page.waitFor(`document.body.dataset.screen === "home"`, "Home in place");
              // A screen left longer ago is asked for.
              await page.evaluate(LATER(400_000));
            }
            begin(context);
            proxy.seen = [];
            if (way === "opening") await page.send("Page.navigate", { url: `${proxy.url}${GONE}` });
            if (way === "a refresh") await page.evaluate(LOOK_AGAIN);
            if (way === "a tapped link") await page.tapOn(`a.site[href="${GONE}"]`);
            if (way === "Back") await goBack(page);
            await page.waitFor(
              `document.readyState === "complete" && (${ends})`,
              `${what}: the page`,
            );
            if (
              what !== "gone back to 2.2.1" &&
              (await page.evaluate<boolean>(`document.documentElement.hasAttribute("data-read")`))
            )
              return `${what}: it came from a kept screen`;
            await pause(700);
            // Opening a kept screen lets the browser's own request go on beside it.
            const loads = loadsOf(context, GONE);
            if (loads !== (way === "opening" ? 2 : 1)) return `${what}: loaded ${loads} times`;
            if (proxy.seen.some((r) => r.method !== "GET")) return `${what}: a form was sent`;
            if (what.startsWith("a redirect")) await page.navigate(`${proxy.url}/health`);
            const kept = (await keptIn(page)).map((k) => k.path);
            if (what === "upgraded") {
              if (kept.join() !== GONE) return `${what}: kept ${kept.join(" ")}`;
            } else if (kept.includes(GONE)) return `${what}: its copy is still kept`;
            else if (!what.startsWith("a redirect") && kept.includes("/") !== others)
              return `${what}: kept ${kept.join(" ")}`;
          }
          return null;
        }),
    ),
  ),
  check(
    "R472: with the server stopped or answering 5xx a kept screen stays and says nothing of it",
    (page, context) =>
      quietly(page, async () => {
        const { proxy, store } = context;
        const site = store.sites().find((s) => s.host === "example.com");
        if (site === undefined) return "no site";
        const day = "2026-12-14";
        for (const status of [0, 502]) {
          await fresh(page, context);
          await visit(page, context, SITE);
          proxy.answer = async () => other(status || 500);
          if (status === 0) await proxy.stop();
          try {
            await opens(page, `${proxy.url}${SITE}`);
            if (!(await fromKept(page))) return `${status}: not from its copy`;
            await page.evaluate(LOOK_AGAIN);
            await pause(500);
            if ((await keptIn(page)).length !== 1) return `${status}: the copy is gone`;
            const said = await page.evaluate<string>(SAID);
            if (said !== "") return `${status}: it says "${said}"`;
          } finally {
            if (status === 0) proxy.start();
          }
          proxy.answer = null;
          store.setMark(site.id, { day, text: "Back again" });
          try {
            await askAgain(page, context, SITE);
            await page.waitFor(
              `document.body.textContent.includes("Back again")`,
              `${status}: the newer figures`,
            );
          } finally {
            store.removeMark(site.id, day);
          }
        }
        return null;
      }),
  ),
  check(
    "R472a: when only the script's requests are refused an address is loaded once, its links open, and a good answer starts it again",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        const refuse = answers(async (req, _url, pass) => (byBrowser(req) ? pass() : other(403)));
        await visit(page, context, "/");
        await visit(page, context, SITE);
        proxy.seen = [];
        refuse(context);
        await page.evaluate(LOOK_AGAIN);
        await until(() => loadsOf(context, SITE) === 1, "the one load");
        await page.waitFor(shows(SITE), "the site");
        for (let i = 0; i < 3; i += 1) await askAgain(page, context, SITE);
        if (loadsOf(context, SITE) !== 1) return `loaded ${loadsOf(context, SITE)} times`;
        if ((await keptIn(page)).length > 0) return "something is still kept";
        // A link still opens, by the browser, and so does the way back.
        await page.evaluate(TO_ALL);
        await page.waitFor(`${shows("/")} && document.body.dataset.screen === "home"`, "Home");
        await until(() => loadsOf(context, "/") > 0, "Home by the browser");
        for (let i = 0; i < 3; i += 1) await askAgain(page, context, "/");
        const loads = loadsOf(context, "/");
        if (loads !== 1) return `Home was loaded ${loads} times`;
        // The load is used, but a tap always gets one.
        await page.tapOn(`a.site[href="${SITE}"]`);
        await page.waitFor(
          `${shows(SITE)} && document.body.dataset.screen === "site"`,
          "the site again",
        );
        await pause(500);
        proxy.answer = null;
        await visit(page, context, SITE);
        const before = loadsOf(context, SITE);
        refuse(context);
        await page.evaluate(LOOK_AGAIN);
        await until(() => loadsOf(context, SITE) === before + 1, "a load after a good answer");
        return null;
      }),
  ),
  check(
    "R472a: where the tab remembers nothing no refresh loads a page; a page back from the back/forward cache starts again",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        await visit(page, context, SITE);
        const refuse = answers(async (req, _url, pass) => (byBrowser(req) ? pass() : other(401)));
        await page.evaluate(
          `Object.defineProperty(window, "sessionStorage", { get() { throw new Error("no"); } }), true`,
        );
        refuse(context);
        proxy.seen = [];
        await askAgain(page, context, SITE);
        if (loadsOf(context, SITE) > 0) return "it was loaded though that could not be noted";
        if ((await keptIn(page)).length > 0) return "the copy is still kept";
        await page.navigate(`${proxy.url}${SITE}`);
        await pause(700);
        proxy.seen = [];
        await askAgain(page, context, SITE);
        if (loadsOf(context, SITE) > 0) return "loaded more than once";
        await page.evaluate(
          `dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })), true`,
        );
        await until(() => loadsOf(context, SITE) === 1, "the load of a page brought back");
        await pause(700);
        return loadsOf(context, SITE) === 1 ? null : "loaded again";
      }),
  ),
  check("R472a: Not found is never asked for again", (page, context) =>
    quietly(page, async () => {
      await visit(page, context, "/");
      await page.navigate(`${context.proxy.url}/sites/nowhere.example.com`);
      context.proxy.seen = [];
      await page.evaluate(LOOK_AGAIN);
      await page.evaluate(`dispatchEvent(new Event("online")), true`);
      await pause(600);
      return asksOf(context, "/sites/nowhere.example.com") === 0 ? null : "it was asked for";
    }),
  ),
  check(
    "R472b: a page fetched ahead deletes what its answer says and loads nothing",
    async (page, context) => {
      const { proxy } = context;
      for (const { what, begin, others } of LOADED) {
        await fresh(page, context);
        addGone(context);
        await quietly(page, async () => {
          await visit(page, context, GONE);
          await visit(page, context, "/");
        });
        begin(context);
        const passing = proxy.answer;
        // Home itself is well: only what a finger on the row asks for is not.
        proxy.answer = async (req, url, pass) =>
          url.pathname === "/" || passing === null ? pass() : passing(req, url, pass);
        await page.evaluate("window.stayed = true");
        proxy.seen = [];
        await page.evaluate(`document.querySelector('a.site[href="${GONE}"]').dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, button: 0 })), dispatchEvent(new PointerEvent("pointercancel")), true`);
        await untilKept(
          page,
          (kept) => !holds(GONE)(kept) && holds("/")(kept) === others,
          `${what}: the deletion`,
        );
        await pause(500);
        if (!(await page.evaluate<boolean>("window.stayed === true")))
          return `${what}: a page was loaded`;
        if (proxy.seen.some((r) => r.mode === "navigate")) return `${what}: the browser asked`;
      }
      return null;
    },
  ),
  check(
    "R472c: two tabs: an answer asked for before the other tab's deletion brings no screen back",
    async (page, context) => {
      const { proxy } = context;
      for (const { what, begin } of LOADED.filter((c) => /removed|401|2\.2\.1/.test(c.what))) {
        await fresh(page, context);
        addGone(context);
        await visit(page, context, GONE);
        const second = await page.tab();
        try {
          for (const one of [page, second.page])
            await one.send("Emulation.setFocusEmulationEnabled", { enabled: true });
          await second.page.send("Page.addScriptToEvaluateOnNewDocument", { source: SAVE_DATA });
          await second.page.navigate(`${proxy.url}${GONE}`);
          await pause(500);
          let late: (() => void) | undefined;
          const held = new Promise<void>((done) => {
            late = done;
          });
          let waits = false;
          proxy.answer = async (_req, _url, pass) => {
            const old = await pass();
            waits = true;
            await held;
            return old;
          };
          await second.page.evaluate(LOOK_AGAIN.replace("20000", "0"));
          await second.page.evaluate(
            `dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })), true`,
          );
          await until(() => waits, `${what}: the late answer to be on its way`);
          proxy.answer = null;
          begin(context);
          await page.evaluate(LOOK_AGAIN);
          await untilKept(second.page, (kept) => !holds(GONE)(kept), `${what}: the deletion`);
          late?.();
          await pause(600);
          if (holds(GONE)(await keptIn(second.page))) return `${what}: the late answer was kept`;
        } finally {
          await second.end();
          await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
        }
      }
      return null;
    },
  ),
  check(
    "R472d: a form in use loses nothing to a load: the copies go at once, the load waits until it is empty",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        const text = () =>
          page.evaluate<string>(`document.querySelector("#mark-text")?.value ?? "gone"`);
        for (const [what, answer] of [
          ["signed out", async () => other(401)],
          [
            "gone",
            async (_req, _url, pass) =>
              new Response("", { status: 404, headers: (await pass()).headers }),
          ],
        ] as readonly [string, Answer][]) {
          await fresh(page, context);
          await visit(page, context, SITE);
          await borrow(page, `${SITE}/marks`, "#mark-form");
          await page.evaluate(TYPED("Half a tex"));
          answers(answer)(context);
          proxy.seen = [];
          await page.evaluate(LOOK_AGAIN);
          await untilKept(page, (kept) => kept.length === 0, `${what}: the deletion`);
          await pause(1_500);
          if ((await text()) !== "Half a tex") return `${what}: the text is "${await text()}"`;
          if (loadsOf(context, SITE) > 0) return `${what}: it was loaded over the text`;
          await page.evaluate(TYPED(""));
          await until(
            () => loadsOf(context, SITE) === 1,
            `${what}: the load once the form is empty`,
          );
        }
        // Signed in again elsewhere, a tap on the tab shown draws it: nothing is owed any more.
        await fresh(page, context);
        await visit(page, context, SITE);
        await borrow(page, `${SITE}/marks`, "#mark-form");
        await page.evaluate(TYPED("Half"));
        answers(async () => other(401))(context);
        await page.evaluate(LOOK_AGAIN);
        await untilKept(page, (kept) => kept.length === 0, "the deletion before the tap");
        proxy.answer = null;
        proxy.seen = [];
        await page.evaluate(`document.querySelector(".lengths [aria-current]").click()`);
        await page.waitFor(`document.querySelector("#borrowed") === null`, "the screen anew");
        await pause(1_500);
        if (loadsOf(context, SITE) > 0) return "a good screen was loaded once more";
        // Typed while the load is on its way: the load is given up, and comes once the form is empty.
        await fresh(page, context);
        await visit(page, context, SITE);
        await borrow(page, `${SITE}/marks`, "#mark-form");
        answers(async (req) => {
          if (byBrowser(req)) await pause(1_500);
          return other(401);
        })(context);
        proxy.seen = [];
        // Set beforehand: once the load is on its way the page answers the runner no more.
        await page.evaluate(`setTimeout(() => ${TYPED("Quick")}, 900), true`);
        await page.evaluate(LOOK_AGAIN);
        await until(() => loadsOf(context, SITE) === 1, "the load to begin");
        await pause(2_500);
        if ((await text()) !== "Quick") return `typed during the load: "${await text()}"`;
        await page.evaluate(TYPED(""));
        await page.waitFor(SIGN_IN, "the sign-in once the form is empty");
        // A form that says why it was refused waits until the reader leaves.
        await fresh(page, context);
        await visit(page, context, SITE);
        await page.navigate(`${proxy.url}${SITE}/marks`);
        await page.evaluate(`(() => { const form = document.querySelector("#mark-form");
          form.elements.text.value = "Early"; form.elements.day.value = "2020-01-01";
          setTimeout(() => form.requestSubmit()); })()`);
        await page.waitFor(
          `document.readyState === "complete" && document.querySelector("#mark-form .err:not(:empty)")`,
          "the refusal",
        );
        await pause(500);
        answers(async () => other(401))(context);
        proxy.seen = [];
        await page.evaluate(LOOK_AGAIN);
        await pause(1_500);
        if (
          !(await page.evaluate<boolean>(
            `document.querySelector("#mark-form .err:not(:empty)") !== null`,
          ))
        )
          return "the refused form is gone";
        await page.evaluate(TO_ALL);
        await page.waitFor(SIGN_IN, "the sign-in when the reader leaves");
        return proxy.seen.every((r) => r.method === "GET") ? null : "a form was sent again";
      }),
  ),
  check(
    "R472, R472e: what the reader does beside a load wins: a tap given up by Back does not hold it, a tap made during it is shown, and with no connection it waits",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        // Home, a site in place, a range on a slow network, Back before it came.
        await visit(page, context, "/");
        await page.tapOn(`a.site[href="${SITE}"]`);
        await page.waitFor(`document.body.dataset.screen === "site"`, "the site in place");
        proxy.answer = async (_req, url, pass) => {
          if (url.search === "?r=12m") await pause(4_000);
          return pass();
        };
        await page.evaluate(`document.querySelector('.lengths a[href*="r=12m"]').click()`);
        await pause(200);
        await goBack(page);
        await page.waitFor(`document.body.dataset.screen === "home"`, "Home from memory");
        answers(async () => other(401))(context);
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(SIGN_IN, "the sign-in after a tap that was given up");

        // The site is gone and its load is slow; meanwhile Home is tapped.
        await fresh(page, context);
        addGone(context);
        await visit(page, context, GONE);
        removeGone(context);
        proxy.answer = async (req, url, pass) => {
          if (url.pathname === GONE && byBrowser(req)) await pause(2_000);
          return pass();
        };
        proxy.seen = [];
        await page.evaluate(`setTimeout(() => ${TO_ALL}, 900), true`);
        await page.evaluate(LOOK_AGAIN);
        await until(() => loadsOf(context, GONE) === 1, "the slow load to begin");
        await pause(3_000);
        const there = await page.evaluate<string>(
          "location.pathname + ' ' + document.body.dataset.screen",
        );
        if (there !== "/ home") return `after a tap during the load: ${there}`;

        // Signed out with a text half written, then no connection: emptied, the screen stays.
        await fresh(page, context);
        await visit(page, context, SITE);
        await borrow(page, `${SITE}/marks`, "#mark-form");
        await page.evaluate(TYPED("Half"));
        answers(async () => other(401))(context);
        await page.evaluate(LOOK_AGAIN);
        await untilKept(page, (kept) => kept.length === 0, "the deletion");
        await pause(300);
        await proxy.stop();
        try {
          await page.evaluate(LOOK_AGAIN);
          await pause(500);
          await page.evaluate(TYPED(""));
          await pause(1_500);
          if (!(await page.evaluate<boolean>(`document.body.dataset.screen === "site"`)))
            return "with no connection the screen was left";
        } finally {
          proxy.start();
        }
        await page.evaluate(`dispatchEvent(new Event("online")), true`);
        await page.waitFor(SIGN_IN, "the sign-in once online");
        return null;
      }),
  ),
  check(
    "R472: a load cuts short neither a form on its way nor a notification switch",
    (page, context) =>
      quietly(page, async () => {
        const { proxy, store } = context;
        const refused = (req: Request) => isPage(req) && !byBrowser(req);
        addGone(context);
        await visit(page, context, GONE);
        await borrow(page, `${GONE}/remove`, REMOVE_FORM);
        proxy.answer = async (req, _url, pass) => {
          if (req.method === "POST") await pause(1_500);
          return refused(req) ? other(401) : pass();
        };
        proxy.seen = [];
        await page.evaluate(`setTimeout(() => {
          document.querySelector('${REMOVE_FORM}').requestSubmit();
          setTimeout(() => { ${LOOK_AGAIN} }, 300); }), true`);
        await until(() => proxy.seen.some((r) => r.method === "POST"), "the form to be sent");
        await page.waitFor(
          `document.readyState === "complete" && document.body.dataset.screen === "home"`,
          "the page the form leads to",
        );
        if (asksOf(context, GONE) === 0) return "nothing was refused during the form";
        if (loadsOf(context, GONE) > 0) return "the form was cut short";

        // Sent while a load is on its way, with a tap after it: the form still goes through.
        await fresh(page, context);
        addGone(context);
        await visit(page, context, GONE);
        await borrow(page, `${GONE}/remove`, REMOVE_FORM);
        proxy.answer = async (req, url, pass) => {
          if (req.method === "POST") await pause(1_500);
          if (url.pathname !== GONE) return pass();
          if (byBrowser(req)) await pause(3_000);
          return other(401);
        };
        proxy.seen = [];
        await page.evaluate(`setTimeout(() => document.querySelector(
          '${REMOVE_FORM}').requestSubmit(), 700),
          setTimeout(() => ${TO_ALL}, 1_000), true`);
        await page.evaluate(LOOK_AGAIN);
        await until(() => proxy.seen.some((r) => r.method === "POST"), "the form during a load");
        if (loadsOf(context, GONE) !== 1) return "no load was on its way";
        await until(() => loadsOf(context, "/") === 1, "the page that form leads to");

        const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
          source: PUSH_STAND_IN,
        })) as { identifier: string };
        const press = `document.querySelector("#notifications [data-kind=weekly]").click()`;
        try {
          // Pressed before the refusal, and pressed while the load is already on its way.
          for (const during of [false, true]) {
            await fresh(page, context);
            await visit(page, context, "/settings");
            await drawnSwitches(page);
            await page.waitFor(
              `!document.querySelector("#notifications [data-kind=weekly]").disabled`,
              "the switches",
            );
            proxy.answer = async (req, url, pass) => {
              if (req.method === "POST") await pause(700);
              if (during && isPage(req) && byBrowser(req)) await pause(2_000);
              return isPage(req) && url.pathname === "/settings" ? other(401) : pass();
            };
            proxy.seen = [];
            await page.evaluate(`setTimeout(() => ${press}, ${during ? 900 : 0}), true`);
            await page.evaluate(LOOK_AGAIN);
            await page.waitFor(SIGN_IN, "the sign-in once the switch is done", 12_000);
            const own = await page.evaluate<string>(`localStorage.getItem("vigia-device")`);
            const devices = store.devices();
            if (devices.length !== 1 || !own)
              return `${during ? "during" : "before"} the load: ${devices.length} devices, this one ${own ? "known" : "unknown"}`;
            for (const device of devices) store.removeDevice(device.id);
          }
          return null;
        } finally {
          for (const device of store.devices()) store.removeDevice(device.id);
          await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        }
      }),
  ),
  check(
    "R472d, R566: signed out under an open sheet, what is typed in it stays, a form sent says that it failed, and the load comes once the sheet is closed",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        await fresh(page, context);
        await visit(page, context, SITE);
        await page.evaluate(`document.querySelector("[data-part=notes] .quiet-btn").click()`);
        const open = `document.querySelector("#dialog-note:modal #mark-text")`;
        await page.waitFor(`${open} !== null`, "the sheet");
        await page.evaluate(TYPED("Half a tex"));
        answers(async () => other(401))(context);
        proxy.seen = [];
        await page.evaluate(LOOK_AGAIN);
        await untilKept(page, (kept) => kept.length === 0, "the deletion");
        await page.evaluate(`document.querySelector("#mark-form").requestSubmit(), true`);
        await page.waitFor(
          `[...document.querySelectorAll("#mark-form .err")].at(-1).textContent !== ""`,
          "why it was not taken",
        );
        await page.evaluate(TYPED(""));
        await page.evaluate(TYPED("Half a tex"));
        await pause(1_500);
        const text = await page.evaluate<string>(`${open}?.value ?? "gone"`);
        if (text !== "Half a tex") return `the text is "${text}"`;
        if (loadsOf(context, SITE) > 0) return "it was loaded over the sheet";
        await page.press("Escape", 27);
        await until(() => loadsOf(context, SITE) === 1, "the load once the sheet is closed");
        await page.waitFor(SIGN_IN, "the sign-in");
        return null;
      }),
  ),
  check(
    "R472e: a load made on Back is a GET, also where the page came from a sent form",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        await visit(page, context, SITE);
        await page.navigate(`${proxy.url}${SITE}/marks`);
        await page.evaluate(`(() => { const form = document.querySelector("#mark-form");
          form.elements.text.value = "Early"; form.elements.day.value = "2020-01-01";
          setTimeout(() => form.requestSubmit()); })()`);
        await page.waitFor(
          `document.readyState === "complete" && document.querySelector("#mark-form .err:not(:empty)")`,
          "the refusal",
        );
        await page.evaluate(TO_ALL);
        await page.waitFor(`document.body.dataset.screen === "home"`, "Home in place");
        await page.evaluate(LATER(400_000));
        answers(async () => other(401))(context);
        proxy.seen = [];
        await goBack(page);
        await page.waitFor(`${shows(`${SITE}/marks`)} && ${SIGN_IN}`, "the browser's page");
        await pause(300);
        return proxy.seen.every((r) => r.method === "GET") ? null : "the form was sent again";
      }),
  ),
  check(
    "R472e: with no connection a tapped link opens its kept screen; without one the screen stays and says so; so does Back",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        await fresh(page, context);
        await visit(page, context, `${SITE}?r=7d`);
        await visit(page, context, "/");
        // In place, so that its entry is this document's, then loaded anew: nothing is in memory.
        await page.evaluate(`document.querySelector('.lengths a[href*="r=7d"]').click()`);
        await page.waitFor(shows("/?r=7d"), "7 days in place");
        await untilKept(page, holds("/?r=7d"), "7 days to be kept");
        await page.navigate(`${proxy.url}/?r=7d`);
        await pause(400);
        await proxy.stop();
        try {
          await page.evaluate("window.stayed = true");
          await page.evaluate(`document.querySelector('.lengths a[href*="r=12m"]').click()`);
          await page.waitFor(`${SAID} === "No connection"`, "the message");
          const kept =
            await page.evaluate<boolean>(`window.stayed === true && location.search === "?r=7d" &&
              document.querySelector(".lengths [aria-current]").getAttribute("aria-label") === "7 days"`);
          if (!kept) return "without a kept screen the screen did not stay";
          await page.tapOn(`a.site[href="${SITE}?r=7d"]`);
          await page.waitFor(
            `${shows(`${SITE}?r=7d`)} && document.body.dataset.screen === "site"`,
            "the kept site",
          );
          if (!(await fromKept(page))) return "the site did not come from its copy";
          await pause(300);
          if ((await page.evaluate<string>(SAID)) !== "")
            return "a kept site speaks of the connection";
        } finally {
          proxy.start();
        }
        // What is typed on Add site stays all the same.
        await fresh(page, context);
        await visit(page, context, SITE);
        await page.navigate(`${proxy.url}/add`);
        await page.evaluate(`document.querySelector("#host").value = "half.typ"`);
        await proxy.stop();
        try {
          await page.evaluate(TO_ALL);
          await pause(800);
          if (
            !(await page.evaluate<boolean>(`document.querySelector("#host")?.value === "half.typ"`))
          )
            return "Add site was left for an address that is not kept";
        } finally {
          proxy.start();
        }
        // Back to an entry of this document with nothing in memory.
        for (const copy of [true, false]) {
          await fresh(page, context);
          await visit(page, context, "/");
          await page.tapOn(`a.site[href="${SITE}"]`);
          await page.waitFor(`document.body.dataset.screen === "site"`, "the site in place");
          await untilKept(page, holds(SITE), "the site to be kept");
          const loaded = new Promise<void>((done) => page.on("Page.loadEventFired", () => done()));
          await page.send("Page.reload");
          await loaded;
          await pause(500);
          if (!copy)
            await page.evaluate(inKept(`screens.delete(location.origin + "/"); return 1;`));
          await proxy.stop();
          try {
            await page.evaluate("window.stayed = true");
            await goBack(page);
            if (copy) {
              await page.waitFor(
                `${shows("/")} && document.body.dataset.screen === "home"`,
                "the kept Home on Back",
              );
              continue;
            }
            await page.waitFor(`${SAID} === "No connection"`, "the message on Back");
            await pause(300);
            const seen = await page.evaluate<string>(
              "location.pathname + ' ' + document.body.dataset.screen",
            );
            if (seen !== `${SITE} site`) return `Back without a copy: ${seen}`;
            if (!(await page.evaluate<boolean>("window.stayed === true")))
              return "Back without a copy loaded a page";
          } finally {
            proxy.start();
          }
          // Online again, Back goes back.
          await goBack(page);
          await page.waitFor(
            `${shows("/")} && document.body.dataset.screen === "home"`,
            "Home once online",
          );
        }
        return null;
      }),
  ),
  check(
    "R472e: Back after a sign-in opens the dashboard, from the server, and keeps it again",
    (page, context) =>
      quietly(page, async () => {
        const { proxy, away } = context;
        await visit(page, context, "/");
        await visit(page, context, SITE);
        answers(async () => Response.redirect(away, 302))(context);
        await page.evaluate(TO_ALL);
        await page.waitFor(SIGN_IN, "the sign-in");
        proxy.answer = null;
        proxy.seen = [];
        await goBack(page);
        await page.waitFor(`${shows(SITE)} && document.body.dataset.screen === "site"`, "the site");
        if (await fromKept(page)) return "it came from a kept screen";
        await untilKept(page, holds(SITE), "the site to be kept again");
        await page.evaluate(TO_ALL);
        await page.waitFor(`document.body.dataset.screen === "home"`, "Home");
        return null;
      }),
  ),
  check(
    "R474: the worker left behind by going back to 2.2.1 changes nothing: every page is the server's and nothing is kept",
    (page, context) =>
      quietly(page, async () => {
        const { proxy, older } = context;
        await visit(page, context, SITE);
        await visit(page, context, "/");
        proxy.target = older;
        await page.navigate("about:blank");
        await page.send("Page.navigate", { url: `${proxy.url}/` });
        await untilKept(page, (kept) => kept.length === 0, "nothing kept after the first answer");
        await page.waitFor(
          `document.readyState === "complete" && !document.documentElement.hasAttribute("data-read")`,
          "2.2.1's Home",
        );
        for (const path of ["/", SITE, "/?r=7d"]) {
          await page.navigate(`${proxy.url}${path}`);
          if (await fromKept(page)) return `${path} came from a kept screen`;
          if (await page.evaluate<boolean>(`document.querySelector("[data-part]") !== null`))
            return `${path} is not 2.2.1's page`;
        }
        await page.navigate(`${proxy.url}/`);
        await page.evaluate("window.stayed = true");
        await page.tapOn(`.cards a[href="${SITE}"]`);
        await page.waitFor(`document.body.dataset.screen === "site"`, "a link of 2.2.1 in place");
        if (!(await page.evaluate<boolean>("window.stayed === true"))) return "2.2.1 loaded a page";
        await pause(500);
        const left = await page.evaluate<number>(
          "navigator.serviceWorker.getRegistrations().then((all) => all.length)",
        );
        if (left !== 1) return "the worker is gone, and with it the notifications";
        return (await keptIn(page)).length === 0 ? null : "2.2.1 kept something";
      }),
  ),
  check(
    "R475: without a worker a refresh that is refused changes nothing, as in 2.2",
    (page, context) =>
      quietly(page, async () => {
        const { proxy } = context;
        const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
          source: "delete Navigator.prototype.serviceWorker",
        })) as { identifier: string };
        try {
          await page.navigate(`${proxy.url}${SITE}`);
          await page.evaluate("window.stayed = true");
          answers(async (req, _url, pass) => (byBrowser(req) ? pass() : other(401)))(context);
          await askAgain(page, context, SITE);
          return (await page.evaluate<boolean>("window.stayed === true"))
            ? null
            : "a page was loaded";
        } finally {
          await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        }
      }),
  ),
  check(
    "R470: the first visit is taken over by the worker, asked for once more, and kept with its files",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, "/");
      if (await fromKept(page)) return "the first visit came from a kept screen";
      const loads = proxy.seen.filter((r) => r.path === "/");
      if (loads.length !== 2) return `Home was asked for ${loads.length} times`;
      const [home] = await keptIn(page);
      const names = (home?.files ?? []).map((f) => new URL(f).pathname).sort();
      const wanted = [...loadAssets().keys()].filter((p) => p.startsWith("/assets/")).sort();
      if (names.join() !== wanted.join()) return `it names ${names.join()}`;
      const files = await page.evaluate<string[]>(inKept("return got(files.getAllKeys());"));
      if (files.length !== wanted.length) return `${files.length} files are kept`;
      // What was fetched ahead is not kept: it was not shown.
      await pause(500);
      const kept = await keptIn(page);
      return kept.length === 1 ? null : `kept: ${kept.map((k) => k.path).join(" ")}`;
    },
  ),
  check(
    "R470a, R470c, R470d: the second visit opens from the kept copy with every header, then updates in place",
    async (page, context) => {
      const { proxy, store } = context;
      const site = store.sites().find((s) => s.host === "example.com");
      if (site === undefined) return "no site";
      const day = "2026-12-15";
      store.removeMark(site.id, day);
      await visit(page, context, SITE);
      store.setMark(site.id, { day, text: "Kept check" });
      const direct = await fetch(`${proxy.url}${SITE}`);
      proxy.answer = async (_req, _url, pass) => {
        await pause(400);
        return pass();
      };
      await page.send("Network.enable");
      const answer = nextDocument(page);
      try {
        await opens(page, `${proxy.url}${SITE}`);
        const { fromServiceWorker, headers } = await answer;
        if (!fromServiceWorker || !(await fromKept(page))) return "it came from the server";
        if (await page.evaluate<boolean>(`document.body.textContent.includes("Kept check")`))
          return "the kept copy was not shown first";
        const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
        for (const [name, value] of Object.entries(SECURITY_HEADERS))
          if (lower.get(name) !== value) return `${name} is ${lower.get(name)}`;
        for (const name of direct.headers.keys())
          if (!lower.has(name) && name !== "content-length") return `${name} is gone`;
        await page.waitFor(`document.body.textContent.includes("Kept check")`, "the new mark");
        await untilKept(
          page,
          (kept) => kept.some((k) => k.path === SITE && k.text.includes("Kept check")),
          "the new copy",
        );
        const blocked = await page.evaluate<number>("window.__vigiaBlocked");
        return blocked === 0 ? null : "the policy blocked something";
      } finally {
        await page.send("Network.disable");
        store.removeMark(site.id, day);
      }
    },
  ),
  check(
    "R470c: with the server stopped a kept screen opens whole and says nothing of it; another address is the browser's",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, SITE);
      await visit(page, context, "/");
      await page.send("Network.enable");
      await page.send("Network.clearBrowserCache");
      await proxy.stop();
      try {
        for (const path of ["/", SITE]) {
          if (!(await opens(page, `${proxy.url}${path}`))) return `${path} did not open`;
          await pause(500);
          const said = await page.evaluate<string>(SAID);
          if (said !== "") return `${path} says "${said}"`;
        }
        await opens(page, `${proxy.url}/`);
        const whole = await page.evaluate<boolean>(
          `document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status === "loaded").length === 1 &&
            getComputedStyle(document.querySelector(".tabs")).position === "fixed")`,
        );
        if (!whole) return "a style or a font is missing";
        if (await opens(page, `${proxy.url}/sites/docs.example.com`))
          return "an address never shown opened";
      } finally {
        proxy.start();
        await page.send("Network.disable");
      }
      const since = Date.now();
      await page.navigate(`${proxy.url}/`);
      await untilKept(page, holds("/", since), "the newer figures, back online");
      return null;
    },
  ),
  check(
    "R553: 390 touch: with no connection a tap in the bar that can open nothing says so and leaves no mark; back online the screen is brought up to date without a word",
    async (page, context) => {
      const { proxy, store } = context;
      const site = store.sites().find((s) => s.host === "example.com");
      if (site === undefined) return "no site";
      const day = "2026-12-14";
      store.removeMark(site.id, day);
      await themeTo(page, "light");
      await visit(page, context, SITE);
      // All that was fetched ahead is too old by now, and every message is noted.
      await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 400_000;
        window.stayed = true; window.said = 0;
        new MutationObserver((all) => { for (const { addedNodes } of all) for (const node of addedNodes)
          if (node.className === "message") window.said++; }).observe(document.body, { childList: true });
        scrollTo(0, 200); })()`);
      await pause(100);
      const state = () =>
        page.evaluate<string>(`JSON.stringify([location.pathname, document.body.dataset.screen, scrollY, window.stayed,
          [...document.querySelectorAll("nav.tabs [aria-current]")].map((one) => one.textContent).join(),
          document.querySelector(".tabs").getBoundingClientRect().height < 60])`);
      const before = await state();
      if (!before.endsWith(',200,true,"Overview",true]')) return `it started as ${before}`;
      const [x, y] = await page.evaluate<[number, number]>(`(() => {
        const r = document.querySelector('.tabs a[href^="/sources"]').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      })()`);
      await proxy.stop();
      try {
        await page.tap(x, y);
        await page.waitFor(`${SAID} === "No connection"`, "the message");
        const after = await state();
        if (after !== before) return `the screen was ${before}, it is ${after}`;
        store.setMark(site.id, { day, text: "Back online" });
      } finally {
        proxy.start();
      }
      try {
        await page.waitFor(
          `document.querySelector("main").textContent.includes("Back online")`,
          "the newer figures",
          8_000,
        );
        const now = await state();
        if (now !== before) return `brought up to date it is ${now}, not ${before}`;
        const said = await page.evaluate<number>("window.said");
        if (said !== 1) return `${said} messages, not one`;
        await page.tap(x, y);
        await page.waitFor(`document.body.dataset.screen === "sources"`, "Sources, once online");
        return (await page.evaluate<string>(SAID)) === "" ? null : "the message went on with it";
      } finally {
        store.removeMark(site.id, day);
      }
    },
  ),
  check(
    "R553: 390 touch: a form that is a page of its own says there is no connection and keeps what was typed; back online it is sent once",
    async (page, context) => {
      const { proxy, store } = context;
      const forms: readonly [string, string, string, string][] = [
        ["/add", "form", "host", "late.example.com"],
        [`${SITE}/marks`, "#mark-form", "text", "Sent late"],
        ["/sites/late.example.com/remove", REMOVE_FORM, "", ""],
      ];
      const noteOf = () => {
        const site = store.sites().find((one) => one.host === "example.com")?.id ?? 0;
        const day = store.marks(site).find((mark) => mark.text === "Sent late")?.day;
        return day === undefined ? undefined : { site, day };
      };
      try {
        for (const [path, form, name, typed] of forms) {
          await page.navigate(`${proxy.url}${path}`);
          await page.evaluate("window.stayed = true");
          if (name !== "")
            await page.evaluate(
              `document.querySelector('${form}').elements.${name}.value = "${typed}"`,
            );
          const button = `${form} button.main-btn`;
          proxy.seen = [];
          await proxy.stop();
          try {
            await page.tapOn(button);
            await page.waitFor(
              `document.querySelector('${form} .err')?.textContent === "No connection" || ${SAID} === "No connection"`,
              `${path}: the message`,
            );
            const now = await page.evaluate<string>(
              `JSON.stringify([window.stayed, location.pathname, document.querySelector('${form}').elements["${name}"]?.value ?? ""])`,
            );
            if (now !== JSON.stringify([true, path, typed])) return `${path}: after it, ${now}`;
          } finally {
            proxy.start();
          }
          // Something in front leads elsewhere, to sign in again for one.
          proxy.answer = async (_req, url, pass) =>
            url.pathname === path ? Response.redirect("http://sign-in.example.com/", 302) : pass();
          await page.tapOn(button);
          await page.waitFor(
            `document.querySelector('${form} .err')?.textContent.startsWith("That did not work") || ${SAID}.startsWith("That did not work")`,
            `${path}: the message when led elsewhere`,
          );
          if (proxy.seen.some((seen) => seen.method === "POST")) return `${path}: it was sent`;
          // The page presses the button again once the form is on its way, and says so: only then is
          // the form answered. The browser itself takes no command in between.
          await page.evaluate(`addEventListener("submit", (event) => {
            if (event.defaultPrevented || window.again) return;
            window.again = true;
            setTimeout(() => { document.querySelector('${button}').click(); fetch("/pressed"); }, 50);
          }), true`);
          let again = false;
          const pressed = Promise.withResolvers<void>();
          proxy.answer = async (req, url, pass) => {
            if (url.pathname === "/pressed") {
              again = true;
              pressed.resolve();
              return new Response(null, { status: 204 });
            }
            if (req.method === "POST") await Promise.race([pressed.promise, pause(5_000)]);
            return pass();
          };
          await page.tapOn(button);
          await page.waitFor(
            'window.stayed === undefined && document.readyState === "complete"',
            `${path}: the page after it`,
          );
          const posts = proxy.seen.filter((seen) => seen.method === "POST").length;
          if (!again || posts !== 1) return `${path}: ${posts} posts, pressed again: ${again}`;
          proxy.answer = null;
        }
        const kept = noteOf();
        if (kept === undefined) return "the note was not added";
        return store.sites().some((one) => one.host === "late.example.com")
          ? "the site is still there"
          : null;
      } finally {
        // What failed half-way must not fail the checks after it.
        const left = noteOf();
        if (left !== undefined) store.removeMark(left.site, left.day);
      }
    },
  ),
  check(
    "R552: a kept screen has the browser's bar in the colour of its top at once, in the theme that was chosen too",
    async (page, context) => {
      await visit(page, context, SITE);
      const seen: string[] = [];
      for (const theme of ["light", "dark"]) {
        await themeTo(page, theme === "light" ? "dark" : "light");
        for (const chosen of [false, true]) {
          await page.evaluate(
            chosen
              ? `localStorage.setItem("vigia-theme", "${theme}")`
              : `localStorage.removeItem("vigia-theme")`,
          );
          // Read before the page is drawn for the first time.
          const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
            source: `document.addEventListener("DOMContentLoaded", () => {
              const bar = [...document.querySelectorAll("meta[name=theme-color]")].find((one) => matchMedia(one.media || "all").matches);
              const probe = document.body.appendChild(document.createElement("i"));
              probe.style.color = bar?.content;
              window.bar = [getComputedStyle(probe).color, getComputedStyle(document.querySelector(".panel")).backgroundColor];
              probe.remove();
            });`,
          })) as { identifier: string };
          await page.navigate(`${context.proxy.url}${SITE}`);
          await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
          if (!(await fromKept(page))) return "it did not come from its copy";
          const [bar, top] = await page.evaluate<[string, string]>("window.bar");
          if (bar !== top) return `${theme}, chosen ${chosen}: the bar is ${bar}, the top ${top}`;
          seen.push(bar);
        }
      }
      const [dark, light, bright, night] = seen;
      return dark === night && light === bright && dark !== light ? null : seen.join("; ");
    },
  ),
  check(
    "R473: Add site, a refused name, Mark the day, a refused mark, its removal and Remove each work and empty what is kept",
    async (page, context) => {
      const { proxy } = context;
      const added = "/sites/kept.example.com";
      const submit = (form: string, fields: Record<string, string>) =>
        page.evaluate(`(() => { const form = document.querySelector(decodeURIComponent("${encodeURIComponent(form)}"));
          for (const [name, value] of new URLSearchParams("${new URLSearchParams(fields)}")) form.elements[name].value = value;
          setTimeout(() => form.requestSubmit()); })()`);
      const steps: readonly [string, string, string, Record<string, string>, string][] = [
        [
          "a refused name",
          "/add",
          "form",
          { host: "no name" },
          `document.querySelector(".err:not(:empty)")`,
        ],
        [
          "Add site",
          "/add",
          "form",
          { host: "kept.example.com" },
          `location.pathname === "/add/snippet/kept.example.com"`,
        ],
        [
          "a refused mark",
          `${SITE}/marks`,
          "#mark-form",
          { text: "Early", day: "2020-01-01" },
          `document.querySelector("#mark-form .err:not(:empty)")`,
        ],
        [
          "Mark the day",
          `${SITE}/marks`,
          "#mark-form",
          { text: "Launch day", day: "2026-12-18" },
          `document.querySelector("#marks-list")?.textContent.includes("Launch day")`,
        ],
        [
          "the mark's removal",
          SITE,
          "#marks-list",
          {},
          `location.pathname === "${SITE}" && !document.querySelector("#marks-list")`,
        ],
        ["Remove", `${added}/remove`, REMOVE_FORM, {}, `document.body.dataset.screen === "home"`],
      ];
      for (const [what, path, form, fields, done] of steps) {
        await visit(page, context, "/");
        if (path !== SITE) await page.navigate(`${proxy.url}${path}`);
        else await visit(page, context, path);
        const before = Date.now();
        // The form's own copy is a trap: were it answered from there, the change would not show.
        proxy.answer = async (req, _url, pass) => {
          // Only the form and the page load are answered, so nothing new is kept.
          const read = req.method === "GET" && req.headers.get("sec-fetch-mode") !== "navigate";
          if (isPage(req) && read) return new Response("", { status: 503 });
          return pass();
        };
        const button =
          form === "#marks-list"
            ? page.evaluate(
                `setTimeout(() => document.querySelector("#marks-list button").click()), true`,
              )
            : submit(form, fields);
        await button;
        await page.waitFor(`document.readyState === "complete" && (${done})`, what);
        if (await fromKept(page)) return `${what}: the page came from a kept screen`;
        const kept = await keptIn(page);
        if (kept.length > 0) return `${what}: kept ${kept.map((k) => k.path).join(" ")}`;
        const post = proxy.seen.filter((r) => r.method === "POST").length;
        if (post === 0 || Date.now() < before) return `${what}: nothing was posted`;
        proxy.answer = null;
        proxy.seen = [];
      }
      return null;
    },
  ),
  check(
    "R473: a switch of the Notifications row empties what is kept, and the row works on a kept screen",
    async (page, context) => {
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: PUSH_STAND_IN,
      })) as { identifier: string };
      const { proxy, store } = context;
      const on = `document.querySelector("#notifications [data-kind=weekly][aria-checked=true][aria-busy=false]") !== null`;
      try {
        await visit(page, context, "/settings");
        await page.navigate(`${proxy.url}/settings`);
        if (!(await fromKept(page))) return "Settings did not come from its copy";
        await drawnSwitches(page);
        await page.waitFor(
          `!document.querySelector("#notifications [data-kind=weekly]").disabled`,
          "the switches",
        );
        await untilKept(page, holds("/settings"), "Settings to be kept again");
        proxy.answer = async (req, _url, pass) =>
          isPage(req) ? new Response("", { status: 503 }) : pass();
        await page.tapOn("#notifications [data-kind=weekly]");
        await page.waitFor(on, "the switch to be on");
        await untilKept(page, (kept) => kept.length === 0, "nothing kept after the switch");
        proxy.answer = null;
        await visit(page, context, "/settings");
        const [settings] = await keptIn(page);
        const device = store.devices()[0];
        const own = await page.evaluate<string>(`localStorage.getItem("vigia-device")`);
        if (device === undefined || !own) return "no device was added";
        const kept = JSON.stringify(settings);
        for (const secret of [own, device.id, device.endpoint, device.auth, device.p256dh])
          if (kept.includes(secret)) return "the kept screen names the device";
        await page.navigate(`${proxy.url}/settings`);
        if (!(await fromKept(page))) return "Settings did not come from its copy again";
        await drawnSwitches(page);
        await page.waitFor(on, "the switch still on, on a kept screen");
        return null;
      } finally {
        for (const device of store.devices()) store.removeDevice(device.id);
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    },
  ),
  check(
    "R473: two tabs: what the other asked for before or during a post does not come back as the form's page",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, SITE);
      const second = await page.tab();
      try {
        // Both count as looked at, as in two windows side by side.
        for (const one of [page, second.page])
          await one.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await second.page.navigate(`${proxy.url}${SITE}`);
        await untilKept(page, holds(SITE), "the site to be kept");
        await page.navigate(`${proxy.url}${SITE}/marks`);
        await pause(300);
        // The post takes a while; the other tab asks for the site before it and again during it.
        let late: (() => void) | undefined;
        const held = new Promise<void>((done) => {
          late = done;
        });
        let first = true;
        let taken = false;
        proxy.answer = async (req, _url, pass) => {
          if (req.method === "POST") {
            await pause(3_000);
            taken = true;
            return pass();
          }
          if (isPage(req) && req.headers.get("sec-fetch-mode") !== "navigate" && first) {
            first = false;
            const old = await pass();
            await held;
            return old;
          }
          return pass();
        };
        const again = `dispatchEvent(new Event("online"))`;
        // Figures younger than 5 s are not asked for again: the real clock has to pass them.
        await pause(5_100);
        await second.page.evaluate(again);
        await pause(150);
        await page.evaluate(`(() => { const form = document.querySelector("#mark-form");
          form.elements.text.value = "Two tabs"; form.elements.day.value = "2026-12-10";
          setTimeout(() => form.requestSubmit()); })()`);
        await pause(300);
        late?.();
        await pause(200);
        const before = await keptIn(second.page);
        if (before.length > 0) return "an answer asked for before the post was kept";
        // Loaded and kept during the post: the server has not taken it yet.
        await second.page.navigate(`${proxy.url}${SITE}`);
        await untilKept(second.page, holds(SITE), "the other tab's copy");
        if (taken) return "the post was over too soon to prove anything";
        await page.waitFor(
          `document.readyState === "complete" && document.querySelector("#marks-list")?.textContent.includes("Two tabs")`,
          "the mark on the page the form led to",
        );
        if (await fromKept(page)) return "the form's page came from a kept screen";
        await untilKept(
          page,
          (kept) => kept.length === 1 && Boolean(kept[0]?.text.includes("Two tabs")),
          "the new copy",
        );
        return null;
      } finally {
        const site = context.store.sites().find((s) => s.host === "example.com");
        if (site) context.store.removeMark(site.id, "2026-12-10");
        await second.end();
        await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      }
    },
  ),
  check(
    "R473: two tabs that each send a form, one taken during the other: each comes to its own page from the server",
    async (page, context) => {
      const { proxy, store } = context;
      const mark = (text: string, day: string) =>
        `(() => { const form = document.querySelector("#mark-form");
          form.elements.text.value = "${text}"; form.elements.day.value = "${day}";
          setTimeout(() => form.requestSubmit()); })()`;
      const shows = (text: string) =>
        `document.readyState === "complete" && document.querySelector("#marks-list")?.textContent.includes("${text}")`;
      await visit(page, context, SITE);
      const second = await page.tab();
      try {
        for (const one of [page, second.page])
          await one.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        for (const one of [page, second.page]) await one.navigate(`${proxy.url}${SITE}/marks`);
        let slow = true;
        proxy.answer = async (req, _url, pass) => {
          if (req.method === "POST" && slow) {
            slow = false;
            await pause(2_500);
          }
          return pass();
        };
        await page.evaluate(mark("Slow one", "2026-12-08"));
        await pause(300);
        if (slow) return "the first form was not sent";
        await second.page.evaluate(mark("Quick one", "2026-12-09"));
        await second.page.waitFor(shows("Quick one"), "the quick form's page");
        await untilKept(second.page, holds(SITE), "the quick form's page to be kept");
        await page.waitFor(shows("Slow one"), "the slow form's page");
        for (const one of [page, second.page])
          if (await fromKept(one)) return "a form's page came from a kept screen";
        return null;
      } finally {
        const site = store.sites().find((s) => s.host === "example.com");
        for (const day of ["2026-12-08", "2026-12-09"]) if (site) store.removeMark(site.id, day);
        await second.end();
        await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      }
    },
  ),
  check(
    "R470a: a store that stops answering once the screen is found does not hold up its files",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, "/");
      const worker = await page.worker(`${proxy.url}/worker.js`);
      try {
        // Every step that writes stays open for 15 s, and what comes after it waits.
        await worker.evaluate(`(() => { const real = IDBDatabase.prototype.transaction;
          const end = Date.now() + 15_000;
          IDBDatabase.prototype.transaction = function (names, mode) {
            const step = real.call(this, names, mode);
            const hold = () => { if (Date.now() < end) step.objectStore("notes").get("none").onsuccess = hold; };
            if (mode === "readwrite") hold();
            return step; }; })()`);
        const from = Date.now();
        await page.navigate(`${proxy.url}/`);
        const took = Date.now() - from;
        if (!(await fromKept(page))) return "it did not come from its copy";
        return took < 3_000 ? null : `it took ${took} ms`;
      } finally {
        await worker
          .evaluate("indexedDB.databases().then(() => { registration.unregister(); })")
          .catch(() => {});
        worker.close();
      }
    },
  ),
  check(
    "R470: a screen fetched ahead before the worker was there is kept once it is shown",
    async (page, context) => {
      const { proxy } = context;
      // The worker comes only when the pages a tap can reach are at hand.
      let come: (() => void) | undefined;
      const held = new Promise<void>((done) => {
        come = done;
      });
      proxy.answer = async (_req, url, pass) => {
        if (url.pathname === "/worker.js") await held;
        return pass();
      };
      await page.navigate(`${proxy.url}/`);
      await until(() => asksOf(context, SITE) === 1, "the site to be fetched ahead");
      await pause(300);
      come?.();
      await untilKept(page, holds("/"), "Home to be kept");
      await page.tapOn(`a.site[href="${SITE}"]`);
      await untilKept(page, holds(SITE), "the site to be kept");
      return asksOf(context, SITE) === 1 ? null : "it was asked for again";
    },
  ),
  check(
    "R470: of 31 screens shown, one after another in place, the last 30 are kept",
    async (page, context) => {
      await visit(page, context, "/");
      for (let back = 1; back <= 30; back += 1) {
        await page.evaluate(`(() => { const link = document.querySelector(".lengths a:not([aria-current])");
          link.href = "/?back=${back}"; link.click(); })()`);
        await page.waitFor(`location.search === "?back=${back}"`, `screen ${back}`);
        await untilKept(page, holds(`/?back=${back}`), `screen ${back} to be kept`);
      }
      const kept = await keptIn(page);
      if (kept.length !== 30) return `${kept.length} are kept`;
      return kept.some((k) => k.path === "/") ? "the first is still kept" : null;
    },
  ),
  check(
    "R471: a copy of 8 days is not shown and is deleted; one of 6 days is shown",
    async (page, context) => {
      const { proxy } = context;
      const age = (days: number) =>
        page.evaluate(
          inKept(`for (const s of await got(screens.getAll())) screens.put({ ...s, at: s.at - ${days * DAY} });
            return 1;`),
        );
      for (const [days, shown] of [
        [6, true],
        [8, false],
      ] as const) {
        await visit(page, context, SITE);
        await visit(page, context, "/");
        await age(days);
        proxy.answer = async (req, _url, pass) =>
          isPage(req) && req.headers.get("sec-fetch-mode") !== "navigate"
            ? new Response("", { status: 503 })
            : pass();
        await page.navigate(`${proxy.url}/`);
        if ((await fromKept(page)) !== shown) return `${days} days old: shown is not ${shown}`;
        await untilKept(page, (kept) => kept.length === (shown ? 2 : 0), `${days} days: the rest`);
        proxy.answer = null;
      }
      return null;
    },
  ),
  check(
    "R470d: without one of its files a kept screen is not shown; a file of another version is not kept",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, "/");
      await page.evaluate(
        inKept(`const [one] = await got(files.getAllKeys()); files.delete(one); return 1;`),
      );
      await visit(page, context, "/");
      if (await fromKept(page)) return "it was shown without a file";
      await page.navigate(`${proxy.url}/`);
      if (!(await fromKept(page))) return "it is not shown though its files are back";
      await fresh(page, context);
      // From the browser's cache the right version would come.
      await page.send("Network.clearBrowserCache");
      proxy.answer = async (_req, url, pass) => {
        const answer = await pass();
        if (!url.pathname.endsWith("app.css")) return answer;
        const headers = new Headers(answer.headers);
        headers.set("etag", '"another"');
        headers.set("cache-control", "no-cache");
        return new Response(answer.body, { headers });
      };
      await page.navigate(`${proxy.url}/`);
      await page.waitFor("navigator.serviceWorker.controller", "the worker");
      await pause(1_000);
      return (await keptIn(page)).length === 0
        ? null
        : "kept with a style sheet of another version";
    },
  ),
  check(
    "R470: Add site, its snippet, Not found and a form with an error are not kept",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, "/");
      for (const path of [
        "/add",
        "/add/snippet/example.com",
        `${SITE}/marks`,
        `${SITE}/remove`,
        "/nowhere",
      ]) {
        await page.navigate(`${proxy.url}${path}`);
        await pause(500);
      }
      await visit(page, context, SITE);
      await page.navigate(`${proxy.url}${SITE}/marks`);
      await page.evaluate(`(() => { const form = document.querySelector("#mark-form");
        form.elements.text.value = "Early"; form.elements.day.value = "2020-01-01";
        setTimeout(() => form.requestSubmit()); })()`);
      await page.waitFor(`document.querySelector("#mark-form .err:not(:empty)")`, "the refusal");
      await pause(1_000);
      if (
        !(await page.evaluate<boolean>(
          `document.querySelector("#mark-form .err:not(:empty)") !== null`,
        ))
      )
        return "the error is gone";
      const kept = await keptIn(page);
      return kept.length === 0 ? null : `kept: ${kept.map((k) => k.path).join(" ")}`;
    },
  ),
  check(
    "R421: a text half written on a kept screen stays when the newer figures arrive; they show once it is empty",
    async (page, context) => {
      const { proxy, store } = context;
      const site = store.sites().find((s) => s.host === "example.com");
      if (site === undefined) return "no site";
      const day = "2026-12-14";
      await visit(page, context, SITE);
      store.setMark(site.id, { day, text: "From elsewhere" });
      try {
        proxy.answer = async (_req, url, pass) => {
          if (url.pathname === SITE) await pause(1_200);
          return pass();
        };
        await opens(page, `${proxy.url}${SITE}`);
        if (!(await fromKept(page))) return "it did not come from its copy";
        await borrow(page, `${SITE}/marks`, "#mark-form");
        await page.evaluate(TYPED("Half a tex"));
        await pause(1_800);
        const text = await page.evaluate<string>(`document.querySelector("#mark-text").value`);
        if (text !== "Half a tex") return `the text is "${text}"`;
        await page.evaluate(TYPED(""));
        await page.evaluate(LOOK_AGAIN);
        await page.waitFor(`document.body.textContent.includes("From elsewhere")`, "the update");
        proxy.answer = null;
        await visit(page, context, SITE);
        const kept = await keptIn(page);
        if (!kept.some((k) => k.text.includes("From elsewhere"))) return "the new copy is not kept";
        return kept.some((k) => k.text.includes("Half a tex")) ? "what was typed is kept" : null;
      } finally {
        store.removeMark(site.id, day);
      }
    },
  ),
  check(
    "R470a: a link from another site passes a proxy that allows such requests only for documents",
    async (page, context) => {
      const { proxy } = context;
      const away = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () =>
          new Response(`<!DOCTYPE html><a href="${proxy.url}${SITE}">Vigia</a>`, {
            headers: { "content-type": "text/html" },
          }),
      });
      proxy.answer = async (req, _url, pass) => {
        const says = (name: string) => req.headers.get(`sec-fetch-${name}`);
        const refused =
          says("site") === "cross-site" &&
          (says("dest") !== "document" || says("mode") !== "navigate");
        return refused ? other(403) : pass();
      };
      try {
        await visit(page, context, "/");
        for (const kept of [false, true]) {
          proxy.seen = [];
          // Another site to the browser: localhost is not 127.0.0.1.
          await page.navigate(`http://localhost:${away.port}/`);
          await page.tapOn("a");
          await page.waitFor(
            `document.readyState === "complete" && document.body.dataset.screen === "site"`,
            "the site",
          );
          if ((await fromKept(page)) !== kept) return `from its copy: not ${kept}`;
          const asked = proxy.seen.filter((r) => r.path === SITE && r.site === "cross-site");
          if (asked.length !== 1 || asked[0]?.dest !== "document" || asked[0].mode !== "navigate")
            return `the browser asked ${JSON.stringify(asked)}`;
          await untilKept(page, holds(SITE), "the site to be kept");
        }
        return null;
      } finally {
        await away.stop(true);
      }
    },
  ),
  check(
    "R470a: an answer that is not the dashboard's is passed on and empties what is kept; one of 500 does not",
    async (page, context) => {
      const { proxy } = context;
      const cases: readonly [string, Answer, boolean][] = [
        [
          "a redirect",
          async (_req, url) =>
            url.pathname === "/sign-in" ? other() : Response.redirect(`${proxy.url}/sign-in`, 302),
          true,
        ],
        ["401", async () => other(401), true],
        ["403", async () => other(403), true],
        ["its own page", async () => other(200), true],
        ["502", async () => other(502), false],
      ];
      for (const preload of [true, false]) {
        for (const [what, answer, emptied] of cases) {
          await visit(page, context, "/");
          // Without a request of the browser's own the worker asks itself, and judges the same.
          await page.evaluate(
            `navigator.serviceWorker.ready.then((r) => r.navigationPreload.${preload ? "enable" : "disable"}())`,
          );
          proxy.answer = async (req, url, pass) => (isPage(req) ? answer(req, url, pass) : pass());
          await page.navigate(`${proxy.url}${SITE}`);
          const title = await page.evaluate<string>("document.title");
          if (title !== "Sign in") return `${what}: the page shown is "${title}"`;
          await pause(100);
          const left = (await keptIn(page)).length;
          if ((left === 0) !== emptied) return `${what}, preload ${preload}: ${left} kept`;
          proxy.answer = null;
        }
      }
      return null;
    },
  ),
  check(
    "R476, R475, R470b: no worker on sample data, without a secure connection or without navigation preload",
    async (page, context) => {
      const { proxy, sample } = context;
      const cases: readonly [string, string, string][] = [
        ["sample data", sample, ""],
        [
          "no secure connection",
          proxy.url,
          `Object.defineProperty(window, "isSecureContext", { value: false })`,
        ],
        ["no workers", proxy.url, "delete Navigator.prototype.serviceWorker"],
        [
          "no navigation preload",
          proxy.url,
          "delete ServiceWorkerRegistration.prototype.navigationPreload",
        ],
        [
          "refused",
          proxy.url,
          `navigator.serviceWorker.register = async () => { throw new DOMException("no", "SecurityError"); }`,
        ],
      ];
      for (const [what, url, source] of cases) {
        const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
          source,
        })) as { identifier: string };
        try {
          await page.navigate(`${url}/`);
          await pause(500);
          // The links open in place as ever.
          await page.evaluate("window.stayed = true");
          await page.tapOn(`a.site[href="${SITE}"]`);
          await page.waitFor(`document.body.dataset.screen === "site"`, `${what}: the site`);
          if (!(await page.evaluate<boolean>("window.stayed === true")))
            return `${what}: a page was loaded`;
        } finally {
          await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        }
        // Looked at from a page that has it all, but runs none of the dashboard's script.
        await page.navigate(`${url}/health`);
        const left = await page.evaluate<number>(
          `navigator.serviceWorker.getRegistrations().then(async (all) => all.length + (await indexedDB.databases()).length)`,
        );
        if (left !== 0) return `${what}: a worker is registered or something is kept`;
      }
      return null;
    },
  ),
  check(
    "R470: a worker that only shows notifications is replaced in its registration, which keeps its notifications",
    async (page, context) => {
      const { proxy } = context;
      const now = new TextDecoder().decode(loadAssets().get("/worker.js")?.body);
      // The worker as it was before it answered page loads.
      const [before = ""] = now.split("// A new version takes over at once");
      if (before === now || before.length < 1_000) return "the older worker could not be made";
      proxy.answer = async (_req, url, pass) =>
        url.pathname === "/worker.js"
          ? new Response(before, { headers: { "content-type": "text/javascript" } })
          : pass();
      await page.send("Browser.grantPermissions", {
        origin: proxy.url,
        permissions: ["notifications"],
      });
      try {
        await page.navigate(`${proxy.url}/`);
        await page.evaluate(`(async () => { await navigator.serviceWorker.register("/worker.js");
          const r = await navigator.serviceWorker.ready;
          await r.showNotification("Weekly summary", { tag: "kept" }); })()`);
        proxy.answer = null;
        await visit(page, context, "/");
        const seen = await page.evaluate<{ all: number; shown: string }>(`(async () => {
          const all = await navigator.serviceWorker.getRegistrations();
          return { all: all.length, shown: (await all[0].getNotifications()).map((n) => n.tag).join() }; })()`);
        if (seen.all !== 1) return `${seen.all} registrations`;
        return seen.shown === "kept" ? null : "its notification is gone";
      } finally {
        await page.send("Browser.resetPermissions").catch(() => {});
      }
    },
  ),
];

/**
 * Version 2.2.1 on its own seeded store, from its tag; a clone without the tag asks for it first.
 * The process ends with `stop`.
 */
async function startOlder(root: string): Promise<{ url: string; stop(): Promise<void> }> {
  const TAG = "refs/tags/v2.2.1";
  const run = async (what: string, command: string[], input?: Blob) => {
    const { exited, stdout } = Bun.spawn(command, {
      ...(what === "unpack" ? { cwd: root } : {}),
      stdin: input ?? "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(stdout).blob();
    return { ok: (await exited) === 0, out };
  };
  if (!(await run("look", ["git", "rev-parse", "--verify", "--quiet", TAG])).ok)
    await run("fetch", ["git", "fetch", "--depth=1", "--no-tags", "origin", `${TAG}:${TAG}`]);
  const archive = await run("read", ["git", "archive", "--format=tar", TAG, "src", "package.json"]);
  if (!archive.ok) throw new Error("the tag v2.2.1 is not here and could not be fetched");
  if (!(await run("unpack", ["tar", "-xf", "-"], archive.out)).ok)
    throw new Error("2.2.1 could not be unpacked");
  const spare = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const { port } = spare;
  await spare.stop(true);
  const older = Bun.spawn([process.execPath, "src/preview.ts"], {
    cwd: root,
    env: { ...process.env, VIGIA_PREVIEW_PORT: String(port) },
    stdout: "ignore",
    stderr: "ignore",
  });
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    older.kill();
    await older.exited;
  };
  const end = Date.now() + 30_000;
  while (Date.now() < end && older.exitCode === null) {
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return { url, stop };
    await pause(100);
  }
  await stop();
  throw new Error("2.2.1 did not start");
}

/** The screens kept on the device: a dashboard behind a proxy, and one of sample data. */
export const keptScreen: Screen<Context> = {
  name: "kept",
  async start(root) {
    const at = join(root, "older");
    mkdirSync(at, { recursive: true });
    const older = await startOlder(at);
    const away = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => other() });
    const store = seeded(PREVIEW_NOW);
    const server = serve(store, PREVIEW_NOW, { pushContact: true });
    const sample = serve(store, PREVIEW_NOW, { preview: true });
    const own = `http://127.0.0.1:${server.port}`;
    const proxy = new Between(own);
    return {
      context: {
        store,
        proxy,
        own,
        sample: `http://127.0.0.1:${sample.port}`,
        older: older.url,
        away: `http://localhost:${away.port}/`,
      },
      async stop() {
        await older.stop();
        await away.stop(true);
        await proxy.stop();
        await server.stop(true);
        await sample.stop(true);
        store.close();
      },
    };
  },
  checks: CHECKS,
};

if (import.meta.main) await runScreen(keptScreen);
