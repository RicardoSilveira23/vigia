import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CountedHit, openStore, type Store, type TitleChange } from "../store";
import type { Clock } from "./clock";
import type { ClassifiedHit } from "./rules";
import { TITLE_REPLACE_AFTER } from "./rules/title";
import {
  type CountedSite,
  NO_NAME,
  RELOAD_LIMIT,
  RELOAD_MS,
  SALT_BYTES,
  type Visitor,
  Visits,
} from "./visits";

class FakeClock implements Clock {
  constructor(public at: number) {}
  now(): number {
    return this.at;
  }
  advance(ms: number): void {
    this.at += ms;
  }
}

let dir: string;
let store: Store;
let siteId: number;
let site: CountedSite;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-visits-"));
  store = openStore(join(dir, "vigia.db"));
  const added = store.addSite("example.com", 0);
  siteId = added.id;
  site = { id: added.id, host: added.host, addedAt: added.addedAt };
});

afterEach(() => {
  try {
    store.close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
});

const T0 = Date.UTC(2026, 5, 1, 10, 0);
const ALICE: Visitor = { address: "203.0.113.7", userAgent: "ExampleAgent/1.0 alice" };
const BOB: Visitor = { address: "198.51.100.9", userAgent: "ExampleAgent/1.0 bob" };

function classified(path: string, more: Partial<ClassifiedHit> = {}): ClassifiedHit {
  return {
    path,
    title: null,
    referrer: null,
    pairReferrer: null,
    campaign: null,
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    ...more,
  };
}

function setup(at = T0, timeZone = "UTC") {
  const clock = new FakeClock(at);
  const visits = new Visits({ store, clock, timeZone });
  return { clock, visits };
}

function counted(visits: Visits, path: string, visitor = ALICE, more?: Partial<ClassifiedHit>) {
  const result = visits.count(site, classified(path, more), visitor);
  if (!result.ok) throw new Error(`dropped: ${result.reason}`);
  return result;
}

/** Applies what a listener would: the hits, titles and today's seen keys. */
function flush(visits: Visits, hits: CountedHit[], titles: TitleChange[] = []): void {
  store.applyBatch({ hits, titles, seen: visits.takeSeen() });
}

/** Removes a site, then adds one the same day; the store may give it the removed site's id. */
function replace(gone: CountedSite, host: string, at: number): CountedSite {
  store.removeSite(gone.id);
  const added = store.addSite(host, at);
  return { id: added.id, host: added.host, addedAt: added.addedAt };
}

describe("R22: visits after a site is removed", () => {
  test("R22, R50: a site given a removed site's id counts a returning visitor's first hit as a visit", () => {
    const { clock, visits } = setup();
    flush(visits, [counted(visits, "/").hit]);
    clock.advance(60_000);
    const next = replace(site, "example.org", clock.now());
    expect(next.id).toBe(site.id);
    const result = visits.count(next, classified("/"), ALICE);
    expect(result.ok && [result.hit.siteVisit, result.hit.pageVisit]).toEqual([true, true]);
  });

  test("R22, R50: the same host removed and added again counts the visitor again", () => {
    const { clock, visits } = setup();
    flush(visits, [counted(visits, "/").hit]);
    clock.advance(60_000);
    const again = replace(site, site.host, clock.now());
    const result = visits.count(again, classified("/"), ALICE);
    expect(result.ok && [result.hit.siteVisit, result.hit.pageVisit]).toEqual([true, true]);
  });
});

describe("R22: visits", () => {
  test("R22: the first hit counts a site visit and a page visit", () => {
    const { visits } = setup();
    const { hit } = counted(visits, "/");
    expect(hit.siteVisit).toBe(true);
    expect(hit.pageVisit).toBe(true);
    expect(hit.at).toBe(T0);
    expect(hit.siteId).toBe(siteId);
  });

  test("R22: a second page that day counts a page visit only", () => {
    const { visits } = setup();
    counted(visits, "/");
    const { hit } = counted(visits, "/about");
    expect(hit.siteVisit).toBe(false);
    expect(hit.pageVisit).toBe(true);
  });

  test("R22: the same page later that day is a page view with no visit", () => {
    const { clock, visits } = setup();
    counted(visits, "/");
    clock.advance(60_000);
    const { hit } = counted(visits, "/");
    expect(hit.siteVisit).toBe(false);
    expect(hit.pageVisit).toBe(false);
  });

  test("R22: the seen keys hold across batches, through the store", () => {
    const { clock, visits } = setup();
    flush(visits, [counted(visits, "/").hit]);
    clock.advance(60_000);
    const { hit } = counted(visits, "/");
    expect([hit.siteVisit, hit.pageVisit]).toEqual([false, false]);
  });

  test("R22: another visitor, or the same visitor on another site, is a new visit", () => {
    const { visits } = setup();
    counted(visits, "/");
    expect(counted(visits, "/", BOB).hit.siteVisit).toBe(true);
    const other = store.addSite("example.org", 0);
    const result = visits.count(other, classified("/"), ALICE);
    expect(result.ok && result.hit.siteVisit && result.hit.pageVisit).toBe(true);
  });

  test("R22: a missing user agent is a visitor of its own", () => {
    const { visits } = setup();
    counted(visits, "/", { address: ALICE.address, userAgent: null });
    expect(counted(visits, "/", ALICE).hit.siteVisit).toBe(true);
  });

  test("R22: the counted hit carries every dimension, none counted under the empty name", () => {
    const { visits } = setup();
    const { hit } = counted(visits, "/a");
    expect(hit).toMatchObject({
      page: "/a",
      referrer: NO_NAME,
      campaign: NO_NAME,
      browser: "Firefox",
      system: "Linux",
      size: "Laptop",
      country: "PT",
    });
    const named = counted(visits, "/b", ALICE, { referrer: "Google", campaign: "spring" }).hit;
    expect([named.referrer, named.campaign]).toEqual(["Google", "spring"]);
  });

  test("R410, R411: a page is paired with the referrer's own name, its country, and a campaign only if any", () => {
    const { visits } = setup();
    expect(counted(visits, "/a").hit.pairs).toEqual({
      referrer: NO_NAME,
      campaign: null,
      country: "PT",
    });
    const more = { referrer: null, pairReferrer: "This site", campaign: "spring" };
    const { hit } = counted(visits, "/b", ALICE, more);
    expect(hit.referrer).toBe(NO_NAME);
    expect(hit.pairs).toEqual({ referrer: "This site", campaign: "spring", country: "PT" });
  });
});

describe("R14b: reload guard", () => {
  test("R14b: a reload within 10 s adds no page view", () => {
    const { clock, visits } = setup();
    counted(visits, "/");
    clock.advance(RELOAD_MS - 1);
    expect(visits.count(site, classified("/"), ALICE)).toEqual({ ok: false, reason: "reload" });
  });

  test("R14b: 10 s after the counted view the page counts again", () => {
    const { clock, visits } = setup();
    counted(visits, "/");
    clock.advance(5_000);
    visits.count(site, classified("/"), ALICE);
    clock.advance(5_000);
    expect(visits.count(site, classified("/"), ALICE).ok).toBe(true);
  });

  test("R14b: another page or another visitor within 10 s is not a reload", () => {
    const { clock, visits } = setup();
    counted(visits, "/");
    clock.advance(1_000);
    expect(visits.count(site, classified("/about"), ALICE).ok).toBe(true);
    expect(visits.count(site, classified("/"), BOB).ok).toBe(true);
  });

  test("R14b: the guard holds at most its limit, forgetting the oldest pair first", () => {
    const { visits } = setup();
    counted(visits, "/");
    for (let i = 0; i < RELOAD_LIMIT; i += 1) {
      counted(visits, "/", { address: `192.0.2.${i % 256}`, userAgent: `Example ${i}` });
    }
    expect(visits.count(site, classified("/"), ALICE).ok).toBe(true);
  });
});

describe("R16a: titles", () => {
  test("R16a: the first title is written, a new one only after more than 10 hits", () => {
    const { visits } = setup();
    expect(counted(visits, "/", ALICE, { title: "Home" }).title).toEqual({
      siteId,
      page: "/",
      title: "Home",
    });
    expect(counted(visits, "/", BOB, { title: "Home" }).title).toBeNull();
    const changes: (TitleChange | null)[] = [];
    for (let i = 0; i <= TITLE_REPLACE_AFTER; i += 1) {
      const visitor = { address: `192.0.2.${i}`, userAgent: "Example" };
      changes.push(counted(visits, "/", visitor, { title: "Welcome" }).title);
    }
    expect(changes.slice(0, -1).every((change) => change === null)).toBe(true);
    expect(changes.at(-1)).toEqual({ siteId, page: "/", title: "Welcome" });
  });

  test("R16a: a reload records no title", () => {
    const { visits } = setup();
    counted(visits, "/", ALICE);
    for (let i = 0; i <= TITLE_REPLACE_AFTER; i += 1) {
      visits.count(site, classified("/", { title: "Reloaded" }), ALICE);
    }
    expect(counted(visits, "/", BOB, { title: "Other" }).title?.title).toBe("Other");
  });
});

describe("R23, R24: the daily salt", () => {
  test("R23: the first hit of the day stores a 32-byte random salt for the day", () => {
    const { visits } = setup();
    expect(store.daySalt("2026-06-01")).toBeNull();
    counted(visits, "/");
    const salt = store.daySalt("2026-06-01");
    expect(salt?.byteLength).toBe(SALT_BYTES);
    expect(salt?.some((byte) => byte !== 0)).toBe(true);
  });

  test("R23: a restart mid-day keeps the stored salt and the visitors seen", () => {
    const first = setup();
    flush(first.visits, [counted(first.visits, "/").hit]);
    const salt = store.daySalt("2026-06-01");
    const restarted = setup(T0 + 3_600_000);
    const { hit } = counted(restarted.visits, "/");
    expect([hit.siteVisit, hit.pageVisit]).toEqual([false, false]);
    expect(store.daySalt("2026-06-01")).toEqual(salt as Uint8Array);
  });

  test("R23: seen keys are 32-byte hashes that hold neither address nor user agent", () => {
    const { visits } = setup();
    counted(visits, "/");
    const keys = visits.takeSeen();
    expect(keys).toHaveLength(2);
    const text = new TextDecoder("latin1");
    for (const key of keys) {
      expect(key.byteLength).toBe(32);
      expect(text.decode(key)).not.toContain(ALICE.address);
    }
    expect(visits.takeSeen()).toEqual([]);
  });

  test("R23: after midnight the same visitor counts again and the old salt is gone", () => {
    const { clock, visits } = setup(Date.UTC(2026, 5, 1, 23, 59, 50));
    flush(visits, [counted(visits, "/").hit]);
    const oldSalt = store.daySalt("2026-06-01") as Uint8Array;
    clock.advance(20_000);
    const { hit } = counted(visits, "/");
    expect([hit.siteVisit, hit.pageVisit]).toEqual([true, true]);
    expect(store.daySalt("2026-06-01")).toBeNull();
    expect(store.daySalt("2026-06-02")).not.toEqual(oldSalt);
  });

  test("R23: a batch that straddles midnight carries only the new day's keys", () => {
    const { clock, visits } = setup(Date.UTC(2026, 5, 1, 23, 59, 59));
    const before = counted(visits, "/").hit;
    clock.advance(2_000);
    const after = counted(visits, "/about").hit;
    const seen = visits.takeSeen();
    expect(seen).toHaveLength(2);
    store.applyBatch({ hits: [before, after], seen });
    clock.advance(60_000);
    const again = counted(visits, "/").hit;
    expect([again.siteVisit, again.pageVisit]).toEqual([false, true]);
  });

  test("R23: the reload guard does not reach across midnight", () => {
    const { clock, visits } = setup(Date.UTC(2026, 5, 1, 23, 59, 59));
    counted(visits, "/");
    clock.advance(2_000);
    expect(visits.count(site, classified("/"), ALICE).ok).toBe(true);
  });

  test("R23: startToday drops yesterday's salt with no hit, and is idempotent within the day", () => {
    const { clock, visits } = setup();
    counted(visits, "/");
    clock.at = Date.UTC(2026, 5, 2, 0, 0, 1);
    expect(visits.startToday()).toBe("2026-06-02");
    const salt = store.daySalt("2026-06-02");
    expect(store.daySalt("2026-06-01")).toBeNull();
    expect(visits.startToday()).toBe("2026-06-02");
    expect(store.daySalt("2026-06-02")).toEqual(salt as Uint8Array);
  });

  test("R24: a clock stepped back across midnight keeps the later day", () => {
    const { clock, visits } = setup(Date.UTC(2026, 5, 2, 0, 0, 5));
    counted(visits, "/");
    clock.at = Date.UTC(2026, 5, 1, 23, 59, 58);
    expect(visits.startToday()).toBe("2026-06-02");
    expect(counted(visits, "/about").hit.siteVisit).toBe(false);
  });

  test("R24: the day is cut at the instance's local midnight, not UTC", () => {
    const { clock, visits } = setup(Date.UTC(2026, 5, 1, 20, 0), "America/New_York");
    counted(visits, "/");
    clock.at = Date.UTC(2026, 5, 2, 1, 0); // 21:00 local, still 1 June
    expect(counted(visits, "/about").hit.siteVisit).toBe(false);
    clock.at = Date.UTC(2026, 5, 2, 4, 0, 30); // 00:00:30 local, 2 June
    expect(counted(visits, "/contact").hit.siteVisit).toBe(true);
  });

  test.each([
    // Spring forward: 8 March 2026 has 23 hours in New York; 9 March starts at 04:00 UTC.
    [
      "spring forward",
      Date.UTC(2026, 2, 8, 5, 30),
      Date.UTC(2026, 2, 9, 3, 59),
      Date.UTC(2026, 2, 9, 4, 0, 30),
      "2026-03-08",
    ],
    // Fall back: 1 November 2026 has 25 hours; 2 November starts at 05:00 UTC.
    [
      "fall back",
      Date.UTC(2026, 10, 1, 4, 30),
      Date.UTC(2026, 10, 2, 4, 59),
      Date.UTC(2026, 10, 2, 5, 0, 30),
      "2026-11-01",
    ],
  ])(
    "R24: across a daylight-saving change (%s) the day still ends at local midnight",
    (_, start, lastMinute, nextDay, day) => {
      const { clock, visits } = setup(start, "America/New_York");
      flush(visits, [counted(visits, "/").hit]);
      const oldSalt = store.daySalt(day) as Uint8Array;
      clock.at = lastMinute;
      expect(counted(visits, "/").hit.siteVisit).toBe(false);
      clock.at = nextDay;
      const { hit } = counted(visits, "/");
      expect([hit.siteVisit, hit.pageVisit]).toEqual([true, true]);
      expect(store.daySalt(day)).toBeNull();
      expect(oldSalt.byteLength).toBe(SALT_BYTES);
    },
  );
});

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  return Buffer.from(haystack).indexOf(Buffer.from(needle)) !== -1;
}

