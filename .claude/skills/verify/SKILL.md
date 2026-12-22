---
name: verify
description: Run the full check to confirm a change works in Vigia. Use before committing a change, and whenever asked to verify, try or smoke-test a change.
---

# Verify a change in Vigia

Report each command with its real result, including anything not run.

## Always

```
bun run check
```

Type check, lint and tests.

## Use it

For a change to what the dashboard shows or does, run the part that covers it. The browser
scripts need `VIGIA_BROWSER`; say so if it is unset and they did not run.

- Any screen, links or script: `bun run touch`, and `bun run links` for links that open in place.
- A look change: `bun run visual`, then `bun run preview` and open the changed page at 390 px
  and 1280 px, in light and in dark.
- A query or a page's rendering: `bun run perf`.

## Rules

- No identifier, hostname or secret in anything written while verifying.
- A failure is fixed in the code. A check is not skipped, loosened or retried until it passes.
