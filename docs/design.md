# Design

How the dashboard looks and why. Read this before styling anything; a later page follows what
is decided here.

## What it is for

Vigia keeps a local copy of per-site traffic figures and shows them on a private dashboard. It
has one user, the repository owner, who opens it to answer three questions: how much traffic a
site had in a range, how that compares with the range before, and whether something is wrong
(errors, blocked requests, slow pages, missing data). It is read on a phone first and on a
desktop second, so every decision here is checked at 375 px and at 1280 px, in light and dark.

## What would make it a failure

- Figures that are hard to compare: numbers that do not line up, charts of the same range on
  different time axes, a change shown without the figure it is measured against.
- Layout that shifts between ranges or sections: a control, tile or chart that changes size or
  place when the range changes.
- Decoration that competes with the data: colour, shape or motion that carries no figure.
- A state that only colour tells apart, or missing data that reads as zero.

## What holds on every page

- Every figure stays in the page as text and every chart as server-drawn SVG. The style sheet
  only restyles that markup.
- The style sheet, the mark and the one script come from the dashboard's own origin. Fonts are the
  reader's system fonts: no font file is loaded.
- Nothing moves. The only script reads a bucket of a chart into its readout line (a fixed height), filters a long list and submits the range form when its choice changes; it shows text already in the page and nothing depends on it.
- Every link and control is at least 44 px tall.

### Layout

- Header: the mark and the name, one link to the overview. Footer, on every page: the link to the
  status page and the note that every day is a UTC day.
- Under the page title: a line with the dates of the range and of the preceding range (it keeps
  its height on every range), then the range control: an "Earlier period" link, a select of the
  six named ranges with a "Show" button, and a "Later period" link, then the custom dates in a
  disclosure. A phone shows the select above the two links; a desktop shows one row. The control
  keeps its size and place on every range; a link that has nowhere to go stays in the same box,
  dashed and muted, without an address. On a site page one status line and the four tabs as links
  follow.
- The Traffic tab has four tiles (visits, page views, requests, bytes served) and one chart card.
  A tile is a link that sets the measure: the label, the figure large with its estimate and
  partial marks set smaller, the change with an arrow and sign, "vs" the preceding figure and a
  small series against the preceding range. Four across on a desktop, two across on a phone,
  all of one size; picking a tile moves only the amber underline of the picked tile.
- Every chart on every tab is one card: the title where the section has none, a readout line naming
  the peak (fixed height), the chart, a legend of fixed minimum height, and the figures as a table
  inside a disclosure. With the script, the readout line shows the bucket under the pointer: its
  label and the figures of the series the chart draws, in legend order, then the total of a stack
  (a column of the table); the full row stays in the table. A series name is cut to six
  characters in the reading. The Blocked chart's reading names its eight drawn rules and the
  total, not its "other rules" remainder.

### Charts

- Vertical bars, one per hour, day or month, with a small gap. Series that add up are stacked.
- Faint horizontal lines at each quarter, a baseline, no frame. Labels: zero and the largest
  value, and the first, middle and last bucket.
- The legend names the series and only the marks that the chart really contains.
- The Traffic chart is a line, because it compares two ranges on one scale: the range as a solid
  amber line with a soft area under it, the preceding range as a dashed neutral line. Buckets are
  paired by index; a preceding bucket past the last bucket of the range is not drawn. A run of
  buckets with data is one stroke, a missing bucket ends it, a run of one is a dot. The last
  bucket, while it is not over, is partial.

### States, never by colour alone

| State             | Mark in the chart                                     | In text                     |
| ----------------- | ----------------------------------------------------- | --------------------------- |
| No data           | full-height grey box with a dashed outline            | "no data"                   |
| Not yet collected | full-height empty box with a dotted outline           | "not yet collected"         |
| Not listed        | full-height box with a faint fill and a solid outline | "not listed"                |
| Estimate          | lighter bar with a dotted outline                     | `~` and "(estimate)"        |
| Partial           | lighter bar with a dashed outline                     | "(partial)"                 |
| Zero              | a line on the baseline                                | `0`                         |
| Change            | arrow up-right, down-right or right                   | the sign and the percentage |

