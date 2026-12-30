import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "../errors/logger";
import { createHealth } from "../health/health";
import { digestOf, MAX_DEVICES } from "../ingest/devices";
import { receiver } from "../push/testing/stand-ins";
import { openStore, type Store } from "../store";
import { createDashboard, type DashboardDeps, deviceOrigin, MAX_FORM_BYTES } from "./server";

const NOW = Date.UTC(2026, 11, 23, 10);
const NAME = "vigia.example.com";
const ORIGIN = `https://${NAME}`;

let store: Store;
let lines: string[];
let ask: (path: string, init?: RequestInit) => Promise<Response>;
let make: (deps?: Partial<DashboardDeps>) => typeof ask;

beforeEach(() => {
  store = openStore(":memory:");
  store.addSite("example.com", NOW);
  lines = [];
  const log = createLogger({ write: (l) => lines.push(l), now: () => new Date(NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => null, dropsToday: () => ({}) },
    log,
  );
  make = (deps = {}) => {
    const handle = createDashboard({
      store,
      timeZone: "UTC",
      now: () => NOW,
      health,
      log,
      ingestOrigin: "https://count.example.com",
      proxyHosts: [NAME],
      pushContact: true,
      ...deps,
    });
    return (path, init = {}) => {
      const headers = new Headers(init.headers);
      if (!headers.has("host")) headers.set("host", NAME);
      return handle(new Request(`${ORIGIN}${path}`, { ...init, headers }));
    };
  };
  ask = make();
});
afterEach(() => store.close());

const post = (path: string, fields: unknown, headers: Record<string, string> = {}, to = ask) =>
  to(path, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: typeof fields === "string" ? fields : JSON.stringify(fields),
  });
const read = (id: string) => ask("/notifications", { headers: { "x-vigia-device": id } });

let made = 0;
function browser(extra: Record<string, unknown> = {}) {
  made += 1;
  const { endpoint, p256dh, auth } = receiver(`https://fcm.googleapis.com/fcm/send/http-${made}`);
  return { endpoint, p256dh, auth, origin: ORIGIN, kind: "weekly", replaces: null, ...extra };
}
async function added(fields = browser()): Promise<string> {
  const answer = await post("/notifications/add", fields);
  expect(answer.status).toBe(201);
  return ((await answer.json()) as { id: string }).id;
}

