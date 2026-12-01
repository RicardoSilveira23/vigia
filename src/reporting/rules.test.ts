import { describe, expect, test } from "bun:test";
import { isAllowedHost, isCalendarDate, matchRoute, normalizeHost, parseQuery } from "./rules";

const ALLOWED = ["localhost", "127.0.0.1", "::1", "vigia.example.com"];
const q = (query: string) => parseQuery(new URLSearchParams(query));

describe("host rules", () => {
  test("R50: strips the port, lowercases, and reads the bracket form", () => {
    expect(normalizeHost("Localhost:8787")).toBe("localhost");
    expect(normalizeHost("VIGIA.example.com")).toBe("vigia.example.com");
    expect(normalizeHost("[::1]:8787")).toBe("::1");
    expect(normalizeHost("[::1]")).toBe("::1");
    expect(normalizeHost("localhost:65535")).toBe("localhost");
  });

  test("R50: missing, empty and malformed headers name no host", () => {
    for (const bad of [
      null,
      "",
      "   ",
      ":80",
      "localhost:",
      "localhost:abc",
      "[::1",
      "[::1]x",
      "[localhost]",
      "[127.0.0.1]",
      "localhost:65536",
      "[::1]:99999",
    ]) {
      expect(normalizeHost(bad)).toBeUndefined();
      expect(isAllowedHost(bad, ALLOWED)).toBe(false);
    }
  });

  test("R50: only an exact match on the list passes", () => {
    for (const ok of [
      "localhost",
      "LOCALHOST:1",
      "127.0.0.1:80",
      "[::1]:80",
      "vigia.example.com",
    ]) {
      expect(isAllowedHost(ok, ALLOWED)).toBe(true);
    }
    for (const no of [
      "localhost.",
      "evil.example.com",
      "localhost.evil.example.com",
      "xlocalhost",
      "localhost@evil.example.com",
      "localhost/",
      "localhost evil",
      "::1",
      "127.0.0.2",
    ]) {
      expect(isAllowedHost(no, ALLOWED)).toBe(false);
    }
  });
});

describe("routes", () => {
  test("R54: routes on the exact path only", () => {
    expect(matchRoute("/").kind).toBe("overview");
    expect(matchRoute("/status").kind).toBe("status");
    expect(matchRoute("/health").kind).toBe("health");
    expect(matchRoute("/site/example.com")).toEqual({ kind: "site", host: "example.com" });
    for (const path of ["/status/", "/site/", "/site", "/site/a/b", "/site/%zz", "/x"]) {
      expect(matchRoute(path).kind).toBe("notFound");
    }
    // An encoded slash stays in the decoded name, which no configured site equals.
    expect(matchRoute("/site/%2F")).toEqual({ kind: "site", host: "/" });
  });
});

