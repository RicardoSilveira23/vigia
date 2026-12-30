// Drives the notification switches of Settings (R451, R452, R459 to R459g, R544a) in a headless
// Chromium: the switches by touch, mouse and keys, every reason for them to be off, what is refused,
// and the service worker with a message signed, encrypted and sent by Vigia's own sender. The
// browser's push calls and the push service are stand-ins; nothing leaves the machine. One PASS or
// FAIL line per behaviour; exits 1 on a FAIL, 2 without a browser.
//
//   VIGIA_BROWSER=<path of the browser> bun run notify [--shots <dir>]

import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import type { Server } from "bun";
import { createLogger } from "../src/errors/logger";
import { recordOutcome } from "../src/ingest/devices";
import { PREVIEW_NOW } from "../src/preview";
import { createSender } from "../src/push";
import { receiver, startPushService } from "../src/push/testing/stand-ins";
import type { Store } from "../src/store";
import type { Page } from "./browser";
import { drawnSwitches, PUSH_STAND_IN } from "./push-stand-in";
import { type Check, runScreen, type Screen } from "./screen";
import { seeded, serve } from "./states";
import { sizeTo, THEMES, themeTo } from "./views";

interface Context {
  readonly store: Store;
  /** With a contact, without one, and on sample data. */
  readonly on: string;
  readonly bare: string;
  readonly sample: string;
}

const PUSH_HOST = "fcm.googleapis.com";
/** The one line under the switches, and what it says when nothing is in the way (R544a). */
const LINE = "#notifications [role=status]";
const WHEN = "Sent to this device, never between 22:00 and 08:00.";

/** What Settings shows: its switches as "on", "off" or "disabled", and the line under them. */
interface Row {
  readonly weekly: string;
  readonly busy: string;
  readonly says: string;
}

const rowOf = (page: Page) =>
  page.evaluate<Row>(`(() => {
    const row = document.querySelector("#notifications");
    const said = (kind) => { const b = row.querySelector("[data-kind=" + kind + "]");
      const on = b.getAttribute("aria-checked") === "true";
      return b.disabled ? (on ? "disabled on" : "disabled") : on ? "on" : "off"; };
    return { weekly: said("weekly"), busy: said("busy"), says: row.querySelector("[role=status]").innerText };
  })()`);

const settled = (page: Page) =>
  page.waitFor(
    `[...document.querySelectorAll("#notifications [data-kind]")].every((b) => b.getAttribute("aria-busy") === "false")`,
    "the switch to settle",
  );

/** Waits until the switches read so and none is on its way: a pressed one shows its new state at once. */
const until = (page: Page, weekly: string, busy: string) =>
  page.waitFor(
    `(() => { const said = (k) => { const b = document.querySelector("#notifications [data-kind=" + k + "]");
      return b.getAttribute("aria-busy") !== "false" ? "busy" : b.disabled ? "disabled" :
        b.getAttribute("aria-checked") === "true" ? "on" : "off"; };
      return said("weekly") === "${weekly}" && said("busy") === "${busy}"; })()`,
    `weekly ${weekly}, busy ${busy}`,
  );

/** Every device gone from the server; Settings loaded anew as a browser never seen. */
async function fresh(page: Page, context: Context, url = context.on, before = ""): Promise<void> {
  for (const device of context.store.devices()) context.store.removeDevice(device.id);
  await page.navigate(`${url}/settings`);
  await page.evaluate(`localStorage.clear(); ${before}; true`);
  await page.navigate(`${url}/settings`);
  await drawnSwitches(page);
  await settled(page);
}

const kindAt = (kind: "weekly" | "busy") => `#notifications [data-kind=${kind}]`;

