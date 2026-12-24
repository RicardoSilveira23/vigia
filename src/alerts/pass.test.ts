// The pass on a fake clock and a real store file, with a sender that answers what a test says.
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../errors/logger";
import { addDevice, digestOf, subscribeKey, switchKind } from "../ingest/devices";
import type { Device, Message, Outcome } from "../push";
import { receiver } from "../push/testing/stand-ins";
import {
  type AlertKind,
  type CountedHit,
  localDay,
  openStore,
  type Store,
  withPairs,
} from "../store";
import { type Alerts, startAlerts } from "./pass";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ORIGIN = "https://vigia.example.com";
/** Tuesday 20 October 2026, 17:20. */
const TUESDAY = Date.UTC(2026, 9, 20, 17, 20);
/** Sunday 8 November 2026, 19:00. */
const SUNDAY = Date.UTC(2026, 10, 8, 19);

const TAKEN: Outcome = { result: "taken", status: 201 };
const GONE: Outcome = { result: "gone", status: 410 };
const BUSY: Outcome = { result: "later", code: "V501", status: 503 };
const SILENT: Outcome = { result: "later", code: "V502", status: null };
const REFUSED: Outcome = { result: "refused", code: "V500", status: 403 };

interface Sent extends Message {
  readonly endpoint: string;
}

let dir: string;
let timeZone: string;
let now: number;
let store: Store;
let siteId: number;
let sent: Sent[];
let lines: string[];
let alerts: Alerts | null;
/** The timer's work and how long it waits. */
let waiting: { work: () => void; ms: number } | null;
let failing: Set<keyof Store>;
let answer: (device: Device) => Outcome | Promise<Outcome>;

function openAt(zone = timeZone): Store {
  timeZone = zone;
  return openStore(join(dir, "vigia.db"), { timeZone, now: () => 0 });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-alerts-"));
  timeZone = "UTC";
  store = openAt();
  siteId = store.addSite("example.com", 0).id;
  subscribeKey(store);
  now = TUESDAY;
  sent = [];
  lines = [];
  alerts = null;
  waiting = null;
  failing = new Set();
  answer = () => TAKEN;
});

