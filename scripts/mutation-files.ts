// What `bun run mutation` mutates and which tests each file's mutants meet: only the tests written
// for that file, so a slow test elsewhere is not paid for by every mutant. Pure rule files only.
// A mutant that only another file's test would catch counts as survived: its own tests lack it.

export type Entry = { file: string; tests: string[] };
export type Area = { name: string; entries: Entry[] };

const RULES = "src/ingest/rules";
const REPORTING = "src/reporting";

/** A file in `folder` with the tests named, or the test beside it that has its name. */
const entry = (folder: string, name: string, tests = [name]): Entry => ({
  file: `${folder}/${name}.ts`,
  tests: tests.map((t) => `${folder}/${t}.test.ts`),
});

/** Each area has to reach `thresholds.break` of stryker.config.json on its own. */
export const AREAS: Area[] = [
  {
    name: "rules",
    entries: [
      entry(RULES, "bot"),
      entry(RULES, "campaign"),
      entry(RULES, "distinct"),
      entry(RULES, "drop", ["distinct"]),
      entry(RULES, "index", ["hit"]),
      entry(RULES, "path"),
      entry(RULES, "referrer", ["referrer", "spam"]),
      entry(RULES, "request"),
      entry(RULES, "title"),
      entry(RULES, "ua"),
    ],
  },
  { name: "dates", entries: [entry(REPORTING, "dates")] },
  {
    name: "queries",
    entries: [
      entry(`${REPORTING}/queries`, "lists"),
      entry(`${REPORTING}/queries`, "series"),
      entry(`${REPORTING}/queries`, "usual"),
    ],
  },
];

/** What runs for each mutant of a file: its own tests, up to the first that fails. */
export const testCommand = ({ tests }: Entry) =>
  `bun test --bail ${tests.map((t) => `./${t}`).join(" ")}`;

/** The areas cut down to the files whose path ends in one of `names`; all of them without a name. */
export function chosen(names: readonly string[], areas = AREAS): Area[] {
  if (names.length === 0) return areas;
  const wanted = ({ file }: Entry) => names.some((n) => `/${file}`.endsWith(`/${n}`));
  for (const n of names) {
    if (!areas.some((a) => a.entries.some(({ file }) => `/${file}`.endsWith(`/${n}`))))
      throw new Error(`no mutated file is named ${n}`);
  }
  return areas
    .map((a) => ({ ...a, entries: a.entries.filter(wanted) }))
    .filter((a) => a.entries.length > 0);
}
