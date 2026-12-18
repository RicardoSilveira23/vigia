# Design

How the dashboard looks and why. Read this before styling anything; a later page follows the
rules here. The look itself is set by the approved frames: the Clarity frames
M5 and M6 for Health, the chart frames C1 to C4 and C7 to C10 for the overview, Traffic, Pages and
one page, and the Final board for Status (and their dark boards). Each chart frame has a Line twin
(C2L, C4L, C7L to C10L). Where this file and a frame differ, the frame wins and this file is
amended. Nothing is shown that a frame lacks. The frames are C1 overview, C2 Traffic, C3 Pages,
C4 one page, M5 Health with checks not Good, M6 Health with every check Good, C7 Traffic at 24
hours, C8 Traffic for a site with 4 days of history, C9 Traffic at 12 months with 4 months
stored and C10 Traffic at 30 days per hour. The Horizon frames, H1 to H13, set the layout of every page,
below under Layout, and win over the others where they differ. The frames are kept outside the repository.

## What it is for

Vigia keeps a local copy of per-site traffic figures and shows them on a private dashboard. It
has one user, the repository owner, who runs a few personal sites or small tools and may not
know Cloudflare's or web performance's terms. They ask, in this order: is anyone reading, and is
that more or less than before; what are they reading; where do they come from; is something
broken; is it fast. A site has three tabs: Traffic answers the first three questions in one
scroll, Pages lists every page, Health answers the last two. The first screen of each page
answers that page's question in one sentence or one figure with its comparison. Every word on a page means something
to a reader who knows none of the terms. It is read on a phone first and on a desktop second, so
every decision here is checked at 375 px and at 1280 px, in light and in dark.

## What would make it a failure

- Figures that are hard to compare: numbers that do not line up, charts of the same range on
  different time axes, a change shown without the figure it is measured against.
- Layout that shifts between ranges or sections, or a figure that wraps or overlaps its
  neighbour when counts reach 9,999,999.
- Decoration that competes with the data: colour, shape or motion that carries no figure.
- A state that only colour tells apart, or missing data that reads as zero.

## Invariants

These hold whatever else changes.

- I1 Every figure Vigia stores from Cloudflare stays reachable on the dashboard, exact, with its
  estimate and incomplete marks. A plain name or a summary sentence is added to a figure, never put
  in its place.
