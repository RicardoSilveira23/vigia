import { describe, expect, test } from "bun:test";
import { MAX_BODY_BYTES, parseHitBody } from "./body";

const body = (p: string, t = "Home", r = "", w = "393") =>
  new URLSearchParams({ p, t, r, w }).toString();

describe("hit body", () => {
  test("R1: a body with the four fields parses", () => {
    expect(
      parseHitBody(body("https://site.example/a?x=1", "A b", "https://r.example/", "1280")),
    ).toEqual({
      page: "https://site.example/a?x=1",
      title: "A b",
      referrer: "https://r.example/",
      width: 1280,
    });
  });

  test("R1: an empty title or referrer is kept as empty", () => {
    expect(parseHitBody(body("https://site.example/", "", ""))?.title).toBe("");
  });

  test("R1: a missing, unknown or repeated field gives null", () => {
    expect(parseHitBody("p=https%3A%2F%2Fsite.example%2F&t=x&r=&w=1&z=2")).toBeNull();
    expect(parseHitBody("p=https%3A%2F%2Fsite.example%2F&t=x&r=")).toBeNull();
    expect(parseHitBody(`${body("https://site.example/")}&w=2`)).toBeNull();
    expect(parseHitBody(body(""))).toBeNull();
  });

  test("R1: a width that is not a whole number gives null", () => {
    for (const w of ["", "-1", "1.5", "abc", "123456", "0x10"]) {
      expect(parseHitBody(body("https://site.example/", "t", "", w))).toBeNull();
    }
  });

  test("R13: empty or garbage input gives null", () => {
    expect(parseHitBody("")).toBeNull();
    expect(parseHitBody("{}")).toBeNull();
    expect(parseHitBody("\u0000\u0001")).toBeNull();
  });

  test("R13: a body over 2,048 bytes gives null, one at the limit parses", () => {
    const base = body("https://site.example/", "", "");
    const fill = (bytes: number) => `${base}`.replace("t=", `t=${"a".repeat(bytes)}`);
    const room = MAX_BODY_BYTES - new TextEncoder().encode(base).length;
    expect(parseHitBody(fill(room))).not.toBeNull();
    expect(parseHitBody(fill(room + 1))).toBeNull();
    // Counted in bytes, not characters.
    expect(parseHitBody(body("https://site.example/", "é".repeat(600)))).toBeNull();
  });
});
