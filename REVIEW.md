# Review checklist

What to check on a change, beyond `bun run check`. Each item has a trigger that can be read from
the diff: check only the items whose trigger matches. A bug that got past review adds one line
here.

| When the diff touches                            | Check                                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/reporting/`                                 | It reads the store; any write goes through an `ingest` function, never to the store directly.                                               |
| A rule function                                  | It does no I/O and reads no clock.                                                                                                          |
| Hours, days or time ranges                       | Tests on the fake clock cover the hour and day boundaries and a missed run.                                                                 |
| The store's schema                               | A store written by the previous version still opens, and a test proves it.                                                                  |
| A SQL query or a dashboard page                  | `bun run perf` prints no page over budget (locally it exits 0 either way).                                                                  |
| Error messages or log lines                      | They name a setting, never its value. The token appears in no output.                                                                       |
| Fixtures, examples, `compose.example.yaml`, docs | Only `example.com` and obvious placeholder tags: no identifier, hostname or secret.                                                         |
| `package.json`                                   | `dependencies` stays empty, development dependencies use exact versions, and `bun.lock` matches.                                            |
| A test                                           | Its name starts with the requirement it covers.                                                                                             |
| Dashboard markup or styles                       | Matches the approved frame for that screen; nothing visible that the frame lacks. `docs/design.md` covers what a frame cannot show.         |
| A `:hover` rule                                  | It sits inside `@media (hover: hover)`, so a tap on a phone leaves nothing highlighted.                                                     |
| A copy that a movement leaves on the page        | What looks for forms, sheets or rows does not take the copy for the real one, and an update that waits for it still comes.                  |
| A pointer or mouse handler in the client script  | It also works with a finger: it reads the position on `pointerdown` and `pointermove`, not `pointerenter`, and its area has `touch-action`. |
| A script that moves focus                        | It moves focus to a control only after keyboard use; a target with `tabindex="-1"` draws no ring.                                           |
| A dropdown or menu                               | It closes on a tap outside it and on Escape.                                                                                                |
| A chart's value axis                             | Its lines are 1, 2 or 5 times a power of ten, on Overview only, and the top one sits near the largest value.                                |
| What shows while a day is read                   | What steps back does so by colour, never by opacity, and still reaches the contrast of text.                                                |
| A screen or a state, added or removed            | `scripts/views.ts`, the demo's `VIEWS` and the test of the snapshot name it, or no longer do.                                               |
| A browser check in `scripts/`                    | It waits for a state, never a fixed time, and passes with the processor slowed 6 times.                                                     |
| Dashboard markup, styles or the client script    | `bun run touch` passes.                                                                                                                     |
| `page.evaluate` or `waitFor` in `scripts/`       | The code string builds in no text read from the page; the page returns it and the runner compares.                                          |
| `Dockerfile` or the compose example              | Settings come from the environment at run time. Nothing secret is built into the image.                                                     |
