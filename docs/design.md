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

## What holds in every candidate

- Every figure stays in the page as text and every chart as server-drawn SVG. The style sheets
  only restyle that markup; no figure, table or route differs between looks.
- Style sheets, the mark and the one script come from the dashboard's own origin. Fonts are the
  reader's system fonts: no font file is loaded.
- Nothing moves. The only script shows the label of the bar under the pointer.
- Every link and control is at least 44 px tall.

### Layout

- Header: the mark and name, then Overview and Status.
- Under the page title: the range as six links in one control with the current one marked, the
  custom dates beside it on a desktop and under it on a phone, then on a site page the sections
  as links within the page.
- Headline figures are tiles drawn from the summary table: the label, the figure large, the
  change with an arrow and sign, and the preceding figure. Three across on a desktop, one per
  row on a phone, with a fixed minimum height.
- Each series is a card: title, one line saying what is counted, a legend, the chart, and the
  same figures as a table in a box of fixed height that scrolls inside the card. The three
  cards of a site stack, so their time axes line up.

### Charts

- Vertical bars, one per hour, day or month, with a small gap. Series that add up are stacked.
- Faint horizontal lines at each quarter, a baseline, no frame. Labels: zero and the largest
  value, and the first, middle and last bucket.
- A dashed line shows the moving average where it helps: 7 days over daily bars from 14 days
  up, 24 hours over hourly bars from 48 hours up. It breaks where a bucket is missing, partial
  or not yet due.
- The legend names the series and only the marks that the chart really contains.

### States, never by colour alone

| State             | Mark in the chart                           | In text                     |
| ----------------- | ------------------------------------------- | --------------------------- |
| No data           | full-height grey box with a dashed outline  | "no data"                   |
| Not yet collected | full-height empty box with a dotted outline | "not yet collected"         |
| Estimate          | lighter bar with a dotted outline           | `~` and "(estimate)"        |
| Partial           | lighter bar with a dashed outline           | "(partial)"                 |
| Zero              | a line on the baseline                      | `0`                         |
| Change            | arrow up-right, down-right or right         | the sign and the percentage |

A change is a direction, not a verdict: it is drawn in the text colour, never green or red.

Status classes take the role colours, in a fixed order from the baseline up: 2xx good, 3xx
neutral, 4xx warning, 5xx bad, other grey. In a legend the dot of a warning is a triangle and
of a bad state a square; the table beside the chart names each class in its column head.

### The mark

A lookout: a small domed hut with one horizontal slit, on its base. One filled shape on a
16 px grid, so it reads at 16 px. It is served as an SVG file and used as the page icon and,
tinted by the look, in the header.

## The candidates

All three are built on the overview and the site page. The header shows a switch (Harbour,
Logbook, Dusk); it adds `look=a`, `b` or `c` to the address and keeps the range. Their colour
values live in `src/reporting/looks.ts` until one is chosen; then the chosen list is written
here as the closed list and the rest is deleted.

|                    | A: Harbour                                   | B: Logbook                                                        | C: Dusk                               |
| ------------------ | -------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------- |
| Idea               | Quiet white cards on a cool grey ground      | No boxes: ink rules and white space                               | Filled cards under a dark indigo band |
| Type               | System sans throughout                       | System sans for words                                             | Serif headings, sans for the rest     |
| Numbers            | Sans, tabular figures                        | Monospaced figures everywhere                                     | Sans, tabular, heaviest tiles         |
| Accent             | Sea green                                    | Blue, with ink for rules                                          | Violet                                |
| Series             | Nine distinct hues, grey for "other"         | One blue from dark to light, grey for "other"                     | Nine distinct hues, grey for "other"  |
| Good, warning, bad | Green, amber, red                            | Normal recedes to pale grey-blue; only amber and red carry colour | Green, amber, red                     |
| Bars               | 2 px rounded                                 | Square                                                            | 3 px rounded                          |
| Range control      | Segmented box, current filled and underlined | Text tabs on a rule, current with a thick underline               | Separate pills, current filled        |
| Card on a desktop  | Chart left, figures right                    | Figures left, chart right                                         | Chart left, figures right             |
| Mark               | Sea green on the header                      | Ink                                                               | Pale violet on the band               |

What each is weakest at:

- Harbour: the least character of the three.
- Logbook: with more than five stacked series the blues of neighbours get close; the legend
  order has to do the telling.
- Dusk: the band and the serif are the most decoration, and pills take the most room on a
  phone.

Suggested pick: Harbour. It keeps nine series apart, its one accent is also the mark's colour,
and nothing in it competes with the bars. Logbook's rule that normal traffic recedes and only
problems carry colour could be taken into it for the status chart.

## Open points

- The moving average is drawn but its values are not in the table. Either the table gets a
  column for it or the line goes.
- A tile shows the figure with its marks at headline size, so "~9,547 (estimate, partial)"
  wraps. Setting the marks smaller needs a small markup change.
- Sparklines in tiles and rings for shares are not drawn: the tile sits directly above its
  three charts, and a ring is a new chart for the client-class and status shares.
- The sections of the site page other than Traffic take the colours and type but not yet the
  card with legend.
- System fonts differ between devices. A single self-hosted, openly licensed face would make
  the look the same everywhere at the cost of a font file in the repository.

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
- This supersedes "What holds in every candidate" where they differ, and the candidates table.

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
  - The accent is never a text colour: amber on white is about 4.1:1 (R75).
  - The thresholds that rate a check are the Checks table of #2 (R58, R59).
