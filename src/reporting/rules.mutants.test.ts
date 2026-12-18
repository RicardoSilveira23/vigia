// Tests that kill the surviving mutants of rules.ts (issue 175). Equivalent survivors, by line:
// 16 ConditionalExpression false, EqualityOperator `end <= 0`: with no `]` (or at index 0, which
//    cannot happen after `[`) `rest` is the whole value, starts with `[`, and is rejected on line 20.
// 11 `value === ""` made false or `&&`: an empty value gives an empty host, rejected on line 27.
// 25 `colon <= 0`: the host is empty at colon 0 and rejected on line 27 whatever the port.
// 35 `host !== undefined` made true: no entry equals undefined.
// 64 empty catch block: the code after the `if` returns the same notFound.
// 139 month check made true: a month out of range moves the year, which the year check catches.
// 139 day check made true: a day out of range moves the month, which the month check catches.
// 146 `i <= value.length`: charCodeAt past the end is NaN, which is not an unsafe character.
// 196, 204, 206, 208, 232, 242, 245 length comparisons against MAX_VALUE_LENGTH (and their
//    `false`/`true` forms): every value of 32 characters or more fails the next check anyway
//    (not a date, not a name), so the length guard changes no result.
// 229 `.slice(0, 33)` removed or `33` made `31`: same reason; the value fails the checks either way.

import { describe, expect, test } from "bun:test";
import { assetPath } from "./assets";
import { isAllowedHost, isCalendarDate, matchRoute, normalizeHost, parseQuery } from "./rules";

const q = (query: string, now?: Date) => parseQuery(new URLSearchParams(query), now);
const NOW = new Date("2026-12-08T12:00:00Z");

describe("host rules, mutants", () => {
  test("R50: a header of 300 characters is read, one of 301 names no host", () => {
    expect(normalizeHost("a".repeat(300))).toBe("a".repeat(300));
    expect(normalizeHost("a".repeat(301))).toBeUndefined();
  });

  test("R50: text after a closing bracket that is not a port is malformed", () => {
    expect(normalizeHost("[::1]x80")).toBeUndefined();
    expect(normalizeHost("[::1]:80")).toBe("::1");
  });

  test("R50: a port is one to five digits and nothing else", () => {
    expect(normalizeHost("localhost:80x")).toBeUndefined();
    expect(normalizeHost("localhost:x80")).toBeUndefined();
    expect(normalizeHost("localhost:123456")).toBeUndefined();
    expect(normalizeHost("localhost:8")).toBe("localhost");
  });

  test("R50: a missing header allows nothing", () => {
    expect(isAllowedHost(null, ["localhost"])).toBe(false);
  });
});

describe("route rules, mutants", () => {
  test("R54: every fixed path routes to its own kind", () => {
    expect(matchRoute("/theme")).toEqual({ kind: "theme" });
    expect(matchRoute("/assets/vigia.css")).toEqual({ kind: "asset", name: "css" });
    expect(matchRoute("/assets/vigia.js")).toEqual({ kind: "asset", name: "script" });
    // R376, R370: a font or an icon answers at its hashed address only.
    for (const name of ["inter-400.woff2", "inter-600.woff2", "icon.svg", "icon-512.png"]) {
      const path = assetPath(name);
      expect(path).toMatch(/^\/assets\/[a-z0-9-]+\.[0-9a-f]{8}\.(woff2|svg|png)$/);
      expect(matchRoute(path)).toEqual({ kind: "file", path });
      expect(matchRoute(`/assets/${name}`)).toEqual({ kind: "notFound" });
    }
    expect(matchRoute("/assets/mark.svg")).toEqual({ kind: "notFound" });
    expect(matchRoute("/assets/static/inter-400.woff2")).toEqual({ kind: "notFound" });
    expect(matchRoute("/assets/../tokens.ts")).toEqual({ kind: "notFound" });
    expect(matchRoute("/assets/toString")).toEqual({ kind: "notFound" });
    for (const odd of [
      "/assets/inter-400.0123ABCD.woff2",
      "/assets/inter-400.0123456.woff2",
      "/assets/inter-400.012345678.woff2",
      "/assets/icon.01234567.gif",
      "/assets/icon.01234567.svgz",
      "/assets/Icon.01234567.svg",
      "/x/assets/icon.01234567.svg",
    ]) {
      expect(matchRoute(odd)).toEqual({ kind: "notFound" });
    }
    // A well-shaped address of no file is a file route; the handler answers it 404.
    expect(matchRoute("/assets/inter-400.00000000.woff2")).toEqual({
      kind: "file",
      path: "/assets/inter-400.00000000.woff2",
    });
  });

  test("R54: only a path under /site/ names a site", () => {
    expect(matchRoute("/foobarbaz")).toEqual({ kind: "notFound" });
    expect(matchRoute("/sitex/a")).toEqual({ kind: "notFound" });
  });

  test("R54: a site segment is at most 600 characters", () => {
    expect(matchRoute(`/site/${"a".repeat(600)}`).kind).toBe("site");
    expect(matchRoute(`/site/${"a".repeat(601)}`).kind).toBe("notFound");
  });
});

