import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSnapshot } from "./snapshot";

const dirs: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "vigia-snapshot-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const stores = (root: string) => readdirSync(root).filter((n) => n.startsWith("vigia-preview-"));

describe("the snapshot command", () => {
  test("R190: no store is left after a run that fails", async () => {
    const root = temp();
    const out = temp();
    await expect(
      runSnapshot(out, { root, limits: { maxFiles: 2, maxFileBytes: 1_000_000 } }),
    ).rejects.toThrow("more files");
    expect(stores(root)).toEqual([]);
  });

  test("R190: no store is left after a run that is stopped", async () => {
    const root = temp();
    const stop = new AbortController();
    stop.abort();
    await expect(runSnapshot(temp(), { root, signal: stop.signal })).rejects.toThrow("stopped");
    expect(stores(root)).toEqual([]);
  });

  test("R188: a failed run leaves no manifest, not even an older one", async () => {
    const out = temp();
    writeFileSync(join(out, "manifest.json"), "{}");
    await expect(
      runSnapshot(out, { root: temp(), limits: { maxFiles: 2, maxFileBytes: 1_000_000 } }),
    ).rejects.toThrow();
    expect(existsSync(join(out, "manifest.json"))).toBe(false);
  });

  test("R189: a file over the size limit leaves no manifest", async () => {
    const out = temp();
    await expect(
      runSnapshot(out, { root: temp(), limits: { maxFiles: 100_000, maxFileBytes: 10 } }),
    ).rejects.toThrow("larger than");
    expect(existsSync(join(out, "manifest.json"))).toBe(false);
  });
});
