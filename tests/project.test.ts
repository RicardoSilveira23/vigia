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
  const WORKFLOWS = ["ci.yml", "mutation.yml", "codeql.yml", "release.yml"];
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
      for (const script of runScripts(text)) expect(script).not.toContain("${{");
    }
  });
});

/** The text of every `run:` step, a block scalar (`run: |`) with all its lines. */
function runScripts(workflow: string): string[] {
  const lines = workflow.split("\n");
  const scripts: string[] = [];
  lines.forEach((line, i) => {
    const match = /^(\s*)(?:- )?run: (.*)$/.exec(line);
    if (!match) return;
    const indent = (match[1] ?? "").length;
    const body = [match[2] ?? ""];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== "" && next.length - next.trimStart().length <= indent) break;
      body.push(next);
    }
    scripts.push(body.join("\n"));
  });
  return scripts;
}

interface Step {
  readonly name?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly if?: string;
  readonly with?: Record<string, unknown>;
}

interface Job {
  readonly needs?: string;
  readonly if?: string;
  readonly permissions?: Record<string, string>;
  readonly "timeout-minutes"?: number;
  readonly steps: Step[];
}

interface Workflow {
  readonly on: Record<string, Record<string, string[]> | null>;
  readonly permissions: Record<string, string>;
  readonly concurrency: { group: string; "cancel-in-progress": boolean };
  readonly jobs: Record<string, Job>;
}

describe("release", () => {
  const FILE = join(".github", "workflows", "release.yml");
  const load = async () => Bun.YAML.parse(await readText(FILE)) as Workflow;
  const PUSH_ONLY = "github.event_name == 'push'";

  test("Release: runs on a vX.Y.Z tag, and as a dry run on pull requests that change it", async () => {
    const { on } = await load();
    expect(Object.keys(on).sort()).toEqual(["pull_request", "push"]);
    expect(on.push).toEqual({ tags: ["v*.*.*"] });
    expect(on.pull_request?.paths).toContain(".github/workflows/release.yml");
    expect(on.pull_request?.paths).toContain("Dockerfile");
  });

  test("Release: the tag is checked before anything is built", async () => {
    const { jobs } = await load();
    const check = jobs.test?.steps.find((step) => step.name === "Check the tag");
    expect(check?.if).toBe(PUSH_ONLY);
    const pattern = /grep -Eq '([^']+)'/.exec(check?.run ?? "")?.[1] ?? "";
    const tag = new RegExp(pattern);
    for (const good of ["v2.0.0", "v10.20.30", "v0.1.0"]) expect(tag.test(good)).toBe(true);
    for (const bad of ["v2.0.0-rc.1", "2.0.0", "v2.0", "v02.0.0", "v2.0.0.1", "v2.0.0 "]) {
      expect(tag.test(bad)).toBe(false);
    }
    expect(check?.run).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    expect(check?.run).toContain("docs/releases/$TAG.md");
    expect(jobs.test?.steps.map((step) => step.run)).toContain("bun run check");
    expect(jobs.image?.needs).toBe("test");
    expect(jobs.release?.needs).toBe("image");
  });

  test("Release: each job has only the permissions it needs, and a time limit", async () => {
    const workflow = await load();
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.test?.permissions).toBeUndefined();
    expect(workflow.jobs.image?.permissions).toEqual({
      contents: "read",
      packages: "write",
      "id-token": "write",
      attestations: "write",
    });
    expect(workflow.jobs.release?.permissions).toEqual({ contents: "write" });
    for (const job of Object.values(workflow.jobs)) expect(job["timeout-minutes"]).toBeNumber();
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
    expect(workflow.concurrency.group).toContain("${{ github.ref }}");
  });

  test("Release: only a tag logs in, pushes, attests and releases; the smoke test runs first", async () => {
    const { jobs } = await load();
    const steps = jobs.image?.steps ?? [];
    const index = (name: string) => steps.findIndex((step) => step.name === name);
    expect(steps[index("Log in to the registry")]?.if).toBe(PUSH_ONLY);
    expect(steps[index("Attest the pushed image")]?.if).toBe(PUSH_ONLY);
    expect(steps[index("Build both platforms")]?.with?.push).toBe(`\${{ ${PUSH_ONLY} }}`);
    expect(steps[index("Build both platforms")]?.with?.platforms).toBe("linux/amd64,linux/arm64");
    expect(steps[index("Build the amd64 image")]?.with?.push).toBeUndefined();
    expect(index("Smoke-test the image")).toBeGreaterThan(index("Build the amd64 image"));
    expect(index("Smoke-test the image")).toBeLessThan(index("Log in to the registry"));
    expect(index("Log in to the registry")).toBeLessThan(index("Build both platforms"));
    expect(steps[index("Smoke-test the image")]?.run).toContain("scripts/container-smoke.sh");
    expect(jobs.release?.if).toBe(PUSH_ONLY);
  });

  test("Release: actions are pinned to a full SHA with their version, and no secret but the job's token is used", async () => {
    const text = await readText(FILE);
    const uses = text.match(/uses: .*/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    expect(text).not.toContain("secrets.");
    expect(text).not.toContain("pull_request_target");
  });
});
