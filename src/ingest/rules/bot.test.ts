import { describe, expect, test } from "bun:test";
import { isBotUserAgent, isPrefetch } from "./bot";

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const SAFARI_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

describe("R14: user agents", () => {
  const dropped: [string, string | null | undefined][] = [
    ["undefined", undefined],
    ["empty", ""],
    ["blank", "         "],
    ["under 10 characters", "Mozilla/5"],
    ["no space or slash", "SomeLongClientName"],
    ["contains ://", "Mozilla/5.0 (compatible; https://example.com/info)"],
    ["bot, any case", "Mozilla/5.0 (compatible; FooBOT/2.1)"],
    ["crawler", "Mozilla/5.0 (compatible; Example Crawler 1.0)"],
    ["spider", "Mozilla/5.0 (compatible; Examplespider 1.0)"],
    ["curl", "curl/8.4.0"],
    ["python library", "python-requests/2.31.0 (x86)"],
    ["headless browser", CHROME.replace("Chrome", "HeadlessChrome")],
    [
      "preview fetcher",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    ],
    ["http library with slash", "Go-http-client/2.0"],
  ];
  test.each(dropped)("R14: drops %s", (_name, ua) => {
    expect(isBotUserAgent(ua)).toBe(true);
  });

  test.each([
    ["desktop Chrome", CHROME],
    ["iPhone Safari", SAFARI_IOS],
    ["Firefox", "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0"],
  ])("R14: keeps %s", (_name, ua) => {
    expect(isBotUserAgent(ua)).toBe(false);
  });
});

describe("R14: prefetch headers", () => {
  test("R14: a prefetch, prerender or preview purpose is dropped", () => {
    expect(isPrefetch(["prefetch"])).toBe(true);
    expect(isPrefetch([undefined, "prefetch;prerender"])).toBe(true);
    expect(isPrefetch([null, undefined, undefined, "Prefetch"])).toBe(true);
    expect(isPrefetch(["preview"])).toBe(true);
  });
  test("R14: no purpose, or an unrelated one, is kept", () => {
    expect(isPrefetch([])).toBe(false);
    expect(isPrefetch([undefined, null, ""])).toBe(false);
    expect(isPrefetch(["navigate"])).toBe(false);
  });
});

describe("R14: user-agent edges", () => {
  test.each([
    ["10 characters with a slash", "Moz/1.0 ab", false],
    ["under 10 once trimmed", "   Moz/1.0   ", true],
    ["a space and no slash", "Mozilla compatible client", false],
    ["a slash and no space", "Mozilla/5.0(X11)", false],
  ])("R14: %s", (_what, ua, bot) => {
    expect(isBotUserAgent(ua)).toBe(bot);
  });
});
