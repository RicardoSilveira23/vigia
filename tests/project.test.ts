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

describe("slow test layers", () => {
  const WORKFLOWS = ["ci.yml", "mutation.yml", "codeql.yml"];
  const read = (file: string) => readText(join(".github", "workflows", file));

  test("Test layers: CI runs perf gated, and visual and touch on pull requests and nightly", async () => {
    const ci = await read("ci.yml");
    for (const job of ["check", "container", "perf", "visual", "touch"]) {
      expect(ci).toMatch(new RegExp(`^  ${job}:$`, "m"));
    }
    expect(ci).toContain("- run: bun run perf --gate");
    expect(ci).toContain("- run: bun run visual");
    expect(ci).toContain("- run: bun run touch");
    const slow = /if: github\.event_name == 'pull_request' \|\| github\.event_name == 'schedule'/g;
    expect(ci.match(slow)?.length).toBe(2);
    expect(ci).toMatch(/schedule:\n\s+- cron: "[^"]+"/);
    expect(ci.match(/timeout-minutes: \d+/g)?.length).toBe(3);
  });

  test("Test layers: mutation runs nightly and by hand, reporting only", async () => {
    const mutation = await read("mutation.yml");
    expect(mutation).toMatch(/schedule:\n\s+- cron: "[^"]+"/);
    expect(mutation).toContain("workflow_dispatch:");
    expect(mutation).toContain("- run: bun run mutation");
    expect(mutation).toMatch(/pull_request:\n\s+paths:\n\s+- stryker\.config\.json/);
    expect(mutation).toContain("timeout-minutes: 60");
  });

  test("Test layers: workflows read only, pin actions by full SHA and keep no credentials", async () => {
    for (const file of WORKFLOWS) {
      const text = await read(file);
      expect(text).toMatch(/^permissions:\n {2}contents: read$/m);
      for (const uses of text.match(/uses: \S+/g) ?? []) expect(uses).toMatch(/@[0-9a-f]{40}$/);
      const checkouts = text.match(/uses: actions\/checkout@/g)?.length ?? 0;
      expect(text.match(/persist-credentials: false/g)?.length ?? 0).toBe(checkouts);
      for (const run of text.match(/run: .*/g) ?? []) expect(run).not.toContain("${{");
    }
  });
});