afterEach(() => {
  alerts?.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The store, whose named calls fail as on a full disk. */
function fragile(inner: Store): Store {
  return new Proxy(inner, {
    get(target, key) {
      if (failing.has(key as keyof Store)) {
        return () => {
          throw new Error("database or disk is full");
        };
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Starts the passes, with the first one done when this resolves. */
async function begin(contact = true): Promise<Alerts> {
  alerts = startAlerts({
    store: fragile(store),
    timeZone,
    now: () => now,
    log: createLogger({ write: (line) => lines.push(line), now: () => new Date(now) }),
    sender: contact
      ? () => ({
          publicKey: "",
          async send(device, message) {
            sent.push({ endpoint: device.endpoint, ...message });
            return answer(device);
          },
        })
      : null,
    after(work, ms) {
      waiting = { work, ms };
      return () => {
        waiting = null;
      };
    },
  });
  await settle();
  return alerts;
}

/** Lets every send that has its answer be recorded. */
const settle = () => new Promise<void>((done) => setImmediate(done));

/** Moves the clock to the next pass and runs it. */
async function next(): Promise<void> {
  now += 5 * MINUTE;
  await alerts?.pass();
}

/** What a stop and a start of the process leave: the store alone. */
async function restart(): Promise<void> {
  alerts?.stop();
  store.close();
  store = openAt();
  await begin();
}

let made = 0;
function device(kind: AlertKind, at = now - DAY): { id: string; endpoint: string } {
  made += 1;
  const { endpoint, p256dh, auth } = receiver(`https://fcm.googleapis.com/fcm/send/pass-${made}`);
  const added = addDevice(
    store,
    { endpoint, p256dh, auth, origin: ORIGIN, kind, replaces: null },
    at,
  );
  if (!added.ok) throw new Error(added.error);
  return { id: added.id, endpoint };
}

function visit(site: number, at: number, visits: number): void {
  const hit: CountedHit = withPairs({
    siteId: site,
    at,
    page: "/",
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  });
  store.applyBatch({ hits: Array.from({ length: visits }, () => hit) });
}

/** Four same weekdays with these visits, the last one first, and today's. */
function weeks(counts: readonly number[], today: number, site = siteId): void {
  for (const [i, visits] of counts.entries()) visit(site, now - (i + 1) * 7 * DAY, visits);
  visit(site, now - HOUR, today);
}

const titles = () => sent.map(({ text }) => JSON.parse(text).notification.title as string);
const bodies = () => sent.map(({ text }) => JSON.parse(text).notification.body as string);
const lastSend = (id: string) => store.device(digestOf(id))?.lastSend;

describe("a busy day", () => {
  test("R454, P8: it is raised and sent once for the site and day, and opens the site", async () => {
    const { endpoint } = device("busy");
    weeks([43, 40, 46, 43], 131);
    await begin();
    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message?.endpoint).toBe(endpoint);
    // Until 22:00.
    expect(message?.ttlSeconds).toBe(4 * 3600 + 40 * 60);
    expect(message?.tag).toMatch(/^[\w-]{32}$/);
    expect(JSON.parse(message?.text ?? "")).toEqual({
      web_push: 8030,
      notification: {
        title: "Busy day on example.com",
        body: "131 visits on Tuesday, 3 times its usual.",
        lang: "en",
        navigate: `${ORIGIN}/sites/example.com`,
        tag: message?.tag ?? "",
      },
    });
    visit(siteId, now, 500);
    await next();
    await restart();
    now += 2 * HOUR;
    await alerts?.pass();
    expect(sent).toHaveLength(1);
  });

  test("R454: below 3 times or below 30 nothing is raised, and the visit that reaches it raises it", async () => {
    device("busy");
    const quiet = store.addSite("blog.example.com", 0).id;
    weeks([10, 10, 10, 11], 29);
    weeks([20, 20, 20, 20], 59, quiet);
    await begin();
    expect(store.alerts()).toEqual([]);
    visit(siteId, now, 1);
    await next();
    expect(titles()).toEqual(["Busy day on example.com"]);
    visit(quiet, now, 1);
    await next();
    expect(titles()).toEqual(["Busy day on example.com", "Busy day on blog.example.com"]);
  });

  test("R454: a usual of 0 takes 30 visits, and fewer than 4 counted weekdays give none", async () => {
    device("busy");
    // Added on the first of the 4 weekdays: that day was counted only in part.
    const late = store.addSite("late.example.com", now - 28 * DAY).id;
    const old = store.addSite("old.example.com", now - 29 * DAY).id;
    weeks([], 30, late);
    weeks([], 30, old);
    await begin();
    expect(titles()).toEqual(["Busy day on old.example.com"]);
    expect(bodies()).toEqual(["30 visits on Tuesday, when it usually has none."]);
  });

  test("R454: today is the instance's, through midnight, also half an hour off", async () => {
    for (const [zone, midnight] of [
      ["Europe/Lisbon", "2026-10-21T00:00:00+01:00"],
      ["Asia/Kolkata", "2026-10-21T00:00:00+05:30"],
      ["UTC", "2026-10-21T00:00:00Z"],
    ] as const) {
      store.close();
      store = openAt(zone);
      const site = store.addSite(`${zone.toLowerCase().replace("/", "-")}.example.com`, 0).id;
      now = Date.parse(midnight) - 2 * HOUR;
      device("busy", now - HOUR);
      visit(site, now - HOUR, 40);
      now = Date.parse(midnight) + MINUTE;
      await begin();
      // Wednesday has no visit yet: Tuesday's are not taken for its own.
      expect(store.alerts().filter((a) => a.siteId === site)).toEqual([]);
      now += 2 * HOUR;
      visit(site, now - HOUR, 30);
      await alerts?.pass();
      const [raised] = store.alerts().filter((a) => a.siteId === site);
      expect(raised?.day).toBe("2026-10-21");
      expect(raised?.body).toBe("30 visits on Wednesday, when it usually has none.");
      alerts?.stop();
    }
  });
});

describe("a site added at 00:05 in a zone half an hour off", () => {
  test("R453: the weekly summary counts its first hits", async () => {
    store.close();
    store = openAt("Asia/Kolkata");
    store.removeSite(siteId);
    // Wednesday 4 November 2026; the summary is raised on Sunday the 8th.
    const midnight = Date.parse("2026-11-04T00:00:00+05:30");
    const site = store.addSite("new.example.com", midnight + 5 * MINUTE).id;
    visit(site, midnight + 10 * MINUTE, 2);
    visit(site, midnight + 3 * HOUR, 1);
    now = Date.parse("2026-11-08T19:00:00+05:30");
    device("weekly");
    await begin();
    expect(bodies()).toEqual(["3 visits.\nMost read: / on new.example.com, 3 visits."]);
  });

  test("R454: a busy day never reads the day it was added, nor the hour before that day", async () => {
    store.close();
    store = openAt("Asia/Kolkata");
    now = Date.parse("2026-11-04T19:00:00+05:30");
    device("busy");
    // On the first of the 4 weekdays, and on the day before it.
    for (const [host, back] of [
      ["late.example.com", 28],
      ["old.example.com", 29],
    ] as const) {
      const midnight = Date.parse("2026-11-04T00:00:00+05:30") - back * DAY;
      const site = store.addSite(host, midnight + 5 * MINUTE).id;
      visit(site, midnight + 10 * MINUTE, 50);
      visit(site, now - HOUR, 30);
    }
    await begin();
    expect(titles()).toEqual(["Busy day on old.example.com"]);
    expect(bodies()).toEqual(["30 visits on Wednesday, when it usually has none."]);
  });
});

describe("the weekly summary", () => {
  test("R453: it comes on Sunday at 19:00, once, and opens Home at 7 days", async () => {
    now = SUNDAY - 5 * MINUTE;
    device("weekly");
    visit(siteId, now - DAY, 12);
    await begin();
    expect(sent).toEqual([]);
    await next();
    expect(titles()).toEqual(["Weekly summary"]);
    expect(JSON.parse(sent[0]?.text ?? "").notification.navigate).toBe(`${ORIGIN}/?r=7d`);
    // Until 22:00, which is before 24 hours have passed.
    expect(sent[0]?.ttlSeconds).toBe(3 * 3600);
    await next();
    await restart();
    now += 23 * HOUR;
    await alerts?.pass();
    expect(sent).toHaveLength(1);
    now = SUNDAY + 7 * DAY;
    await alerts?.pass();
    expect(titles()).toEqual(["Weekly summary", "Weekly summary"]);
    expect(sent[1]?.tag).not.toBe(sent[0]?.tag);
  });

  test("R453, R455: with Vigia off at 19:00 it is raised until midnight and read at 08:00", async () => {
    now = SUNDAY + 5 * HOUR - MINUTE;
    device("weekly");
    visit(siteId, now - DAY, 12);
    await begin();
    expect(store.alerts()).toHaveLength(1);
    visit(siteId, now, 5);
    now = SUNDAY + 13 * HOUR - 1;
    await alerts?.pass();
    expect(sent).toEqual([]);
    now += 1;
    await alerts?.pass();
    // The figures are those of when it was raised; 14 hours are left until 22:00.
    expect(bodies()[0]?.split("\n")[0]).toBe("12 visits in the 7 days to Sunday.");
    expect(sent[0]?.ttlSeconds).toBe(14 * 3600);
  });

  test("R453: after midnight it is not raised", async () => {
    now = SUNDAY + 5 * HOUR;
    device("weekly");
    visit(siteId, now - DAY, 12);
    await begin();
    expect(store.alerts()).toEqual([]);
  });
});

describe("quiet hours and age", () => {
  test("R455: what is raised at 23:00 waits for 08:00 and names its day", async () => {
    now = Date.UTC(2026, 9, 20, 23);
    device("busy");
    weeks([1, 1, 1, 1], 50);
    await begin();
    expect(store.alerts()).toHaveLength(1);
    for (now += HOUR; now < Date.UTC(2026, 9, 21, 8); now += HOUR) await alerts?.pass();
    expect(sent).toEqual([]);
    await alerts?.pass();
    expect(bodies()).toEqual(["50 visits on Tuesday, 50 times its usual."]);
    expect(sent[0]?.ttlSeconds).toBe(14 * 3600);
  });

  test("R455: nothing is sent from 24 hours on, and it is forgotten once its day has passed", async () => {
    device("busy");
    weeks([1, 1, 1, 1], 50);
    answer = () => SILENT;
    await begin();
    now = TUESDAY + DAY - 1000;
    await alerts?.pass();
    expect(sent.map((s) => s.ttlSeconds)).toEqual([4 * 3600 + 40 * 60, 1]);
    now += 1000;
    await alerts?.pass();
    expect(sent).toHaveLength(2);
    expect(store.alerts()).toEqual([]);
  });

  test("R454, R455: an alert is kept while its day lasts, on a day of 25 hours too", async () => {
    store.close();
    store = openAt("Europe/Lisbon");
    // 25 October 2026 is an hour longer.
    now = Date.parse("2026-10-25T00:05:00+01:00");
    device("busy");
    visit(siteId, now, 40);
    await begin();
    // The running hour's visits are today's.
    expect(store.alerts()).toHaveLength(1);
    now = Date.parse("2026-10-25T23:55:00Z");
    expect(localDay(now, timeZone)).toBe("2026-10-25");
    await alerts?.pass();
    expect(store.alerts()).toHaveLength(1);
    now += 10 * MINUTE;
    await alerts?.pass();
    expect(store.alerts()).toEqual([]);
  });
});

describe("who gets what", () => {
  test("R456a: a device gets nothing raised before it was added or before the kind was on", async () => {
    const first = device("busy");
    const weekly = device("weekly");
    weeks([1, 1, 1, 1], 50);
    await begin();
    now += MINUTE;
    device("busy", now);
    switchKind(store, weekly.id, "busy", true, now);
    // Off and on again: the time is a new one.
    switchKind(store, first.id, "weekly", true, now);
    switchKind(store, first.id, "busy", false, now);
    switchKind(store, first.id, "busy", true, now);
    await next();
    expect(sent.map((s) => s.endpoint)).toEqual([first.endpoint]);
  });

  test("R451: only the devices with the kind on get it, each once, under one tag", async () => {
    const devices = [device("busy"), device("busy")];
    device("weekly");
    weeks([1, 1, 1, 1], 50);
    await begin();
    await next();
    expect(sent.map((s) => s.endpoint).sort()).toEqual(devices.map((d) => d.endpoint).sort());
    expect(new Set(sent.map((s) => s.tag)).size).toBe(1);
  });

  test("R450, R452: nothing is raised without a site, a contact or a device with the kind on", async () => {
    now = SUNDAY;
    weeks([1, 1, 1, 1], 50);
    await begin();
    const { id } = device("weekly");
    alerts?.stop();
    await begin(false);
    alerts?.stop();
    store.removeSite(siteId);
    await begin();
    expect(store.alerts()).toEqual([]);
    alerts?.stop();
    siteId = store.addSite("example.com", 0).id;
    weeks([1, 1, 1, 1], 50);
    await begin();
    expect(titles()).toEqual(["Weekly summary"]);
    expect(lastSend(id)).toBe("taken");
  });

  test("R66: a removed site takes what was raised for it along", async () => {
    device("busy");
    weeks([1, 1, 1, 1], 50);
    answer = () => SILENT;
    await begin();
    expect(store.removeSite(siteId)).toBe(true);
    expect(store.alerts()).toEqual([]);
    await next();
    expect(sent).toHaveLength(1);
  });

  test("R453, R66: a waiting weekly summary is not sent, nor raised again, once a site is removed", async () => {
    const other = store.addSite("gone.example.com", 0).id;
    now = SUNDAY;
    const first = device("weekly");
    const silent = device("weekly");
    visit(other, now - DAY, 12);
    answer = ({ endpoint }) => (endpoint === silent.endpoint ? SILENT : TAKEN);
    await begin();
    expect(bodies()[0]).toContain("gone.example.com");
    store.removeSite(other);
    answer = () => TAKEN;
    await next();
    await restart();
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(store.alerts())).not.toContain("gone.example.com");
    expect(lastSend(first.id)).toBe("taken");
    // Nor when no site is left, read the morning after.
    store.removeSite(siteId);
    now = SUNDAY + 13 * HOUR;
    await alerts?.pass();
    expect(sent).toHaveLength(2);
    expect(titles()).toEqual(["Weekly summary", "Weekly summary"]);
  });
});

describe("what a push service answers", () => {
  test("R457: 404 and 410 remove the device; another keeps its own", async () => {
    const gone = device("busy");
    const kept = device("busy");
    weeks([1, 1, 1, 1], 50);
    answer = ({ endpoint }) => (endpoint === gone.endpoint ? GONE : TAKEN);
    await begin();
    expect(lastSend(gone.id)).toBeUndefined();
    expect(lastSend(kept.id)).toBe("taken");
    expect(lines.some((l) => l.includes("device removed"))).toBe(true);
    await next();
    expect(sent).toHaveLength(2);
  });

  test("R457: busy or silent, it is tried at the next pass under the same tag, until it is taken", async () => {
    const { id } = device("busy");
    weeks([1, 1, 1, 1], 50);
    answer = () => BUSY;
    await begin();
    expect(lastSend(id)).toBe("unanswered");
    expect(sent).toHaveLength(1);
    answer = () => SILENT;
    await next();
    answer = () => TAKEN;
    await next();
    await next();
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((s) => s.tag)).size).toBe(1);
    expect(new Set(sent.map((s) => s.text)).size).toBe(1);
    expect(lastSend(id)).toBe("taken");
  });

  test("R457: refused, it is done and the row can say so", async () => {
    const { id } = device("busy");
    weeks([1, 1, 1, 1], 50);
    answer = () => REFUSED;
    await begin();
    await next();
    expect(sent).toHaveLength(1);
    expect(lastSend(id)).toBe("refused");
  });

  test("R457: a device that has to wait gets one try a pass, however much it is owed", async () => {
    device("busy");
    weeks([1, 1, 1, 1], 50);
    weeks([1, 1, 1, 1], 50, store.addSite("blog.example.com", 0).id);
    answer = () => BUSY;
    await begin();
    expect(sent).toHaveLength(1);
    answer = () => TAKEN;
    await next();
    expect(new Set(sent.slice(1).map((s) => s.tag)).size).toBe(2);
    expect(sent).toHaveLength(3);
  });
});

describe("a crash and a full disk", () => {
  test("R456: what is raised is in the store before it is sent, with its text and tag", async () => {
    device("busy");
    weeks([1, 1, 1, 1], 50);
    let kept: ReturnType<Store["alerts"]> = [];
    answer = () => {
      const other = openAt();
      kept = other.alerts();
      other.close();
      return TAKEN;
    };
    await begin();
    const { tag, body } = JSON.parse(sent[0]?.text ?? "").notification;
    expect(kept).toMatchObject([{ tag, body, doneFor: [] }]);
  });

  test("R456: stopped between send and record, it is sent again under the tag that replaces it", async () => {
    const { id } = device("busy");
    weeks([1, 1, 1, 1], 50);
    let release = (_: Outcome) => {};
    answer = () =>
      new Promise<Outcome>((done) => {
        release = done;
      });
    await begin();
    alerts?.stop();
    release(TAKEN);
    await settle();
    expect(lastSend(id)).toBeNull();
    answer = () => TAKEN;
    await restart();
    await next();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0] as Sent);
    expect(lastSend(id)).toBe("taken");
  });

  test("R456: with no room for the record, sending stops until the store takes it", async () => {
    const { id } = device("busy");
    weeks([1, 1, 1, 1], 50);
    weeks([1, 1, 1, 1], 50, store.addSite("blog.example.com", 0).id);
    failing.add("recordSend");
    await begin();
    await next();
    await next();
    // One was sent and taken; neither it nor the other is sent while that cannot be written.
    expect(sent).toHaveLength(1);
    expect(lines.filter((l) => l.includes("V101"))).toHaveLength(1);
    failing.clear();
    await next();
    // The record is written without another send, and the other goes out.
    expect(sent).toHaveLength(2);
    expect(sent[1]?.tag).not.toBe(sent[0]?.tag);
    expect(lastSend(id)).toBe("taken");
    expect(store.alerts().every((a) => a.doneFor.length === 1)).toBe(true);
    expect(lines.at(-1)).toContain("notifications work again");
  });

  test("R456: with no room to raise it, nothing is sent", async () => {
    device("busy");
    weeks([1, 1, 1, 1], 50);
    failing.add("addAlert");
    await begin();
    await next();
    expect(sent).toEqual([]);
    failing.clear();
    await next();
    expect(sent).toHaveLength(1);
  });

  test("R456: what is raised is on the disk before it is sent, a power cut included", () => {
    const run = spyOn(Database.prototype, "run");
    let statements: string[];
    try {
      const said = { title: "", body: "", path: "/", raisedAt: now } as const;
      store.addAlert({ ...said, tag: "t", kind: "busy", siteId, day: "2026-10-20" });
      statements = run.mock.calls.map(([sql]) => String(sql));
    } finally {
      run.mockRestore();
    }
    expect(statements[0]).toBe("PRAGMA synchronous = FULL");
    expect(statements[1]).toStartWith("INSERT INTO alerts");
    expect(statements[2]).toBe("PRAGMA synchronous = NORMAL");
  });

  test("R456: figures that cannot be read are said to be so", async () => {
    device("busy");
    failing.add("days");
    await begin();
    expect(lines.filter((l) => l.includes("V102"))).toHaveLength(1);
    expect(lines.some((l) => l.includes("V101"))).toBe(false);
  });

  test("R456: a store that cannot be read stops the pass, not the process", async () => {
    device("busy");
    weeks([1, 1, 1, 1], 50);
    failing.add("devices");
    await begin();
    expect(lines.filter((l) => l.includes("V102"))).toHaveLength(1);
    failing.clear();
    failing.add("device");
    await next();
    expect(sent).toEqual([]);
    failing.clear();
    await next();
    expect(sent).toHaveLength(1);
  });
});

describe("a send that hangs", () => {
  test("R459d: it holds up no other device, no second pass runs beside it, and a stop is at once", async () => {
    const hung = device("busy");
    const other = device("busy");
    weeks([1, 1, 1, 1], 50);
    answer = ({ endpoint }) => (endpoint === hung.endpoint ? new Promise(() => {}) : TAKEN);
    await begin();
    expect(lastSend(other.id)).toBe("taken");
    now += 5 * MINUTE;
    await alerts?.pass();
    await alerts?.pass();
    expect(sent).toHaveLength(2);
    alerts?.stop();
    expect(waiting).toBeNull();
    await alerts?.pass();
    expect(sent).toHaveLength(2);
  });

  test("R451, R455: a kind switched off and quiet hours that begin meanwhile end the sending", async () => {
    const off = device("busy");
    const late = device("busy");
    weeks([1, 1, 1, 1], 50);
    weeks([1, 1, 1, 1], 50, store.addSite("blog.example.com", 0).id);
    const release: ((outcome: Outcome) => void)[] = [];
    answer = () => new Promise<Outcome>((done) => release.push(done));
    await begin();
    switchKind(store, off.id, "busy", false, now);
    now = Date.UTC(2026, 9, 20, 22);
    for (const done of release) done(TAKEN);
    await settle();
    expect(sent).toHaveLength(2);
    expect(lastSend(late.id)).toBe("taken");
    expect(lastSend(off.id)).toBeUndefined();
    // The one that left has no row of its own behind.
    expect(store.alerts().flatMap((a) => a.doneFor)).toEqual([digestOf(late.id)]);
  });
});

test("R457: a pass runs at the start and then every 5 minutes", async () => {
  now = TUESDAY + 5 * MINUTE - 500;
  device("busy");
  weeks([1, 1, 1, 1], 50);
  answer = () => BUSY;
  await begin();
  expect(sent).toHaveLength(1);
  // The next one is a second past 17:30: 17:25 is too near.
  expect(waiting?.ms).toBe(5 * MINUTE + 1500);
  now += waiting?.ms ?? 0;
  waiting?.work();
  await settle();
  expect(sent).toHaveLength(2);
  expect(waiting?.ms).toBe(5 * MINUTE);
});

test("R459: no log line names a device, a key, a site or a text", async () => {
  const devices = [device("busy"), device("busy"), device("busy"), device("busy")];
  const outcomes = [TAKEN, GONE, SILENT, REFUSED];
  answer = ({ endpoint }) => outcomes[devices.findIndex((d) => d.endpoint === endpoint)] ?? TAKEN;
  weeks([1, 1, 1, 1], 50);
  await begin();
  failing.add("recordSend");
  await next();
  const log = lines.join("\n");
  expect(log).toContain("notification raised: busy day");
  expect(log).toContain("notification taken by its push service");
  expect(log).toContain("V101");
  for (const { id, endpoint } of devices) {
    for (const secret of [id, digestOf(id), endpoint, "pass-"]) expect(log).not.toContain(secret);
  }
  for (const text of ["example.com", "50 visits", "Busy day on", sent[0]?.tag ?? "none"]) {
    expect(log).not.toContain(text);
  }
});
