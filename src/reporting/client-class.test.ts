import { describe, expect, test } from "bun:test";
import { CLASS_RULES, type ClientClass, classifyUserAgent } from "./client-class";

const CHROME = "Chrome/120.0.0.0 Safari/537.36";
const CASES: readonly [ClientClass, string][] = [
  // Desktop and mobile browsers.
  [
    "browser",
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
  ],
  [
    "browser",
    `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`,
  ],
  ["browser", `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME}`],
  ["browser", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0"],
  [
    "browser",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15",
  ],
  [
    "browser",
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME} Edg/120.0.0.0`,
  ],
  [
    "browser",
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME} OPR/106.0.0.0`,
  ],
  [
    "browser",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  ],
  [
    "browser",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1",
  ],
  [
    "browser",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36",
  ],
  ["browser", "Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0"],
  ["browser", "Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; Trident/5.0)"],
  ["browser", "Opera/9.80 (Windows NT 6.1; U; en) Presto/2.10.289 Version/12.02"],
  // Declared crawlers.
  [
    "crawler",
    `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.example.com/bot.html) ${CHROME}`,
  ],
  ["crawler", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.example.com/bot.html)"],
  ["crawler", "Googlebot-Image/1.0"],
  ["crawler", "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.example.com/bingbot.htm)"],
  [
    "crawler",
    "Mozilla/5.0 (compatible; Yahoo! Slurp; http://www.example.com/help/us/ysearch/slurp)",
  ],
  [
    "crawler",
    "Mozilla/5.0 (compatible; DuckDuckBot-Https/1.1; https://www.example.com/duckduckbot)",
  ],
  ["crawler", "Mozilla/5.0 (compatible; YandexBot/3.0; +http://www.example.com/bots)"],
  [
    "crawler",
    "Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.example.com/search/spider.html)",
  ],
  ["crawler", "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://www.example.com/robot/)"],
  ["crawler", "Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.example.com/bot.html)"],
  ["crawler", "facebookexternalhit/1.1 (+http://www.example.com/externalhit_uatext.php)"],
  ["crawler", "Twitterbot/1.0"],
  [
    "crawler",
    "Mozilla/5.0 AppleWebKit/605.1.15 (KHTML, like Gecko; compatible; GPTBot/1.0; +https://www.example.com/gptbot)",
  ],
  ["crawler", "Mozilla/5.0 (compatible; UptimeRobot/2.0; http://www.example.com/)"],
  // Scripts, libraries and headless tools.
  ["script", "curl/8.4.0"],
  ["script", "Wget/1.21.4"],
  ["script", "python-requests/2.31.0"],
  ["script", "Python-urllib/3.11"],
  ["script", "Go-http-client/1.1"],
  ["script", "Go-http-client/2.0"],
  ["script", "okhttp/4.12.0"],
  ["script", "axios/1.6.2"],
  ["script", "node-fetch/1.0 (+https://www.example.com/node-fetch)"],
  ["script", "Java/17.0.9"],
  ["script", "Apache-HttpClient/4.5.14 (Java/17.0.9)"],
  ["script", "PostmanRuntime/7.36.0"],
  [
    "script",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36",
  ],
  [
    "script",
    "Mozilla/5.0 (Unknown; Linux x86_64) AppleWebKit/538.1 (KHTML, like Gecko) PhantomJS/2.1.1 Safari/538.1",
  ],
  // Default strings of the libraries the table names.
  ["script", "GuzzleHttp/7.8.1 curl/8.4.0 PHP/8.2.13"],
  ["script", "Python/3.11 aiohttp/3.9.1"],
  ["script", "python-httpx/0.25.2"],
  ["script", "libwww-perl/6.72"],
  ["script", "Scrapy/2.11.0 (+https://www.example.com)"],
  ["script", "node"],
  ["script", "got (https://www.example.com/got)"],
  ["script", "Faraday v2.8.1"],
  ["script", "undici"],
  ["script", "Ruby"],
  ["script", "reqwest/0.11.22"],
  ["script", "Dart/3.2 (dart:io)"],
  ["script", "Deno/1.39.0"],
  ["script", "Bun/1.0.20"],
  ["script", "insomnia/8.4.5"],
  ["script", "HTTPie/3.2.2"],
  // Mobile app HTTP stacks are scripts or libraries, like okhttp and Dart.
  ["script", "Dalvik/2.1.0 (Linux; U; Android 13; SM-S918B Build/TP1A.220624.014)"],
  ["script", "CFNetwork/1485 Darwin/23.1.0"],
  ["script", "ExampleApp/4.2.1 (iPhone; iOS 17.2; Scale/3.00)"],
  ["script", "ExampleApp/4.2.1 (Linux; Android 14; Pixel 8)"],
  // Near misses: a browser or an app that only looks like a crawler.
  [
    "browser",
    "Mozilla/5.0 (Linux; Android 11; CUBOT NOTE 20 PRO) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36",
  ],
  [
    "browser",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]",
  ],
  [
    "browser",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.144 Mobile Safari/537.36 [Pinterest/Android]",
  ],
  ["crawler", "Pinterestbot/1.0 (+https://www.example.com/bot.html)"],
  ["crawler", "Mozilla/5.0 (compatible; ExampleBot; +https://www.example.com/info)"],
  ["crawler", "Mozilla/5.0 (compatible; YandexBot/3.0; +http://www.example.com/bots)"],
  ["crawler", "Example/1.0 (+http://www.example.com/bots)"],
  ["crawler", "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)"],
  ["crawler", "WhatsApp/2.23.20.0 A"],
  [
    "crawler",
    `Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) ${CHROME} Google-Read-Aloud`,
  ],
  // Empty and junk.
  ["empty-or-other", ""],
  ["empty-or-other", "   "],
  ["empty-or-other", "-"],
  ["empty-or-other", "Mozilla/5.0"],
  ["empty-or-other", "test"],
  ["empty-or-other", "asdf1234"],
];

