import { describe, expect, test } from "bun:test";
import {
  homeHref,
  pageHref,
  rangeOf,
  rangeQuery,
  route,
  siteHref,
  snippetHref,
  sourceHref,
} from "./routes";

describe("routes", () => {
  test("R40: each screen has its address", () => {
    expect(route("/")).toEqual({ screen: "home" });
    expect(route("/add")).toEqual({ screen: "add" });
    expect(route("/sites/example.com")).toEqual({ screen: "site", host: "example.com" });
    expect(route("/sites/example.com/pages/")).toEqual({
      screen: "page",
      host: "example.com",
      path: "/",
    });
    expect(route("/sites/example.com/pages/docs/start")).toEqual({
      screen: "page",
      host: "example.com",
      path: "/docs/start",
    });
    expect(route("/sites/example.com/pages/caf%C3%A9")).toMatchObject({ path: "/café" });
  });

  test("R421: the address the marks are posted to is the site's screen; nothing under it is", () => {
    expect(route("/sites/example.com/marks")).toEqual({ screen: "site", host: "example.com" });
    expect(route("/sites/example.com/marks/remove")).toEqual({ screen: "none" });
    expect(route("/sites/example.com/marks/")).toEqual({ screen: "none" });
  });

  test("R49: the snippet step has its address under Add site", () => {
    expect(route(snippetHref("cork-oak.example"))).toEqual({
      screen: "snippet",
      host: "cork-oak.example",
    });
    for (const path of [
      "/add/",
      "/add/snippet",
      "/add/snippet/",
      "/add/snippet/Example.com",
      "/add/snippet/%3Cb%3E",
      "/add/snippet/example.com/more",
      "/add/other/example.com",
    ]) {
      expect(route(path)).toEqual({ screen: "none" });
    }
  });

  test("R415: a source has its kind in the path and its name in the query, once", () => {
    const of = (href: string) => {
      const url = new URL(href, "http://127.0.0.1");
      return route(url.pathname, url.searchParams);
    };
    const source = { screen: "source", host: "example.com", kind: "campaign", from: null } as const;
    for (const name of ["launch", "..", "/", "a&b", "100%", "a+b c", "лето"]) {
      expect(of(sourceHref("example.com", "campaign", name))).toEqual({ ...source, name });
    }
    const range = { length: "7d", back: 1 } as const;
    const href = sourceHref("example.com", "country", "PT", range, "/a b");
    expect(href).toBe("/sites/example.com/country?name=PT&page=%2Fa+b&r=7d&back=1");
    expect(of(href)).toMatchObject({ kind: "country", name: "PT", from: "/a b" });
    expect(of("/sites/example.com/referrer?name=x&page=y")).toMatchObject({ from: null });
    for (const path of [
      "referrer",
      "referrer?name=",
      "referrer?name=a&name=b",
      "referrer/a?name=b",
    ])
      expect(of(`/sites/example.com/${path}`)).toEqual({ screen: "none" });
    expect(of("/sites/Example.com/referrer?name=a")).toEqual({ screen: "none" });
  });

  test("R52: anything else, a host that is not a host or a bad escape names no screen", () => {
    for (const path of [
      "/nope",
      "/sites",
      "/sites/",
      "/sites/Example.com",
      "/sites/a%20b",
      "/sites/example.com/other",
      "/sites/example.com/pages/%E0%A4%A",
      "/add/",
    ]) {
      expect(route(path)).toEqual({ screen: "none" });
    }
  });

  test("R40: the range comes from ?r and ?back, a wrong value gives the default", () => {
    const of = (query: string) => rangeOf(new URLSearchParams(query), "2026-12-18");
    expect(of("")).toEqual({ length: "30d", back: 0 });
    expect(of("r=12m&back=2")).toEqual({ length: "12m", back: 2 });
    expect(of("r=1y&back=-1")).toEqual({ length: "30d", back: 0 });
    expect(of("r=7d&back=99999")).toEqual({ length: "7d", back: 0 });
    expect(of("r=7d&back=1.5")).toEqual({ length: "7d", back: 0 });
  });

  test.each([
    ["7d", 2970],
    ["30d", 691],
    ["12m", 55],
  ] as const)(
    "R40: %s steps back at most %p ranges on 2026-12-18; one more gives the default",
    (length, last) => {
      const of = (back: number) =>
        rangeOf(new URLSearchParams(`r=${length}&back=${back}`), "2026-12-18");
      expect(of(last)).toEqual({ length, back: last });
      expect(of(last + 1)).toEqual({ length, back: 0 });
    },
  );

  test("R40: the bound on back moves with today", () => {
    const of = (today: string) => rangeOf(new URLSearchParams("r=12m&back=56"), today);
    expect(of("2027-11-30")).toEqual({ length: "12m", back: 0 });
    expect(of("2027-12-01")).toEqual({ length: "12m", back: 56 });
  });

  test("R40: links keep a range that is not the default and round-trip through route", () => {
    expect(rangeQuery({ length: "30d", back: 0 })).toBe("");
    expect(homeHref({ length: "7d", back: 1 })).toBe("/?r=7d&back=1");
    expect(siteHref("example.com")).toBe("/sites/example.com");
    const href = pageHref("example.com", "/a b/c", { length: "12m" });
    expect(href).toBe("/sites/example.com/pages/a%20b/c?r=12m");
    expect(route(href.split("?")[0] ?? "")).toEqual({
      screen: "page",
      host: "example.com",
      path: "/a b/c",
    });
    expect(route(pageHref("example.com", "/"))).toMatchObject({ path: "/" });
  });
});
