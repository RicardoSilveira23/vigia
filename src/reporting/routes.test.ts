import { describe, expect, test } from "bun:test";
import {
  homeHref,
  orderOf,
  pageHref,
  pagesHref,
  rangeOf,
  route,
  siteHref,
  siteSettingsHref,
  sitesHref,
  snippetHref,
  sourceHref,
  sourcesHref,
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

  test("R502: the places, Settings and the screens of a site have their addresses", () => {
    const of = (path: string) => {
      const url = new URL(path, "http://127.0.0.1");
      return route(url.pathname, url.searchParams);
    };
    const host = "example.com";
    expect(of("/sources")).toEqual({ screen: "sources", host: null });
    expect(of("/sources?site=example.com")).toEqual({ screen: "sources", host });
    expect(of("/pages")).toEqual({ screen: "pages", host: null });
    expect(of("/pages?site=example.com")).toEqual({ screen: "pages", host });
    expect(of("/settings")).toEqual({ screen: "settings" });
    expect(of("/sites")).toEqual({ screen: "sites" });
    expect(of("/sites/example.com/settings")).toEqual({ screen: "site-settings", host });
    expect(of("/sites/example.com/marks")).toEqual({ screen: "marks", host });
    expect(of("/sites/example.com/remove")).toEqual({ screen: "remove", host });
    for (const kind of ["referrer", "campaign", "country"] as const)
      expect(of(`/sources/${kind}?name=a%20b`)).toEqual({
        ...{ screen: "source", host: null, kind, name: "a b", from: null },
      });
    // Links and addresses are the same thing.
    const range = { length: "7d", back: 1 } as const;
    expect(sourcesHref(null)).toBe("/sources");
    expect(sourcesHref(host, range)).toBe("/sources?site=example.com&r=7d&back=1");
    expect(pagesHref(host)).toBe("/pages?site=example.com");
    expect(sitesHref(range)).toBe("/sites?r=7d&back=1");
    expect(siteSettingsHref(host)).toBe("/sites/example.com/settings");
    expect(sourceHref(null, "country", "PT", range)).toBe("/sources/country?name=PT&r=7d&back=1");
  });

  test("R502b: a site that is no host name names no screen; nothing lies under the new addresses", () => {
    for (const [path, query] of [
      ["/sources", "site=Example.com"],
      ["/sources", "site="],
      ["/pages", "site=a&site=b"],
      ["/sources/", ""],
      ["/sources/browser", "name=Firefox"],
      ["/sources/referrer", ""],
      ["/sources/referrer/x", "name=a"],
      ["/pages/x", ""],
      ["/settings/", ""],
      ["/sites/example.com/settings/x", ""],
    ] as const)
      expect(route(path, new URLSearchParams(query))).toEqual({ screen: "none" });
  });

  test("R521, R502b: an order that is not known is the usual one", () => {
    const of = (query: string) => orderOf(new URLSearchParams(query));
    expect([of("order=change"), of("order=name")]).toEqual(["change", "name"]);
    expect([of(""), of("order="), of("order=size")]).toEqual(["most", "most", "most"]);
    expect(homeHref({ length: "7d" }, "name")).toBe("/?order=name&r=7d");
  });

  test("R421: nothing lies under the address the notes are posted to", () => {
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
    expect(homeHref({ length: "30d", back: 0 })).toBe("/");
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
