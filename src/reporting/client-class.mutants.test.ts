// Tests that kill the surviving mutants of client-class.ts (issue 175). No survivor is left as equivalent.
import { describe, expect, test } from "bun:test";
import { CLASS_LABELS, CLASS_RULES, CLIENT_CLASSES, classifyUserAgent } from "./client-class";

describe("client classes, mutants", () => {
  test("R36: there are four classes, each with a label", () => {
    expect([...CLIENT_CLASSES]).toEqual(["browser", "crawler", "script", "empty-or-other"]);
    expect(Object.keys(CLASS_LABELS).sort()).toEqual([...CLIENT_CLASSES].sort());
    for (const cls of CLIENT_CLASSES) expect(CLASS_LABELS[cls].length).toBeGreaterThan(0);
  });

  test("R36: the first rule matches a run of spaces and dashes, and nothing with a letter", () => {
    const first = CLASS_RULES[0];
    expect(first?.class).toBe("empty-or-other");
    for (const text of ["", " ", "-", "  ", "--", " - \t-"])
      expect(first?.pattern.test(text)).toBe(true);
    expect(first?.pattern.test("- a")).toBe(false);
  });

  test("R36: library names count at the start of the string only", () => {
    expect(classifyUserAgent("GuzzleHttp/7 curl/8 PHP/8")).toBe("script");
    expect(classifyUserAgent("xguzzlehttp/7")).toBe("empty-or-other");
    expect(classifyUserAgent("got (https://github.com/sindresorhus/got)")).toBe("script");
    expect(classifyUserAgent("xgot (https://example.com)")).toBe("empty-or-other");
    expect(classifyUserAgent("Faraday v2.7")).toBe("script");
    expect(classifyUserAgent("xfaraday v2.7")).toBe("empty-or-other");
  });

  test("R36: a bot page in a URL is a crawler, with or without the plural", () => {
    expect(classifyUserAgent("Example (+http://example.com/bot)")).toBe("crawler");
    expect(classifyUserAgent("Example (+http://example.com/bots)")).toBe("crawler");
    expect(classifyUserAgent("Example (+http://example.com/robot)")).toBe("empty-or-other");
  });

  test("R36: link previews and mobile stacks count at the start of the string only", () => {
    expect(classifyUserAgent("WhatsApp/2.23")).toBe("crawler");
    expect(classifyUserAgent("Foo WhatsApp/2.23")).toBe("empty-or-other");
    expect(classifyUserAgent("Dalvik/2.1.0 (Linux; U; Android 13)")).toBe("script");
    expect(classifyUserAgent("x Dalvik/2.1.0")).toBe("empty-or-other");
    expect(classifyUserAgent("CFNetwork/1494.0.7 Darwin/23.4.0")).toBe("script");
    expect(classifyUserAgent("x CFNetwork/1494.0.7")).toBe("empty-or-other");
    expect(classifyUserAgent("Opera/9.80 (Windows NT 6.1)")).toBe("browser");
    expect(classifyUserAgent("x Opera/9.80")).toBe("empty-or-other");
  });
});
