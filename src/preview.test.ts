import { describe, expect, test } from "bun:test";
import { previewPort } from "./preview";

describe("the preview command", () => {
  test("R88: the preview port is the one asked for when it is a port, and 4173 otherwise", () => {
    expect(previewPort(undefined)).toBe(4173);
    expect(previewPort("8080")).toBe(8080);
    for (const bad of ["", "0", "65536", "-1", "80.5", "abc"]) expect(previewPort(bad)).toBe(4173);
  });
});
