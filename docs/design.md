# Design

How the dashboard looks and why. Read this before styling anything; a later page follows the
rules here. The look itself is set by the approved Final frames
(overview, traffic, pages, one page, health, status, phone overview, phone traffic, and their dark
boards): where this file and a frame differ, the frame wins and this file is amended. Nothing is
shown that a frame lacks.

## What it is for

Vigia keeps a local copy of per-site traffic figures and shows them on a private dashboard. It
has one user, the repository owner, who runs a few personal sites or small tools and may not
know Cloudflare's or web performance's terms. They ask, in this order: is anyone reading, and is
that more or less than before; what are they reading; where do they come from; is something
broken; is it fast. A site has three tabs: Traffic answers the first three questions in one
scroll, Pages lists every page, Health answers the last two. Every word on a page means something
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
  disabled. Every control that changes a figure (measure, per day or per hour, range, list order,
  more rows) is a link or a form.
- I4' A change is never told by colour alone: it always carries its arrow and its sign; colour adds
  whether it is better or worse. A state's dot always has its word, written out, visually hidden or
  as the dot's accessible name and tooltip.
- I5 The reporting side only reads, and nothing leaves the process.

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
| accent   | `#c26a00` | `#f2b33d` | the mark, the selection, the main series, last bar  |
| soft     | `#f3eee6` | `#2b2417` | share bars, the area under the main series          |
| bar      | `#cc7d22` | `#a8781f` | row-trend bars before the last                      |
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

- Text is set in the reader's system fonts with tabular figures; no font file is loaded. Sizes
  are 12, 13, 14, 16, 20 and 24 px only, weights 400 and 600 only (R144):
  24/600 a key figure; 20/600 the page title and a card's figure; 16/600 a card title and the
  site name; 14/400 body and rows, 14/600 a row's figure; 13 meta, units, legends and, in 600,
  a change; 12/400 axis labels and column heads, in capitals. A column head is one line that sizes
  its column; below 700 px a head too wide for its figures shows one short plain word, the full
  words kept for screen readers (R245). Every figure of a table row is 14/600 (R244).
