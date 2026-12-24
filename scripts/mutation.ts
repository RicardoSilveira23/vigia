// `bun run mutation [file...]`: StrykerJS mutates each file listed in scripts/mutation-files.ts in a
// run of its own, and `bun test` runs only that file's tests for each mutant, stopping at the first
// failure. A name such as `path.ts` runs that file alone. Fails (exit 1) when an area's score is
// under `thresholds.break` in stryker.config.json, or when Stryker fails or leaves no report.
// Reports go to reports/mutation/, one a file.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chosen, type Entry, testCommand } from "./mutation-files";
import { belowBreak, type Report, summaryLines } from "./mutation-report";

const ROOT = join(import.meta.dir, "..");
const OUT = "reports/mutation";
const CONFIG = JSON.parse(readFileSync(join(ROOT, "stryker.config.json"), "utf8")) as {
  thresholds: { high: number; low: number; break: number };
};
const BREAK_AT = CONFIG.thresholds.break;

/** One Stryker run over one file; null when it fails or writes no report. */
function mutate(entry: Entry): Report | null {
  const { file } = entry;
  const base = `${OUT}/${file.replaceAll("/", "__").replace(/\.ts$/, "")}`;
  const config = {
    ...CONFIG,
    commandRunner: { command: testCommand(entry) },
    mutate: [file],
    htmlReporter: { fileName: `${base}.html` },
    jsonReporter: { fileName: `${base}.json` },
    // The areas are judged below, once every file has run.
    thresholds: { ...CONFIG.thresholds, break: null },
  };
  writeFileSync(join(ROOT, `${base}.config.json`), JSON.stringify(config));
  const run = Bun.spawnSync(["bun", "x", "stryker", "run", `${base}.config.json`], {
    cwd: ROOT,
    stdout: "inherit",
    stderr: "inherit",
  });
  const report = join(ROOT, `${base}.json`);
  if (run.exitCode !== 0 || !existsSync(report)) {
    console.error(`mutation: Stryker failed on ${file} (exit ${run.exitCode})`);
    return null;
  }
  return JSON.parse(readFileSync(report, "utf8")) as Report;
}

const areas = chosen(process.argv.slice(2));
// Reports left by an earlier run must not stand in for this one.
rmSync(join(ROOT, OUT), { recursive: true, force: true });
mkdirSync(join(ROOT, OUT), { recursive: true });

let failed = false;
const lines: string[] = [];
for (const { name, entries } of areas) {
  const report: Report = { files: {} };
  for (const entry of entries) {
    const started = performance.now();
    const own = mutate(entry);
    // A run without a mutant in its file proves nothing about it.
    if (own === null || belowBreak(own, 0)) {
      failed = true;
      lines.push(`${entry.file}: no result`);
      continue;
    }
    Object.assign(report.files, own.files);
    console.log(`${entry.file}: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }
  if (belowBreak(report, BREAK_AT)) failed = true;
  lines.push(...summaryLines(report, BREAK_AT, name));
}
console.log(`\n${lines.join("\n")}`);
if (failed) {
  console.error(`mutation: an area is under ${BREAK_AT} %, or a file has no result`);
  process.exit(1);
}
