import { expect, test } from "bun:test";
import { type Mutant, scores, summaryLines } from "./mutation-report";

const mutant = (status: string, line: number, mutatorName = "ConditionalExpression"): Mutant => ({
  status,
  mutatorName,
  location: { start: { line, column: 1 } },
});

const report = {
  files: {
    "src\\reporting\\dates.ts": {
      mutants: [
        mutant("Killed", 1),
        mutant("Timeout", 2),
        mutant("Survived", 9, "StringLiteral"),
        mutant("CompileError", 4),
      ],
    },
    "src/ingest/rules/bot.ts": { mutants: [mutant("Killed", 3), mutant("NoCoverage", 7)] },
  },
};

test("Mutation: killed and timed-out mutants are detected; survivors and uncovered are not", () => {
  const [bot, dates] = scores(report);
  expect(bot).toMatchObject({ file: "src/ingest/rules/bot.ts", detected: 1, total: 2 });
  expect(dates).toMatchObject({ file: "src/reporting/dates.ts", detected: 2, total: 3 });
  expect(dates?.survivors.map((m) => m.location.start.line)).toEqual([9]);
});

test("Mutation: one line a file with its survivors, then the whole score, reporting only", () => {
  expect(summaryLines(report)).toEqual([
    "src/ingest/rules/bot.ts: 50.0 % (1/2); survived at lines 7 (ConditionalExpression 1)",
    "src/reporting/dates.ts: 66.7 % (2/3); survived at lines 9 (StringLiteral 1)",
    "mutation score: 60.0 % (3/5), reporting only",
  ]);
});