- Cards: 14 px radius, a 1 px `line` border, padding 16 by 20 px (16 by 16 below 700 px), 16 px between cards (Parts, Card). Controls:
  10 px radius, a segment inside a control 8 px. No shadow anywhere except the selected segment
  of a segmented control (R145). A list row runs the card's full width: its divider and its
  `hover` ground meet both edges, its text keeps the card's padding, and a list that ends its card
  meets its bottom edge too, so the card clips the last row to its corners. Every other control
  that lights up on hover is rounded: disclosures 8 px, a tab its top corners only, so its
  underline stays straight. A Traffic measure lights up on `hover`.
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
  the last row to its corners. A card with no title (the check cards, the totals below 700 px, the Traffic
  measure card, the Pages list, a path's chart) keeps its own markup and takes the `card` class;
  no other rule sets a card's padding. Rows inside a card are separated by a `row` hairline; they
  are not cards themselves.
- Column head: one row for a table's head, on every page (`col-head`): 12/400 capitals in `muted`,
  36 px tall, no divider of its own; the row under it carries the hairline.
- Row: one rule for every list: at least 44 px tall, a `row` hairline above it, running the card's
  full width with its text on the card's padding. Name, then (from 700 px) the row trend, then
  the figure (14/600) and the change, right-aligned in
  columns sized to their content; a long name ends in an ellipsis. Hover tints the row with
  `hover`; figures keep their colour. A row that leads somewhere is one link.
- Change: an arrow (↗, ↘ or →), a sign and a whole percentage, 13/600 (R148). Under 2%, on the
  unrounded value, the arrow is → and the colour `muted`; 1.96% reads "→ +2%". A change of exactly
  0 reads "→ 0%". From 2% a better change is `pos`, a worse one `neg` (R149). For loading speed,
  responsiveness, layout shift, the not-found share and the server-error share a fall is better.
  "no earlier data" and "not listed" stand in place of a change, in `muted`.
- State: an 8 px dot in the state colour, centred on the lowercase letters of its line (R150),
  whose accessible name and tooltip are its word; the word is written out only where a frame
  shows it (the banner's title on a site page, a check card). "Not measured" has no dot. Beside a
  Health state label (the heading's count, a check card's word) the dot is centred on the label's
  figures and capitals instead, and the label keeps the text baseline of its row (R166). The words are
  only these.
- Segmented control: options on a `seg` track (3 px padding); the selected option on `segon` with
  the one shadow, in 13/600. Every option is a link.
- Banner: one line on `warnbg` with a `warnline` border: the state dot, a title ("Needs a look" on
  the overview, the state's word on a site page), the site (overview) and the check's plain name
  with its share in words (R137), and "Open →" at the right, linking to its section on Health
  (R153). A check with a share reads "name, share"; one without reads as its own sentence, first letter in
  lower case. Below 700 px the title takes a colon, the open mark goes and the text wraps beside
  the dot. It shows only when a check is Warning or Bad; otherwise there is no banner and no space.
- Share bar: a `soft` bar behind a row's name, its length the row's figure against the list's
  largest row; the share of the list total is given as text.
- Row trend: a bar per whole UTC day (per hour on 24 hours; past 90 days per week back from the
  last day, as a daily average), 96 by 20 px, two paths, own scale from zero up to the row's
  whole-step axis top (the chart rule below), so a row of ones sits low and does not fill the box
  (R242); last bar `accent`,
  the rest `bar` (R168). A day with no figure or not listed leaves a gap. Below 700 px CSS hides
  it and the row shows only its name, figure and change (R169).
- Chart card: title, a reading line of fixed height, the chart, a legend of fixed minimum height,
  and the figures as a table inside a disclosure.
- Split bar: one bar split into shares on `share1` to `share5` in order of size, with a legend
  that names each share and gives its percentage (R163).

One scale and one figure: every count shown is written by `formatNumber` (series.ts), and a row's figure
by `rowFigure` (card.ts), the cell its column names with the number whole in `num` and its estimate and
incomplete marks after it. The top of every value axis, row trend and sparkline is `scaleTop` (scale.ts):
four steps of a round size that reach the largest value, and for counts whole steps with four as the
lowest top, so a few small counts sit low in their box. `bun run touch` measures the elements of
each role (cards, card heads, titles and units, column heads, rows, row figures, row trends) on every
page, at the phone size and at 1280 px, and fails when two of one role look unlike (R256), or when a
row trend's `data-top` is not the `scaleTop` of the peak its tallest bar shows; the cards it
leaves out are the ones with no title and the Traffic measure card, named in `scripts/touch-checks.ts`.

Counts are written in full with a thousands separator, never in a short form (R170). With counts
up to 9,999,999 no figure, tab, measure or row wraps inside a number or overlaps its neighbour, at
375 and at 1280 px (R171).

## Pages

### Header and footer

- Overview header: the mark, "All sites", then at the right the earlier step, the five presets
  (24h, 7d, 30d, 90d, 12m) as a segmented control and the later step. Below 700 px: the mark and
  one button naming the range, on the right, with no steps.
- Site header, two rows. Row one: the mark (a link to the overview), a slash, the site switcher
  (the site's name at 16/600 with a caret and no box: a select in a form whose button hides when
  script runs) and, at the right, the same earlier step, presets and later step (R152). Row two:
  the tabs Traffic, Pages, Health (R151), then at the right Share view, which copies the page's
  address with script and is a link to the same address without it; the CSV link joins it (R172).
  There is no site title above the tabs; the dates line, the range and the one it is set against
  ("27 Oct to 25 Nov 2026 · against 27 Sep to 26 Oct"), opens the page. When the worst check is
  not Good, the Health tab carries that check's dot. `?tab=visitors` redirects to
  `?tab=traffic` with the other parameters kept. The two rows are 8 px apart; the tabs sit on the
  header's bottom line and the buttons beside them 10 px above it.
- Below 700 px the site header is the mark alone, the switcher and the tabs spread across the
  width; under it, between the two steps, one button names the range ("Last 30 days") with its
  dates under it and opens the named ranges as links (a disclosure, so it needs no script); the
  dates line and Share view are not shown. A step with nowhere to go keeps its box, its arrow in
  `line2`, without an address.
- There is no custom-dates control; an address with custom dates still answers.
- Footer: "Every day is a UTC day.", on the overview "Updated hourly, last at HH:MM UTC." (below
  700 px "Updated hourly.") and the link "Collection status". It follows the content, 32 px under
  it, and keeps to the column of its page.
- Each page has one `h1`: the site name, hidden, on a site page; the visible "Health" heading on
  the Health tab.

### Overview

At 1280 px: the title row, "All sites" with its dates line under it and, beside it, visits and
page views summed over all sites at 24 px, each with its change and no preceding figure (R154);
the banners, one per site with a Warning or Bad check, at most three, the rest behind a
disclosure naming their count; one card of sites with a caps header row (site, the range's name
over the trend, visits, change) and one row per site (state dot, name, row trend, visits,
change), sorted by visits, largest first, each linking to the site's Traffic (R155); a card
"Pages that changed most", subtitle "Page views, against the period before": 5 pages across all
sites with the largest absolute change in page views among pages with at least 50 page views in
the range or the one before, each with its path and the site under it, trend, page views and
change, linking to its path view (R156). Below 700 px the totals are two small cards, and each row
shows the state dot, name, figure and change, without a trend (R169); a page's row shows path
and page views, then site and change.

### Traffic

At 1280 px, in one scroll: the banner (R153); "Data starts" with its date when the stored data
begins inside the range (R120); four measures in a row: visits, page views, loading speed, the
not-found share, each with its value, change and the value it is compared with, each a link, the
selected one marked (R157); under them the chart card of the selected measure: the range as an
`accent` line over a `soft` area, the preceding range as a dashed `previous` line (R158), with a
per day / per hour control for counts in a range of 30 days or less (R159); the 8 pages with the
most page views, each with its trend, page views and change, and "All N pages" to Pages (R161);
referrers and countries side by side, 6 rows each with share bar, page views and share, the
rest of each list opening in place in the same rows under a "Show N more" row with a chevron, as on
Pages (R162); device classes and browsers as split bars, or "not
collected" (R163); for a range of 7 to 90 days, the hours grid with one sentence naming the
busiest stretch (R164). Below 700 px the measures sit two by two and the side-by-side cards stack.

### Pages

A filter field and a segmented control, Most viewed or Most changed (`order=changed`), over the
list of every page: rank, row trend, page views, share of the site, change (R165). It shows 10
rows, then a control naming how many more there are, which opens without script. Each row links
to its path view. Below 700 px the filter and the order control are full width and the rank
column is left out.

Path view: the path as the title, Pages marked as the current tab, "All pages" back; page views
with change and preceding value, share of the site and rank; the daily bars with "not listed"
days marked (R121, R122).

### Health

One card per check: state, plain name, term in brackets, value and the count in a round base
(R137); a card is not a link, since its section is on the same page (R166); as many across as
fit, one column below 700 px. The cards, in order: pages not found, server errors, loading speed
(LCP), responsiveness (INP), layout shift (CLS), served from cache, blocked or challenged, watched
paths. Data collection stays a rated check for the banner, the tab mark and the status page, with
no card here.

Thresholds beside those of the checks table:

- Pages not found, share of requests with status 404: Warning from 2%, Bad from 5%.
- Responsiveness (INP): Good up to 200 ms, Warning to 500 ms, Bad above.
- Layout shift (CLS): Good up to 0.1, Warning to 0.25, Bad above.
- Watched paths: each path's server-error share is rated with the server-error thresholds; the
  card takes the worst path.

Then, in one fixed order, most telling first (R167): answers per day by status class; paths not
found and paths with server errors side by side at one height; speed (LCP, INP and CLS, each with
the line where Good ends); watched paths, each named by its path; blocked or challenged requests by
rule, one line each; the most frequent user agents, one line each cut at the end, the whole agent
as its tooltip (wrapped below 700 px); data served. Every section but the path pair spans the row,
so no content, full or empty, leaves a hole.

### Status

A heading with the collection state as word and dot ("Collecting normally", or the worst
problem) and the last and next run times; four facts: sites, stored since, store size, runs in
the last 30 days with how many failed; one notice per site with data not available, in words;
one "Not up to date" notice listing each kind with a failure or a gap; the other kinds folded
into one line with their count and their detail behind a disclosure (R130) - a kind that only
some sites lack still folds, since the site's notice says so; recent failures, newest first.
Its header has the mark and "Collection status", no switcher and no range. It keeps the board's
column and header, its notices are banners like the overview's, and the folded kinds open from a
"Show each" row like the other lists' "Show N more".

## Charts

- Vertical bars, one per hour, day, week or month, with a small gap. Series that add up are
  stacked. The Traffic chart is a line (R158).
- `grid` lines at each quarter, a `line2` baseline, no frame. Labels at 12 px: on the value axis
  one on every grid line, from zero to the top; on the bucket axis the first, middle and last
  bucket. Labels sit outside the scaled drawing, so the plot scales with the card and the labels
  do not. The value axis is four equal steps of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten, the fewest
  that reach the largest drawn value, so every line reads as a round figure (3,482 against 0,
  1,000, 2,000, 3,000 and 4,000). Every
  chart has its value labels, the Traffic and page charts included (R232); a value is written
  exactly ("1.25 s", never a rounded "1.3 s"). A chart's head keeps one height whether or not the
  per day / per hour control is shown, so the plot never moves between measures.
- On the line chart buckets are paired by index; a run of buckets with data is one stroke, a
  missing bucket ends it, a run of one is a dot. The last bucket, while it is not over, is a
  hollow "so far" marker with no segment into it; it never draws as a fall to zero.
- The reading line names the peak. With script it shows the bucket under the pointer, its value
  and the value of the same bucket before (R160), with a marker on each drawn series.
- The hours grid shows visits by weekday and UTC hour, 7 by 24 cells in the five hours steps.
- Status classes stack from the baseline up: `c2xx`, `c3xx`, `c4xx`, `c5xx`, other in `line2`
  (`muted` on Health, where `c3xx` takes the board's `line2` value). The legend gives each class a
  square in its bar colour.
  The legend names each class; good, warning and bad take their state's dot (R139).

### Marks for missing and incomplete data

| State             | Mark in a bar chart                                       | In text                                             |
| ----------------- | --------------------------------------------------------- | --------------------------------------------------- |
| No data           | full-height box, light `previous` fill, light dashed edge | "no data"                                           |
| Not yet collected | full-height empty box, dotted edge                        | "not yet collected"                                 |
| Not listed        | full-height box, fainter fill, solid edge                 | "not listed"                                        |
| Estimate          | lighter bar, dotted edge                                  | `~` and "(estimate)"                                |
| Incomplete        | lighter bar, dashed edge                                  | half-filled circle; "(incomplete)" for text readers |
| Zero              | a line on the baseline                                    | `0`                                                 |

On the line chart: an estimate is a hollow marker; an incomplete bucket's segment is dashed in
`accent`; no data and not yet collected are the same boxes, and the line breaks. The preceding
range is the only dashed line in `previous`, so it differs from an incomplete segment in colour.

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
- The Pages list states its days under its heading: "A to B · lists cover complete days".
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
fills the reading line, filters an opened list, submits the site switcher on change, copies the
page's address for Share view, and maps the left and right arrow keys to the steps and the digits
1 to 6 to the named ranges, unless a modifier key is held or the focus is in a field, a select or
a chart.

## CSV

Traffic, Pages and Health each offer one UTF-8 CSV of what the page shows for the range: the
chart's buckets, then each list, each block naming itself in its first row, blocks separated by
an empty line; ISO 8601 dates; figures as stored (R172, R173). A cell beginning with "=", "+",
"-", "@", a tab or a carriage return gets a leading single quote (R174). An unknown site or bad
range gives the page's 404 or 400 with no figures (R175).

## The mark

A lighthouse on a 24 px grid, four shapes in `accent` (R176): a tapered tower with one band cut
out (`M9 22L10.3 11.2h3.4L15 22zM9.75 15.6h4.5l.26 2.2H9.49z`, even-odd); the lantern and pointed
roof (`M10.3 10.4V7.4h3.4v3zM9.5 7.4L12 4.3l2.5 3.1z`); a beam to each side at half opacity
(`M14.3 8.6L22.5 5.9v5.4zM9.7 8.6L1.5 5.9v5.4z`); a ground line (`M6 22h12`, 1.6 px, round caps).
It is served from the dashboard's origin as an SVG page icon with the light accent, and drawn
inline in the header in the `accent` token.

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
  reading that is shown stays inside the plot.
- R86: typing in the Pages filter opens the rest of the list and shows the matching rows only; clearing puts it back.
- R165, R162: the filter field is named "Filter pages" and says when nothing matches; the Show more row opens and closes the rest of a list, names what it does and takes the keyboard's ring.
- R143, R177 to R179: every token resolves to its table value in light, in dark, and when a theme is picked; the header offers only the link to the other theme, and a picked theme sets the colour scheme.
- R144, R145: only the six sizes and two weights, only the card, control, inner and mark radii (a tab on its
  top corners), and no shadow but the selected segment's.
- R78, R147: a link or control is 44 px tall below 700 px and 36 px from it; the named exception is `TARGET_EXCEPTIONS`.
- R155, R244, R245: a row runs the card's full width and is tall enough; nothing leaves its card or overlaps
  its neighbour, also with every figure at 9,999,999 and every disclosure open; figures stay on one line and
  end in one column; a Health head shows its short word below 700 px.
- R157 and the hover rows: with a mouse a row, a measure and a period step light up in `hover`; a measure not picked is in `muted`.
- R231: the script takes a click on a page of this origin and nothing else (not a file, another origin, a
  modifier, another window, a download), swaps without a reload and does not replay the entrance.
- R236 and R232: no chart mark is drawn outside its plot, and the value axis ends at or above the peak.
- R237 to R240, R256: touch behaviour and likeness, as before; also the keyboard: Tab and Enter keep a ring
  on the link, `main` never shows one, Escape closes the range menu and returns focus to its summary.
- R243: units, state marks, the mark, card heads, the All link, the site header, the footer and paired cards
  are set as this file says.

The text is the contract, and still asserted by string, for: no external URL or font file (R81), every colour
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
rule files listed in `scripts/mutation.ts`, not the stylesheet, handlers or scripts. It runs nightly
and by hand in `.github/workflows/mutation.yml`, uploads the HTML and JSON reports, and never fails on
the score. A surviving mutant is either a missing test, which becomes an issue, or an equivalent
change, which is skipped.
