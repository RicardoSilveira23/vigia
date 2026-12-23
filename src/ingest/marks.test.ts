import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openStore, type Site, type Store } from "../store";
import { cleanMark, isDay, MAX_MARK_TEXT, MAX_MARKS, markDay, unmarkDay } from "./marks";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const AT = { now: NOW, timeZone: "UTC" };

let store: Store;
let site: Site;
beforeEach(() => {
  store = openStore(":memory:");
  site = store.addSite("example.com", Date.UTC(2026, 11, 4, 9));
});
afterEach(() => store.close());

const mark = (day: string, text = "Newsletter sent", at = AT) =>
  markDay(store, site, { day, text }, at);

describe("the text of a mark", () => {
  test("R420: control characters and the space around it go, everything else stays", () => {
    expect(cleanMark("  New\u0000 \u001bpost\u007f\u0085\r\n\u2028 ")).toBe("New post");
    for (const text of ['<b>"it\'s" & more</b>', "פוסט חדש!", "👩‍👩‍👧 launch 🎉"]) {
      expect(cleanMark(text)).toBe(text);
    }
  });

  test("R420: 1 to 60 characters are taken, counted as the form's maxlength counts them", () => {
    expect(mark("2026-12-07", "x")).toEqual({ ok: true });
    expect(mark("2026-12-08", "x".repeat(MAX_MARK_TEXT))).toEqual({ ok: true });
    expect(mark("2026-12-09", "x".repeat(MAX_MARK_TEXT + 1))).toEqual({
      ok: false,
      errors: { text: "long" },
    });
    // An emoji beyond U+FFFF counts as two, here and in the form.
    expect(mark("2026-12-10", "🎉".repeat(30))).toEqual({ ok: true });
    expect(mark("2026-12-11", `${"🎉".repeat(30)}x`)).toEqual({
      ok: false,
      errors: { text: "long" },
    });
    // Only what is kept counts.
    expect(mark("2026-12-12", `  ${"x".repeat(60)}\u0007  `)).toEqual({ ok: true });
    expect(store.marks(site.id).map((m) => m.day)).toEqual([
      "2026-12-12",
      "2026-12-10",
      "2026-12-08",
      "2026-12-07",
    ]);
  });

  test("R420: a text that would show as nothing is refused", () => {
    for (const text of ["", "   ", "\u00a0\u3000\ufeff", "\u0000\u001f", "\u200b\u200d\u202e"]) {
      expect(mark("2026-12-07", text)).toEqual({ ok: false, errors: { text: "empty" } });
    }
    expect(store.marks(site.id)).toEqual([]);
  });
});

describe("the day of a mark", () => {
  test("R421: from the day the site was added to today, both included", () => {
    expect(mark("2026-12-03")).toEqual({ ok: false, errors: { day: "before" } });
    expect(mark("2026-12-04")).toEqual({ ok: true });
    expect(mark("2026-12-18")).toEqual({ ok: true });
    expect(mark("2026-12-19")).toEqual({ ok: false, errors: { day: "after" } });
    expect(store.marks(site.id).map((m) => m.day)).toEqual(["2026-12-18", "2026-12-04"]);
  });

  test("R421: what is no calendar day is refused, and both reasons are given at once", () => {
    for (const day of ["", "today", "2026-02-30", "2026-12-7", "2026-12-07T00:00", "02026-12-07"]) {
      expect(isDay(day)).toBe(false);
      expect(mark(day)).toEqual({ ok: false, errors: { day: "missing" } });
    }
    expect(mark("2027-01-01", " ")).toEqual({
      ok: false,
      errors: { day: "after", text: "empty" },
    });
  });

  test("R421: days are those of the time zone, also half an hour off and just after midnight", () => {
    // 18:31 UTC is 00:01 of the next day at +05:30; 18:29 is still 23:59.
    const zone = "Asia/Kolkata";
    const after = { now: Date.UTC(2026, 11, 18, 18, 31), timeZone: zone };
    const before = { now: Date.UTC(2026, 11, 18, 18, 29), timeZone: zone };
    expect(mark("2026-12-19", "x", before)).toEqual({ ok: false, errors: { day: "after" } });
    expect(mark("2026-12-19", "x", after)).toEqual({ ok: true });
    expect(mark("2026-12-20", "x", after)).toEqual({ ok: false, errors: { day: "after" } });

    site = store.addSite("late.example.com", Date.UTC(2026, 11, 10, 18, 31));
    expect(mark("2026-12-10", "x", after)).toEqual({ ok: false, errors: { day: "before" } });
    expect(mark("2026-12-11", "x", after)).toEqual({ ok: true });
  });

  test("R421: west of UTC, today is still yesterday there", () => {
    const at = { now: Date.UTC(2026, 11, 18, 3), timeZone: "America/New_York" };
    expect(mark("2026-12-18", "x", at)).toEqual({ ok: false, errors: { day: "after" } });
    expect(mark("2026-12-17", "x", at)).toEqual({ ok: true });
  });
});

describe("how many marks", () => {
  test("R422: marking a marked day replaces its text; the same twice leaves one", () => {
    mark("2026-12-07", "First");
    mark("2026-12-07", "Second");
    mark("2026-12-07", "Second");
    expect(store.marks(site.id)).toEqual([{ day: "2026-12-07", text: "Second" }]);
  });

  test("R422: at most 500 a site: one more is refused, a marked day can still change", () => {
    const old = store.addSite("old.example.com", NOW - 600 * DAY);
    const day = (ago: number) => new Date(NOW - ago * DAY).toISOString().slice(0, 10);
    const put = (ago: number, text = "x") => markDay(store, old, { day: day(ago), text }, AT);
    for (let i = 0; i < MAX_MARKS; i++) expect(put(i)).toEqual({ ok: true });
    expect(put(500)).toEqual({ ok: false, errors: { day: "full" } });
    expect(put(3, "Changed")).toEqual({ ok: true });
    expect(store.marks(old.id)).toHaveLength(MAX_MARKS);
    // Another site has its own 500.
    expect(mark("2026-12-07")).toEqual({ ok: true });
    expect(unmarkDay(store, old, day(3))).toBe(true);
    expect(put(500)).toEqual({ ok: true });
  });

  test("R424: a removed mark is gone; one that is not there, or no day, removes nothing", () => {
    mark("2026-12-07");
    mark("2026-12-08");
    expect(unmarkDay(store, site, "2026-12-07")).toBe(true);
    expect(unmarkDay(store, site, "2026-12-07")).toBe(false);
    expect(unmarkDay(store, site, "nonsense")).toBe(false);
    expect(store.marks(site.id).map((m) => m.day)).toEqual(["2026-12-08"]);
  });
});