describe("query rules", () => {
  test("R54: tab is one of three names, absent means traffic, anything else or a repeat is named", () => {
    for (const tab of ["traffic", "pages", "health"] as const) {
      expect(q(`tab=${tab}`)).toEqual({
        ok: true,
        range: "30d",
        from: undefined,
        to: undefined,
        end: undefined,
        tab,
        measure: "visits",
        grain: "day",
        page: undefined,
      });
    }
    expect(q("range=7d")).toMatchObject({ tab: "traffic" });
    for (const query of ["tab=x", "tab=", "tab=Pages", "tab=traffic&tab=pages", "tab=a&tab=a"]) {
      expect(q(query)).toEqual({ ok: false, parameter: "tab" });
    }
    expect(q(`tab=${"a".repeat(5000)}`)).toEqual({ ok: false, parameter: "tab" });
    expect(q("range=x&tab=x")).toEqual({ ok: false, parameter: "range" });
  });

  test("R157: measure is one of four names, absent or unknown means visits, a repeat is named", () => {
    for (const measure of ["visits", "views", "speed", "notfound"] as const) {
      expect(q(`measure=${measure}`)).toMatchObject({ ok: true, tab: "traffic", measure });
    }
    expect(q("")).toMatchObject({ measure: "visits" });
    // The measures that left Traffic, and anything else, read as visits.
    for (const query of [
      "measure=x",
      "measure=",
      "measure=Visits",
      "measure=pageViews",
      "measure=requests",
      "measure=bytes",
      `measure=${"a".repeat(5000)}`,
    ]) {
      expect(q(query)).toMatchObject({ ok: true, measure: "visits" });
    }
    for (const query of ["measure=visits&measure=views", "measure=a&measure=a"]) {
      expect(q(query)).toEqual({ ok: false, parameter: "measure" });
    }
    // An earlier parameter is named first.
    expect(q("range=x&measure=x")).toEqual({ ok: false, parameter: "range" });
    expect(q("tab=x&measure=x")).toEqual({ ok: false, parameter: "tab" });
  });

  test("R159: grain is day or hour, absent or unknown means day, a repeat is named", () => {
    expect(q("grain=hour")).toMatchObject({ ok: true, grain: "hour" });
    expect(q("grain=day")).toMatchObject({ ok: true, grain: "day" });
    expect(q("")).toMatchObject({ grain: "day" });
    for (const query of ["grain=x", "grain=", "grain=Hour", `grain=${"a".repeat(5000)}`]) {
      expect(q(query)).toMatchObject({ ok: true, grain: "day" });
    }
    expect(q("grain=hour&grain=day")).toEqual({ ok: false, parameter: "grain" });
    expect(q("range=x&grain=hour")).toEqual({ ok: false, parameter: "range" });
  });

  test("R54: page is a path of at most 1024 characters with no control character, on the Traffic tab and with no measure", () => {
    expect(q("page=/a%20b")).toMatchObject({ ok: true, page: "/a b", tab: "traffic" });
    expect(q("")).toMatchObject({ page: undefined });
    expect(q(`page=/${"a".repeat(1023)}`)).toMatchObject({ ok: true });
    for (const query of [
      "page=a",
      "page=",
      `page=/${"a".repeat(1024)}`,
      "page=/%00",
      "page=/%7F",
      "page=/%C2%9F",
      "page=/%E2%80%AE",
      "page=/a&page=/a",
      "page=/a&tab=pages",
      "page=/a&measure=visits",
    ]) {
      expect(q(query)).toEqual({ ok: false, parameter: "page" });
    }
    // An earlier parameter is named first.
    expect(q("tab=x&page=a")).toEqual({ ok: false, parameter: "tab" });
  });

  test("R54: the default range is 30d, and all seven ranges are accepted", () => {
    expect(q("")).toEqual({
      ok: true,
      range: "30d",
      from: undefined,
      to: undefined,
      end: undefined,
      tab: "traffic",
      measure: "visits",
      grain: "day",
      page: undefined,
    });
    for (const range of ["24h", "7d", "30d", "90d", "12m", "all"] as const) {
      expect(q(`range=${range}`)).toEqual({
        ok: true,
        range,
        from: undefined,
        to: undefined,
        end: undefined,
        tab: "traffic",
        measure: "visits",
        grain: "day",
        page: undefined,
      });
    }
    expect(q("range=custom&from=2024-01-01&to=2024-01-31")).toEqual({
      ok: true,
      range: "custom",
      from: "2024-01-01",
      to: "2024-01-31",
      end: undefined,
      tab: "traffic",
      measure: "visits",
      grain: "day",
      page: undefined,
    });
  });

  test("R54: dates alone mean a custom range", () => {
    expect(q("from=2024-02-29&to=2024-02-29")).toEqual({
      ok: true,
      range: "custom",
      from: "2024-02-29",
      to: "2024-02-29",
      end: undefined,
      tab: "traffic",
      measure: "visits",
      grain: "day",
      page: undefined,
    });
  });

  test("R54: an invalid parameter is named by its fixed name", () => {
    const bad = (query: string, parameter: "range" | "from" | "to") =>
      expect(q(query)).toEqual({ ok: false, parameter });
    bad("range=x", "range");
    bad("range=", "range");
    bad(`range=${"a".repeat(5000)}`, "range");
    bad("range=7d&range=30d", "range");
    bad("from=2024-01-01", "to");
    bad("to=2024-01-01", "from");
    bad("range=custom", "from");
    bad("from=2024-02-30&to=2024-03-01", "from");
    bad("from=2024-01-01&to=2024-13-01", "to");
    bad("from=2024-1-1&to=2024-01-02", "from");
    bad("from=2024-01-10&to=2024-01-09", "to");
    bad("range=7d&from=2024-01-01&to=2024-01-02", "range");
    bad("from=2024-01-01&from=2024-01-02&to=2024-01-03", "from");
  });

  test("R54: other parameters are ignored", () => {
    expect(q("range=7d&utm=1&utm=2")).toEqual({
      ok: true,
      range: "7d",
      from: undefined,
      to: undefined,
      end: undefined,
      tab: "traffic",
      measure: "visits",
      grain: "day",
      page: undefined,
    });
  });

  test("R54: calendar dates are real ones", () => {
    expect(isCalendarDate("2024-02-29")).toBe(true);
    expect(isCalendarDate("2023-02-29")).toBe(false);
    expect(isCalendarDate("2024-00-10")).toBe(false);
  });
});
