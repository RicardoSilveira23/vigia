import { describe, expect, test } from "bun:test";
import { describeAgent } from "./agents";

// The agents the seeded preview stores (src/preview-seed.ts).
const SEEDED: readonly [string, string, boolean][] = [
  [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Chrome on Windows",
    false,
  ],
  [
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
    "Chrome on Android",
    false,
  ],
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Safari on iOS",
    false,
  ],
  [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Chrome on macOS",
    false,
  ],
  [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
    "Firefox on Windows",
    false,
  ],
  [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
    "Edge on Windows",
    false,
  ],
  [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    "Safari on macOS",
    false,
  ],
  ["Mozilla/5.0 (compatible; ExampleBot/2.1; +https://crawler.example/bot)", "ExampleBot", true],
  [
    "Mozilla/5.0 (compatible; SearchExampleBot/1.0; +https://search.example/bot)",
    "SearchExampleBot",
    true,
  ],
  ["curl/8.5.0", "curl/8.5.0", false],
  ["python-requests/2.31.0", "python-requests/2.31.0", false],
  ["Go-http-client/2.0", "Go-http-client/2.0", false],
  [
    "FeedReaderExample/3.2 (+https://reader.example/feeds)",
    "FeedReaderExample/3.2 (+https://reader.example/feeds)",
    false,
  ],
];

describe("describeAgent", () => {
  for (const [agent, name, crawler] of SEEDED) {
    test(`R285: the seeded agent ${name} is named in words${crawler ? " and marked as a crawler" : ""}`, () => {
      expect(describeAgent(agent)).toEqual({ name, crawler });
    });
  }

  test("R285: an unknown agent is its own string, not a crawler", () => {
    expect(describeAgent("Zorp 9000 (unknown device)")).toEqual({
      name: "Zorp 9000 (unknown device)",
      crawler: false,
    });
  });

  test("R285: a string that names a spider or crawler is a crawler named by its own token", () => {
    expect(
      describeAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.example.com/bot.html)"),
    ).toEqual({ name: "Googlebot", crawler: true });
    expect(
      describeAgent("Mozilla/5.0 (compatible; Yahoo! Slurp; http://www.example.com/s)"),
    ).toEqual({ name: "Slurp", crawler: true });
    expect(describeAgent("ExampleSpider/1.0").crawler).toBe(true);
  });

  test("R285: the empty string and a device that only contains the letters bot are not crawlers", () => {
    expect(describeAgent("")).toEqual({ name: "", crawler: false });
    expect(describeAgent("CUBOT NOTE 20 PRO").crawler).toBe(false);
  });

  test("R285: a browser string with no system is named by its browser alone", () => {
    expect(describeAgent("Mozilla/5.0 (X; Y) Gecko/1 Firefox/1.0").name).toBe("Firefox");
  });
});