function storeBytes(): Uint8Array[] {
  return readdirSync(dir).map((name) => readFileSync(join(dir, name)));
}

describe("I1: nothing about a visitor outlives the day", () => {
  test("I1: after the day rolls over the store files hold no key or salt from the day before", () => {
    const { clock, visits } = setup(Date.UTC(2026, 5, 1, 22, 0));
    const hits: CountedHit[] = [];
    const seen: Uint8Array[] = [];
    for (let i = 0; i < 50; i += 1) {
      hits.push(
        counted(visits, `/p${i}`, { address: `192.0.2.${i}`, userAgent: `Agent ${i}` }).hit,
      );
      const keys = visits.takeSeen();
      seen.push(...keys);
      store.applyBatch({ hits: hits.splice(0), seen: keys });
    }
    const oldSalt = store.daySalt("2026-06-01") as Uint8Array;
    clock.at = Date.UTC(2026, 5, 2, 0, 0, 1);
    visits.startToday();

    for (const bytes of storeBytes()) {
      expect(contains(bytes, oldSalt)).toBe(false);
      for (const key of seen) expect(contains(bytes, key)).toBe(false);
    }
    store.close();
    for (const bytes of storeBytes()) {
      expect(contains(bytes, oldSalt)).toBe(false);
      for (const key of seen) expect(contains(bytes, key)).toBe(false);
    }
  });

  test("I1: no address or user agent is ever written to the store", () => {
    const { visits } = setup();
    flush(visits, [counted(visits, "/", ALICE, { title: "Home" }).hit]);
    store.close();
    const encode = (text: string) => new TextEncoder().encode(text);
    for (const bytes of storeBytes()) {
      expect(contains(bytes, encode(ALICE.address))).toBe(false);
      expect(contains(bytes, encode(ALICE.userAgent as string))).toBe(false);
    }
  });
});

describe("R22, R25: a store read that fails", () => {
  test("R22: a hit whose seen-key read fails leaves nothing pending, so its retry still counts the visit", () => {
    const clock = new FakeClock(T0);
    let reads = 0;
    let failSecond = true;
    const flaky = {
      daySalt: (day: string) => store.daySalt(day),
      startDay: (day: string, salt: Uint8Array) => store.startDay(day, salt),
      isSeen: (key: Uint8Array) => {
        reads += 1;
        if (failSecond && reads === 2) throw new Error("disk I/O error");
        return store.isSeen(key);
      },
    };
    const visits = new Visits({ store: flaky, clock, timeZone: "UTC" });
    expect(() => visits.count(site, classified("/"), ALICE)).toThrow();
    expect(visits.takeSeen()).toHaveLength(0);
    failSecond = false;
    const result = visits.count(site, classified("/"), ALICE);
    if (!result.ok) throw new Error(`dropped: ${result.reason}`);
    expect(result.hit.siteVisit).toBe(true);
    expect(result.hit.pageVisit).toBe(true);
    expect(visits.takeSeen()).toHaveLength(2);
  });
});
