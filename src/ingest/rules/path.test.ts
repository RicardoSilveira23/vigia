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