async function clickOn(page: Page, selector: string): Promise<void> {
  const box = await page.box(selector);
  await page.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** A page script run before every load, until `stop`. */
async function inject(page: Page, source: string): Promise<() => Promise<void>> {
  const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  return async () => {
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  };
}

/** A check run with the push stand-in in every page it loads, and nothing left behind. */
const withPush = (
  what: string,
  run: (page: Page, context: Context) => Promise<string | null>,
): Check<Context> => ({
  what,
  run: async (page, context) => {
    const stop = await inject(page, PUSH_STAND_IN);
    try {
      return await run(page, context);
    } finally {
      await stop();
      await page.evaluate("localStorage.clear()").catch(() => {});
      await sizeTo(page, 1280);
    }
  },
});

const REASONS: readonly {
  readonly why: string;
  readonly says: RegExp;
  readonly at?: "bare" | "sample";
  readonly script?: string;
}[] = [
  { why: "no contact set", says: /VIGIA_PUSH_CONTACT/, at: "bare" },
  { why: "sample data", says: /sample data/, at: "sample" },
  {
    why: "no secure connection",
    says: /secure connection/,
    script: `Object.defineProperty(window, "isSecureContext", { value: false })`,
  },
  {
    why: "an iPhone outside the Home Screen",
    says: /Home Screen/,
    script: `Object.defineProperty(Navigator.prototype, "userAgent", { get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)" });
      delete window.PushManager; delete window.Notification;`,
  },
  {
    why: "a browser without notifications",
    says: /does not take notifications/,
    script: "delete window.PushManager",
  },
  {
    why: "permission refused",
    says: /blocks notifications/,
    script: `Object.defineProperty(Notification, "permission", { get: () => "denied" })`,
  },
];

const CHECKS: readonly Check<Context>[] = [
  withPush(
    "390 touch: the first switch adds the device, both stay on over a load, the last one off removes it",
    async (page, context) => {
      await sizeTo(page, 390, 2);
      await fresh(page, context);
      const row = await rowOf(page);
      if (row.weekly !== "off" || row.busy !== "off") return `at first ${JSON.stringify(row)}`;
      await page.tapOn(kindAt("weekly"));
      await until(page, "on", "off");
      const [device] = context.store.devices();
      if (device?.origin !== context.on) return `the device keeps the origin ${device?.origin}`;
      if (device.since.weekly === null || device.since.busy !== null) return "the wrong kind is on";
      const calls = await page.evaluate<{
        asked: number;
        gesture: boolean;
        subscribed: { visible: boolean; key: string }[];
      }>("window.__push");
      if (calls.asked !== 1 || !calls.gesture) return "permission was not asked within the tap";
      if (calls.subscribed.length !== 1 || calls.subscribed[0]?.visible !== true)
        return `subscribed ${JSON.stringify(calls.subscribed)}`;
      await page.tapOn(kindAt("busy"));
      await until(page, "on", "on");
      await page.navigate(`${context.on}/settings`);
      await drawnSwitches(page);
      await until(page, "on", "on");
      await page.tapOn(kindAt("weekly"));
      await until(page, "off", "on");
      await page.tapOn(kindAt("busy"));
      await until(page, "off", "off");
      if (context.store.devices().length > 0) return "the device is still kept";
      const left = await page.evaluate<boolean>(
        `Boolean(window.__push.read().subscription) || Boolean(localStorage.getItem("vigia-device"))`,
      );
      return left ? "the browser is still subscribed or keeps the id" : null;
    },
  ),
  withPush("1280 mouse and keys: a click, Space and Enter each turn a switch", async (page, c) => {
    await sizeTo(page, 1280);
    await fresh(page, c);
    await clickOn(page, kindAt("weekly"));
    await until(page, "on", "off");
    await page.evaluate(`document.querySelector("#notifications [data-kind=weekly]").focus()`);
    await page.press("Tab", 9);
    const at = await page.evaluate<string>("document.activeElement.dataset.kind");
    if (at !== "busy") return `Tab reached ${at}`;
    await page.press(" ", 32, " ");
    await until(page, "on", "on");
    await page.press("Enter", 13, "\r");
    await until(page, "on", "off");
    const kept = await page.evaluate<string>("document.activeElement.dataset.kind");
    return kept === "busy" ? null : "the switch lost the focus";
  }),
  {
    what: "each reason that stops notifications shows, the switches off and disabled",
    run: async (page, context) => {
      await sizeTo(page, 390, 2);
      for (const { why, says, at, script } of REASONS) {
        const stop = await inject(page, script ?? "");
        try {
          // Also where a device was added before.
          await page.navigate(`${at === undefined ? context.on : context[at]}/settings`);
          await page.evaluate(`localStorage.setItem("vigia-device", "${"A".repeat(32)}")`);
          await page.navigate(`${at === undefined ? context.on : context[at]}/settings`);
          await drawnSwitches(page);
          const row = await rowOf(page);
          if (row.weekly !== "disabled" || row.busy !== "disabled" || !says.test(row.says))
            return `${why}: ${JSON.stringify(row)}`;
          // The reason stands in the place of the sentence, not beside it.
          if (row.says.includes("22:00")) return `${why}: also says when they come`;
        } finally {
          await stop();
          await page.evaluate("localStorage.clear()");
        }
      }
      return null;
    },
  },
  {
    what: "R506: without script the switches do not show",
    run: async (page, context) => {
      await page.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        await page.navigate(`${context.on}/settings`);
        const shown = await page.evaluate<number>(
          `document.querySelector("#notifications").getClientRects().length`,
        );
        return shown === 0 ? null : "the switches show";
      } finally {
        await page.send("Emulation.setScriptExecutionDisabled", { value: false });
      }
    },
  },
  withPush(
    "permission refused at the question says so; a question closed leaves the switch off and usable",
    async (page, context) => {
      await fresh(page, context, context.on, `localStorage.standin = '{"answer":"default"}'`);
      await clickOn(page, kindAt("busy"));
      await settled(page);
      const closed = await rowOf(page);
      if (closed.busy !== "off" || closed.says !== WHEN) return JSON.stringify(closed);
      await page.evaluate(`window.__push.write({ answer: "denied" })`);
      await clickOn(page, kindAt("busy"));
      await until(page, "disabled", "disabled");
      const { says } = await rowOf(page);
      if (!/blocks notifications/.test(says)) return `it says "${says}"`;
      return context.store.devices().length === 0 ? null : "a device was added";
    },
  ),
  withPush(
    "an 11th device, a push service not allowed, and a browser that will not subscribe say why",
    async (page, context) => {
      const cases: readonly [string, string, RegExp][] = [
        ["another service", `{"service":"https://push.example.com/"}`, /push service/],
        ["no subscription", `{"fails":true}`, /did not work/],
        ["full", "{}", /10 devices/],
      ];
      for (const [name, standin, says] of cases) {
        await fresh(page, context, context.on, `localStorage.standin = '${standin}'`);
        if (name === "full") {
          for (let i = 0; i < 10; i += 1) {
            const { endpoint, p256dh, auth } = receiver(`https://${PUSH_HOST}/fcm/send/full-${i}`);
            const since = { weekly: PREVIEW_NOW, busy: null };
            const more = { origin: context.on, addedAt: PREVIEW_NOW, since, lastSend: null };
            context.store.addDevice({ id: `${i}`, endpoint, p256dh, auth, ...more }, null, 10);
          }
        }
        const before = context.store.devices().length;
        await clickOn(page, kindAt("weekly"));
        await page.waitFor(
          `document.querySelector("${LINE}").innerText !== "${WHEN}"`,
          `the reason (${name})`,
        );
        await settled(page);
        const row = await rowOf(page);
        if (row.weekly !== "off" || row.busy !== "off" || !says.test(row.says))
          return `${name}: ${JSON.stringify(row)}`;
        if (context.store.devices().length !== before) return `${name}: the devices changed`;
        if (await page.evaluate<boolean>("Boolean(window.__push.read().subscription)"))
          return `${name}: the browser stays subscribed`;
      }
      return null;
    },
  ),
  withPush(
    "a last message refused or not answered is said, and the switches stay usable",
    async (page, context) => {
      await fresh(page, context);
      await clickOn(page, kindAt("weekly"));
      await until(page, "on", "off");
      const id = context.store.devices()[0]?.id ?? "";
      for (const [result, says] of [
        ["unanswered", /did not answer/],
        ["refused", /refused/],
        ["taken", /never between 22:00 and 08:00/],
      ] as const) {
        context.store.recordSend(id, result, null);
        await page.navigate(`${context.on}/settings`);
        await drawnSwitches(page);
        await until(page, "on", "off");
        const row = await rowOf(page);
        if (!says.test(row.says)) return `${result}: it says "${row.says}"`;
      }
      return null;
    },
  ),
  withPush(
    "an id the server does not know, or another push address, shows as off; turning on takes its place",
    async (page, context) => {
      await fresh(page, context);
      await clickOn(page, kindAt("weekly"));
      await until(page, "on", "off");
      const first = context.store.devices()[0]?.endpoint;
      await page.evaluate(`(() => { const { subscription, permission } = window.__push.read();
        window.__push.write({ permission, subscription: { ...subscription, endpoint: subscription.endpoint + "x" } }); })()`);
      await page.navigate(`${context.on}/settings`);
      await drawnSwitches(page);
      await until(page, "off", "off");
      await clickOn(page, kindAt("busy"));
      await until(page, "off", "on");
      const devices = context.store.devices();
      if (devices.length !== 1 || devices[0]?.endpoint === first)
        return `${devices.length} devices, the first ${devices[0]?.endpoint === first ? "stayed" : "went"}`;
      context.store.removeDevice(devices[0]?.id ?? "");
      await page.navigate(`${context.on}/settings`);
      await drawnSwitches(page);
      await until(page, "off", "off");
      return null;
    },
  ),
  withPush(
    "a refresh of Settings changes what is new and leaves the switches alone; Settings opened in place has them",
    async (page, context) => {
      await fresh(page, context);
      await clickOn(page, kindAt("weekly"));
      await until(page, "on", "off");
      await page.evaluate(`(() => { window.__row = document.querySelector("#notifications");
        document.querySelector("h1").textContent = "stale";
        const now = Date.now; Date.now = () => now() + 60000; dispatchEvent(new Event("online")); })()`);
      await page.waitFor(`document.querySelector("h1").textContent !== "stale"`, "the refresh");
      const same = await page.evaluate<boolean>(
        `document.querySelector("#notifications") === window.__row`,
      );
      const { weekly } = await rowOf(page);
      if (!same || weekly !== "on") return same ? `Weekly reads ${weekly}` : "they were replaced";
      await clickOn(page, '[data-part=sites] a[href$="/settings"]');
      await page.waitFor(`document.body.dataset.screen === "site-settings"`, "the site's settings");
      await clickOn(page, '.side a[href="/settings"]');
      await page.waitFor(`document.body.dataset.screen === "settings"`, "Settings");
      await drawnSwitches(page);
      await until(page, "on", "off");
      return (await page.evaluate<number>("window.__vigiaBlocked")) === 0
        ? null
        : "the policy blocked something";
    },
  ),
  withPush(
    "a server that does not answer leaves the switches as they were and says so",
    async (page, context) => {
      await fresh(page, context);
      await clickOn(page, kindAt("weekly"));
      await until(page, "on", "off");
      const stop = await inject(
        page,
        `{ const real = window.fetch; window.fetch = (path, init) =>
          window.__silent && String(path).startsWith("/notifications") ? Promise.reject(new TypeError("no")) : real(path, init); }`,
      );
      try {
        await page.navigate(`${context.on}/settings`);
        await drawnSwitches(page);
        await until(page, "on", "off");
        await page.evaluate("window.__silent = true");
        await clickOn(page, kindAt("weekly"));
        await settled(page);
        const row = await rowOf(page);
        if (row.weekly !== "on" || !/did not answer/.test(row.says)) return JSON.stringify(row);
        await page.evaluate("window.__silent = false");
        await clickOn(page, kindAt("weekly"));
        await until(page, "off", "off");
        return (await rowOf(page)).says === WHEN ? null : "the problem stays";
      } finally {
        await stop();
      }
    },
  ),
  withPush(
    "a read answered late does not undo a switch; opening Settings and coming back to it read the device again",
    async (page, context) => {
      const stop = await inject(
        page,
        `{ const real = window.fetch; window.fetch = async (path, init) => {
          const answer = await real(path, init);
          if (window.__hold && String(path) === "/notifications") {
            await new Promise((done) => { window.__hold = done; window.__held = true; });
            setTimeout(() => { window.__late = true; }, 100);
          }
          return answer; }; }`,
      );
      const back = `document.dispatchEvent(new Event("visibilitychange"))`;
      const reopen = async () => {
        await clickOn(page, '[data-part=sites] a[href$="/settings"]');
        await page.waitFor(
          `document.body.dataset.screen === "site-settings"`,
          "the site's settings",
        );
        await clickOn(page, '.side a[href="/settings"]');
        await page.waitFor(`document.body.dataset.screen === "settings"`, "Settings");
      };
      try {
        await fresh(page, context);
        await clickOn(page, kindAt("weekly"));
        await until(page, "on", "off");
        await page.evaluate(`window.__hold = true; ${back}`);
        await page.waitFor("window.__held", "the device to be read on coming back");
        await clickOn(page, kindAt("busy"));
        await until(page, "on", "on");
        await page.evaluate("window.__hold(); window.__hold = null");
        await page.waitFor("window.__late", "the late answer");
        const { busy } = await rowOf(page);
        if (busy !== "on") return `the late answer turned Busy day ${busy}`;
        context.store.recordSend(context.store.devices()[0]?.id ?? "", "refused", null);
        await reopen();
        await page.waitFor(
          `document.querySelector("${LINE}").innerText.includes("refused")`,
          "the last result when Settings opens",
        );
        await page.evaluate(`window.__push.write({ permission: "denied" });
          ${back}`);
        await until(page, "disabled", "disabled");
        return null;
      } finally {
        await stop();
      }
    },
  ),
  withPush(
    "while the browser asks, a second press does nothing and Settings opened anew shows the switches",
    async (page, context) => {
      await fresh(page, context, context.on, `localStorage.standin = '{"waits":true}'`);
      await clickOn(page, kindAt("weekly"));
      await clickOn(page, kindAt("busy"));
      await clickOn(page, '[data-part=sites] a[href$="/settings"]');
      await page.waitFor(`document.body.dataset.screen === "site-settings"`, "the site's settings");
      await clickOn(page, '.side a[href="/settings"]');
      await page.waitFor(`document.body.dataset.screen === "settings"`, "Settings");
      await drawnSwitches(page);
      const asked = await page.evaluate<number>("window.__push.asked");
      if (asked !== 1) return `the browser asked ${asked} times`;
      const shown = await rowOf(page);
      if (shown.weekly !== "on" || shown.busy !== "off")
        return `while it asks: ${JSON.stringify(shown)}`;
      await page.evaluate("window.__push.answer()");
      await until(page, "on", "off");
      return context.store.devices().length === 1 ? null : "not one device";
    },
  ),
  withPush(
    "R567: 390 touch: a pressed switch shows its new state within 100 ms of a slow answer, a second press does nothing, and it goes back with the reason when that fails",
    async (page, context) => {
      await sizeTo(page, 390, 2);
      // The posts wait until `__go` says how they end; how long the knob took is noted.
      const stop = await inject(
        page,
        `window.__posts = 0;
        { const real = window.fetch; window.fetch = async (path, init) => {
          if (!window.__slow || !String(path).startsWith("/notifications/")) return real(path, init);
          window.__posts += 1;
          const how = await new Promise((done) => { window.__go = done; });
          if (how === "lost") throw new TypeError("no connection");
          if (how === "wrong") return Response.json({}, { status: 500 });
          return real(path, init); }; }
        document.addEventListener("click", (event) => {
          const from = performance.now(), button = event.target.closest?.("[data-kind]");
          if (!button || window.__was === undefined) return;
          const look = () => { if (getComputedStyle(button, "::after").translate === window.__was) return requestAnimationFrame(look);
            window.__took = performance.now() - from; };
          look(); }, true)`,
      );
      /** Presses a switch whose answer waits; null when it showed the new state in time. */
      const pressed = async (kind: "weekly" | "busy", want: "on" | "off") => {
        await page.evaluate(`window.__slow = true; window.__posts = 0; delete window.__took; delete window.__go;
          window.__was = getComputedStyle(document.querySelector("${kindAt(kind)}"), "::after").translate; true`);
        await page.tapOn(kindAt(kind));
        await page.waitFor("window.__took !== undefined", "the knob to move", 1_000);
        const took = await page.evaluate<number>("window.__took");
        if (took > 100) return `${kind} took ${Math.round(took)} ms to show`;
        const shown = (await rowOf(page))[kind];
        if (shown !== want) return `${kind} moved and reads ${shown}`;
        await page.waitFor("window.__go", "the post");
        await page.tapOn(kindAt(kind));
        await page.tapOn(kindAt(kind === "weekly" ? "busy" : "weekly"));
        const after = (await rowOf(page))[kind];
        const posts = await page.evaluate<number>("window.__posts");
        return after === want && posts === 1 ? null : `pressed again: ${after}, ${posts} posts`;
      };
      const end = async (how: "lost" | "wrong" | "well") => {
        await page.evaluate(`window.__slow = false; window.__go("${how}"); true`);
        await settled(page);
        return rowOf(page);
      };
      const REASON = { lost: /^Vigia did not answer/, wrong: /^That did not work/ } as const;
      try {
        await fresh(page, context);
        for (const from of ["off", "on"] as const) {
          const to = from === "off" ? "on" : "off";
          for (const how of ["lost", "wrong"] as const) {
            const late = await pressed("weekly", to);
            if (late !== null) return late;
            const row = await end(how);
            if (row.weekly !== from || !REASON[how].test(row.says))
              return `to ${to}, ${how}: ${JSON.stringify(row)}`;
          }
          const late = await pressed("weekly", to);
          if (late !== null) return late;
          const row = await end("well");
          if (row.weekly !== to || row.says !== WHEN) return `to ${to}: ${JSON.stringify(row)}`;
          if (context.store.devices().length !== (to === "on" ? 1 : 0))
            return `${to}, and ${context.store.devices().length} devices`;
        }
        return null;
      } finally {
        await stop();
      }
    },
  ),
  withPush(
    "#479: a switch whose answer is lost shows what the server holds, at once or when it answers again, and leaves no device behind",
    async (page, context) => {
      // The server does what it is asked, unless it is "unsent"; then the answer is lost, and with "quiet"
      // every later one too.
      const stop = await inject(
        page,
        `{ const real = window.fetch; window.fetch = async (path, init) => {
          if (!String(path).startsWith("/notifications")) return real(path, init);
          if (window.__quiet) throw new TypeError("no connection");
          if (!window.__lose || !/add$|switch$/.test(path)) return real(path, init);
          if (window.__lose !== "unsent") await real(path, init);
          window.__quiet = window.__lose === "quiet"; window.__lose = null;
          throw new TypeError("no connection"); }; }`,
      );
      const lose = (how: "answer" | "quiet" | "unsent") =>
        page.evaluate(`window.__lose = "${how}", true`);
      const answersAgain = () =>
        page.evaluate(
          `window.__quiet = false, document.dispatchEvent(new Event("visibilitychange")), true`,
        );
      const press = async (kind: "weekly" | "busy") => {
        await clickOn(page, kindAt(kind));
        await settled(page);
      };
      /** What is wrong with the row, the devices kept or what the browser holds; null when all is as wanted. */
      const off = async (what: string, want: string, says: RegExp, devices: number) => {
        const row = await rowOf(page);
        if (`${row.weekly} ${row.busy}` !== want || !says.test(row.says))
          return `${what}: ${JSON.stringify(row)}`;
        const kept = context.store.devices().length;
        if (kept !== devices) return `${what}: ${kept} devices`;
        const held = await page.evaluate<boolean>("Boolean(window.__push.read().subscription)");
        return held === devices > 0 ? null : `${what}: the browser holds ${held ? "one" : "none"}`;
      };
      const plain = /never between 22:00 and 08:00/;
      const silent = /^Vigia did not answer/;
      try {
        await fresh(page, context);
        await lose("answer");
        await press("weekly");
        let wrong = await off("on", "on off", plain, 1);
        if (wrong !== null) return wrong;
        await page.navigate(`${context.on}/settings`);
        await drawnSwitches(page);
        await until(page, "on", "off");
        await lose("answer");
        await press("busy");
        wrong = await off("the other on", "on on", plain, 1);
        if (wrong !== null) return wrong;
        await lose("quiet");
        await press("busy");
        wrong = await off("one off, no answer", "on on", silent, 1);
        if (wrong !== null) return wrong;
        await answersAgain();
        await until(page, "on", "off");
        await lose("answer");
        await press("weekly");
        wrong = await off("the last off", "off off", plain, 0);
        if (wrong !== null) return wrong;

        // On, and no word of it until the server answers again.
        await lose("quiet");
        await press("weekly");
        wrong = await off("on, no answer", "off off", silent, 1);
        if (wrong !== null) return wrong;
        await answersAgain();
        await until(page, "on", "off");
        wrong = await off("on, answered again", "on off", plain, 1);
        if (wrong !== null) return wrong;
        await lose("quiet");
        await press("weekly");
        await answersAgain();
        await until(page, "off", "off");
        await page.waitFor("!window.__push.read().subscription", "the browser to hold none");
        wrong = await off("the last off, answered again", "off off", plain, 0);
        if (wrong !== null) return wrong;

        // Pressed again before that, or after the page was loaded again: one device all the same.
        for (const again of [false, true]) {
          await lose("quiet");
          await press("weekly");
          const first = context.store.devices()[0]?.endpoint;
          if (again) {
            await page.navigate(`${context.on}/settings`);
            await drawnSwitches(page);
            await until(page, "on", "off");
            wrong = await off("loaded again", "on off", plain, 1);
          } else {
            await page.evaluate("window.__quiet = false, true");
            await press("weekly");
            wrong = await off("pressed again", "on off", plain, 1);
            if (context.store.devices()[0]?.endpoint === first) return "the first device stayed";
          }
          if (wrong !== null) return wrong;
          await press("weekly");
        }
        wrong = await off("off at the end", "off off", plain, 0);
        if (wrong !== null) return wrong;

        // Its subscription gone, or an answer lost, and then a press that never arrives: still one device.
        for (const before of ["gone", "quiet"] as const) {
          if (before === "quiet") await lose("quiet");
          await press("weekly");
          if (before === "gone") {
            await page.evaluate("window.__push.write({ subscription: null }), true");
            await answersAgain();
            await until(page, "off", "off");
          }
          await page.evaluate("window.__quiet = false, true");
          await lose("unsent");
          await press("weekly");
          const { weekly, says } = await rowOf(page);
          if (weekly !== "off" || !silent.test(says))
            return `${before}, unsent: ${weekly}, "${says}"`;
          await press("weekly");
          wrong = await off(`${before}, unsent, pressed again`, "on off", plain, 1);
          if (wrong !== null) return wrong;
          await press("weekly");
          wrong = await off(`${before}, unsent, off`, "off off", plain, 0);
          if (wrong !== null) return wrong;
        }

        // Pressed again with no connection: a refresh once there is one says what the server holds.
        await lose("quiet");
        await press("weekly");
        await press("weekly");
        wrong = await off("pressed twice, no answer", "off off", silent, 1);
        if (wrong !== null) return wrong;
        await page.evaluate(`(() => { window.__quiet = false; const now = Date.now;
          Date.now = () => now() + 60000; dispatchEvent(new Event("online")); })()`);
        await until(page, "on", "off");

        // Another tab subscribes while this one waits for an answer: that subscription stays.
        await lose("quiet");
        await press("weekly");
        await page.evaluate(`(() => { const { subscription } = window.__push.read();
          window.__push.write({ subscription: { ...subscription, endpoint: subscription.endpoint + "-other" } }); })()`);
        await answersAgain();
        await until(page, "off", "off");
        await Bun.sleep(200);
        return (await page.evaluate<boolean>("Boolean(window.__push.read().subscription)"))
          ? null
          : "the subscription of another tab was ended";
      } finally {
        await stop();
      }
    },
  ),
  withPush(
    "#479: a subscription that comes after the wait is given up, unless the switch was pressed again",
    async (page, context) => {
      // The 30 s the switch waits pass in a third of a second.
      const stop = await inject(
        page,
        `{ const real = setTimeout; window.setTimeout = (run, ms, ...rest) => real(run, ms === 30000 ? 300 : ms, ...rest); }`,
      );
      try {
        for (const again of [false, true]) {
          await fresh(page, context, context.on, `localStorage.standin = '{"late":true}'`);
          await clickOn(page, kindAt("weekly"));
          await settled(page);
          const row = await rowOf(page);
          if (row.weekly !== "off" || !/did not work/.test(row.says)) return JSON.stringify(row);
          if (again) {
            await page.evaluate(
              "window.__give = window.__push.give, window.__push.write({ late: false }), true",
            );
            await clickOn(page, kindAt("weekly"));
            await until(page, "on", "off");
          }
          await page.evaluate("(window.__give ?? window.__push.give)(), true");
          await Bun.sleep(300);
          const held = await page.evaluate<string | undefined>(
            "window.__push.read().subscription?.endpoint",
          );
          const devices = context.store.devices().map((device) => device.endpoint);
          if (again ? devices.length !== 1 || devices[0] !== held : held || devices.length > 0)
            return `${again ? "pressed again" : "late"}: ${devices.length} devices, the browser holds ${held ? "one" : "none"}`;
        }
        return null;
      } finally {
        await stop();
      }
    },
  ),
  withPush("a device the server let go says so at the next switch", async (page, context) => {
    await fresh(page, context);
    await clickOn(page, kindAt("weekly"));
    await until(page, "on", "off");
    context.store.removeDevice(context.store.devices()[0]?.id ?? "");
    await clickOn(page, kindAt("busy"));
    await until(page, "off", "off");
    const { says } = await rowOf(page);
    if (!/no longer/.test(says)) return `it says "${says}"`;
    await clickOn(page, kindAt("busy"));
    await until(page, "off", "on");
    return (await rowOf(page)).says === WHEN ? null : "the problem stays";
  }),
  withPush("320 px: nothing scrolls sideways, whatever the line says", async (page, context) => {
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 320,
      height: 640,
      deviceScaleFactor: 2,
      mobile: true,
    });
    for (const url of [context.on, context.bare, context.sample]) {
      await fresh(page, context, url);
      const wide = await page.evaluate<number>(`(() => {
        document.querySelector("${LINE}").textContent = "The push service refused the last notification. Turn both switches off, then on again.";
        return document.documentElement.scrollWidth - innerWidth; })()`);
      if (wide > 0) return `${url}: ${wide} px wider than the window`;
    }
    return null;
  }),
  withPush(
    "a message from Vigia's sender is shown by the worker, and its tap leads into the dashboard",
    async (page, context) => {
      const service = startPushService(PUSH_HOST);
      const seen: string[] = [];
      try {
        const own = receiver(`https://${PUSH_HOST}/fcm/send/worker`);
        const next = JSON.stringify({ endpoint: own.endpoint, p256dh: own.p256dh, auth: own.auth });
        await page.send("Browser.grantPermissions", {
          origin: context.on,
          permissions: ["notifications"],
        });
        const registered = new Promise<string>((done) => {
          page.on("ServiceWorker.workerRegistrationUpdated", (params) => {
            const all = params.registrations as { registrationId: string; scopeURL: string }[];
            const ours = all.find((r) => r.scopeURL === `${context.on}/`);
            if (ours) done(ours.registrationId);
          });
        });
        await page.send("ServiceWorker.enable");
        await fresh(page, context, context.on, `localStorage.standin = '{"next":${next}}'`);
        await clickOn(page, kindAt("weekly"));
        await until(page, "on", "off");
        const [device] = context.store.devices();
        if (device === undefined) return "no device was added";
        const sender = createSender({
          signingKey: context.store.signingKey() ?? "",
          contact: "https://example.com/contact",
          proxy: null,
          now: () => Date.now(),
          log: createLogger({ write: (l) => seen.push(l), now: () => new Date() }),
          ca: service.ca,
          dial: () => connect(service.port, "127.0.0.1"),
        });
        const navigate = `${device.origin}/?r=7d`;
        const notification = { title: "Weekly summary", body: "675 visits", lang: "en", navigate };
        const text = JSON.stringify({
          web_push: 8030,
          notification: { ...notification, tag: "tag-1" },
        });
        const outcome = await sender.send(device, { text, tag: "tag-1", ttlSeconds: 60 });
        if (outcome.result !== "taken") return `the send was ${outcome.result}: ${seen.join(" ")}`;
        recordOutcome(context.store, device.id, "tag-1", outcome);
        if (context.store.device(device.id)?.lastSend !== "taken") return "the send is not noted";
        const got = own.read(service.received[0]?.body ?? Buffer.alloc(0));
        if (got !== text) return "the device read another text";
        await page.send("ServiceWorker.deliverPushMessage", {
          origin: context.on,
          registrationId: await registered,
          data: got,
        });
        const shown = await page.evaluate<Record<string, unknown> | null>(`(async () => {
          const { getNotifications } = ServiceWorkerRegistration.prototype;
          const registration = await navigator.serviceWorker.ready;
          for (let i = 0; i < 80; i += 1) {
            const [n] = await getNotifications.call(registration);
            if (n) return { title: n.title, body: n.body, lang: n.lang, tag: n.tag, navigate: n.data.navigate };
            await new Promise((done) => setTimeout(done, 50));
          }
          return null; })()`);
        const wanted = { ...notification, tag: "tag-1" };
        if (
          JSON.stringify(shown) !==
          JSON.stringify({
            title: wanted.title,
            body: wanted.body,
            lang: wanted.lang,
            tag: wanted.tag,
            navigate,
          })
        )
          return `the notification reads ${JSON.stringify(shown)}`;
        // The window stands on Overview, where a message that names no address of Vigia leads.
        await page.navigate(`${context.on}/`);
        // A tap, in the real worker: the browser lets only a real one open a window, so that is noted.
        const worker = await page.worker(`${context.on}/worker.js`);
        try {
          const opened = await worker.evaluate<string[]>(`(async () => {
            const opened = [];
            Clients.prototype.openWindow = async (url) => { opened.push(url); };
            WindowClient.prototype.focus = async function () { opened.push("front " + this.url); };
            const tap = async (notification) => {
              const event = new NotificationEvent("notificationclick", { notification });
              self.dispatchEvent(event);
              await new Promise((done) => setTimeout(done, 100));
            };
            const [notification] = await registration.getNotifications();
            await tap(notification);
            const away = "https://evil.example.com/";
            await registration.showNotification("x", { tag: "tag-2", data: { navigate: away } });
            await tap((await registration.getNotifications({ tag: "tag-2" }))[0]);
            return opened; })()`);
          const home = `front ${context.on}/`;
          if (opened.join() !== [navigate, home].join()) return `the taps opened ${opened.join()}`;
        } finally {
          worker.close();
        }
        const { active, cached } = await page.evaluate<{ active: string; cached: number }>(
          `navigator.serviceWorker.ready.then(async (r) => ({ active: r.active.scriptURL, cached: (await caches.keys()).length }))`,
        );
        if (active !== `${context.on}/worker.js`) return `the worker is ${active}`;
        if (cached !== 0) return "something is kept in a cache";
        return null;
      } finally {
        service.stop();
        await page.send("ServiceWorker.disable").catch(() => {});
        await page.send("Browser.resetPermissions").catch(() => {});
        await page
          .evaluate(
            `navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.map((r) => r.unregister())))`,
          )
          .catch(() => {});
      }
    },
  ),
];