describe("classifyUserAgent", () => {
  test("R36: the cases cover at least 30 strings and all four classes", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(CASES.map(([cls]) => cls)).size).toBe(4);
  });

  for (const [cls, ua] of CASES) {
    test(`R36: ${JSON.stringify(ua.slice(0, 60))} is ${cls}`, () => {
      expect(classifyUserAgent(ua)).toBe(cls);
    });
  }

  test("R36: long stored user agents are classified in time that grows linearly", () => {
    // Stored values are cut to 512 code points; repeated rule keywords must not make a match slow.
    const parts = [
      "bot",
      "bot-",
      "compatible;",
      "+http://a/",
      "+http://",
      "crawl",
      "Mozilla/5.0 (",
    ];
    const of = (part: string, length: number) =>
      part.repeat(Math.ceil(length / part.length)).slice(0, length);
    const timeOf = (ua: string) => {
      let best = Number.POSITIVE_INFINITY;
      for (let trial = 0; trial < 3; trial++) {
        const started = performance.now();
        for (let i = 0; i < 500; i++) classifyUserAgent(ua);
        best = Math.min(best, performance.now() - started);
      }
      return best;
    };
    for (const part of parts) {
      const short = timeOf(of(part, 512));
      const long = timeOf(of(part, 4096));
      // Eight times the length: about 8 times the time when linear, about 64 when quadratic.
      expect({ part, short: short < 100, growth: long / Math.max(short, 0.05) < 24 }).toEqual({
        part,
        short: true,
        growth: true,
      });
    }
  });

  test("R36: the rules are one ordered table of a class and a pattern", () => {
    expect(CLASS_RULES.length).toBeGreaterThan(0);
    for (const rule of CLASS_RULES) expect(rule.pattern).toBeInstanceOf(RegExp);
  });
});
