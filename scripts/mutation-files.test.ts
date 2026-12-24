import { expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AREAS, chosen, testCommand } from "./mutation-files";

const ROOT = join(import.meta.dir, "..");
const entries = AREAS.flatMap((a) => a.entries);

test("Mutation: every hit rule is mutated", () => {
  const rules = readdirSync(join(ROOT, "src", "ingest", "rules"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "test-gen.ts")
    .map((f) => `src/ingest/rules/${f}`);
  const listed = entries.map((e) => e.file);
  expect(listed.filter((f) => f.startsWith("src/ingest/rules/")).sort()).toEqual(rules.sort());
  expect(new Set(listed).size).toBe(listed.length);
});

test("Mutation: every mutated file and every test named for it exists, and none is without tests", () => {
  for (const { file, tests } of entries) {
    expect(tests.length).toBeGreaterThan(0);
    for (const path of [file, ...tests])
      expect({ path, there: existsSync(join(ROOT, path)) }).toEqual({ path, there: true });
  }
});

test("Mutation: a name runs that file alone, and an unknown one is refused", () => {
  expect(chosen([])).toBe(AREAS);
  expect(chosen(["path.ts"]).flatMap((a) => a.entries.map((e) => e.file))).toEqual([
    "src/ingest/rules/path.ts",
  ]);
  expect(() => chosen(["path.ts", "nowhere.ts"])).toThrow("nowhere.ts");
});

test("Mutation: a mutant meets only its own file's tests, up to the first failure", () => {
  const [referrer] = chosen(["referrer.ts"]).flatMap((a) => a.entries);
  expect(referrer && testCommand(referrer)).toBe(
    "bun test --bail ./src/ingest/rules/referrer.test.ts ./src/ingest/rules/spam.test.ts",
  );
});
