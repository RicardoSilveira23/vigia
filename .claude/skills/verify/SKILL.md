---
name: verify
description: Run Vigia for real to confirm a change works - the full check, then the timed run that serves every dashboard page from a seeded store. Use before committing a change, and whenever asked to verify, try or smoke-test a change.
---

# Verify a change in Vigia

Report each command with its real result, including anything not run.

## Always

```
bun run check
```

Type check, lint and tests. It needs no token and makes no request to Cloudflare.

## Reporting, a query or the store (`src/reporting/`, SQL, schema)

```
bun run perf
```

It seeds five years for two sites in a temporary store, serves it with the real reporting side
and times every page twice: as kept in memory, and rendered with nothing kept. Pass: no line
starting `over 300 ms` (run locally it exits 0 even then; `--gate` makes it exit 1, and CI always
gates). The limit applies to kept pages at every range, and to rendered pages at 30 and 90 days
and without a range; rendered pages at 12 months and "all" are timed only, so a slow one there
is not a failure. It needs no token and removes the store afterwards.

## Collection (`src/collection/`)

Verified by `bun run check` on fixtures and the fake clock. Do not start the program against
Cloudflare to verify a change: `bun run start` needs a real token and writes to the real store.

## How a page looks (markup, styles, charts)

```
bun run preview
```

It seeds 120 days for three sites (a busy blog, a quiet tool with a gap and a bad check, a
three-day-old site) in a temporary store and serves it with the reporting side only
on the address it prints: `http://127.0.0.1:4173/`, or the port `VIGIA_PREVIEW_PORT` names. It
needs no token and makes no request to Cloudflare. Open the address it prints, not `localhost`.
When it fails to start because the port is taken, name another port; do not look at whatever
else answers on that one.

It runs until it is stopped. Open each changed page at 393 px and 1280 px, in light and dark
where the change touches colour. Say in the report which pages were looked at and at which sizes.

A resized desktop browser still sends mouse events, so it cannot show how a page behaves under a
finger. For that:

```
VIGIA_BROWSER=<path of a local Chromium> bun run touch
```

It serves the seeded preview in-process and drives a phone-sized headless browser with real touch
events: no stuck hover after a tap, charts that follow a sliding finger, no focus ring after a tap,
menus that close on a tap outside. A few seconds; one line per check. Run it for any change to
markup, styles or the client script. Pass the browser path on the command line, never in a file.

Before review, compare every view with its reference image:

```
VIGIA_BROWSER=<path of a local Chromium> bun run visual
```

A FAIL on a view the change was not meant to touch is drift: fix it. When the change is meant
to alter the look, open the diff images it names, then rewrite the references with `--update`
and commit them with the change.

Then use the changed page at 393 px, not only look at it: tap each control you changed, open and
close its menus, slide along its charts, go back. Name in the report what was used and what was
only looked at.

A normal stop (Ctrl+C, SIGTERM) removes the store. A forced kill leaves it, and the next start
removes it.

## Limits

The preview shows made-up figures: it proves how a page looks, not that a figure is right; a chart
that leaves most of its height empty above the data is still a bug.
Figures are checked by the tests against the seed. A page that was not looked at is named as
such in the report.

## Rules

- No identifier, hostname or secret in anything written while verifying.
- A failure is fixed in the code. A check is not skipped, loosened or retried until it passes.
