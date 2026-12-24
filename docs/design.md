# Look

The rules of how the dashboard looks. Read this before styling anything. The approved frames set
each screen; where this file and a frame differ, the frame wins and this file is amended. Nothing
is shown that a frame lacks. Every value below lives in one file,
[`src/reporting/ui/tokens.css`](../src/reporting/ui/tokens.css), and `bun run lint` rejects a hex
colour, a `px` or `rem` value or a numeric font weight anywhere else under `src/reporting`
(`scripts/lint-tokens.ts`, R63). A change of look is a change to that file and to the table here.

## What it is for

Vigia counts visits to a few personal sites and shows them on a private dashboard. One reader, the
owner, asks in this order: is anyone reading, is that more or less than before, what are they
reading, where do they come from. The first screen of each page answers its question in one figure
with its comparison. It is read on a phone first and on a desktop second, so every screen is
checked at 390 px and at 1280 px, in light and in dark.

## What the look must not do

- Decorate: colour, shape or motion that carries no figure.
- Shift: layout that moves between ranges, or a figure that wraps or overlaps at 9,999,999.
- Hide: a state told apart by colour alone, or missing data that reads as zero.
- Add colour: only the colours in the table exist; there is one accent, brass.

## Colour

Light is on `:root`, dark under `[data-theme="dark"]`.

| Token           | Light   | Dark    | Use                                              |
| --------------- | ------- | ------- | ------------------------------------------------ |
| `--ground`      | #F4F4F5 | #111214 | page background                                  |
| `--card`        | #FFFFFF | #1B1C1F | cards, buttons, fields, code box                 |
| `--line`        | #E0E0E3 | #2A2B30 | card and field borders, dividers                 |
| `--ink`         | #17171A | #ECECEE | text                                             |
| `--ink-2`       | #5C5C63 | #A2A3AA | secondary text                                   |
| `--hover`       | #EAEAED | #202125 | hovered row or control                           |
| `--bar`         | #888B93 | #6A6C73 | day bars                                         |
| `--brass`       | #A8741F | #E2A955 | busiest day, length-tab underline, most-new edge |
| `--nav-on`      | #8A5A10 | #E2A955 | selected tab and rail item                       |
| `--warn`        | #A85400 | #E0A458 | warnings                                         |
| `--up`          | #1E7A4C | #6FD39B | rise                                             |
| `--down`        | #B23A30 | #FF9C8F | fall                                             |
| `--share-track` | #E4E4E7 | #26272C | share bar track                                  |
| `--share-fill`  | #85858C | #6E6E75 | share bar fill                                   |
| `--mark-ring`   | #D49A4A | #D49A4A | ring of the mark                                 |
| `--knob`        | #FFFFFF | #FFFFFF | knob of a switch that is off                     |

## Type, space and shape

- Inter 400 and 600, latin, bundled as woff2 under `src/reporting/assets/fonts/` with its OFL
  licence. Figures are tabular. Bold reads as 600.
- Sizes: `--text-xs` 12, `--text-sm` 14, `--text-md` 16, `--text-lg` 18, `--text-xl` 24,
  `--text-2xl` 32, `--text-3xl` 40 px. Line heights `--leading-tight` 1.2 and `--leading-body` 1.5.
- Space: `--space-1` to `--space-7` are 4, 8, 12, 16, 24, 32 and 48 px.
- Corners `--radius` 6 px on cards, buttons, fields and the code box. Cards have a `--border`
  of 1 px in `--line` and no shadow.
- Controls are at least `--control` (44 px) in both directions.
- Media and container queries name widths in px; that is the one listed exception in the lint.

## Rules

- One brass: it marks the busiest day, the length-tab underline and the most-new edge, and nothing
  else.
- Icons are outline, on a 24-unit grid (`--icon`) at stroke 1.5 (`--icon-stroke`).
- The selected tab or rail item is coloured whole in `--nav-on`, with no underline. The underline
  belongs only to the length tabs.
- The theme is one icon button. It follows the device until pressed, and a press switches to the
  other theme. There is no light, dark and system picker.
- Text never takes its dimness from opacity; use `--ink-2`.
- A figure keeps its place at every range.
- With no connection the last-hit slot says "No connection · 14:02", the time the figures were read
  (the day when it is not today), in `--ink-2` and never in `--warn`: it is not about the sites.
- The chart keeps its place at every range. It starts at the first counted day and grows until it
  fills the range, with at least 7 days drawn (3 months on 12 months), and its label names the days
  drawn. The earlier step is off when no day before them was counted. Days before counting began
  take no touch, hover or keys, and the chart carries no text.
- A total says what it counts: its change, or "visits", with "since 20 Dec" when counting began
  inside the days drawn.
- Home lists the three most read pages of all sites under the sites, each with its site under the path.
  The list is left out when no page has a visit in the range.
- The lists of sites and of pages have a heading and the column name "Visits". When no row has a
  change, the list keeps no room for one. Among sites that show a change, a new one says
  "Counting since 20 Dec". In a range wholly before a site was added its row has no figure and says the
  same, whatever the others show.
- A warning needs a habit to break. A site, and Home, warn after 24 hours without a hit when each of
  the 7 days before the day of the last hit had a visit; Home after 6 hours when each had 24.
  Otherwise the last hit is shown plainly, with its day when it is not today.
- On a phone a site's first list is open and the rest are rows of one card, each with the entry that
  leads; a tap opens one in place. Wide, every list is a card of its own.
- A page's lists say where its visits came from: Referrers open, Campaigns and Countries folded on a
  phone, side by side when wide. A list without rows is left out. When a site is older
  than its counted sources and the range drawn starts before them, each heading says "Since 14 Dec" in
  `--ink-2`, and the rows count from that day. When the page's visits in the range all came before it,
  one line in the same style takes the place of the lists: "Sources are counted since 14 Dec" ("from"
  while that day is still to come). A page with no visits in the range has neither.
- A row of Referrers, Campaigns or Countries that opens a screen of its own underlines its name in
  `--line`, darker under a pointer, and the whole row is the link. Other, This site and another site of
  the instance are plain text.
- A source's screen (one referrer, campaign or country) shows its visits, then "Pages it led to"; for a
  country, "Pages". With none in the range the list says "No pages in this period". It has no last hit;
  with no connection the header's empty slot says so.
- A marked day has a dot under its bar, in `--ink`, in the gap above the readout, on the charts of the site,
  its pages and its sources, never on Home. The bar's reading ends with the text; a month with several
  says "3 marked days". A text too long for the line wraps into the gap below: nothing moves
  for it. From the third line on it covers the heading there for as long as the bar is read.
- Marked days is the first row at a site's foot, before Snippet and Remove. It lists the marks, newest
  first, over the form. A refusal says why under its field, or on a wide screen under the row of fields.
- Notifications is the last row of Home, once there is a site: a switch per kind for this device, then
  when each comes. When none can come the switches are off and dimmed and the reason takes the place of
  that sentence. A failed switch, or a last message that did not arrive, is said above it in `--down`
  and the switches stay usable. A switch turns once the change is made, not before.
