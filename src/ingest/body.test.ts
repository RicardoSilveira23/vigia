import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseBody, parsePixelQuery } from "./body";
import { loadScript, PLACEHOLDER_SCRIPT, pickEncoding } from "./script";

const q = (fields: Record<string, string>) => new URLSearchParams(fields).toString();
const FULL = { p: "https://Example.com/a/b?utm_campaign=x#top", t: "Hi", r: "", w: "390" };

describe("hit body", () => {
  test("R13: the beacon's four fields parse; the page becomes host and path with query", () => {
    expect(parseBody(q(FULL))).toEqual({
      host: "example.com",
      address: "/a/b?utm_campaign=x",
      title: "Hi",
      referrer: null,
      width: 390,
    });
  });

  test("R13: a missing, repeated or unknown field, a bad width or a non-web address does not parse", () => {
    const bad = [
      "",
      "{}",
      q({ ...FULL, w: "" }),
      q({ ...FULL, w: "123456" }),
      q({ ...FULL, w: "-1" }),
      q({ ...FULL, p: "" }),
      q({ ...FULL, p: "/a" }),
      q({ ...FULL, p: "javascript:alert(1)" }),
      q({ ...FULL, p: "file:///etc/passwd" }),
      `${q(FULL)}&x=1`,
      `${q(FULL)}&t=again`,
      q({ p: FULL.p, t: "", r: "" }),
    ];
    for (const text of bad) expect(parseBody(text)).toBeNull();
  });

  test("R7: the pixel takes the beacon's fields, or a bare path alone", () => {
    expect(parsePixelQuery(q(FULL))?.address).toBe("/a/b?utm_campaign=x");
    expect(parsePixelQuery("p=%2Fdocs%3Fref%3Dmail")).toEqual({
      host: null,
      address: "/docs?ref=mail",
      title: null,
      referrer: null,
      width: null,
    });
    for (const query of ["", "p=docs", "p=%2F%2Fevil.example", "p=%2Fa&t=x", "p=%2Fa&p=%2Fb"]) {
      expect(parsePixelQuery(query)).toBeNull();
    }
  });
});

describe("count script", () => {
  test("R8: Brotli is preferred, then gzip; q=0 refuses an encoding", () => {
    expect(pickEncoding("gzip, deflate, br, zstd")).toBe("br");
    expect(pickEncoding("gzip;q=0.5, br;q=0")).toBe("gzip");
    expect(pickEncoding("br;q=0, gzip;q=0")).toBe("identity");
    expect(pickEncoding(null)).toBe("identity");
  });

  test("R8: the beacon script is served as written", () => {
    const script = loadScript();
    const source = readFileSync(new URL("../beacon/count.js", import.meta.url), "utf8");
    expect(new TextDecoder().decode(script.bodies.identity)).toBe(source);
  });

  test("R8: without the beacon file the placeholder is served", () => {
    const script = loadScript(new URL("file:///nonexistent/vigia/count.js"));
    expect(new TextDecoder().decode(script.bodies.identity)).toBe(PLACEHOLDER_SCRIPT);
  });
});
