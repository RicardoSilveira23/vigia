// `bun run mutation`: StrykerJS mutates the pure rule files (src/ingest/rules/, src/reporting/dates.ts,
// src/reporting/queries/series.ts and lists.ts; see stryker.config.json) and runs their tests with
// `bun test` for each mutant, through its command runner. The run fails (exit 1) when the whole
// score is under `thresholds.break` in stryker.config.json, or when Stryker itself fails.
// Reports go to reports/mutation/.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { belowBreak, type Report, summaryLines } from "./mutation-report";

const ROOT = join(import.meta.dir, "..");
const REPORT = join(ROOT, "reports", "mutation", "mutation.json");
const CONFIG = JSON.parse(readFileSync(join(ROOT, "stryker.config.json"), "utf8")) as {
  thresholds?: { break?: number | null };
};
const BREAK_AT = CONFIG.thresholds?.break ?? null;

// A report left by an earlier run must not stand in for this one.
rmSync(REPORT, { force: true });
const run = Bun.spawnSync(["bun", "x", "stryker", "run", "stryker.config.json"], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
});
if (!existsSync(REPORT)) {
  console.error(`mutation: Stryker wrote no report (exit ${run.exitCode})`);
  process.exit(1);
}
const report = JSON.parse(readFileSync(REPORT, "utf8")) as Report;
console.log("");
for (const line of summaryLines(report, BREAK_AT)) console.log(line);
console.log("mutation: full report in reports/mutation/mutation.html");
if (belowBreak(report, BREAK_AT)) {
  console.error(
    `mutation: the score is under the break threshold of ${BREAK_AT} %, or no mutant ran`,
  );
  process.exit(1);
}
if (run.exitCode !== 0) {
  console.error(`mutation: Stryker failed (exit ${run.exitCode})`);
  process.exit(1);
}