Not listed is a day stored without the path in its list (the path view only). It is neither zero
nor no data. Its box differs from no data by a lighter fill and a solid outline, and from not yet
collected by that fill, so no two of the three boxes share both fill and outline. Its legend
entry is a small box drawn the same way.

On the line chart the same states read as follows. Estimate: a hollow marker on the line.
Partial: the segment into the bucket is dashed; a partial bucket with no segment into it (it
starts a run) has a hollow marker with a dashed outline. No data: the same full-height grey box,
and the line breaks. Not yet collected: the same full-height empty box. Zero: a vertex on the
baseline. The preceding range is a dashed neutral line; it is the only dashed line in neutral, so
it differs from a partial segment (amber, dotted) in colour and in dash, in light and in dark.

A change is a direction, not a verdict: it is drawn in the text colour, never green or red.

Status classes take the role colours, in a fixed order from the baseline up: 2xx good, 3xx
neutral, 4xx warning, 5xx bad, other grey. The legend of the status-class chart and the
successful and failed chart of a watched path names each class; good is a circle, warning a
triangle and bad a square, each followed by its word. The table in the card names each
class in its column head.

### The mark

A lighthouse in profile: tower, lantern and roof, with one wide beam to the right, on a ground
line. One filled shape on a 16 px grid, so it reads at 16 px. It is served as an SVG file with the
light accent as its fill and used as the page icon, and drawn inline in the header link in the
accent colour.

## Open points

- Rings for shares are not drawn: a ring is a new chart for the client-class and status shares.

## Decided

- 2026-11-21: Harbour, Logbook and Dusk are rejected: their colours, and a mark that read as a
  tombstone. The page must do more than restyle one static sheet: what it shows first matters
  as much as how it looks.
- 2026-11-21: the look is Calm. Light-first neutral ground, white cards with hairline borders,
  12 px card and 8 px control radius, no shadows, tabular figures, one accent: lamp amber.
- 2026-11-21: the mark is a lighthouse in profile: tower, lantern and roof, with one wide beam to
  the right, on a ground line, in the accent colour.
- 2026-11-21: the layout is Ronda, which shows problems first:
  - The overview opens on "Needs a look" across all sites, or "Nothing needs a look". Under it
    each site is one row: its status, visits, change and a sparkline against the period before.
    On a desktop the rows add page views, requests, 5xx and LCP columns.
  - Then come the pages that changed most, each opening its site scoped to that page.
  - A site page opens on one status line, then has tabs: Traffic (tiles with sparklines and the
    line chart), Pages, Visitors and Health. Not-found paths and status classes sit under
    Health.
  - The range steps to the earlier or later period, beside the presets.
  - Nothing moves except colour and background changes of up to 120 ms, and those stop for a
    reader who asks for reduced motion. Script may add interaction (tabs, row selection, chart
    readout), but every figure stays in the HTML.
- This supersedes "What holds on every page" where they differ.

Colours, a closed list:

| Token   | Light     | Dark      | Used for                        |
| ------- | --------- | --------- | ------------------------------- |
| bg      | `#f5f6f8` | `#0e1116` | page ground                     |
| card    | `#ffffff` | `#151a21` | cards                           |
| line    | `#e1e4e9` | `#252c36` | hairlines, grid                 |
| line2   | `#c6ccd5` | `#3b4452` | axes, control borders           |
| text    | `#141920` | `#e8ebf0` | text, change arrows             |
| muted   | `#5b6473` | `#8f98a7` | labels, secondary figures       |
| accent  | `#c26a00` | `#f2b33d` | mark, selection, main series    |
| good    | `#157a4c` | `#4cc38a` | status good, with a circle      |
| warn    | `#a35a00` | `#f0a53e` | status warning, with a triangle |
| bad     | `#bf2f2a` | `#f26b63` | status bad, with a square       |
| neutral | `#8c94a1` | `#6c7584` | other, previous period          |

- 2026-11-21, the details (the requirements of #2 named):
  - "Needs a look" shows at most three entries, the rest behind a disclosure that names their
    count, so the rows under it move by three entries at most (R82).
  - Warning keeps its amber beside the accent and always carries the triangle and a word (R74).
  - Text is set in the reader's system fonts; no font file is loaded (R81).
  - The accent is never a text colour: amber on white is about 3.9:1 (R75).
  - The thresholds that rate a check are the Checks table of #2 (R58, R59).
