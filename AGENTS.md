# Vigia

One Bun + TypeScript + SQLite process that counts visits to sites through a
small beacon and serves a private server-rendered dashboard. Vigia 1 (the Cloudflare collector)
is in history at commit 76a22f9.

## Commands

- `bun install --frozen-lockfile` - install development dependencies from the lockfile.
- `bun run check` - type check, lint and tests; must pass before any change is done.
- `bun run typecheck`, `bun run lint`, `bun run test` - the three parts of `check`.
- `bun run start` - runs `src/main.ts`: opens the store and starts the ingest and dashboard listeners. Settings: `docs/running.md`.
- `bun run preview` - the dashboard on a seeded temporary store at `127.0.0.1:4173` (`VIGIA_PREVIEW_PORT`), fixed time, store removed on exit.
- `bun run shell` - drives the preview's shell in headless Chromium (`VIGIA_BROWSER`, exits 2 when unset) at 390 px touch and 1280 px mouse; `--shots <dir>` saves screenshots.
- `bun run chart` - drives the graph on a fixture page the same way (`VIGIA_BROWSER`); `--shots <dir>` saves screenshots.
- `bun run home` - drives Overview, the first run and the wait for a first visit the same way (`VIGIA_BROWSER`); `--shots <dir>` saves screenshots.
- `bun run day` - drives a day read on the graph through every screen the same way (`VIGIA_BROWSER`).
- `bun run site` - drives a site's screen, its notes and its settings the same way (`VIGIA_BROWSER`).
- `bun run source` - drives Sources and a source's screen the same way (`VIGIA_BROWSER`).
- `bun run page` - drives Pages and one page's screen the same way (`VIGIA_BROWSER`); `--shots <dir>` saves screenshots.
- `bun run settings` - drives the choice of a theme, the code to copy and a first visit as it comes the same way (`VIGIA_BROWSER`).
- `bun run notify` - drives the notification switches and the worker's messages the same way, with stand-ins for the push service (`VIGIA_BROWSER`); `--shots <dir>` saves screenshots.
- `bun run motion` - drives what moves between two screens and ranges, and what follows a finger, the same way (`VIGIA_BROWSER`).
- `bun run links` - drives the links that open in place on the preview the same way (`VIGIA_BROWSER`).
- `bun run kept` - drives the screens kept on the device (the worker's page loads) behind a stand-in proxy the same way (`VIGIA_BROWSER`).
- `bun run snapshot <dir>` - writes the preview as static pages, the public demo; `bun run demo <dir>` opens every kind of screen in it (`VIGIA_BROWSER`), and `--shots <dir>` takes the README's pictures.
- `bun run phone [--json <file>]` - times a tap to the next screen behind a relay with a phone's round trip and bandwidth and a slowed CPU (`VIGIA_BROWSER`; `VIGIA_PHONE_RTT`, `_MBPS`, `_CPU`, `_ROUNDS`, `_THINK`); reports only.
- Slow layers (`VIGIA_BROWSER` names a Chromium for the first two): `bun run touch` (every screen
  script's checks, contrast, 44 px targets); `bun run visual [--update]` (references per platform in
  `tests/visual/<platform>/`; only `linux` is tracked, CI compares it, and it is
  refreshed from the `visual-renders` artifact or with `--update` on Linux); `bun run perf [--gate]` (gates in CI); `bun run mutation` (nightly; fails under 90 %).
- `bun run backup <file>` - copies the store of `VIGIA_STORE` while Vigia runs; `bun run explain <code>` gives an error code's cause and fix.
- `bun audit` - checks `bun.lock` against published advisories; `audit.yml` runs it on lockfile changes and nightly. An `overrides` entry in `package.json` holds a patched version until the parent package asks for it.
- `bun run check:exposure` - keeps identifiers, local paths and personal addresses out of tracked files; run before a push.

## Rules

- Modules in `src/`: `ingest`, `reporting`, `store`, `beacon`, `push`, `alerts`, `health`, `config`,
  `errors`, beside the entry file `main.ts`. `ingest` owns every write; `reporting` only reads. `push`
  encrypts and sends, and knows nothing of the store; `alerts` decides what to send and when.
- Rules are plain functions with no I/O. The store and the clock sit behind interfaces, so tests
  run on fixtures and a fake clock.
- No runtime dependency: `dependencies` in `package.json` stays empty. Development dependencies
  use exact versions. Bun is pinned to one version (`.bun-version`, `packageManager`, `engines`,
  `@types/bun`).
- Every test name starts with the requirement it covers, for example `test("R14: ...")`.
- No identifier, hostname or secret enters a tracked file. Settings come from environment
  variables or from files they name. Examples and fixtures use `example.com` and obvious
  placeholder tags.
- Error messages name a setting, never its value.

## Design

- `docs/design.md` says what the dashboard is for and the rules of the look.
  Read it before styling anything. Approved frames win over it; nothing is shown that a frame lacks.