async function shots(page: Page, context: Context, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const stop = await inject(page, PUSH_STAND_IN);
  for (const width of [390, 1280] as const) {
    for (const theme of THEMES) {
      await sizeTo(page, width, width === 390 ? 2 : 1);
      await themeTo(page, theme);
      for (const state of ["on", "bare", "problem"] as const) {
        await fresh(page, context, state === "bare" ? context.bare : context.on);
        if (state !== "bare") {
          for (const kind of ["weekly", "busy"] as const) await clickOn(page, kindAt(kind));
          await until(page, "on", "on").catch(() => clickOn(page, kindAt("busy")));
          await until(page, "on", "on");
        }
        if (state === "problem") {
          context.store.recordSend(context.store.devices()[0]?.id ?? "", "refused", null);
          await page.navigate(`${context.on}/settings`);
          await drawnSwitches(page);
          await until(page, "on", "on");
        }
        await page.box(LINE);
        await page.evaluate("document.fonts.ready.then(() => scrollTo(0, 99999))");
        const shot = (await page.send("Page.captureScreenshot", { format: "png" }, 20_000)) as {
          data: string;
        };
        const file = join(dir, `notify-${state}-${width}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, "base64"));
      }
    }
  }
  await stop();
}

/** The switches on a dashboard with a contact, without one and on sample data. */
export const notifyScreen: Screen<Context> = {
  name: "notify",
  async start() {
    const store = seeded(PREVIEW_NOW);
    const servers: Server<undefined>[] = [];
    const at = (extra: Parameters<typeof serve>[2]) => {
      const server = serve(store, PREVIEW_NOW, extra);
      servers.push(server);
      return `http://127.0.0.1:${server.port}`;
    };
    const context = {
      store,
      on: at({ pushContact: true }),
      bare: at({}),
      sample: at({ preview: true, pushContact: true }),
    };
    return {
      context,
      async stop() {
        for (const server of servers) await server.stop(true);
        store.close();
      },
    };
  },
  checks: CHECKS,
  shots,
};

if (import.meta.main) await runScreen(notifyScreen);
