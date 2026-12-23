import { describe, expect, test } from "bun:test";
import { CATALOGUE, type ErrorCode, entryOf, errorLine } from "./catalogue";

const codes = Object.keys(CATALOGUE) as ErrorCode[];

describe("error catalogue", () => {
  test("R60: codes are V and three digits, unique, each in a range", () => {
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(/^V\d{3}$/);
      const n = Number(code.slice(1));
      expect(n >= 1 && n <= 599).toBe(true);
    }
  });

  test("R60: every entry has a title, a cause and a fix without a final stop", () => {
    for (const code of codes) {
      const entry = entryOf(code);
      for (const field of [entry.title, entry.cause, entry.fix]) {
        expect(field.trim()).not.toBe("");
        expect(field).not.toEndWith(".");
      }
    }
  });

  test("R60: a line reads code, what, Why: cause, Fix: fix", () => {
    const { cause, fix } = CATALOGUE.V100;
    expect(errorLine("V100", "open failed")).toBe(`V100 open failed. Why: ${cause}. Fix: ${fix}.`);
  });
});
