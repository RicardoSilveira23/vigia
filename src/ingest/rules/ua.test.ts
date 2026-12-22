import { describe, expect, test } from "bun:test";
import { BROWSERS, SIZES, SYSTEMS } from "./lists/browsers";
import { prng, randomText } from "./test-gen";
import { classifyBrowser, classifySize, classifySystem, MAX_USER_AGENT } from "./ua";

const AGENTS: [string, string, string, string][] = [
  [
    "Chrome Windows",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Chrome",
    "Windows",
  ],
  [
    "Edge Windows",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
    "Edge",
    "Windows",
  ],
  [
    "Opera Windows",
    "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0",
    "Opera",
    "Windows",
  ],
  [
    "Firefox Linux",
    "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0",
    "Firefox",
    "Linux",
  ],
  [
    "Safari macOS",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
    "Safari",
    "macOS",
  ],
  [
    "Safari iPhone",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    "Safari",
    "iOS",
  ],
  [
    "Chrome iPhone",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1",
    "Chrome",
    "iOS",
  ],
  [
    "Firefox iPad",
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/130.0 Mobile/15E148 Safari/605.1.15",
    "Firefox",
    "iOS",
  ],
  [
    "Chrome Android",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
    "Chrome",
    "Android",
  ],
  [
    "Samsung Android",
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
    "Samsung Internet",
    "Android",
  ],
  [
    "Chrome ChromeOS",
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Chrome",
    "ChromeOS",
  ],
  ["unknown", "SomethingElse/1.0 (Plan9)", "Other", "Other"],
];

describe("R19: browser and system", () => {
  test.each(AGENTS)("R19: %s", (_name, ua, browser, system) => {
    expect(classifyBrowser(ua)).toBe(browser as never);
    expect(classifySystem(ua)).toBe(system as never);
  });

  test("R19: empty and absent are Other", () => {
    expect(classifyBrowser("")).toBe("Other");
    expect(classifySystem(undefined)).toBe("Other");
  });

  test("R19: every classified value is in its fixed list", () => {
    const next = prng(19);
    const pool = [...AGENTS.map((a) => a[1]), "Mozilla Chrome/ Edg/ OPR/ Android iPhone"];
    for (let i = 0; i < 2000; i += 1) {
      const ua =
        next() < 0.5
          ? randomText(next, "abc /;()0.CrmeFoxSaiAdnhwlux", 80)
          : (pool[Math.floor(next() * pool.length)] ?? "");
      expect(BROWSERS).toContain(classifyBrowser(ua));
      expect(SYSTEMS).toContain(classifySystem(ua));
    }
  });
});

describe("R19: screen size", () => {
  test.each([
    [1, "Phone"],
    [390, "Phone"],
    [767, "Phone"],
    [767.9, "Phone"],
    [768, "Tablet"],
    [1023, "Tablet"],
    [1024, "Laptop"],
    [1439, "Laptop"],
    [1440, "Large screen"],
    [3840, "Large screen"],
    [0, "Unknown"],
    [-5, "Unknown"],
    [Number.NaN, "Unknown"],
    [Number.POSITIVE_INFINITY, "Unknown"],
    [null, "Unknown"],
    [undefined, "Unknown"],
  ])("R19: width %p is %p", (width, expected) => {
    expect(classifySize(width)).toBe(expected as never);
  });

  test("R19: only the first 512 characters of a user agent are read", () => {
    const name = "Firefox/130.0";
    const fits = "x".repeat(MAX_USER_AGENT - name.length - 1);
    expect(classifyBrowser(`${fits} ${name}`)).toBe("Firefox");
    expect(classifyBrowser(`${"x".repeat(MAX_USER_AGENT)} ${name}`)).toBe("Other");
    expect(classifySystem(`${"x".repeat(MAX_USER_AGENT)} Windows`)).toBe("Other");
  });

  test("R19: the time to classify does not grow with the length of a user agent", () => {
    // Unbounded, one of these takes over 100 ms; bounded, all of them take a few.
    const started = performance.now();
    for (const filler of ["1", "version/1", "1."]) {
      const long = `Mozilla/5.0 version/${filler.repeat(Math.ceil(15_500 / filler.length))}`;
      for (let i = 0; i < 10; i += 1) expect(classifyBrowser(long)).toBe("Other");
    }
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("R19: every size is in the fixed list", () => {
    const next = prng(190);
    for (let i = 0; i < 500; i += 1) expect(SIZES).toContain(classifySize((next() - 0.1) * 5000));
  });
});
