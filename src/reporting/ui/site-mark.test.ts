import { describe, expect, test } from "bun:test";
import { siteColour, siteLetter } from "./site-mark";

describe("site marks", () => {
  test("R519: the letter is the first of the host, www. aside", () => {
    expect(siteLetter("example.com")).toBe("E");
    expect(siteLetter("www.blog.example.com")).toBe("B");
    expect(siteLetter("wwwx.example.com")).toBe("W");
    expect(siteLetter("www.com")).toBe("W");
    expect(siteLetter("1.example.com")).toBe("1");
  });

  test("R519: an internationalised host gives the letter it is written with", () => {
    expect(siteLetter("xn--bcher-kva.example")).toBe("B");
    expect(siteLetter("xn--ber-goa.example")).toBe("Ü");
    expect(siteLetter("www.xn--ber-goa.example")).toBe("Ü");
    expect(siteLetter("xn--zz")).toBe("X");
  });

  test("R519: colours follow the order sites were added, twelve and then again", () => {
    expect(Array.from({ length: 14 }, (_, i) => siteColour(i + 1))).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1,
    ]);
  });
});
