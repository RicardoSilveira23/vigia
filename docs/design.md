# Look

The rules of how the dashboard looks. Read this before styling anything. The approved frames set
each screen; where this file and a frame differ, the frame wins and this file is amended. Nothing
is shown that a frame lacks.

## What it is for

Vigia counts visits to a few personal sites and shows them on a private dashboard. One reader, the
owner, asks in this order: what changed at each site, where do the visits come from, what is read,
and what happened on one day. It is read on a phone first and on a desktop second.

It must not:

- Decorate: colour, shape or movement that says nothing.
- Shift: a heading, range, headline figure or graph that changes place between ranges or screens.
- Hide: a state told apart by colour alone, a day not counted that reads as zero, or a shortened
  figure that cannot be read in full.

## Frames

`tests/visual/frames/` holds V1 to V12 at 390 and 1440 px, light and dark:
`<frame>[-<state>]-<width>-<theme>.png`, one window at scale 1. `<frame>[-<state>]-below-...` is what
the same screen holds under its first window, without the bar and the side list.

| Frame | View                                              | States                                                                |
| ----- | ------------------------------------------------- | --------------------------------------------------------------------- |
| V1    | Overview, the total closed                        | `open` (phone)                                                        |
| V2    | Overview with a day held                          |                                                                       |
| V3    | A site                                            |                                                                       |
| V4    | A site                                            | `earlier` (the days before shown), `day` (a day read)                 |
| V5    | Sources                                           | `all`, `site`                                                         |
| V6    | Pages                                             | `all`, `site`                                                         |
| V7    | A page                                            |                                                                       |
| V8    | A source                                          | `site`, `all`                                                         |
| V9    | Settings                                          | `settings`, `site`                                                    |
| V10   | The sheets, and a message with Undo               | `sites` (phone), `order`, `add`, `added`, `note`, `remove`, `message` |
| V11   | First run, and waiting for the first visit        | `first`, `waiting`                                                    |
| V12   | Overview and a site with few and very many visits | `few`, `few-site`, `many`, `many-site`                                |

A frame does not show touch, focus, a menu closing or a width between the two; the rules below do.

## Tokens

Every colour, size, corner, shadow and time lives in one file,
[`src/reporting/ui/tokens.css`](../src/reporting/ui/tokens.css), named by what it is for.
`bun run lint` rejects a hex colour, a `px` or `rem` value or a numeric font weight anywhere else
under `src/reporting` (R63). Widths in media and container queries are the one exception. A change of
look is a change to that file, and to a rule here when it breaks one.

## Grounds and colour

- Each screen has two grounds: a dark panel with the heading, the range and the figures, dark in both
  themes, and the light ground with the lists, which follows the theme. On a phone the light ground is
  one sheet over the foot of the panel; from 1,000 px it is cards on a page. Settings has no panel there.
- Text has levels on each ground: `--panel-ink`, `-2` and `-3` on the panel, `--ink` and `-2` on the
  light one. `--ink-3` is for icons, never for words. A colour of one ground is not used on the other.
- Brass is the one accent: columns, bars of lists, bands, the main button, a switch that is on, the
  icon of the chosen place. Small words in brass take `--brass-ink` or `--panel-brass`.
- A site has its first letter on a colour of its own, the same everywhere; its bar and its graph on
  Overview use that colour. The name always stands beside it.
- Green and red are for changes that matter (R511), and always stand with the words "more" or "fewer".
  The two lists of pages whose visits rose and fell are about the change: there every one has its colour.
- "new" tells what was added from what is older. Where all of a screen is new, no row says it (R512).
- Cards, sheets and fields have no border. What floats over the page has a shadow; nothing else has,
  except the chosen item of the side list and of a choice, and the knob of a switch. The bar at the foot
  of a phone has an edge and no shadow: Safari cuts one off where what is fixed ends.
- On a phone the panel's colour goes on up to the top of the screen, behind the clock, and its light comes up
  below that without an edge. On a scrolled page what goes up there fades out.
- Every screen of a phone is at least as high as the whole screen (`--window`). An iPhone may start an installed
  app with a window too short by the clock and corrects it only when the page is higher: what is fixed at the
  foot would stand too high, and cannot be moved down, as nothing is drawn there.

## Type

- Hanken Grotesk, one variable latin file under `src/reporting/assets/fonts/` with its licence. The
  system's font stands until it is there, so no width may depend on the typeface.
- One size and weight per role. Weight and size set the order of a screen, not more colours.
- Code is in the device's monospace font.

## Shape

- What can be pressed is round at both ends or a full row; what holds content has a large corner.
- Icons are outline, on a 24-unit grid with one stroke. Flags are round and drawn into the page.
- Space comes from the `--gap-*` steps, `--side` and `--between`.

## The graph

- It always holds the whole range. Columns fade towards the foot; today, or the day read, is the one
  bright column.
- A counted day without a visit has a foot; a day not counted has a faint line on the same ground and reads "not counted".
- The earlier days are a line over each column, a note a thin line above it with its words where they fit.

## While a day is read

- Every figure that has a value for that day shows it, and rows keep their places.
- What has none steps back by colour, `--ink-dim` or `--panel-ink-dim`. Text never takes its dimness
  from opacity.
- With no day read, a row pointed at when wide lights its part of every column, where the rows are parts
  of the graph.

## Movement

- The frame stands still and only what changed moves: what is the same is left alone, what changed goes
  on from its old value, what is new fades in, what is gone fades out.
- Deeper comes from the right and Back from the left; earlier comes from the left and later from the
  right; a tab comes up from below.
- Times and easings are the `--time-*` and `--ease-*` tokens. With reduced motion asked for they are
  zero, and every change shows its end at once. What follows a finger still follows it.
- What a finger lets go of goes on from where it is drawn, and so does what is pressed on its way.
- Where no part of the frame stays, as to and from Settings or from a page left half-way down, the new comes
  in while the old still goes, so that the window is never empty. To and from Settings the sheet of a phone
  takes longer, for its longer way.
- A press is answered at once, also while something moves. The first drawing does not move.

## Contrast and press areas

- Text reaches 4.5:1, or 3:1 from 24 px, at rest and while a day is read, in both themes and with the
  page passing under the bar. The focus ring and icons without words reach 3:1.
  `scripts/contrast.test.ts` checks the tokens and `bun run touch` what is drawn. A new text colour or
  ground is added to that test.
- Graphs, bars, bands and switches keep the colours of the frames; the figure or word beside them says
  the same.
- Every control takes a press on at least `--control` (44 px) both ways, also where it is drawn smaller:
  the area grows, the drawing does not.
- The focus ring is `--focus` on the light ground and `--panel-focus` on the panel, and a field in use
  has it too. A `:hover` rule sits inside `@media (hover: hover)`.
