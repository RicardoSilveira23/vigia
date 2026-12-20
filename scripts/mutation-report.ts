// Reads StrykerJS's JSON report (mutation-testing-elements schema) into the lines `bun run mutation`
// prints: the score of every rule file and of the whole, and where mutants survived.

export type Mutant = {
  status: string;
  mutatorName: string;
  location: { start: { line: number; column: number } };
  replacement?: string;
};
export type Report = { files: Record<string, { mutants: Mutant[] }> };

/** Killed and timed-out mutants count as detected; ones no test reached count as survived. */
const DETECTED = new Set(["Killed", "Timeout"]);
const UNDETECTED = new Set(["Survived", "NoCoverage"]);

export type FileScore = { file: string; detected: number; total: number; survivors: Mutant[] };

/** The score of each file: detected over detected and undetected (errors and ignored left out). */
export function scores(report: Report): FileScore[] {
  return Object.entries(report.files)
    .map(([file, { mutants }]) => {
      const detected = mutants.filter((m) => DETECTED.has(m.status)).length;
      const survivors = mutants.filter((m) => UNDETECTED.has(m.status));
      return {
        file: file.replaceAll("\\", "/"),
        detected,
        total: detected + survivors.length,
        survivors,
      };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

const percent = (detected: number, total: number) =>
  total === 0 ? "n/a" : `${((100 * detected) / total).toFixed(1)} %`;

/** One line a file, the survivors' places and kinds, then the whole. */
export function summaryLines(report: Report): string[] {
  const all = scores(report);
  const lines = all.map((s) => {
    const kinds = new Map<string, number>();
    for (const m of s.survivors) kinds.set(m.mutatorName, (kinds.get(m.mutatorName) ?? 0) + 1);
    const where = s.survivors
      .map((m) => m.location.start.line)
      .sort((a, b) => a - b)
      .slice(0, 12)
      .join(", ");
    const kindText = [...kinds].map(([k, n]) => `${k} ${n}`).join(", ");
    const survived = s.survivors.length === 0 ? "" : `; survived at lines ${where} (${kindText})`;
    return `${s.file}: ${percent(s.detected, s.total)} (${s.detected}/${s.total})${survived}`;
  });
  const detected = all.reduce((n, s) => n + s.detected, 0);
  const total = all.reduce((n, s) => n + s.total, 0);
  lines.push(`mutation score: ${percent(detected, total)} (${detected}/${total}), reporting only`);
  return lines;
}
