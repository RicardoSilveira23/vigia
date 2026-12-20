import { describe, expect, test } from "bun:test";
import { homeHref, pageHref, rangeOf, rangeQuery, route, siteHref, snippetHref } from "./routes";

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
    expect(rangeOf(new URLSearchParams(""))).toEqual({ length: "30d", back: 0 });
    expect(rangeOf(new URLSearchParams("r=12m&back=2"))).toEqual({ length: "12m", back: 2 });
    expect(rangeOf(new URLSearchParams("r=1y&back=-1"))).toEqual({ length: "30d", back: 0 });
    expect(rangeOf(new URLSearchParams("r=7d&back=99999"))).toEqual({ length: "7d", back: 0 });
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