describe("calendar dates, mutants", () => {
  test("R54: a date is the whole value, with a real year, month and day", () => {
    expect(isCalendarDate("x2024-01-01")).toBe(false);
    expect(isCalendarDate("2024-01-01x")).toBe(false);
    expect(isCalendarDate("0024-01-01")).toBe(false);
    expect(isCalendarDate("2024-02-30")).toBe(false);
    expect(isCalendarDate("2024-02-29")).toBe(true);
    expect(isCalendarDate("2023-02-29")).toBe(false);
  });
});

describe("query rules, mutants", () => {
  test("R31: end belongs to a named range other than all, and is a date before today", () => {
    expect(q("range=7d&end=2026-12-01", NOW)).toMatchObject({ ok: true, end: "2026-12-01" });
    expect(q("end=2026-12-01", NOW)).toMatchObject({ ok: true, range: "30d", end: "2026-12-01" });
    expect(q("range=all&end=2026-12-01", NOW)).toEqual({ ok: false, parameter: "end" });
    expect(q("range=custom&from=2026-01-01&to=2026-01-31&end=2026-12-01", NOW)).toEqual({
      ok: false,
      parameter: "end",
    });
    expect(q("from=2026-01-01&to=2026-01-31&end=2026-12-01", NOW)).toEqual({
      ok: false,
      parameter: "end",
    });
  });

  test("R31: end must be a calendar date", () => {
    expect(q("end=garbage")).toEqual({ ok: false, parameter: "end" });
    expect(q("end=2026-02-30")).toEqual({ ok: false, parameter: "end" });
    expect(q("end=2026-12-01")).toMatchObject({ ok: true, end: "2026-12-01" });
  });

  test("R31: end is before the current UTC day, today and later are refused", () => {
    expect(q("end=2026-12-07", NOW)).toMatchObject({ ok: true, end: "2026-12-07" });
    expect(q("end=2026-12-08", NOW)).toEqual({ ok: false, parameter: "end" });
    expect(q("end=2026-12-09", NOW)).toEqual({ ok: false, parameter: "end" });
    expect(q("end=2026-12-08")).toMatchObject({ ok: true, end: "2026-12-08" });
  });

  test("R54: a tab name of 32 characters or more is refused", () => {
    expect(q(`tab=${"a".repeat(40)}`)).toEqual({ ok: false, parameter: "tab" });
  });

  test("R165: order=changed belongs to the Pages tab and no other value is allowed", () => {
    expect(q("tab=pages&order=changed")).toMatchObject({
      ok: true,
      tab: "pages",
      order: "changed",
    });
    expect(q("tab=pages")).toMatchObject({ ok: true, order: undefined });
    expect(q("tab=pages&order=views")).toEqual({ ok: false, parameter: "order" });
    expect(q("tab=pages&order=")).toEqual({ ok: false, parameter: "order" });
    expect(q("order=changed")).toEqual({ ok: false, parameter: "order" });
    expect(q("tab=health&order=changed")).toEqual({ ok: false, parameter: "order" });
  });
});
