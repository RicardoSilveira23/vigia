import { describe, expect, test } from "bun:test";
import { classifyHit, DROP_REASONS, type HitInput } from "./index";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const base: HitInput = {
  userAgent: UA,
  purposes: [],
  address: "/Blog/Post/?utm_campaign=Spring#top",
  title: " A post ",
  referrer: "https://www.google.com/",
  width: 390,
  country: "pt",
  siteHost: "example.com",
  siteHosts: ["example.com"],
};

describe("R14, R16 to R19: a hit through every rule", () => {
  test("R16: an ordinary hit is classified", () => {
    expect(classifyHit(base)).toEqual({
      ok: true,
      hit: {
        path: "/blog/post",
        title: "A post",
        referrer: "Google",
        pairReferrer: "Google",
        campaign: "spring",
        browser: "Chrome",
        system: "Windows",
        size: "Phone",
        country: "PT",
      },
    });
  });

  test("R14: a bot, an empty user agent and a prefetch are dropped as bot", () => {
    expect(classifyHit({ ...base, userAgent: "curl/8.4.0" })).toEqual({ ok: false, reason: "bot" });
    expect(classifyHit({ ...base, userAgent: "" })).toEqual({ ok: false, reason: "bot" });
    expect(classifyHit({ ...base, purposes: ["prefetch"] })).toEqual({ ok: false, reason: "bot" });
  });

  test("R14a: a spam referrer is dropped as spam", () => {
    expect(classifyHit({ ...base, referrer: "https://semalt.com/" })).toEqual({
      ok: false,
      reason: "spam",
    });
  });

  test("R16: /favicon.ico, /robots.txt and a path with < are dropped as path", () => {
    for (const address of ["/favicon.ico", "/robots.txt", "/a<b"]) {
      expect(classifyHit({ ...base, address })).toEqual({ ok: false, reason: "path" });
    }
  });

  test("R14: the drop reasons are the closed set", () => {
    expect([...DROP_REASONS]).toEqual([
      "origin",
      "bot",
      "spam",
      "reload",
      "limit",
      "bound",
      "path",
    ]);
  });
});
