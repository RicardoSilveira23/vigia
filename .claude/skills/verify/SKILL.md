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
and requests every page. Pass: exit 0. The limit it prints applies to the 30-day and 90-day
pages and to pages without a range; the longer ranges are timed only, so a slow one there is
not a failure. It needs no token and removes the store afterwards.

## Collection (`src/collection/`)

Verified by `bun run check` on fixtures and the fake clock. Do not start the program against
Cloudflare to verify a change: `bun run start` needs a real token and writes to the real store.

## Limits

There is no command yet that serves a seeded store to look at in a browser. A change to how a
page looks is checked by its tests and by reading the HTML a test renders; say in the report that
it was not looked at.

## Rules

- No identifier, hostname or secret in anything written while verifying.
- A failure is fixed in the code. A check is not skipped, loosened or retried until it passes.
