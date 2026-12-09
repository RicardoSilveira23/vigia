// Mutation testing of the rule modules (pure functions, no I/O), reporting only.
// StrykerJS runs once per rule file with the command runner, so each mutant is judged by
// the tests of that file alone. Usage: bun scripts/mutation.ts [rule-file ...]
// With no arguments every rule file below is run. The exit code is 1 only when Stryker
// itself fails to run, never on the score. --incremental reuses the last result of a file
// that did not change; it does not notice a changed test, so use it only for a quick re-run.
import { mkdirSync } from "node:fs";

// Rule file -> the tests that cover it directly.
const RULES: Record<string, string[]> = {
  "src/collection/daily-rules.ts": [
    "src/collection/daily-rules.test.ts",
    "src/collection/daily-rules.mutants.test.ts",
    "src/collection/rules.props.test.ts",
  ],
  "src/collection/watched-rules.ts": [
    "src/collection/watched-rules.test.ts",
    "src/collection/watched-rules.mutants.test.ts",
    "src/collection/rules.props.test.ts",
  ],
  "src/collection/zone-daily-rules.ts": [
    "src/collection/zone-daily-rules.test.ts",
    "src/collection/zone-daily-rules.mutants.test.ts",
    "src/collection/rules.props.test.ts",
  ],
  "src/reporting/dates.ts": ["src/reporting/dates.test.ts", "src/reporting/dates.mutants.test.ts"],
  "src/reporting/range.ts": [
    "src/reporting/range.test.ts",
    "src/reporting/step.test.ts",
    "src/reporting/range.props.test.ts",
    "src/reporting/range.mutants.test.ts",
  ],
  "src/reporting/rules.ts": ["src/reporting/rules.test.ts", "src/reporting/rules.mutants.test.ts"],
  "src/reporting/series.ts": [
    "src/reporting/series.test.ts",
    "src/reporting/series.props.test.ts",
    "src/reporting/series.mutants.test.ts",
  ],
  "src/reporting/checks.ts": [
    "src/reporting/checks.test.ts",
    "src/reporting/checks.mutants.test.ts",
  ],
  "src/reporting/shares.ts": [
    "src/reporting/shares.test.ts",
    "src/reporting/shares.mutants.test.ts",
  ],
  "src/reporting/hours.ts": ["src/reporting/hours.test.ts", "src/reporting/hours.mutants.test.ts"],
  "src/reporting/client-class.ts": [
    "src/reporting/client-class.test.ts",
    "src/reporting/client-class.mutants.test.ts",
  ],
  "src/reporting/change-mark.ts": [
    "src/reporting/change-mark.test.ts",
    "src/reporting/change-mark.mutants.test.ts",
  ],
  "src/reporting/peak.ts": ["src/reporting/peak.test.ts", "src/reporting/peak.mutants.test.ts"],
};

const args = process.argv.slice(2);
const incremental = args.includes("--incremental");
const wanted = args.filter((a) => a !== "--incremental").map((a) => a.replaceAll("\\", "/"));
const unknown = wanted.filter((f) => !(f in RULES));
if (unknown.length > 0) {
  console.error(`Not a rule file listed in scripts/mutation.ts: ${unknown.join(", ")}`);
  process.exit(2);
}

let failed = 0;
for (const file of wanted.length > 0 ? wanted : Object.keys(RULES)) {
  const name = file
    .replace(/^src\//, "")
    .replaceAll("/", "-")
    .replace(/\.ts$/, "");
  const dir = `reports/mutation/${name}`;
  mkdirSync(dir, { recursive: true });
  console.log(`\n== ${file}`);
  const base = await Bun.file("stryker.config.json").json();
  const config = {
    ...base,
    mutate: [file],
    incremental,
    commandRunner: { command: `bun test ${(RULES[file] ?? []).join(" ")}` },
    htmlReporter: { fileName: `${dir}/mutation.html` },
    jsonReporter: { fileName: `${dir}/mutation.json` },
    incrementalFile: `${dir}/incremental.json`,
  };
  const configFile = `${dir}/stryker.json`;
  await Bun.write(configFile, JSON.stringify(config, null, 2));
  const run = Bun.spawnSync(["bun", "x", "stryker", "run", configFile], {
    stdout: "inherit",
    stderr: "inherit",
  });
  if (run.exitCode !== 0) {
    failed++;
    console.error(`Stryker failed on ${file} (exit ${run.exitCode})`);
  }
}
process.exit(failed > 0 ? 1 : 0);
