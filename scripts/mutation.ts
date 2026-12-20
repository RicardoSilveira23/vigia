// `bun run mutation`: StrykerJS mutates the pure rule files (src/ingest/rules/, src/reporting/dates.ts,
// src/reporting/queries/series.ts and lists.ts; see stryker.config.json) and runs their tests with
// `bun test` for each mutant, through its command runner. Reporting only: the score never fails the
// run; the exit code is 1 only when Stryker itself fails. Reports go to reports/mutation/.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Report, summaryLines } from "./mutation-report";

const ROOT = join(import.meta.dir, "..");
const REPORT = join(ROOT, "reports", "mutation", "mutation.json");

const run = Bun.spawnSync(["bun", "x", "stryker", "run", "stryker.config.json"], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
});
if (run.exitCode !== 0) {
  console.error(`mutation: Stryker failed (exit ${run.exitCode})`);
  process.exit(1);
}
if (!existsSync(REPORT)) {
  console.error("mutation: Stryker wrote no report");
  process.exit(1);
}
console.log("");
for (const line of summaryLines(JSON.parse(readFileSync(REPORT, "utf8")) as Report)) {
  console.log(line);
}
console.log("mutation: full report in reports/mutation/mutation.html");
