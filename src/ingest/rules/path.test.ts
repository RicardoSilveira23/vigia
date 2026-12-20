import { describe, expect, test } from "bun:test";
import { cleanPath, MAX_PATH, pathOf, queryOf } from "./path";
import { prng, randomText } from "./test-gen";

function ok(address: string): string {
  const r = cleanPath(address);
  if (!r.ok) throw new Error(`dropped: ${address}`);
  return r.path;
}

describe("R16: path", () => {
  test.each([
    ["/", "/"],
    ["", "/"],
    ["/About/", "/about"],
    ["/a/b///", "/a/b"],
    ["/a?x=1", "/a"],
    ["/a#frag", "/a"],
    ["/a/?x=1#y", "/a"],
    ["a/b", "/a/b"],
    ["/caf%C3%A9", "/café"],
    ["/a%2Fb", "/a%2fb"],
    ["/a%3Fb%23c%25d", "/a%3fb%23c%25d"],
    ["/%zz", "/%zz"],
    ["/a%20b", "/a%20b"],
    ["/%E0%A4%A", "/%e0%a4%a"],
  ])("R16: %p becomes %p", (raw, expected) => {
    expect(ok(raw)).toBe(expected);
  });

  test.each([
    ["/favicon.ico"],
    ["/FAVICON.ICO?x=1"],
    ["/robots.txt"],
    ["/robots.txt/"],
    ["/a<b"],
    ["/a%3Cscript%3E"],
    ["/%3c"],
  ])("R16: %p is dropped with reason path", (raw) => {
    expect(cleanPath(raw)).toEqual({ ok: false, reason: "path" });
  });

  test("R16: keeps /favicon.ico below the root", () => {
    expect(ok("/img/favicon.ico")).toBe("/img/favicon.ico");
  });

  test("R16: a 300-character path is cut to 255", () => {
    expect(ok(`/${"a".repeat(299)}`)).toHaveLength(MAX_PATH);
  });

  test("R16: a cut never splits a percent sequence or a pair", () => {
    const encoded = ok(`/${"a".repeat(253)}%2fb`);
    expect(encoded).toBe(`/${"a".repeat(253)}`);
    const pair = ok(`/${"a".repeat(253)}\u{1F600}`);
    expect(pair).toBe(`/${"a".repeat(253)}`);
  });

  test("R16: pathOf and queryOf split an address", () => {
    expect(pathOf("/a/b?x=1#f")).toBe("/a/b");
    expect(queryOf("/a/b?x=1&y=2#f")).toBe("x=1&y=2");
    expect(queryOf("/a#f?x=1")).toBe("");
    expect(queryOf("/a")).toBe("");
  });

  test("R16: cleaning a path twice gives the same result", () => {
    const next = prng(16);
    for (let i = 0; i < 2000; i += 1) {
      const raw = randomText(next, "/%?#<aA0 .-_éz\u{1F600}\\\n3Cc2Ff", 400);
      const once = cleanPath(raw);
      if (!once.ok) continue;
      const twice = cleanPath(once.path);
      expect(twice).toEqual(once);
      expect(once.path.length).toBeLessThanOrEqual(MAX_PATH);
      expect(once.path.startsWith("/")).toBe(true);
    }
  });
});

describe("R16: path decoding and cutting at the edges", () => {
  const a = (n: number) => "a".repeat(n);

  test.each([
    ["/a%27b", "/a%27b"],
    ["/caf%C3%A9%FF", "/café%ff"],
    ["/%FF%C3%A9", "/%ffé"],
    ["/%41%42%43%44%45%46", "/abcdef"],
    ["/a\u0000b\u001fc", "/abc"],
    ["/a%0%41", "/a%0a"],
  ])("R16: %p becomes %p", (raw, expected) => {
    expect(ok(raw)).toBe(expected);
  });

  test("R16: a path of exactly 255 is kept whole, even ending on a lone %", () => {
    const path = `/${a(252)}%2`;
    expect(ok(path)).toBe(path);
  });

  test.each([
    ["U+10000 (lowest pair)", "\u{10000}"],
    ["U+10FC00 (highest lead)", "\u{10FC00}"],
  ])("R16: a cut never splits a surrogate pair: %s", (_what, char) => {
    expect(ok(`/${a(253)}${char}b`)).toBe(`/${a(253)}`);
  });

  test("R16: a character above the surrogates is kept whole at the cut", () => {
    expect(ok(`/${a(253)}\uff41b`)).toBe(`/${a(253)}\uff41`);
  });

  test("R16: a %XX starting two before the cut is dropped whole", () => {
    expect(ok(`/${a(252)}%2fzz`)).toBe(`/${a(252)}`);
  });

  test("R16: a %XX that the cut does not reach changes nothing", () => {
    expect(ok(`/${a(254)}b%2f`)).toBe(`/${a(254)}`);
    expect(ok(`/%2f${a(300)}`)).toBe(`/%2f${a(251)}`);
  });

  test("R16: queryOf without a fragment keeps the whole query", () => {
    expect(queryOf("/a?x=1")).toBe("x=1");
    expect(queryOf("?utm_source=b")).toBe("utm_source=b");
  });
});
