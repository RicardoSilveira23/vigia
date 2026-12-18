# Vigia

One Bun + TypeScript + SQLite process: copies Cloudflare per-site traffic data to a local store
hourly and serves a private server-rendered dashboard.

## Commands

- `bun install --frozen-lockfile` - install development dependencies from the lockfile.
- `bun run check` - type check, lint and tests; must pass before any change is done.
- `bun run typecheck`, `bun run lint`, `bun run test` - the three parts of `check`.
- `bun run preview` - serves a seeded temporary store on `127.0.0.1:4173` (reporting side only, no token, no Cloudflare; `VIGIA_PREVIEW_PORT` picks the port; `VIGIA_PREVIEW_FAILED=V204` makes the newest run fail with that code) for checking pages by hand; the store is removed on exit, and the next start removes one a killed preview left (R88).
- `bun run perf` - seeds five years for two sites in a large temporary store, serves it with the reporting side only and times every page twice: as kept in memory, gated at every range, and rendered with nothing kept, gated at 30 and 90 days and pages without a range (reported only at 12 months and "all"). A gated page above 300 ms at p95 exits 1 in CI or with `--gate` / `VIGIA_PERF_GATE=1`; elsewhere it only reports and exits 0; needs no token and removes the store afterwards.
- `bun run snapshot <dir>` - crawls the seeded preview in-process and writes every view, in three theme variants, with a `manifest.json` written last; exits 1 on a bad status or past the file limits (R183 to R190); with `VIGIA_DEMO_HOST` the pages get the demo's link preview (R228 to R230).
- `bun scripts/social-card.ts [out.png]` - redraws the link preview image (`src/demo/social-card.png`) from the seeded overview, served in-process; `VIGIA_BROWSER` names a local Chromium browser.
- `bun run touch` - drives the seeded preview in a touch-emulating headless Chromium (`VIGIA_BROWSER` names it; exits 2 when unset) and prints one PASS or FAIL line per behaviour (R237 to R240, R256, and the rendered checks R75, R77, R83, R86, R143 to R147, R155, R157, R231, R236, R243: contrast, motion, focus, targets, layout, charts, script; see the look doc in docs/, The touch run); exits 1 on a FAIL, takes about 10 seconds. `VIGIA_TOUCH_SHOWN=<n>` prints every failure of a line, not the first three.
- `bun run visual [--update]` - draws the seeded preview at 1280x900 and 375x812, light and dark, in a headless Chromium (`VIGIA_BROWSER`; exits 2 when unset) and compares each view with `tests/visual/`; exits 1 above 8 differing pixels or on a size change; `--update` rewrites the references (R251 to R255).
- `bun run mutation [--incremental] [rule-file ...]` - StrykerJS mutation run of the pure rule files listed in `scripts/mutation.ts`, each judged by its own tests; writes HTML and JSON reports to the ignored `reports/mutation/`; reporting only, never fails on the score; runs nightly in `mutation.yml` (about 1.5 minutes for `src/reporting/dates.ts`).
- `bun run explain <text>... | -` - looks up the error codes (`V` and three digits) in its arguments, or in standard input for `-`, in the catalogue (`src/errors/catalogue.ts`); needs no settings, store or network.
- `bun run start` - run the program (needs `VIGIA_CONFIG`, `VIGIA_DATA` and a token variable).

## Rules

- The two domain modules in `src/` are `collection` and `reporting`; `config`, `errors`, `demo`
  and the entry files sit beside them. `collection` owns every write and all traffic to
  Cloudflare; `reporting` only reads.
- Rules are plain functions with no I/O. The Cloudflare client, the SQLite store and the clock
  sit behind interfaces, so tests run on fixtures and a fake clock.
- No runtime dependency: `dependencies` in `package.json` stays empty. Development dependencies
  use exact versions.
- Every test name starts with the requirement it covers, for example `test("R14: ...")`.
- No identifier, hostname or secret enters a tracked file. Settings come from environment
  variables or from files they name. Examples and fixtures use `example.com` and obvious
  placeholder tags.
- The API token never appears in logs, errors or any output. Error messages name a setting,
  never its value.

## Design

- `docs/design.md` says what the dashboard is for, what its look must not do and the rules of the look.
  Read it before styling anything. The approved Final frames are the source
  for the look and win over `docs/design.md`; nothing is shown that a frame lacks.
