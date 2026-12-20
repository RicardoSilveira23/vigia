import { describe, expect, test } from "bun:test";
import { createLogger } from "./logger";

function make() {
  const lines: string[] = [];
  const log = createLogger({
    write: (l) => lines.push(l),
    now: () => new Date("2026-12-20T10:00:00Z"),
  });
  return { log, lines };
}

describe("logger", () => {
  test("R61: one line per event, with time and level", () => {
    const { log, lines } = make();
    log.info("listening");
    log.warn("slow");
    expect(lines).toEqual([
      "2026-12-20T10:00:00.000Z info listening",
      "2026-12-20T10:00:00.000Z warn slow",
    ]);
  });

  test("R61: an event with line breaks is still one line", () => {
    const { log, lines } = make();
    log.info("a\nb\r\nc");
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/[\r\n]/);
  });

  test("R60: a failure line carries its code, cause and fix and is returned", () => {
    const { log, lines } = make();
    const line = log.fail("V101", "insert failed");
    expect(lines).toEqual([line]);
    expect(line).toContain(" error V101 insert failed. Why: ");
    expect(line).toContain(" Fix: ");
  });
});
