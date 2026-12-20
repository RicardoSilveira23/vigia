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

Type check, lint and tests. It needs no token and makes no request to Cloudflare.

## Rules

- No identifier, hostname or secret in anything written while verifying.
- A failure is fixed in the code. A check is not skipped, loosened or retried until it passes.
