import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

async function readText(name: string): Promise<string> {
  return readFile(join(ROOT, name), "utf8");
}

describe("project", () => {
  test("R27: package.json has no runtime dependencies", async () => {
    const pkg = JSON.parse(await readText("package.json")) as Record<string, unknown>;
    expect(Object.keys((pkg.dependencies as object | undefined) ?? {})).toEqual([]);
    expect(pkg.optionalDependencies).toBeUndefined();
    expect(pkg.peerDependencies).toBeUndefined();
  });

  test("R27: development dependencies are pinned to exact versions", async () => {
    const pkg = JSON.parse(await readText("package.json")) as {
      devDependencies?: Record<string, string>;
    };
    for (const version of Object.values(pkg.devDependencies ?? {})) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  test("R27: CI installs from the lockfile without changing it", async () => {
    const ci = await readText(join(".github", "workflows", "ci.yml"));
    expect(ci).toContain("bun install --frozen-lockfile");
    expect(ci).toContain("bun run check");
  });
});

describe("toolchain", () => {
  test("R27: Bun is pinned to one version in every place that names it", async () => {
    const version = (await readText(".bun-version")).trim();
    const pkg = JSON.parse(await readText("package.json")) as {
      packageManager?: string;
      engines?: { bun?: string };
      devDependencies?: Record<string, string>;
    };
    expect(pkg.packageManager).toBe(`bun@${version}`);
    expect(pkg.engines?.bun).toBe(version);
    expect(pkg.devDependencies?.["@types/bun"]).toBe(version);
    expect(Bun.version).toBe(version);
    // The image runs the same Bun, pinned by digest as well.
    const dockerfile = await readText("Dockerfile");
    expect(dockerfile).toMatch(
      new RegExp(`^FROM oven/bun:${version.replaceAll(".", "\\.")}@sha256:[0-9a-f]{64}$`, "m"),
    );
  });
});