describe("the routes of the Notifications row", () => {
  test("R451: a device is added with its first switch, changed, and removed with the last one", async () => {
    const key = (await (await post("/notifications/key", {})).json()) as { key: string };
    expect(Buffer.from(key.key, "base64url")).toHaveLength(65);
    const fields = browser();
    const id = await added(fields);
    const digest = digestOf(fields.endpoint);
    expect(await (await read(id)).json()).toEqual({
      weekly: true,
      busy: false,
      digest,
      last: null,
    });
    const both = await post("/notifications/switch", { id, kind: "busy", on: true });
    expect(await both.json()).toEqual({ weekly: true, busy: true, digest, last: null });
    await post("/notifications/switch", { id, kind: "weekly", on: false });
    expect(await (await read(id)).json()).toMatchObject({ weekly: false, busy: true });
    const none = await post("/notifications/switch", { id, kind: "busy", on: false });
    expect(await none.json()).toEqual({ weekly: false, busy: false });
    expect((await read(id)).status).toBe(404);
    expect(store.devices()).toEqual([]);
  });

  test("R459f: a read tells what became of the last message, and an unknown id nothing", async () => {
    const id = await added();
    store.recordSend(digestOf(id), "unanswered", null);
    expect(await (await read(id)).json()).toMatchObject({ last: "unanswered" });
    for (const other of ["", "x", digestOf(id), "A".repeat(32)]) {
      const answer = await read(other);
      expect(answer.status).toBe(404);
      expect(await answer.json()).toEqual({ error: "unknown" });
    }
    expect((await ask("/notifications")).status).toBe(404);
    const switched = { id: "A".repeat(32), kind: "busy", on: true };
    expect((await post("/notifications/switch", switched)).status).toBe(404);
  });

  test("R459b: only a POST from the dashboard's own origin makes a key or touches a device", async () => {
    const id = await added();
    const before = store.devices();
    const bare = openStore(":memory:");
    const other = make({ store: bare });
    const calls: [string, unknown][] = [
      ["/notifications/key", {}],
      ["/notifications/add", browser()],
      ["/notifications/switch", { id, kind: "weekly", on: false }],
    ];
    for (const [path, fields] of calls) {
      for (const to of [ask, other]) {
        for (const headers of [
          { origin: "https://evil.example.com" },
          { origin: "null" },
          { origin: "http://localhost:3000" },
          { origin: ORIGIN, "sec-fetch-site": "cross-site" },
          { origin: ORIGIN, "sec-fetch-site": "same-site" },
        ] as Record<string, string>[]) {
          expect((await post(path, fields, headers, to)).status).toBe(403);
        }
        const missing = await to(path, { method: "POST", body: JSON.stringify(fields) });
        expect(missing.status).toBe(403);
        expect((await post(path, fields, { host: "evil.example.com" }, to)).status).toBe(421);
        const read = await to(path);
        expect(read.status).toBe(404);
        expect((await to(path, { method: "PUT", headers: { origin: ORIGIN } })).status).toBe(405);
      }
    }
    expect((await ask("/notifications", { headers: { host: "evil.example.com" } })).status).toBe(
      421,
    );
    expect(store.devices()).toEqual(before);
    expect(bare.signingKey()).toBeNull();
    expect(bare.devices()).toEqual([]);
    bare.close();
  });

  test("R459b: a body that is too large or not what the row sends changes nothing", async () => {
    const id = await added();
    const before = store.devices();
    const big = JSON.stringify({ ...browser(), pad: "x".repeat(MAX_FORM_BYTES) });
    for (const path of ["/notifications/key", "/notifications/add", "/notifications/switch"]) {
      expect((await post(path, big)).status).toBe(413);
      for (const body of ["", "{", "[]", "null", "1", "a=b"]) {
        expect((await post(path, body)).status).toBe(400);
      }
    }
    for (const wrong of [
      { kind: "other" },
      { kind: null },
      { endpoint: 1 },
      { p256dh: undefined },
      { auth: [] },
      { origin: undefined },
      { replaces: 4 },
      { id: 4 },
    ]) {
      expect((await post("/notifications/add", browser(wrong))).status).toBe(400);
    }
    for (const wrong of [{ on: "false" }, { on: undefined }, { kind: "since" }, { id: 7 }]) {
      const fields = { id, kind: "weekly", on: false, ...wrong };
      expect((await post("/notifications/switch", fields)).status).toBe(400);
    }
    expect(store.devices()).toEqual(before);
  });

  test("R459f: a device that names its own id is read by it; one that names none gets one", async () => {
    const id = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";
    expect(await added(browser({ id }))).toBe(id);
    expect(await (await read(id)).json()).toMatchObject({ weekly: true, busy: false });
    expect(await added(browser())).toMatch(/^[\w-]{32}$/);
    const wrong = await post("/notifications/add", browser({ id: "short" }));
    expect(wrong.status).toBe(422);
    expect(await wrong.json()).toEqual({ error: "id" });
  });

  test("R458, R459: an address not allowed and an 11th device are refused with a reason", async () => {
    const away = await post(
      "/notifications/add",
      browser({ endpoint: "https://push.example.com/" }),
    );
    expect(away.status).toBe(422);
    expect(await away.json()).toEqual({ error: "address" });
    for (let i = 0; i < MAX_DEVICES; i += 1) await added();
    const answer = await post("/notifications/add", browser());
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "full" });
    expect(store.devices()).toHaveLength(MAX_DEVICES);
  });

  test("R452: without a contact, and on sample data, no key is made and no device added", async () => {
    for (const deps of [{ pushContact: false }, { preview: true }]) {
      const off = make(deps);
      expect((await post("/notifications/key", {}, {}, off)).status).toBe(409);
      expect((await post("/notifications/add", browser(), {}, off)).status).toBe(409);
    }
    expect(store.signingKey()).toBeNull();
    expect(store.devices()).toEqual([]);
    // One added before can still be turned off.
    const id = await added();
    const fields = { id, kind: "weekly", on: false };
    const removed = await post("/notifications/switch", fields, {}, make({ pushContact: false }));
    expect(removed.status).toBe(200);
    expect(store.devices()).toEqual([]);
  });

  test("R459: no answer and no log line holds an endpoint, a key or the id again", async () => {
    const fields = browser();
    const seen: string[] = [];
    const keep = async (answer: Response) => {
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(answer.headers.get("content-security-policy")).toContain("default-src 'none'");
      seen.push(await answer.text());
    };
    await keep(await post("/notifications/key", {}));
    const id = await added(fields);
    await keep(await read(id));
    await keep(await post("/notifications/switch", { id, kind: "busy", on: true }));
    await keep(await post("/notifications/add", { ...fields, endpoint: `${fields.endpoint}#x` }));
    await keep(await post("/notifications/add", { ...fields, auth: "AAAA" }));
    await keep(await post("/notifications/switch", { id, kind: "busy", on: false }));
    await keep(await post("/notifications/switch", { id, kind: "weekly", on: false }));
    await added(fields);
    seen.push(await (await ask("/")).text());
    const signing = store.signingKey() ?? "";
    expect(signing).not.toBe("");
    expect(lines.join("\n")).toContain("device added");
    expect(lines.join("\n")).toContain("device removed");
    for (const text of [...seen, ...lines]) {
      for (const secret of [fields.endpoint, "http-", fields.p256dh, fields.auth, id, signing]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  test("R459e: a device keeps the origin it was added from, and only one of the dashboard's", async () => {
    await added();
    expect(store.devices()[0]?.origin).toBe(ORIGIN);
    for (const origin of ["https://evil.example.com", `${ORIGIN}/`, `http://${NAME}`, "null", ""]) {
      const answer = await post("/notifications/add", browser({ origin }));
      expect(answer.status).toBe(422);
      expect(await answer.json()).toEqual({ error: "origin" });
    }
    expect(store.devices()).toHaveLength(1);
  });

  test("R459e: an origin has an allowed name, is https or loopback, and is the one the browser sent", () => {
    const allowed = new Set([NAME, "localhost", "[::1]"]);
    const from = (text: string, sent?: string) =>
      deviceOrigin(
        text,
        new Request(ORIGIN, sent === undefined ? {} : { headers: { origin: sent } }),
        allowed,
      );
    for (const ok of [ORIGIN, `${ORIGIN}:8443`, "http://localhost:8081", "http://[::1]:8081"]) {
      expect(from(ok)).toBe(ok);
      expect(from(ok, ok)).toBe(ok);
      expect(from(ok, "null")).toBe(ok);
    }
    expect(from(ORIGIN, `${ORIGIN}:8443`)).toBeNull();
    for (const no of [
      `https://user@${NAME}`,
      `https://${NAME}.evil.example.com`,
      `HTTPS://${NAME}`,
      `ftp://${NAME}`,
      `http://${NAME}`,
      "javascript:alert(1)",
    ]) {
      expect(from(no)).toBeNull();
    }
  });
});

describe("the switches in Settings", () => {
  const card = async (deps: Partial<DashboardDeps>) =>
    /<section[^>]*data-part="notifications".*?<\/section>/s.exec(
      await (await make(deps)("/settings")).text(),
    )?.[0] ?? "";

  const sentence = (markup: string) => /<p[^>]* role="status">([^<]*)<\/p>/.exec(markup)?.[1];

  test("R451, R452: they stand there with the script only, and off until it knows this device", async () => {
    const shown = await card({});
    expect(shown).toMatch(/^<section[^>]* data-scripted[ >]/);
    expect(shown).not.toContain("data-off");
    expect(shown.match(/role="switch"[^>]*aria-checked="false"[^>]* disabled>/g)).toHaveLength(2);
    expect(shown).toContain('<small id="notify-weekly-when">Your week in visits, Sunday at 19:00<');
    expect(shown).toContain(
      '<small id="notify-busy-when">When a site has 3 times its usual visits<',
    );
  });

  test("R544a: the one sentence says when they come, or in its place why they cannot", async () => {
    expect(sentence(await card({}))).toBe("Sent to this device, never between 22:00 and 08:00.");
    const unset = await card({ pushContact: false });
    expect(sentence(unset)).toBe("No contact is set. Set VIGIA_PUSH_CONTACT, then restart Vigia.");
    const sample = await card({ preview: true });
    expect(sentence(sample)).toBe("This is sample data, so no notifications come.");
    for (const markup of [unset, sample]) {
      expect(markup).toContain('id="notifications" data-off>');
      expect(markup.match(/role="status"/g)).toHaveLength(1);
      expect(markup).not.toContain("22:00");
    }
  });

  test("R451: they are in Settings only, and not before the first site", async () => {
    for (const path of ["/", "/sites/example.com/settings"])
      expect(await (await ask(path)).text()).not.toContain('id="notifications"');
    store.removeSite(store.sites()[0]?.id ?? 0);
    expect(await card({})).toBe("");
  });
});

describe("the service worker", () => {
  type Listener = (event: Record<string, unknown>) => void;
  /** Runs the worker's file on a stand-in for its global scope. */
  function worker(open: { url: string }[] = []) {
    const source = readFileSync(join(import.meta.dir, "assets", "worker.js"), "utf8");
    const listeners = new Map<string, Listener>();
    const shown: { title: string; options: Record<string, unknown> }[] = [];
    const opened: string[] = [];
    const focused: string[] = [];
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (name: string, listener: Listener) => void listeners.set(name, listener),
      registration: {
        showNotification: async (title: string, options: Record<string, unknown>) =>
          void shown.push({ title, options }),
      },
      clients: {
        matchAll: async () =>
          open.map((c) => ({ ...c, focus: async () => void focused.push(c.url) })),
        openWindow: async (url: string) => void opened.push(url),
      },
    };
    new Function("self", source)(self);
    const send = async (name: string, event: Record<string, unknown>) => {
      const waits: Promise<unknown>[] = [];
      listeners.get(name)?.({ ...event, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
      expect(waits).toHaveLength(1);
      await Promise.all(waits);
    };
    const push = (data: string | null) =>
      send("push", { data: data === null ? null : { json: () => JSON.parse(data) } });
    const tap = (data: unknown) =>
      send("notificationclick", { notification: { data, close: () => {} } });
    return { listeners, shown, opened, focused, push, tap };
  }

  test("R459e, R470b: without navigation preload it listens for messages and taps and for no page load", () => {
    expect([...worker().listeners.keys()].sort()).toEqual([
      "activate",
      "install",
      "notificationclick",
      "push",
    ]);
  });

  test("R459e: a message is shown with its text, tag and language, and a tap opens its page", async () => {
    const w = worker();
    const navigate = `${ORIGIN}/sites/example.com?r=7d`;
    const notification = { title: "Busy day", body: "131 visits", lang: "en", navigate, tag: "t1" };
    await w.push(JSON.stringify({ web_push: 8030, notification }));
    expect(w.shown).toEqual([
      {
        title: "Busy day",
        options: {
          body: "131 visits",
          lang: "en",
          tag: "t1",
          icon: "/icon-192.png",
          data: { navigate },
        },
      },
    ]);
    await w.tap(w.shown[0]?.options.data);
    expect(w.opened).toEqual([navigate]);
  });

  test("R459e: an address outside the dashboard, or none, opens Home", async () => {
    const w = worker();
    const away = [
      "https://evil.example.com/",
      "//evil.example.com",
      "\\\\evil.example.com",
      `http://${NAME}/`,
      `https://${NAME}:444/`,
      `https://${NAME}.evil.example.com/`,
      "javascript:alert(1)",
      "data:text/html,x",
      "http://[",
      undefined,
      7,
    ];
    for (const navigate of away) {
      await w.push(JSON.stringify({ notification: { title: "x", navigate } }));
      await w.tap(w.shown.at(-1)?.options.data);
      // Also when what the notification carries was not written by this worker.
      await w.tap({ navigate });
    }
    await w.tap(null);
    expect(new Set(w.opened)).toEqual(new Set([`${ORIGIN}/`]));
    expect(w.opened).toHaveLength(away.length * 2 + 1);
  });

  test("R459e: a path that begins with two slashes stays on the dashboard, without credentials", async () => {
    const w = worker();
    await w.tap({ navigate: `${ORIGIN}//evil.example.com/x` });
    await w.tap({ navigate: `https://user:pass@${NAME}/add#x` });
    expect(w.opened).toEqual([`${ORIGIN}//evil.example.com/x`, `${ORIGIN}/add`]);
    for (const address of w.opened) expect(new URL(address).origin).toBe(ORIGIN);
  });

  test("R459e: a page already open is brought to the front, another is left alone", async () => {
    const w = worker([{ url: `${ORIGIN}/add` }, { url: `${ORIGIN}/` }]);
    await w.tap({ navigate: "/" });
    await w.tap({ navigate: "/sites/example.com" });
    expect(w.focused).toEqual([`${ORIGIN}/`]);
    expect(w.opened).toEqual([`${ORIGIN}/sites/example.com`]);
  });

  test("R459e: a message that cannot be read still shows, and leads Home", async () => {
    const w = worker();
    for (const data of [null, "{", "7", "{}", '{"notification":{"title":7,"body":{}}}'])
      await w.push(data);
    expect(w.shown).toHaveLength(5);
    for (const { title, options } of w.shown) {
      expect(title).toBe("Vigia");
      expect(options).toMatchObject({ body: "", data: { navigate: `${ORIGIN}/` } });
    }
  });

  test("R459e: it is served from the root, checked again each time, under the page's own policy", async () => {
    const answer = await ask("/worker.js");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(answer.headers.get("cache-control")).toBe("no-cache");
    expect(answer.headers.get("content-security-policy")).toContain("worker-src 'self'");
  });
});