- I2 No term stands on a page without its plain name. There is no explanation block ("What is
  this?") on any page.
- I3 Every figure is text in the HTML and every chart is SVG in the response, with scripting
  disabled. Every control that changes a figure (measure, range, list order, more rows) is a link or a form.
- I4' A change is never told by colour alone: it always carries its sign; colour adds
  whether it is better or worse. A state is never told by colour alone either: each has its own shape
  (a circle for good, a triangle for a warning, a square for bad), and always its word, written out,
  visually hidden or as the shape's accessible name and tooltip.
- I5 The reporting side only reads, and nothing leaves the process but the pages it serves. A copy of a
  page exists outside it only in the installed app, within the limits under Layout, Offline.
- I7 On every chart a bucket is a bar, whatever its figure counts or measures; what it is compared with
  is one straight dashed line.

## Layout

The layout of every page. Where a later section says otherwise, this one holds. What it does not
mention stands as written below: the marks for missing, estimated and incomplete data, the words,
the CSV, the script's rules.

### The band

- Each page opens with a dark band in both themes: on a phone the status bar, the header, the figure
  and the chart; on a desktop the header, the tabs, the figure and the chart. The lists sit under it
  on the page ground, in hairline rows with no cards. Light and dark differ under the band, not in it.
- The chart's bars stand on the band's bottom edge and run the full width of the window. The edge is
  the baseline. There is no value axis, no grid and no chart card.
- The band holds one figure and one chart. Everything else is a list.

### Header

- Below 700 px the header is one row of 48 px: the page's title, then its icon buttons. On Sites the
  title is the mark and "Vigia"; on a site's pages it is the site's name, which is the site switcher; on
  one page's view it is a link back with the site's name, the path under it; on Collection status it
  is a link back to the page it was opened from.
- From 700 px the header is one row: the mark and "Vigia", a slash and the site switcher, then the
  range with its steps and the icon buttons. The tabs Traffic, Pages and Health sit under it on a
  site's pages. From 700 to 1023 px the range has no room there and sits under the chart, as on a phone,
  and the lists stand in two columns.
- The icon buttons are the same at every width: share, then theme. The theme starts from the device's
  setting; the button switches between light and dark and has no third state.
- Share opens a menu of two rows, "Copy link" and "Download CSV", each confirmed by a short message at
  the bottom. It is on a site's pages only. It opens without script.
- A header never repeats what the bottom bar or the list below it says. There is no headline that
  counts the sites with a problem: their rows carry their mark.

### Moving around

- Below 700 px a bar at the bottom holds Sites, Traffic, Pages and Health, each an icon and a word,
  the current one in `text` with its icon in `accent`. Health carries the state's shape when the
  current site has a check that is not Good, and nothing when all is well.
- The range is the same on every page with figures: 24h, 7d, 30d, 90d, 12m and All, between a step
  to the earlier period and one to the later. Below 1024 px it is one row under the chart; from there
  it is in the header. A step with nowhere to go stays in place, faded and disabled. Picking a range
  returns to the latest period.
- The ranges of days are whole UTC days ending with yesterday, and those of months whole calendar months;
  the day or month still being counted is one more bar, outside the figure, its change and the lists. A
  step never counts a day twice. A step at 24h shows one whole UTC day.
- From Sites, Traffic and Pages in the bottom bar lead to the site with the most visits, and Health to the
  one with the worst check.
- On an earlier period the line under the figure opens with its dates, and the chart has no "today".

### The figure and the chart

- The figure is 46 px below 700 px and 64 px from there, in full. Above it, Visits and Page views pick
  the measure, in the figure and the chart alike; the lists always count page views and say so.
- Under it, one line of fixed height: the change and what it is against ("+11% on the 30 days
  before"). With nothing to compare it says "no earlier figures".
- A change is its sign and a whole percentage, in colour, without an arrow. How much data was served
  is neither better nor worse, so its change stays `muted`.
- Reading a bar, by pointer, by sliding a finger or with the arrow keys, puts that bar's figure, date
  and change in the place of the total. Nothing floats over the chart and nothing moves.
- One dashed line marks a usual hour, day or month: the average of the period before, named with its
  value at the right. A bar's change is against the usual for its own weekday or hour, over the period
  before and at least 28 days.
- The bar still being counted is an outline with a light fill, under the label "Today".
- An incomplete bar and an estimated one carry the mark their figures carry in a list, above the bar, one
  mark for neighbours of a kind; when every bar is an estimate only the figure carries it. A day without
  data is a pale full-height column that names itself where there is room, and a day of zero a line on the
  edge. The days before the first stored one are one such column, "No data before" and the date; a bar
  keeps the width its range gives it.
- The peak, by the rule under Charts, is written beside its bar with its multiple and, on a site's chart, the
  page behind it when one page explains it.
- The chart draws bars only, per hour at 24h, per day up to 90 days and per month beyond. Hourly
  figures of earlier days are reached with the steps. The chart's figures stay in the page as a table
  for screen readers, shown to everyone when there is no script.

### Pages

- Sites: the band for all sites, then every site as a row: state, name, figure and change. Bad comes
  first, then Warning, each on its tinted ground with its worst check named in words and the others
  counted ("2 more"); from 700 px the two worst are tiles in the band and any further one leads the list.
  Then Rising and Falling. Below 700 px the first six sites show, and any other with a check that is not
  Good; the rest open in place.
- Traffic: the band; a line linking to Health when a check is not Good; pages, referrers, countries,
  devices and browsers as lists; then the hours grid. Pages links to the full list; referrers and
  countries open in place. A row's bar is its share of the list's largest row; there is no percentage
  beside it.
- The hours grid is seven weekdays by 24 hours in UTC, in steps of `accent`, at 7 to 90 days. The line
  above it names the busiest hour, and the hour being read in its place.
- Pages: a filter, the order (Most viewed, Most changed) and the list.
- One page: the band for that page, with its page views. Visits, referrers and countries are not stored
  per page, so there is no measure to pick and no list.
- Health: with a check that is not Good, the band shows that check, its share, its limits and its
  bars in the state's colour. Under it: what to do, the addresses behind it, the checks that are Good,
  and the requests. With all checks Good there is no chart, only the list.
- With several checks that are not Good the worst one is in the band and each other one is a tinted row
  under the chart; a row puts its check in the band.
- A check is drawn in its own unit: a share of requests, seconds, milliseconds or a score, always as bars,
  with its limits in the same unit. A speed figure says what it holds for: "or less for 3 in 4 visits".
- At 24h Health has no chart: checks are stored per whole day, so it gives their figures over the last 30
  days and the sentence that leads to 7 days.
- Hours that were not collected are a note beside the site's name and never change its state.
- The state of a check always rates the last 30 days, whatever range is shown, so a fault that began this
  month never looks fine over a year. When the range is another one the state says "last 30 days", and
  the share beside a site's name is left out.
- Health's rows for watched paths, blocked requests and who is asking open in place. Who is asking
  groups the names under People and Crawlers, each group with its total.
- Collection status: linked at the foot of every page beside the last and next run. Its state in
  words, the failed runs with their cause, then what the store holds.
- At 24h the lists counted per whole day give way to one sentence that says so, with a link to 7 days.

### While it loads, and when it fails

- Loading keeps the layout: grey shapes where each figure and row will be.
- A failed run is a notice in the band with its cause and its fix. The last good figures stay, and the
  foot says when they are from.
- Offline is a message at the bottom that can be retried or put away; once put away, the line under
  the figure says it.

### Offline

- The dashboard installs on a phone. Only the installed app keeps pages: those the reader opened, at most
  30 of them, for at most 7 days. A browser tab keeps nothing but the theme.
- The network always comes first. A kept page says it is offline and when its figures are from.
- An answer that is not Vigia's own deletes every kept page.

### Look

- Type is Inter, served from the dashboard's own origin, with tabular figures, in weights 400 and 600.
- Corners are 5 to 8 px. Rows are 46 px from 700 px and 60 px below; every target below 700 px is at
  least 44 px.
- The bars grow once when their data changes, within 220 ms, and not under reduced motion. Nothing else moves.
- State colours are their own and never the accent: orange for Warning, red for Bad, green for Good.

| Token    | Light     | Dark      | In the band  | Used for                         |
| -------- | --------- | --------- | ------------ | -------------------------------- |
| bg       | `#f4f5f7` | `#0c0e11` | the gradient | page ground                      |
| card     | `#ffffff` | `#15181d` | white at 6%  | notices, the bottom bar, fields  |
| line     | `#dfe3e8` | `#272c34` | white at 14% | borders                          |
| row      | `#e6e9ed` | `#20252b` |              | row dividers                     |
| text     | `#141920` | `#e9ecf0` | `#f1f4f8`    | text                             |
| muted    | `#586171` | `#97a0ad` | `#a8b4c3`    | labels, units, a change under 2% |
| accent   | `#c26a00` | `#f2b33d` | `#f2b33d`    | the mark, the selection          |
| share    | `#dde3ea` | `#242c36` |              | the bar behind a row             |
| pos      | `#157a4c` | `#4fc78e` | `#62d49d`    | a better change, Good            |
| neg      | `#bd2f2a` | `#f4747c` | `#ff969b`    | a worse change, Bad              |
| warn     | `#b04a00` | `#ff8f45` | `#ff9a55`    | Warning                          |
| warnbg   | `#fdf0e5` | `#291a10` | `#432d1b`    | a Warning row's ground           |
| badbg    | `#fcebea` | `#2c1716` | `#4a1f29`    | a Bad row's ground               |
| seg      | `#e6e9ee` | `#1d2127` | white at 8%  | the range, the selected choice   |
| previous |           |           | `#9fb0c5`    | the usual line                   |

The band runs from `#111924` at the top to `#1c2f47` at the bottom in the light theme, and from
`#0c0e11` through `#101b28` at 40% to `#1e3855` in the dark one, where its `muted` is `#b3bfcd`. The bars run
from `#f9c45a` at the top to `#d9951f`; the bar being read is `#ffe7b5`.

## System

### Tokens

Every colour on a page comes from this table (R142), as a CSS custom property in one style sheet.
The light values are the default; under `prefers-color-scheme: dark` every page takes the dark
values (R143) until the reader picks a theme with the header button (R177 to R182). A colour mixed from two tokens counts as from the
table; no other colour literal appears in the reporting code. Text keeps 4.5:1 on its ground and a
mark 3:1. The accent is never a text colour. The status-class marks (`c2xx` to `c5xx`) take the
board's values, some of them below 3:1 against the card, as amended by I6.

| Token    | Light     | Dark      | Used for                                            |
| -------- | --------- | --------- | --------------------------------------------------- |
| bg       | `#f5f6f8` | `#0e1116` | page ground                                         |
| card     | `#ffffff` | `#151a21` | cards, header                                       |
| line     | `#e1e4e9` | `#252c36` | card borders                                        |
| row      | `#f0f1f4` | `#1e242d` | row dividers                                        |
| line2    | `#c6ccd5` | `#3b4452` | axes, control borders, the "other" status class     |
| grid     | `#eceef2` | `#1c222a` | chart quarter lines                                 |
| text     | `#141920` | `#e8ebf0` | text                                                |
| muted    | `#5b6473` | `#8f98a7` | labels, units, secondary figures, a change under 2% |
| accent   | `#c26a00` | `#f2b33d` | the mark, the selection, the main series            |
| soft     | `#f3eee6` | `#2b2417` | share bars, the area under the Line type's line     |
| bar      | `#cc7d22` | `#a8781f` | the bars of the Traffic and one-page charts         |
| barread  | `#854e0b` | `#f2b33d` | the bar read, at least 2:1 against `bar`            |
| pos      | `#157a4c` | `#4cc38a` | a better change                                     |
| neg      | `#bf2f2a` | `#f26b63` | a worse change                                      |
| good     | `#157a4c` | `#4cc38a` | state Good, a dot with its word                     |
| warn     | `#a35a00` | `#f0a53e` | state Warning, a dot with its word                  |
| bad      | `#bf2f2a` | `#f26b63` | state Bad, a dot with its word                      |
| warnbg   | `#fdf4e7` | `#231c11` | banner ground                                       |
| warnline | `#e8c48f` | `#5a4220` | banner border                                       |
| seg      | `#e9ebef` | `#1e242d` | segmented control track                             |
| segon    | `#ffffff` | `#2a313c` | the selected segment                                |
| hover    | `#edf0f5` | `#222a35` | row and control hover                               |
| previous | `#8c94a1` | `#6c7584` | the preceding range (dashed)                        |
| share1   | `#c26a00` | `#f2b33d` | largest share of a split bar                        |
| share2   | `#d9913a` | `#c48a2a` | second share                                        |
| share3   | `#e8b878` | `#8f6826` | third share                                         |
| share4   | `#f2d7b0` | `#5c4520` | fourth share                                        |
| share5   | `#c6ccd5` | `#3b4452` | "Other"                                             |
| hours1   | `#f0f1f4` | `#1e242d` | hours grid, lowest step                             |
| hours2   | `#f5dcb5` | `#3d3020` | hours grid, step 2                                  |
| hours3   | `#e9b46a` | `#6b5023` | hours grid, step 3                                  |
| hours4   | `#d98d2a` | `#b07f2c` | hours grid, step 4                                  |
| hours5   | `#c26a00` | `#f2b33d` | hours grid, top step                                |
| c2xx     | `#6fb894` | `#3f9a6e` | answers 200 to 299                                  |
| c3xx     | `#c6ccd5` | `#3b4452` | answers 300 to 399                                  |
| c4xx     | `#e0a24a` | `#c4862e` | answers 400 to 499                                  |
| c5xx     | `#bf2f2a` | `#e0544c` | answers 500 to 599                                  |

The share and hours steps are the one exception to 3:1: they differ in lightness, not hue alone,
and each share and cell is also given as text (a legend percentage, a cell reading), so a step is
never the only key.

### Type, shape, motion, targets

- Text is set in Inter with tabular figures, served from the dashboard's own origin; text it does
  not cover falls back to the system font (R376). Sizes come from 12, 13, 14, 15, 16, 21, 24, 30,
  42, 46, 56 and 64 px, weights 400 and 600 only (R377):
  24/600 a key figure; 21/600 the page title and a card's figure; 16/600 a card title and the
  site name; 14/400 body and rows, 14/600 a row's figure; 13 meta, units, legends and, in 600,
  a change; 12/400 axis labels and column heads, in capitals. A column head is one line that sizes
  its column; below 700 px a head too wide for its figures shows one short plain word, the full
  words kept for screen readers (R245). Every figure of a table row is 14/600 (R244).
- Cards: 8 px radius, a 1 px `line` border, padding 16 by 20 px (16 by 16 below 700 px), 16 px between cards (Parts, Card). Controls:
  6 px radius, a segment inside a control 5 px, a mark 2 px. No shadow anywhere except the selected segment
  of a segmented control (R145). A list row runs the card's full width: its divider and its
  `hover` ground meet both edges, its text keeps the card's padding, and a list that ends its card
  meets its bottom edge too, so the card clips the last row to its corners. Every other control
  that lights up on hover is rounded: disclosures 8 px, a tab its top corners only, so its
  underline stays straight. A Traffic measure tile lights up on `hover`.
  Nothing is dimmed with opacity: a measure not picked shows its figure in `muted`, which keeps
  4.5:1, and the picked one in `text` over the `accent` bar.
- The tokens of the style sheet are the only source of type, spacing and radius (R246): the
  type sizes and weights above, a spacing scale of 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32 and 40 px,
  the radii above, and the card padding and gap. A value off the scale takes the nearest step, unless
  it makes up for a border, which is written beside it with an `allow` comment (ten at most).
- `bun run check` reads every declaration of the sheet, a custom property included, and rejects a raw
  length (px, rem, em) or a numeric font weight outside the token block, the first `:root` rule (R247).
  Line heights and letter spacing have tokens too (`--leading-*`, `--tracking-*`). Border and outline
  widths up to 3 px, box and chart dimensions and media query breakpoints are exempt, and so is a
  declaration with an `allow` comment (ten at most).
- The page keeps its scrollbar gutter (`scrollbar-gutter: stable`), so the column is the same width on a short page, the status page included, as on a long one.
- Motion is short and only on arrival or a state change (R146): a hover is a background change
  within 120 ms; an entrance (cards, bars, sparklines, share bars, a chart line, an opened
  disclosure) is 120 to 400 ms, ease-out, on transform, opacity or a clip, and never on a
  property that moves the layout. Nothing loops. Under `prefers-reduced-motion: reduce` there is
  none.
- A link or control is at least 36 px tall from 700 px wide and at least 44 px below (R147). A row
  is at least 44 px tall with a `row` divider. An All link is a real 44 px box pulled out by a
  negative block margin, with no overlay.

## Parts

Each part is one function in `src/reporting` that returns markup; a page is built from them.

- Card: one part, `card({ id, cls, title, unit, aside, body, endsWithRows })` in `card.ts`, and one
  rule, `.card`: a box on `card` with a 1 px `line` border, the card radius and the padding
  `--card-pad-y` by `--card-pad-x` (16 by 20 px, 16 by 16 below 700 px); stacked cards are
  `--card-gap` apart on every page, the overview's sections and the Health check cards included.
  Every card with a title is built by the function and opens with `cardHead(title, unit, aside)`,
  one `card-head` on every page: the title at 16/600, its unit inline after it at 13/400 `muted`
  ("Pages page views"), any context or link on the right at 13 px `muted`, 28 px tall with or
  without an aside, so the title sits 17 px under the card's top edge in every card. Below 700 px
  the right side goes (R243), except the All link, the busiest stretch and a chart's reading. A card
  whose list ends it passes `endsWithRows` and takes `rows-end`: no bottom padding, the card clips
  the last row to its corners. A card with no title (the check cards, the totals below 700 px, the Pages list, a path's chart) keeps its own markup and takes the `card` class;
  no other rule sets a card's padding. Rows inside a card are separated by a `row` hairline; they
  are not cards themselves.
- Column head: one row for a table's head, on every page (`col-head`): 12/400 capitals in `muted`,
  36 px tall, no divider of its own; the row under it carries the hairline.
- Row: one rule for every list: at least 44 px tall, a `row` hairline above it, running the card's
  full width with its text on the card's padding. Name, then the figure (14/600) and the change,
  right-aligned; from 700 px each of those columns is at least 96 px wide and sized to its content
  beyond that, with 16 px between columns (R313), and every head over one is right-aligned with
  its figures at every width (R314); there is no row trend (R299 to R301); a long name ends in an ellipsis. Hover tints the row with
  `hover`; figures keep their colour. A row that leads somewhere is one link.
- Change: an arrow (↗, ↘ or →), a sign and a whole percentage, 13/600 (R148). Under 2%, on the
  unrounded value, the arrow is → and the colour `muted`; 1.96% reads "→ +2%". A change of exactly
  0 reads "→ 0%". From 2% a better change is `pos`, a worse one `neg` (R149), in every list
  as in the totals: the colour follows the change's own sign, never its site's (R263). For loading speed,
  responsiveness, layout shift, the not-found share and the server-error share a fall is better.
  "no earlier data" and "not listed" stand in place of a change, in `muted`.
- State: an 8 px shape in the state colour (circle good, triangle warning, square bad), centred on the lowercase letters of its line (R150),
  whose accessible name and tooltip are its word; the word is written out only where a frame
  shows it (the banner's title on a site page, a check card, the Good list's rows). "Not measured" has no dot. Beside a
  Health state label (the heading's count, a check card's word) the dot is centred on the label's
  figures and capitals instead, and the label keeps the text baseline of its row. The words are
  only these.
- Segmented control: options on a `seg` track (3 px padding); the selected option on `segon` with
  the one shadow, in 13/600. Every option is a link. The chart type control is two icon segments,
  Bars and Line: a 16 px icon in `currentColor` (three bars of different heights; a rising line
  over a fill that is a colour mix, not opacity), the word as accessible name and tooltip, a hit
  area as large as a Per day segment (R307, R315).
- Banner: on a site page and on Status only, one line on `warnbg` with a `warnline` border: the state
  dot, a title (the state's word), the check's plain name with its share in words (R137), and
  "Open →" at the right, linking to its section on Health (R153). A check with a share reads "name, share"; one without reads as its own sentence, first letter in
  lower case. Below 700 px the title takes a colon, the open mark goes and the text wraps beside
  the dot. It shows only when a check is Warning or Bad; otherwise there is no banner and no space. The
  overview has no banner: its opening sentence carries the same news.
- Share bar: a bar behind a row's name, its length the row's figure against the list's largest
  row; the share of the list total is given as text. On Traffic the bar is the neutral bar colour,
  so the accent stays on the chart (R274); elsewhere it is `soft`.
- Chart card: title, a reading line of fixed height, the chart, a legend of fixed minimum height,
  and the figures as a table inside a disclosure. The head of the Traffic card and of the one-page
  chart holds the Bars / Line control beside Per day / Per hour, in the same style; below 700 px
  Per day / Per hour follows the head's right side and the Bars / Line control stays, beside the
  reading line, at 44 px segments (R243, R307, R143).
- Split bar: one bar split into shares on `share1` to `share5` in order of size, with a legend
  that names each share and gives its percentage (R163).

One scale and one figure: every count shown is written by `formatNumber` (series.ts), and a row's figure
by `rowFigure` (card.ts), the cell its column names with the number whole in `num` and its estimate and
incomplete marks after it. The top of every value axis and sparkline is `scaleTop` (scale.ts):
four steps of a round size that reach the largest value, and for counts whole steps with four as the
lowest top, so a few small counts sit low in their box. `bun run touch` measures the elements of
each role (cards, card heads, titles and units, column heads, rows, row figures) on every
page, at the phone size and at 1280 px, and fails when two of one role look unlike (R256), or when a figure column is under 96 px or a head is
off the right edge of its column (R313, R314); the cards it
leaves out are the ones with no title, named in `scripts/touch-checks.ts`.

Counts are written in full with a thousands separator, never in a short form (R170). With counts
up to 9,999,999 no figure, tab, measure or row wraps inside a number or overlaps its neighbour, at
375 and at 1280 px (R171).

## Pages

### Header and footer

- Overview header: the mark, "All sites", then at the right the earlier step, the six presets
  (24h, 7d, 30d, 90d, 12m, All) as a segmented control and the later step, then the theme control, an
  icon button. Below 700 px: the mark, the theme control and one button naming the range, on the
  right, with no steps. The overview keeps its theme control in the header, as does the status page.
- Site header, two rows. Row one: the mark (a link to the overview), a slash, the site switcher
  (the site's name at 16/600 with a caret and no box: a select in a form whose button hides when
  script runs) and, at the right, the same earlier step, presets and later step (R152), a divider,
  CSV and Share view as buttons (a 16 px `muted` icon, download and link, and the word, as tall as
  the other controls) and the overview's theme control (R321, R322). From 700 to 1023 px row one has no room for the
  range control, so it sits at the right of row two, level with the tabs (R152, R243). Row two:
  the tabs Traffic, Pages, Health (R151). There is no site title above the tabs; the dates line,
  the range and the one it is set against ("27 Oct to 25 Nov 2026 · against 27 Sep to 26 Oct"),
  opens the page at every width (R257). When the worst check is
  not Good, the Health tab carries that check's dot. `?tab=visitors` redirects to
  `?tab=traffic` with the other parameters kept. The two rows are 8 px apart; the tabs sit on the
  header's bottom line.
- Below 700 px the site header is the mark alone, the switcher and the theme control at the right
  end of row one, and the tabs spread across the width; CSV and Share view move to the footer (R321,
  R323); under it, between the two steps, one button names the range ("Last 30 days") with its
  dates under it and opens the named ranges as links (a disclosure, so it needs no script); the
  dates line under the button gives the range and the one it is set against (R257). A step with
  nowhere to go keeps its box, its arrow in `line2`, without an address.
- There is no custom-dates control; an address with custom dates still answers.
- Footer: "Every day is a UTC day.", on the overview and site pages "Updated hourly, last at HH:MM
  UTC." (below 700 px "Updated hourly.") and the link "Collection status". No footer carries a theme link (R324).
  Below 700 px the footer row of a site page and of the one-page view is the note, then three plain
  muted underlined text links, no boxes and no icons, wrapping in a row under it: "CSV", "Share
  view" (copies the page's address with script, a link to the same address without it) and
  "Collection status" (R172, R323, R326), each with a hit area at least 44 px tall (padding, not a
  visible box). From 700 px CSV and Share view are in the header and the footer is the note and
  "Collection status" on one line. Each tool is served in both places and the style sheet shows one
  copy per width, so each is exposed once (R325). The footer follows the content, 32 px
  under it, and keeps to the column of its page.
- Each page has one `h1`: the site name, hidden, on a site page; the visible "Health" heading on
  the Health tab.

### Every page

- Incomplete: a note says how many hours of the range were not collected, out of how many, and links
  to Collection status (R259). A figure's incomplete mark stays on the figure's line at every width
  from 320 px (R260).
- A card with nothing to show says in one sentence what is needed, and links to Collection status
  when collection is the cause (R261).
- Missing history is named once, in words, as one quiet band; no box is drawn per bucket and no
  card stands empty without a reason (R261, R272).

### Overview

At 1280 px: the title row, "All sites" with its dates line under it. Under it one sentence: total
visits, the change against the preceding range in words and, when a site has a check that is not
Good, that site's name as a link with its worst check and its value (R264). Beside the title,
visits and page views summed over all sites at 24 px, each with its change and, under it, the
preceding range's figure (R265). A card "Today so far": visits so far today (UTC) against the
median of visits by the same hour over the preceding 28 days, with the hour named; with fewer than
7 such days it shows today's figure alone (R266). One card of sites with a caps header row (site,
visits, change) and one row per site (state dot, name,
visits, change), sorted by visits, largest first, each linking to the site's Traffic (R155); a
site whose data is incomplete says how many hours (R259). Two cards, "Rising" and "Falling": pages
with at least 50 page views in the range, ranked by page views multiplied by the page's own change
against the period before: Rising holds pages that grew, Falling pages that shrank, at most 4 rows
each, both noted "against the period before". A row names its path and its site, its page views
and its change (R267). An empty list says that no page with
50 page views or more rose (or fell) (R269). Below 700 px the totals are two small cards, and each
row shows the state dot, name, figure and change; a page's row shows path
and page views, then site and change. No row of any list draws a chart (R299 to R301).

### Traffic

At 1280 px, in one scroll: the banner when a check is not Good (R153); the range control and the
dates in one place with the comparison dates under it (R257); one chart card whose head holds two
measures as tiles, visits and page views, each with its value, change and the value it is compared
with, each a link, the chosen one underlined (R270). Loading speed and the not-found share show on
Health only. The chart draws the range as bars, or as an `accent` line over a `soft` area when the reader
picks Line, and the preceding range as one straight dashed `previous` line (R158, R295); a Bars /
Line control sits in the chart head beside a per day / per hour control for counts in a range of 30
days or less (R159, R307). When the largest bucket is at least 3 times the median bucket, the chart marks it
with a ring and that multiple (R316 to R320), and one line under the chart gives the bucket's figure, the median, the page
that gained most in that bucket with its figure and its median and, per day, the top referrer of
that day; per hour the referrer is omitted (R271). Then the 8 pages with the most page views, each
with its page views and change, and "All N pages" to Pages (R161); referrers and countries
side by side, 6 rows each with share bar, page views and share, the rest of each list opening in
place in the same rows under a "Show N more" row with a chevron, as on Pages (R162); devices and
browsers on one card, as split bars, or "not collected" (R163, R275); for a range of 7 to 90 days,
"When visitors come": the median visits of each weekday and UTC hour over the range, with one
sentence naming the busiest stretch (R164, R276). Below 700 px the side-by-side cards stack, the
two measure tiles stay on the chart card, and the hours grid shows two-letter weekday names and the
busiest weekday and hour (R276).

Ranges with little history:

- At 24 hours the cards counted per whole day are replaced by one sentence saying why, with a link
  to the last 7 days; the time axis shows hours (R273).
- For a site with a few days of history, the buckets before the first stored hour are one band
  labelled "No data before" with the date, named once; empty lists say why in words (R272, R261).
- At 12 months with fewer months stored, the months before the store began are one band named "No
  data before" with the date (R272).

### Pages

A heading that gives the number of listed pages, their page views, the last complete day counted
and the site's own page views (R277). A filter field and a segmented control, Most viewed or Most
changed (`order=changed`), over the list of every page: the page with its share of the site as the
bar behind its name, page views and change; no
rank and no share column (R278). It shows its first 10 rows, then a control naming how many more
there are, which opens without script; the rest is sent on request, at every range (R287). Each row
links to its path view. Below 700 px the filter and the order control are full width and a row keeps
three columns: page, page views, change.

Path view: the path as the title, Pages marked as the current tab, and above it the link "← Back"
(R327). It is a link to the Pages tab with the range kept; with script, when the browser's history
shows the page this view was opened from was a page of this site, a plain click goes back to it as the
browser's back does, past the entries a theme switch or a range change added (R328, R332). Beside the title
two figures: page views with the preceding figure, and the share of the site with its rank. The
chart draws each day as a bar, or as a line over an area when the reader picks Line, with the
preceding range as one straight dashed line and the same control in its head; days not yet
collected are marked (R279, R121, R122, R307). Its peak, by the same rule, takes the same ring and
"N× a usual day" (R318).

### Health

Checks that are not Good come first, as cards, Bad before Warning (R280). A card has its state,
plain name, term in brackets, value and the count in a round base (R137); a card is not a link,
since its section is on the same page; as many across as fit, one column below 700 px. Checks that
are Good fold into one list titled with their count, each row with its state, name and value
(R280); from 700 px a Good check with figures per day also shows one small bar per day of the range:
short for Good, taller for Warning, tallest for Bad, none for a day without data (R282). When every
check is Good the list holds all eight and no card is drawn. The checks: pages not found, server
errors, loading speed (LCP), responsiveness (INP), layout shift (CLS), served from cache, blocked or
challenged, watched paths. Data collection stays a rated check for the banner, the tab mark and the
status page, with no card here.

Thresholds beside those of the checks table:

- Pages not found, share of requests with status 404: Warning from 2%, Bad from 5%.
- Responsiveness (INP): Good up to 200 ms, Warning to 500 ms, Bad above.
- Layout shift (CLS): Good up to 0.1, Warning to 0.25, Bad above.
- Watched paths: each path's server-error share is rated with the server-error thresholds; the
  check takes the worst path.

Then the sections, in one fixed order:

- Speed: the card of a loading speed, responsiveness or layout shift check that is not Good carries
  that check's own line per day, the Good range as a band and the Bad limit as a line, each named
  with its value outside the plot. There is no separate Speed card (R281).
- Errors: paths not found and server errors are each one chart of the share of requests per day,
  with the Warning and Bad limits drawn when they are within the scale and named in a legend under
  the chart, the worst day stated above it and the list of paths under it. There is no chart of all
  answers (R283).
- One list of folded sections: watched paths, blocked or challenged requests, who is asking and
  data served, one row each with one summary figure, each opening its section without script. A
  section is open only when its check is not Good; who is asking and data served are always rows
  (R284).
- Who is asking names each agent as browser and system in words, marks crawlers as crawlers, and
  shows people against crawlers as one bar with both shares stated; the full agent strings stay
  reachable from the section (R285).

Every section but the path pair spans the row, so no content, full or empty, leaves a hole.

### Status

A heading with the collection state as word and dot ("Collecting normally", or the worst
problem) and the last and next run times; four facts: sites, stored since, store size, runs in
the last 30 days with how many failed; one notice per site with data not available, in words;
one "Not up to date" notice listing each kind with a failure or a gap; the other kinds folded
into one line with their count and their detail behind a disclosure (R130) - a kind that only
some sites lack still folds, since the site's notice says so; recent failures, newest first.
Its header has the mark and "Collection status", no switcher and no range. It keeps the board's
column and header, its notices are banners like a site page's, and the folded kinds open from a
"Show each" row like the other lists' "Show N more".

## Charts

- Counts per bucket are drawn in the reader's chart type on the Traffic chart and the one-page
  chart (I7). Bars, the default, are one vertical bar per hour, day, week or month from the baseline:
  in a chart of at most 90 buckets each bar is 80% of its bucket's width, centred; in a longer one
  the bars touch (R289, R291). Line is an `accent` line over a `soft` area (R290). The two charts
  draw both types with the same code. The Health error charts are bars of a share of requests (R283).
- The chart type is picked with the Bars / Line control: each segment is a link to `/chart` that
  sets a cookie and returns to the page it came from, so the pick holds on every count chart and
  every later visit, and works without script, as the theme link does (R308, R309). With no cookie,
  or a value that is not `bars` or `line`, the charts draw bars (R310). The return address passes
  the theme link's check; one that fails it returns to the overview (R311). Health has no control:
  its share charts stay bars and its vital lines stay lines.
- The preceding range is one straight dashed `previous` stroke through the centre of each bucket
  at its value, with either type, drawn by one function for both charts; a bucket with no figure ends
  the stroke and a run of one bucket is a dot (R295 to R297).
- `grid` lines at each quarter, a `line2` baseline, no frame. Labels at 12 px: on the value axis
  one on every grid line, from zero to the top; on the bucket axis the first, middle and last
  bucket. Labels sit outside the scaled drawing, so the plot scales with the card and the labels
  do not. The value axis is four equal steps of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten, the fewest
  that reach the largest drawn value, so every line reads as a round figure (3,482 against 0,
  1,000, 2,000, 3,000 and 4,000). Every
  chart has its value labels, the Traffic and page charts included (R232); a value is written
  exactly ("1.25 s", never a rounded "1.3 s"). A chart's head keeps one height whether or not the
  per day / per hour control is shown, so the plot never moves between measures.
- With the Line type buckets are paired by index; a run of buckets with data is one stroke, a
  missing bucket ends it, a run of one is a dot. The last bucket, while it is not over, is a
  hollow "so far" marker with no segment into it; it never draws as a fall to zero.
- A chart can be read on its own: its scale, its limits and its missing data are named.
  A limit line sits only when it is within the scale.
- The peak mark is one drawing on both count charts and with either type: a ring at the bucket's
  centre, on the bar's top or the line's point, and the multiple in a tag level with it, 6 px clear
  of the ring, on its right up to the middle of the plot and on its left past it, at every width.
  When the ring is less than 12 px below the plot's top the tag's top sits on that edge; neither
  is ever clipped (R316, R317, R320).
- The reading line names the peak. With script it shows the bucket under the pointer, its value
  and the value of the same bucket before as "vs" and the figure ("vs no data" when it has none,
  nothing without a preceding range), at every width, on the Traffic and the one-page chart alike
  (R160, R279), with a marker on each drawn series.
- The hours grid shows the median visits of each weekday and UTC hour over the range, 7 by 24
  cells in the five hours steps (R276).
- A chart that draws limits (Health) names each one in a legend; good, warning and bad take their
  state's dot (R139).

### Marks for missing and incomplete data

| State             | Mark with bars                                            | In text                                             |
| ----------------- | --------------------------------------------------------- | --------------------------------------------------- |
| No data           | full-height box, light `previous` fill, light dashed edge | "no data"                                           |
| Not yet collected | full-height empty box, dotted edge                        | "not yet collected"                                 |
| Not listed        | full-height box, fainter fill, solid edge                 | "not listed"                                        |
| Estimate          | lighter bar, dotted edge                                  | `~` and "(estimate)"                                |
| Incomplete        | lighter bar, dashed edge                                  | half-filled circle; "(incomplete)" for text readers |
| Zero              | a line on the baseline                                    | `0`                                                 |

With the Line type: an estimate is a hollow marker; an incomplete bucket's segment is dashed in
`accent`; no data and not yet collected are the same boxes, and the line breaks. The preceding
range is the only dashed line in `previous`, so it differs from an incomplete segment in colour.
Buckets before the first stored hour are not boxes: they are one band labelled "No data before" and
the date (R272).

A no-data box has a 12% `previous` fill and a `line2` dashed edge; its legend key is drawn the
same. Where a figure, change or share is visible text, incomplete is a muted half-filled circle
with its words hidden; in an attribute, title or readout it is the word. A page whose figures
carry a mark has one line per mark under the dates line, before any banner: the estimate note,
then the icon and what it means. The footer's link is the one way to the collection status.

Per hour, a bucket is too narrow for an edge of its own: a run of buckets of the same missing kind
is drawn as one box with one edge, and each bucket in it keeps its readout.

## Lists and words

- No list scrolls inside the page; the filter field belongs to the opened list.
- A country is shown by its English name, with the code where no name is known. A referrer is
  shown as a host, without scheme or path.
- The Pages list states its days in its heading: the number of pages, their page views and the last
  complete day counted (R277).
- A list with no rows says why in one sentence (R261).
- Every label comes from one table of terms: the plain name first, the technical term in
  brackets in its own section's heading and its explanation: "Loading speed (LCP)".
- A value Cloudflare reports as a code is shown as a plain word with the code in brackets.
- A date reads "11 Nov 2026"; in a chart reading "Wed 11 Nov"; a time "18:22 UTC". Each sits in a
  `time` element with the ISO form.

## Script

One script from the dashboard's own origin; nothing depends on it. It moves between views
without a reload (R231): a click on a link of this origin, or a form sent with GET, fetches the
page the browser would load and puts its body in place, with the address, title and theme; a
change within the same tab keeps the reader's place, another tab or page starts at the top, back
and forward return to where the reader was, and a CSV, a file, a click with a modifier or any
failure loads the page the ordinary way. Cards do not rise again on a swapped view. It also
fills the reading line, filters an opened list, submits the site switcher on a pointer pick or on
Enter (an arrow key only moves through the sites, WCAG 3.2.2), makes each chart the arrow keys read a
chart group that names its keys (WCAG 4.1.2), copies the
page's address for Share view, and maps the left and right arrow keys to the steps, unless a modifier
key is held or the focus is in a field, a select or a chart; the digits 1 to 6 pick the named ranges
only while the focus is inside the Range control, so a number said or brushed elsewhere changes
nothing (WCAG 2.1.4).

## CSV

Traffic, Pages and Health each offer one UTF-8 CSV of what the page shows for the range: the
chart's buckets, then each list (the one-page view's file holds its bars' buckets, with the preceding range's figure beside each), each block naming itself in its first row, blocks separated by
an empty line; ISO 8601 dates; figures as stored (R172, R173). A cell beginning with "=", "+",
"-", "@", a tab or a carriage return gets a leading single quote (R174). An unknown site or bad
range gives the page's 404 or 400 with no figures (R175).

## The mark

A porthole on a 24 px grid (R176): a round window with a line of traffic rising inside it. The
ring is centred at 12,12 with a radius of 9.1 and 2.6 wide, in `accent`, drawn as one even-odd fill so
that four rivets (radius 0.85 at 5.57 and 18.43 on each axis) are holes through it; the line
(`M6.6 15.6l3-2.9 2.5 1.5 5-5.4`, 2.1 wide, round caps and joins) is in `text`. It is drawn inline in
the header, 20 px and 22 px from 700 px, taking both colours from the style sheet.

The page icon is the mark on a ground of its own, the same in both themes, so it reads on light and
dark tab bars. On a 32 px grid: a square in `#1c2f47` with a radius of 7; the ring centred at 16,16
with a radius of 9.6 and 3 wide, in `#f2b33d`, without the rivets, which are lost at 16 px; the line
(`M10.9 19.4l3-2.9 2.6 1.6 4.7-5.1`, 2.5 wide, round caps and joins) in `#f1f4f8`. The home screen
icon is the same drawing on a square without rounded corners, since the phone cuts its own; the ring
stays inside the part no phone cuts off. Both are served from the dashboard's origin.

## The touch run

`bun run touch` drives the seeded preview in a headless browser and checks what the pages do and how they
are drawn, not what the style sheet says. A requirement that claims a look or a behaviour is checked
there, on every view, at 375 and 1280 px, in light and dark where colour counts. Its unit tests are in
`scripts/touch.test.ts`; the text of the style sheet and the script is asserted only where the text is
the contract (below).

- R75: every text reaches 4.5:1 (3:1 from 24 px) against the colour it is drawn on, counting translucent
  grounds and ancestor opacity. The list of texts left out is `CONTRAST_EXCEPTIONS` (empty).
- R77 and R146: nothing animates or transitions under `prefers-reduced-motion: reduce`; otherwise every
  entrance lasts 120 to 400 ms, eases out, runs once, changes only opacity, transform or a clip, and a
  state change fades a colour within 120 ms.
- R83 and R105: a tap at the first, middle and last bucket of the main chart changes the readout, and a
  reading that is shown stays inside the plot; on the one-page chart a tap draws the guide, the marked
  bar or point and the comparison dot at that bucket (R294).
- R86: typing in the Pages filter opens the rest of the list and shows the matching rows only; clearing puts it back.
- R278, R162: the filter field is named "Filter pages" and says when nothing matches; the Show more row opens and closes the rest of a list, names what it does and takes the keyboard's ring.
- R143, R177 to R179: every token resolves to its table value in light, in dark, and when a theme is picked; the header offers only the link to the other theme, and a picked theme sets the colour scheme.
- R144, R145: only the six sizes and two weights, only the card, control, inner and mark radii (a tab on its
  top corners), and no shadow but the selected segment's.
- R78, R147: a link or control is 44 px tall below 700 px and 36 px from it; the named exception is `TARGET_EXCEPTIONS`.
- R155, R244, R245: a row runs the card's full width and is tall enough; nothing leaves its card or overlaps
  its neighbour, also with every figure at 9,999,999 and every disclosure open; figures stay on one line and
  end in one column; a Health head shows its short word below 700 px.
- R270 and the hover rows: with a mouse a row, a measure tile and a period step light up in `hover`; a measure not picked is in `muted`.
- R231: the script takes a click on a page of this origin and nothing else (not a file, another origin, a
  modifier, another window, a download), swaps without a reload and does not replay the entrance.
- R236 and R232: no chart mark is drawn outside its plot, and the value axis ends at or above the peak.
- R316 to R320: on every seeded one-page view with a peak the ring is inside the card and the tag inside
  the plot, level with the ring or on the plot's top edge.
- R321: on a site page and the one-page view the theme control, CSV and Share view are each shown once,
  in the header from 700 px and CSV and Share view in the footer below it.
- R332: "← Back" returns to the page the one-page view was opened from (a Rising row, the Traffic
  tab's pages, the Pages list), goes to the Pages list after the reader left the site, and is 44 px tall
  below 700 px.
- R237 to R240, R256: touch behaviour and likeness, as before; also the keyboard: Tab and Enter keep a ring
  on the link, `main` never shows one, Escape closes the range menu and returns focus to its summary;
  nothing inside a visually hidden block takes the focus, so Tab never lands where no ring shows; after a
  swap the focus goes back to the link that was used, in its own nav, where another shares its address.
- R243: units, state marks, the mark, card heads, the All link, the site header, the footer and paired cards
  are set as this file says.

The text is the contract, and still asserted by string, for: no external URL, and fonts only from the dashboard's own origin (R376), every colour
a token and none in the code (R73, R142, R143's table), the token table and its contrast pairs (R75), the
style lint (R246, R247), the dashed outline of an unfinished bar (R104), which no view of the seeded preview draws, the
security headers, the error codes, the token never in output, and a script
that never builds markup from text (`innerHTML`) or runs a fetched script (R160, R231).
Also by string: the script holds no theme or cookie code (R180, `theme.test.ts`), because the theme
link does its work without script and the cookie is not readable from it; no behaviour of the page depends on it.

## The visual run

`bun run visual` draws the seeded preview, at a fixed time with motion reduced, in a headless
browser: the overview, a site's traffic, pages, one page, health and status, at 1280x900 and
375x812, in light and dark, as full-page screenshots, and compares each with its reference in
`tests/visual/` (R251 to R255). It is a local check only: the references are drawn by the Chrome of the machine
that wrote them, so it is not run in CI.

- R251: a reference is `tests/visual/<view>-<size>-<theme>.png`; `--update` writes them all.
- R252: a pixel differs when some channel moves by more than 16 of 255.
- R253: a view fails when its size changed, or more than 8 of its pixels differ (a clean run differs by none; the share is
  shown for reading); a missing
  reference fails.
- R254: each view has one line, `PASS` or `FAIL` with the share that differs and, for a failure,
  the folder of the diff image; the run exits 1 on any failure.
- R255: the run takes no argument but `--update`, and exits 2 without `VIGIA_BROWSER`.

## The mutation run

`bun run mutation` changes the rule modules one small step at a time (StrykerJS, the command runner,
`bun test` on the tests of that file) and reports which changes no test noticed. It covers the pure
rule files listed in `scripts/mutation.ts`, not the style sheet, handlers or scripts. It runs nightly
and by hand in `.github/workflows/mutation.yml`, uploads the HTML and JSON reports, and never fails on
the score. A surviving mutant is either a missing test, which becomes an issue, or an equivalent
change, which is skipped.
