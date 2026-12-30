import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Outcome } from "../push";
import { receiver } from "../push/testing/stand-ins";
import { openStore, type Store } from "../store";
import { raiseAlert } from "./alerts";
import {
  addDevice,
  deviceOf,
  digestOf,
  MAX_DEVICES,
  type NewDevice,
  recordOutcome,
  subscribeKey,
  switchKind,
} from "./devices";

const NOW = Date.UTC(2026, 11, 23, 10);
const HOUR = 3_600_000;

let store: Store;
beforeEach(() => {
  store = openStore(":memory:");
});
afterEach(() => store.close());

let made = 0;
function browser(extra: Partial<NewDevice> = {}): NewDevice {
  made += 1;
  const { endpoint, p256dh, auth } = receiver(`https://fcm.googleapis.com/fcm/send/test-${made}`);
  const origin = "https://vigia.example.com";
  return { endpoint, p256dh, auth, origin, kind: "weekly", replaces: null, ...extra };
}

/** Adds a device and gives the id it keeps. */
function added(device = browser(), now = NOW): string {
  const result = addDevice(store, device, now);
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

describe("the signing key", () => {
  test("R450: it is made once, and the browser gets its public half", () => {
    expect(store.signingKey()).toBeNull();
    const first = subscribeKey(store);
    const kept = store.signingKey();
    expect(Buffer.from(first, "base64url")).toHaveLength(65);
    expect(subscribeKey(store)).toBe(first);
    expect(store.signingKey()).toBe(kept);
    expect(first).not.toContain(kept ?? "");
    expect(store.keepSigningKey("another")).toBe(kept ?? "");
  });
});

describe("adding a device", () => {
  test("R459f: it may name its own id, so that it is found when the answer is lost", () => {
    const id = "own_id-0123456789abcdefghijkLMNO";
    const device = browser({ id });
    expect(added(device)).toBe(id);
    expect(deviceOf(store, id)?.endpoint).toBe(device.endpoint);
    expect(JSON.stringify(store.devices())).not.toContain(id);
    // The same id again is the same device, with another address too.
    const moved = browser({ id });
    expect(added(moved)).toBe(id);
    expect(store.devices().map((one) => one.endpoint)).toEqual([moved.endpoint]);
    for (const wrong of ["", "short", "a".repeat(33), `${"a".repeat(31)}!`])
      expect(addDevice(store, browser({ id: wrong }), NOW)).toEqual({ ok: false, error: "id" });
    expect(store.devices()).toHaveLength(1);
  });

  test("R459f: the device alone keeps its id; the store holds a digest of it", () => {
    const device = browser();
    const id = added(device);
    expect(id).toMatch(/^[\w-]{32}$/);
    expect(added()).not.toBe(id);
    const kept = deviceOf(store, id);
    expect(kept).toEqual({
      id: digestOf(id),
      endpoint: device.endpoint,
      p256dh: device.p256dh,
      auth: device.auth,
      origin: device.origin,
      addedAt: NOW,
      since: { weekly: NOW, busy: null },
      lastSend: null,
    });
    // The digest is not an id: who reads the store cannot ask as the device.
    expect(deviceOf(store, digestOf(id))).toBeNull();
    for (const other of ["", "x", id.slice(1), `${id}A`]) expect(deviceOf(store, other)).toBeNull();
  });

  test("R458: an address outside the push services is refused, and so are bad keys", () => {
    for (const endpoint of [
      "https://push.example.com/x",
      "http://fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://127.0.0.1/x",
      `https://fcm.googleapis.com/${"x".repeat(2048)}`,
      "",
    ]) {
      expect(addDevice(store, browser({ endpoint }), NOW)).toEqual({ ok: false, error: "address" });
    }
    for (const keys of [{ p256dh: "AAAA" }, { auth: "" }]) {
      expect(addDevice(store, browser(keys), NOW)).toEqual({ ok: false, error: "keys" });
    }
    expect(store.devices()).toEqual([]);
  });

  test("R459: ten devices are kept and an eleventh is refused, nothing changed", () => {
    const devices = Array.from({ length: MAX_DEVICES }, () => browser());
    const ids = devices.map((d) => added(d));
    const before = store.devices();
    expect(addDevice(store, browser(), NOW)).toEqual({ ok: false, error: "full" });
    // An id that names no device makes no room.
    const unknown = browser({ replaces: "A".repeat(32) });
    expect(addDevice(store, unknown, NOW)).toEqual({ ok: false, error: "full" });
    expect(store.devices()).toEqual(before);
    // One of the ten turned on anew takes its own place, by its id or by its address.
    const anew = added(browser({ replaces: ids[0] ?? "" }));
    expect(deviceOf(store, ids[0] ?? "")).toBeNull();
    expect(deviceOf(store, anew)).not.toBeNull();
    added({ ...browser(), endpoint: devices[1]?.endpoint ?? "" });
    expect(deviceOf(store, ids[1] ?? "")).toBeNull();
    expect(store.devices()).toHaveLength(MAX_DEVICES);
  });
});

describe("switching a kind", () => {
  test("R456a: each kind keeps the time it was switched on, and a new time when it is again", () => {
    const id = added();
    expect(switchKind(store, id, "busy", true, NOW + HOUR)).toBe(true);
    // Said twice, as from two tabs: the first time stands.
    switchKind(store, id, "busy", true, NOW + 2 * HOUR);
    expect(deviceOf(store, id)?.since).toEqual({ weekly: NOW, busy: NOW + HOUR });
    switchKind(store, id, "weekly", false, NOW + 3 * HOUR);
    switchKind(store, id, "weekly", true, NOW + 4 * HOUR);
    expect(deviceOf(store, id)?.since).toEqual({ weekly: NOW + 4 * HOUR, busy: NOW + HOUR });
    expect(deviceOf(store, id)?.addedAt).toBe(NOW);
  });

  test("R451: the last kind off removes the device, and no other", () => {
    const id = added();
    const other = added();
    switchKind(store, id, "busy", true, NOW);
    switchKind(store, id, "weekly", false, NOW);
    expect(deviceOf(store, id)).not.toBeNull();
    expect(switchKind(store, id, "busy", false, NOW)).toBe(true);
    expect(deviceOf(store, id)).toBeNull();
    expect(deviceOf(store, other)).not.toBeNull();
    expect(switchKind(store, id, "busy", true, NOW)).toBe(false);
    expect(store.devices()).toHaveLength(1);
  });
});

describe("what became of a message", () => {
  test("R456: what is done for a device goes with it, whichever way it goes", () => {
    const said = {
      kind: "busy",
      siteId: 1,
      day: "2026-12-23",
      title: "",
      body: "",
      path: "/",
    } as const;
    expect(raiseAlert(store, { ...said, raisedAt: NOW })).toBe(true);
    // Once for the site and day.
    expect(raiseAlert(store, { ...said, raisedAt: NOW + 1 })).toBe(false);
    const tag = store.alerts()[0]?.tag ?? "";
    const doneFor = () => store.alerts()[0]?.doneFor;
    const taken = { result: "taken", status: 201 } as const;
    const same = browser();
    const ways: ((id: string) => void)[] = [
      (id) => recordOutcome(store, digestOf(id), tag, { result: "gone", status: 404 }),
      (id) => switchKind(store, id, "weekly", false, NOW),
      (id) => added(browser({ replaces: id })),
      () => added({ ...browser(), endpoint: same.endpoint }),
    ];
    for (const [i, leave] of ways.entries()) {
      const id = added(i === 3 ? same : browser());
      recordOutcome(store, digestOf(id), tag, taken);
      recordOutcome(store, digestOf(id), tag, taken);
      expect(doneFor()).toEqual([digestOf(id)]);
      leave(id);
      expect(doneFor()).toEqual([]);
      // Its answer comes after it left.
      recordOutcome(store, digestOf(id), tag, taken);
      expect(doneFor()).toEqual([]);
    }
  });

  test("R459f, R457: taken, refused or not answered is kept; a device that is gone goes", () => {
    const id = added();
    const other = added();
    const last = (outcome: Outcome) => {
      const device = deviceOf(store, id);
      if (device === null) throw new Error("no device");
      recordOutcome(store, device.id, "tag", outcome);
      return deviceOf(store, id)?.lastSend;
    };
    expect(last({ result: "later", code: "V502", status: null })).toBe("unanswered");
    expect(last({ result: "taken", status: 201 })).toBe("taken");
    expect(last({ result: "later", code: "V501", status: 429 })).toBe("unanswered");
    expect(last({ result: "refused", code: "V500", status: 403 })).toBe("refused");
    expect(deviceOf(store, other)?.lastSend).toBeNull();
    expect(last({ result: "gone", status: 410 })).toBeUndefined();
    expect(store.devices().map((d) => d.id)).toEqual([digestOf(other)]);
  });
});
