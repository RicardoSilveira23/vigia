# Contributing

Vigia is a one-person project. I make the changes to this repository myself, so pull requests are
open to collaborators only. You can still help:

- **Report a bug or suggest an idea** in
  [Issues](https://github.com/RicardoSilveira23/vigia/issues/new/choose). For a bug, say which
  version or commit you run and how you run it (directly with Bun, or in the container).
- **Report a security problem privately**, as [SECURITY.md](SECURITY.md) says, never in a
  public issue.
- **Fork it.** Vigia is free software under the [GPL-3.0-or-later](LICENSE), so you can change it
  however you like. Any copy you hand out, changed or not, keeps the same licence and comes with
  its source.

Not every idea gets built, and a reply can take a few days.

## Building and checking

Vigia needs the Bun version in `.bun-version` and nothing else: `dependencies` stays empty.

```
bun install --frozen-lockfile
bun run check
```

`bun run check` runs the type check, the linter and the tests. `bun run preview` serves a seeded
temporary store on `127.0.0.1:4173`, with no token and no Cloudflare account, for looking at the
pages. [AGENTS.md](AGENTS.md) has the layout and the rules of the code.

## The exposure check

Run `bun run check:exposure` before a push; nothing runs it for you. It runs the check's own
tests, then reads the tracked files at their working copy.
It refuses 32-digit hexadecimal ids, GUIDs, email addresses, folders under a user's home or under
a `Dev` folder on drive C, the Windows app-data folder, folders written as one name with a double
dash, and words that name a PC, a tool's scratch folder or a hosting subdomain. Made-up placeholders are listed in the script, each with its reason.
`bun scripts/check-exposure.ts --commits <range>` refuses commits whose author or committer
address is not a GitHub no-reply address.
