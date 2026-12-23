// Drives the screens kept on the device (R470 to R473, R475, R476) in a headless Chromium: the
// seeded sites, not marked as sample data, behind a stand-in for a reverse proxy that can be stopped,
// slowed, or made to answer in the dashboard's place. One PASS or FAIL line per behaviour; exits 1 on
// a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run kept

import type { Server } from "bun";
import { PREVIEW_NOW } from "../src/preview";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { loadAssets } from "../src/reporting/ui/assets";
import type { Store } from "../src/store";
import { type Page, pause } from "./browser";
import { openRow, PUSH_STAND_IN } from "./push-stand-in";
import { type Check, runScreen, type Screen } from "./screen";
import { seeded, serve } from "./states";
import { sizeTo } from "./views";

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

  constructor(private readonly target: string) {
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
  /** The same sites as sample data, on an origin of its own. */
  readonly sample: string;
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
/** The last-hit slot shown. */
const SLOT = `([...document.querySelectorAll(".live, [data-last]")].find((s) => s.getClientRects().length > 0)?.textContent ?? "")`;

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

const CHECKS: readonly Check<Context>[] = [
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
    "R470c: with the server stopped a kept screen opens whole and says when its figures were read; another address is the browser's",
    async (page, context) => {
      const { proxy } = context;
      await visit(page, context, SITE);
      await visit(page, context, "/");
      const at = (await keptIn(page)).find((k) => k.path === "/")?.at ?? 0;
      await page.send("Network.enable");
      await page.send("Network.clearBrowserCache");
      await proxy.stop();
      try {
        for (const path of ["/", SITE]) {
          if (!(await opens(page, `${proxy.url}${path}`))) return `${path} did not open`;
          await page.waitFor(`${SLOT}.startsWith("No connection · ")`, `${path}: the slot`);
        }
        await opens(page, `${proxy.url}/`);
        await page.waitFor(`${SLOT}.startsWith("No connection · ")`, "Home's slot");
        const time = new Date(at).toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
        });
        const said = await page.evaluate<string>(SLOT);
        if (said !== `No connection · ${time}`) return `it says "${said}"`;
        const whole = await page.evaluate<boolean>(
          `document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status === "loaded").length === 2 &&
            getComputedStyle(document.querySelector(".tabbar")).position === "fixed")`,
        );
        if (!whole) return "a style or a font is missing";
        // Read two days ago: the day is said, as in 2.2.
        await page.evaluate(
          inKept(`const home = await got(screens.get(location.origin + "/"));
            screens.put({ ...home, at: home.at - ${2 * DAY} }); return 1;`),
        );
        await opens(page, `${proxy.url}/`);
        await page.waitFor(`/^No connection · \\d+ [A-Z][a-z]+$/.test(${SLOT})`, "the day");
        if (await opens(page, `${proxy.url}/sites/docs.example.com`))
          return "an address never shown opened";
      } finally {
        proxy.start();
        await page.send("Network.disable");
      }
      await page.navigate(`${proxy.url}/`);
      await page.waitFor(`${SLOT}.startsWith("Last hit")`, "the last hit, back online");
      return null;
    },
  ),
  check(
    "R473: Add site, a refused name, Mark the day, a refused mark, its removal and Remove each work and empty what is kept",
    async (page, context) => {
      const { proxy } = context;
      const added = "/sites/kept.example.com";
      const submit = (form: string, fields: Record<string, string>) =>
        page.evaluate(`(() => { const form = document.querySelector(decodeURIComponent("${encodeURIComponent(form)}"));
          const fields = JSON.parse(decodeURIComponent("${encodeURIComponent(JSON.stringify(fields))}"));
          for (const name in fields) form.elements[name].value = fields[name];
          setTimeout(() => form.requestSubmit()); })()`);
      const steps: readonly [string, string, string, Record<string, string>, string][] = [
        ["a refused name", "/add", "form", { host: "no name" }, `document.querySelector(".err")`],
        [
          "Add site",
          "/add",
          "form",
          { host: "kept.example.com" },
          `location.pathname === "/add/snippet/kept.example.com"`,
        ],
        [
          "a refused mark",
          SITE,
          "#mark-form",
          { text: "Early", day: "2020-01-01" },
          `document.querySelector("#mark-form .err")`,
        ],
        [
          "Mark the day",
          SITE,
          "#mark-form",
          { text: "Launch day", day: "2026-12-18" },
          `document.querySelector(".notes")?.textContent.includes("Launch day")`,
        ],
        [
          "the mark's removal",
          SITE,
          "#marks-list",
          {},
          `location.pathname === "${SITE}" && !document.querySelector(".notes")`,
        ],
        [
          "Remove",
          added,
          `form[action*="/remove"]:not(#marks-list)`,
          {},
          `document.body.dataset.screen === "home"`,
        ],
      ];
      for (const [what, path, form, fields, done] of steps) {
        await visit(page, context, "/");
        if (path === "/add") await page.navigate(`${proxy.url}/add`);
        else await visit(page, context, path);
        const before = Date.now();
        // The form's own copy is a trap: were it answered from there, the change would not show.
        proxy.answer = async (req, _url, pass) => {
          // Only the page load is answered, so nothing new is kept.
          if (isPage(req) && req.headers.get("sec-fetch-mode") !== "navigate")
            return new Response("", { status: 503 });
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
      const on = `document.querySelector("#notifications [data-kind=weekly]").getAttribute("aria-checked") === "true"`;
      try {
        await visit(page, context, "/");
        await page.navigate(`${proxy.url}/`);
        if (!(await fromKept(page))) return "Home did not come from its copy";
        await openRow(page);
        await page.waitFor(
          `!document.querySelector("#notifications [data-kind=weekly]").disabled`,
          "the switches",
        );
        await untilKept(page, holds("/"), "Home to be kept again");
        proxy.answer = async (req, _url, pass) =>
          isPage(req) ? new Response("", { status: 503 }) : pass();
        await page.tapOn("#notifications [data-kind=weekly]");
        await page.waitFor(on, "the switch to be on");
        await untilKept(page, (kept) => kept.length === 0, "nothing kept after the switch");
        proxy.answer = null;
        await visit(page, context, "/");
        const [home] = await keptIn(page);
        const device = store.devices()[0];
        const own = await page.evaluate<string>(`localStorage.getItem("vigia-device")`);
        if (device === undefined || !own) return "no device was added";
        const kept = JSON.stringify(home);
        for (const secret of [own, device.id, device.endpoint, device.auth, device.p256dh])
          if (kept.includes(secret)) return "the kept screen names the device";
        await page.navigate(`${proxy.url}/`);
        if (!(await fromKept(page))) return "Home did not come from its copy again";
        await openRow(page);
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
          `document.readyState === "complete" && document.querySelector(".notes")?.textContent.includes("Two tabs")`,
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
        `document.readyState === "complete" && document.querySelector(".notes")?.textContent.includes("${text}")`;
      await visit(page, context, SITE);
      const second = await page.tab();
      try {
        for (const one of [page, second.page])
          await one.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await second.page.navigate(`${proxy.url}${SITE}`);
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
    "R470: of 31 screens shown, one after another in place, the last 30 are kept",
    async (page, context) => {
      await visit(page, context, "/");
      for (let back = 1; back <= 30; back += 1) {
        await page.evaluate(`(() => { const link = document.querySelector(".tabs a:not([aria-current])");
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
      for (const path of ["/add", "/add/snippet/example.com", "/nowhere"]) {
        await page.navigate(`${proxy.url}${path}`);
        await pause(500);
      }
      await visit(page, context, SITE);
      await page.evaluate(`(() => { const form = document.querySelector("#mark-form");
        form.elements.text.value = "Early"; form.elements.day.value = "2020-01-01";
        setTimeout(() => form.requestSubmit()); })()`);
      await page.waitFor(`document.querySelector("#mark-form .err")`, "the refusal");
      await pause(1_000);
      if (!(await page.evaluate<boolean>(`document.querySelector("#mark-form .err") !== null`)))
        return "the error is gone";
      const kept = await keptIn(page);
      return kept.length === 0 ? null : `kept: ${kept.map((k) => k.path).join(" ")}`;
    },
  ),
  check(
    "R421: a text half written on a kept screen stays when the newer figures arrive",
    async (page, context) => {
      const { proxy, store } = context;
      const site = store.sites().find((s) => s.host === "example.com");
      if (site === undefined) return "no site";
      const day = "2026-12-14";
      await visit(page, context, SITE);
      store.setMark(site.id, { day, text: "From elsewhere" });
      try {
        proxy.answer = async (_req, _url, pass) => {
          await pause(800);
          return pass();
        };
        await opens(page, `${proxy.url}${SITE}`);
        if (!(await fromKept(page))) return "it did not come from its copy";
        await page.evaluate(`document.querySelector("#mark-text").value = "Half a tex", true`);
        await page.waitFor(`document.body.textContent.includes("From elsewhere")`, "the update");
        const text = await page.evaluate<string>(`document.querySelector("#mark-text").value`);
        if (text !== "Half a tex") return `the text is "${text}"`;
        const kept = await untilKept(
          page,
          (all) => all.some((k) => k.text.includes("From elsewhere")),
          "the new copy",
        );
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
          await page.tapOn(`nav.cards a[href="${SITE}"]`);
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

/** The screens kept on the device: a dashboard behind a proxy, and one of sample data. */
export const keptScreen: Screen<Context> = {
  name: "kept",
  async start() {
    const store = seeded(PREVIEW_NOW);
    const server = serve(store, PREVIEW_NOW, { pushContact: true });
    const sample = serve(store, PREVIEW_NOW, { preview: true });
    const proxy = new Between(`http://127.0.0.1:${server.port}`);
    return {
      context: { store, proxy, sample: `http://127.0.0.1:${sample.port}` },
      async stop() {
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
