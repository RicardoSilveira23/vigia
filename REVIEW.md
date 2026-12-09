# Review checklist

What to check on a change, beyond `bun run check`. Each item has a trigger that can be read from
the diff: check only the items whose trigger matches. A bug that got past review adds one line
here.

| When the diff touches                                                      | Check                                                                                                                                          |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/reporting/`                                                           | It only reads: no write to the store and no request to Cloudflare.                                                                             |
| `src/collection/`                                                          | Every request goes through the client interface, and the tests run on fixtures and the fake clock.                                             |
| A rule function                                                            | It does no I/O and reads no clock.                                                                                                             |
| A query against Cloudflare                                                 | It stays inside the plan's limits recorded in `docs/`.                                                                                         |
| Hours, days or time ranges                                                 | Tests on the fake clock cover the hour and day boundaries and a missed run.                                                                    |
| The store's schema                                                         | A store written by the previous version still opens, and a test proves it.                                                                     |
| A SQL query or a dashboard page                                            | `bun run perf` prints no page over budget (locally it exits 0 either way).                                                                     |
| Error messages or log lines                                                | They name a setting, never its value. The token appears in no output.                                                                          |
| Fixtures, examples, `config.example.json`, `compose.example.yaml`, docs    | Only `example.com` and obvious placeholder tags: no identifier, hostname or secret.                                                            |
| `package.json`                                                             | `dependencies` stays empty, development dependencies use exact versions, and `bun.lock` matches.                                               |
| A test                                                                     | Its name starts with the requirement it covers.                                                                                                |
| Dashboard markup or styles                                                 | Matches the approved canvas Final board for that page; nothing visible that the board lacks. `docs/design.md` covers what a board cannot show. |
| A `:hover` rule                                                            | It sits inside `@media (hover: hover)`, so a tap on a phone leaves nothing highlighted.                                                        |
| A pointer or mouse handler in the client script                            | It also works with a finger: it reads the position on `pointerdown` and `pointermove`, not `pointerenter`, and its area has `touch-action`.    |
| A script that moves focus                                                  | It moves focus to a control only after keyboard use; a target with `tabindex="-1"` draws no ring.                                              |
| A dropdown or menu                                                         | It closes on a tap outside it and on Escape.                                                                                                   |
| A chart's value axis                                                       | With seeded data the top grid line sits near the largest value, not far above it.                                                              |
| Dashboard markup, styles or the client script                              | `bun run touch` passes.                                                                                                                        |
| `page.evaluate` or `waitFor` in `scripts/`                                 | The code string builds in no text read from the page; the page returns it and the runner compares.                                             |
| The Traffic chart or the one-page chart (readout, bars, colours, controls) | The other chart gets the same change, at 375 and 1280 px; the likeness check of `bun run touch` (R256) compares them.                          |
| A new card, table or row trend                                             | It reads like its siblings (R243 to R245): visible title, unit inline, figures 14/600, heads on one line; small counts look small (R242).      |
| `Dockerfile` or the compose example                                        | Settings come from the environment at run time. Nothing secret is built into the image.                                                        |
