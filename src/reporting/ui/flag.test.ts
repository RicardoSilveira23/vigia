import { describe, expect, test } from "bun:test";
import drawings from "../assets/flags/flags.json";
import { flag } from "./flag";

const text = (code: string) => flag(code).text;

describe("flags", () => {
  test("R519a: a code with a drawing is a round flag drawn into the page", () => {
    expect(text("PT")).toStartWith('<span class="flag" aria-hidden="true"><svg viewBox="0 0 512');
    expect(text("PT")).toContain('clip-path="circle(50%)"');
    expect(text("PT")).toContain(drawings.PT);
    expect(text("PT")).not.toContain(drawings.FR);
  });

  test("R519a: Unknown has a question mark, a code without a drawing its two letters", () => {
    expect(text("Unknown")).toBe('<span class="flag no unknown" aria-hidden="true">?</span>');
    expect(text("ZZ")).toBe('<span class="flag no" aria-hidden="true">ZZ</span>');
    expect(text("XX")).toBe('<span class="flag no" aria-hidden="true">XX</span>');
  });

  test("R519a: what is not a code has no flag", () => {
    for (const name of ["Other", "", "pt", "PRT", "__proto__", "<b"]) expect(text(name)).toBe("");
  });

  test("R573: no drawing holds a style, and none an id that two flags would share", () => {
    const all = Object.entries(drawings);
    expect(all.length).toBeGreaterThan(240);
    for (const [code, body] of all) {
      expect(code).toMatch(/^[A-Z]{2}$/);
      expect(body).not.toMatch(/style|\bid=|url\(|href=|<script/);
    }
  });
});
