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

  test("#369: the image's icon label is label-icon.svg, as a data URI under 16 KB", async () => {
    const dockerfile = await readText("Dockerfile");
    const labels = [...dockerfile.matchAll(/^LABEL dev\.dozzle\.icon="([^"]*)"$/gm)];
    expect(labels.length).toBe(1);
    const icon = await readFile(join(ROOT, "src/reporting/assets/icons/label-icon.svg"));
    const uri = `data:image/svg+xml;base64,${icon.toString("base64")}`;
    expect(labels[0]?.[1]).toBe(uri);
    expect(uri.length).toBeLessThan(16 * 1024);
  });

  test("#369: label-icon.svg is the app icon's mark all in amber, without its tile, filling the view", async () => {
    const app = await readText("src/reporting/assets/icons/icon.svg");
    const label = await readText("src/reporting/assets/icons/label-icon.svg");
    // The line takes the ring's amber, so the mark reads on light and dark backgrounds alike.
    const mark = /<g transform="[^"]*">(.*)<\/g>/
      .exec(app)?.[1]
      ?.replace(
        '<path d="M6.6 15.6l3-2.9 2.5 1.5 5-5.4" fill="none" stroke="#F4EFE6"',
        '<path d="M6.6 15.6l3-2.9 2.5 1.5 5-5.4" fill="none" stroke="#D49A4A"',
      );
    expect(mark).toBeDefined();
    expect(mark).not.toContain("#F4EFE6");
    expect(label).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="1.5 1.5 21 21"><title>Vigia</title>${mark}</svg>\n`,
    );
  });
});

describe("slow test layers", () => {
  const WORKFLOWS = ["ci.yml", "audit.yml", "mutation.yml", "codeql.yml", "release.yml"];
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

  test("Test layers: the dependency audit runs on lockfile changes, nightly and by hand", async () => {
    const audit = await read("audit.yml");
    expect(audit).toMatch(/pull_request:\n\s+paths:\n\s+- bun\.lock\n\s+- "\*\*\/package\.json"\n/);
    expect(audit).toMatch(/schedule:\n\s+- cron: "[^"]+"/);
    expect(audit).toContain("workflow_dispatch:");
    expect(runScripts(audit).map((script) => script.trim())).toEqual(["bun audit"]);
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
  readonly env?: Record<string, string>;
}

interface Job {
  readonly needs?: string | string[];
  readonly if?: string;
  readonly outputs?: Record<string, string>;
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
    expect(jobs["dry-run"]?.needs).toBe("test");
    expect(jobs.publish?.needs).toBe("test");
    expect(jobs.release?.needs).toEqual(["test", "publish"]);
  });

  test("Release: only jobs that never run pull request code can write", async () => {
    const workflow = await load();
    expect(workflow.permissions).toEqual({ contents: "read" });
    for (const [name, job] of Object.entries(workflow.jobs)) {
      const scopes = Object.entries(job.permissions ?? {});
      const writes = scopes.some(([scope, level]) => level === "write" || scope === "id-token");
      if (writes) expect([name, job.if]).toEqual([name, PUSH_ONLY]);
    }
    expect(workflow.jobs.test?.permissions).toBeUndefined();
    expect(workflow.jobs["dry-run"]?.permissions).toBeUndefined();
    expect(workflow.jobs["dry-run"]?.if).toBe("github.event_name == 'pull_request'");
    expect(workflow.jobs.publish?.permissions).toEqual({
      contents: "read",
      packages: "write",
      "id-token": "write",
      attestations: "write",
    });
    expect(workflow.jobs.release?.permissions).toEqual({ contents: "write" });
  });

  test("Release: one release at a time, none cancelled, and a time limit on each job", async () => {
    const workflow = await load();
    for (const job of Object.values(workflow.jobs)) expect(job["timeout-minutes"]).toBeNumber();
    expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
    expect(workflow.concurrency.group).toContain(`${PUSH_ONLY} && 'release'`);
  });

  test("Release: both platforms are smoke-tested before anything is pushed", async () => {
    const { jobs } = await load();
    for (const name of ["dry-run", "publish"]) {
      const steps = jobs[name]?.steps ?? [];
      const index = (step: string) => steps.findIndex((s) => s.name === step);
      for (const arch of ["amd64", "arm64"]) {
        const build = index(`Build the ${arch} image`);
        const smoke = index(`Smoke-test the ${arch} image`);
        expect(build).toBeGreaterThanOrEqual(0);
        expect(smoke).toBeGreaterThan(build);
        expect(steps[smoke]?.run).toBe(`sh scripts/container-smoke.sh vigia:smoke-${arch}`);
        expect(steps[build]?.with?.push).toBeUndefined();
        expect(steps[build]?.with?.platforms).toBe(`linux/${arch}`);
      }
      const multi = steps.find((s) => s.with?.platforms === "linux/amd64,linux/arm64");
      expect(steps.indexOf(multi as Step)).toBeGreaterThan(index("Smoke-test the arm64 image"));
      expect(multi?.with?.provenance).toBe("mode=max");
    }
    const dry = jobs["dry-run"]?.steps ?? [];
    expect(dry.some((s) => s.with?.push === true)).toBe(false);
    expect(dry.some((s) => s.uses?.startsWith("actions/attest"))).toBe(false);
    expect(dry.some((s) => s.run?.includes("docker login"))).toBe(false);
    const publish = jobs.publish?.steps ?? [];
    const at = (name: string) => publish.findIndex((s) => s.name === name);
    expect(at("Log in to the registry")).toBeGreaterThan(at("Smoke-test the arm64 image"));
    expect(publish[at("Build both platforms and push")]?.with?.push).toBe(true);
    expect(at("Attest the pushed image")).toBeGreaterThan(at("Build both platforms and push"));
    expect(jobs.release?.if).toBe(PUSH_ONLY);
  });

  test("Release: the read-only test job decides the tags, failing closed, from tags on main", async () => {
    const { jobs } = await load();
    const testJob = jobs.test;
    expect(testJob?.permissions).toBeUndefined();
    const decide = testJob?.steps.find((s) => s.name === "Decide the tags");
    expect(decide?.if).toBe(PUSH_ONLY);
    expect(decide?.run).toMatch(/^set -euo pipefail$/m);
    expect(decide?.run).toContain(
      "git tag -l 'v*.*.*' --merged origin/main | bun scripts/release-tags.ts \"$TAG\"",
    );
    expect(testJob?.outputs).toEqual({
      tags: "${{ steps.decide.outputs.tags }}",
      latest: "${{ steps.decide.outputs.latest }}",
    });
    const name = jobs.publish?.steps.find((s) => s.name === "Name the image");
    expect(name?.env?.TAGS).toBe("${{ needs.test.outputs.tags }}");
    expect(name?.run).toMatch(/^set -euo pipefail$/m);
    const create = jobs.release?.steps.find((s) => s.name === "Create the release");
    expect(create?.run).toContain('--latest="$LATEST"');
    expect(create?.env?.LATEST).toBe("${{ needs.test.outputs.latest }}");
  });

  test("Release: the publish job runs no Bun and no repository script but the smoke test", async () => {
    const { jobs } = await load();
    const steps = jobs.publish?.steps ?? [];
    expect(steps.some((s) => s.uses?.startsWith("oven-sh/setup-bun@"))).toBe(false);
    for (const step of steps) {
      expect(step.run ?? "").not.toMatch(/\bbun\b/);
      for (const script of (step.run ?? "").match(/scripts\/\S+/g) ?? []) {
        expect(script).toBe("scripts/container-smoke.sh");
      }
    }
  });

  test("Release: actions are pinned to a full SHA with their version, and no secret but the job's token is used", async () => {
    const text = await readText(FILE);
    const uses = text.match(/uses: .*/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    expect(text).not.toContain("secrets.");
    expect(text).not.toContain("pull_request_target");
  });

  test("Release: the images the build runs are pinned to a version and a digest", async () => {
    const { jobs } = await load();
    const DIGEST = "@sha256:[0-9a-f]{64}$";
    let qemu = 0;
    let buildx = 0;
    let sboms = 0;
    for (const job of Object.values(jobs)) {
      for (const step of job.steps) {
        if (step.uses?.startsWith("docker/setup-qemu-action@")) {
          qemu++;
          expect(step.with?.image).toMatch(
            new RegExp(`^docker\\.io/tonistiigi/binfmt:qemu-v\\d+\\.\\d+\\.\\d+${DIGEST}`),
          );
          expect(step.with?.["cache-image"]).toBe(false);
        }
        if (step.uses?.startsWith("docker/setup-buildx-action@")) {
          buildx++;
          expect(step.with?.["driver-opts"]).toMatch(
            new RegExp(`^image=moby/buildkit:v\\d+\\.\\d+\\.\\d+${DIGEST}`),
          );
        }
        if (step.uses?.startsWith("docker/build-push-action@") && step.with?.sbom !== false) {
          sboms++;
          expect(step.with?.sbom).toMatch(
            new RegExp(
              `^generator=docker\\.io/docker/buildkit-syft-scanner:\\d+\\.\\d+\\.\\d+${DIGEST}`,
            ),
          );
        }
      }
    }
    expect([qemu, buildx, sboms]).toEqual([2, 2, 2]);
  });
});
