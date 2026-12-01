# Review checklist

What to check on a change, beyond `bun run check`. Each item has a trigger that can be read from
the diff: check only the items whose trigger matches. A bug that got past review adds one line
here.

| When the diff touches                                                   | Check                                                                                                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/reporting/`                                                        | It only reads: no write to the store and no request to Cloudflare.                                                                             |
| `src/collection/`                                                       | Every request goes through the client interface, and the tests run on fixtures and the fake clock.                                             |
| A rule function                                                         | It does no I/O and reads no clock.                                                                                                             |
| A query against Cloudflare                                              | It stays inside the plan's limits recorded in `docs/`.                                                                                         |
| Hours, days or time ranges                                              | Tests on the fake clock cover the hour and day boundaries and a missed run.                                                                    |
| The store's schema                                                      | A store written by the previous version still opens, and a test proves it.                                                                     |
| A SQL query or a dashboard page                                         | `bun run perf` passes.                                                                                                                         |
| Error messages or log lines                                             | They name a setting, never its value. The token appears in no output.                                                                          |
| Fixtures, examples, `config.example.json`, `compose.example.yaml`, docs | Only `example.com` and obvious placeholder tags: no identifier, hostname or secret.                                                            |
| `package.json`                                                          | `dependencies` stays empty, development dependencies use exact versions, and `bun.lock` matches.                                               |
| A test                                                                  | Its name starts with the requirement it covers.                                                                                                |
| Dashboard markup or styles                                              | Matches the approved canvas Final board for that page; nothing visible that the board lacks. `docs/design.md` covers what a board cannot show. |
| `Dockerfile` or the compose example                                     | Settings come from the environment at run time. Nothing secret is built into the image.                                                        |
