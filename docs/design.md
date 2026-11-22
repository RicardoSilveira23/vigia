# Design

How the dashboard looks and why. Read this before styling anything; a later page follows what
is decided here.

## What it is for

Vigia keeps a local copy of per-site traffic figures and shows them on a private dashboard. It
has one user, the repository owner, who runs a few personal sites or small tools and may not
know Cloudflare's or web performance's terms. They ask, in this order: is anyone reading, and is
that more or less than before; what are they reading; where do they come from; is something
broken; is it fast. A site page answers the first three without a change of tab, and every word
on it means something to a reader who knows none of the terms. It is read on a phone first and on
a desktop second, so every decision here is checked at 375 px and at 1280 px, in light and dark.

## What would make it a failure

- Figures that are hard to compare: numbers that do not line up, charts of the same range on
  different time axes, a change shown without the figure it is measured against.
- Layout that shifts between ranges or sections: a control, tile or chart that changes size or
  place when the range changes.
- Decoration that competes with the data: colour, shape or motion that carries no figure.
- A state that only colour tells apart, or missing data that reads as zero.

## Invariants

These hold whatever else changes, in this round and after it.

- I1 Every figure Vigia stores from Cloudflare stays reachable on the dashboard, exact, with its
  estimate and partial marks. A plain name or a summary sentence is added to a figure, never put
  in its place.
- I2 No term stands on a page without a plain name and an explanation on that page.
- I3 Every figure is text in the HTML and every chart is SVG in the response, with scripting
  disabled.
- I4 A state or a change is never told by colour alone, and a change is never green or red.
- I5 The reporting side only reads, and nothing leaves the process.

## What holds on every page

- Every figure stays in the page as text and every chart as server-drawn SVG. The style sheet
  only restyles that markup.
- The style sheet, the mark and the one script come from the dashboard's own origin. Fonts are the
  reader's system fonts: no font file is loaded.
- Nothing moves. The only script shows text already in the page and nothing depends on it. It
  reads a bucket of a chart into its readout line (a fixed height) and beside the bucket, with a
  marker on each drawn series; it filters an opened list; it submits the range form when its
  choice changes; and it maps the left and right arrow keys to the step links and the digits 1
  to 6 to the six named ranges, unless a modifier key is held or the focus is in a field, a select
  or a chart. It computes no figure and sends no request.
- Every link and control is at least 44 px tall.

### Layout

- Header: the mark and the name, one link to the overview. Footer, on every page: the link to the
  status page and the note that every day is a UTC day. The status page is linked once.
- Under the page title: a line with the dates of the range and, when there is one, of the
  preceding range, and nothing else; it keeps its height on every range and no date breaks across
  lines. Then the range control in one row at 375 px and at 1280 px: a compact "Earlier period"
  control, a select of the six named ranges (with a "Show" button where script is off), and a
  compact "Later period" control; the custom dates sit in a disclosure below it. The control keeps
  its size and place on every range; a control that has nowhere to go stays in the same box,
  dashed and muted, without an address. On a site page one status line and the four tabs as links
  follow: Summary, Pages, Visitors, Health. At 393 x 852 px the top of the first chart card is
  inside the first screen of a site page.
- A heading never repeats the label of the selected tab directly above it.
- The status line reads "All clear" when no check is rated warning or bad, and then gives how many
  checks are rated and how many are not measured; otherwise it names the worst state. The
  overview row of a site reads the same way.
- Summary, the first tab, holds in this order: a headline sentence, three tiles (visits, page
  views, requests; three across on a phone and on a desktop, all of one size), the chart card,
  the top lists and the hours grid.
  - The headline says in one sentence whether visits rose, fell or stayed within 2% against the
    preceding range, by how much, and the busiest bucket with its figure; it adds "the busiest
    day stored" when that day is the highest of all stored days. With no preceding range it gives
    the total and the busiest bucket.
  - A tile is a link that sets the measure: the label, the figure large with its estimate and
    partial marks set smaller, the change with an arrow and sign, "vs" the preceding figure and a
    small series against the preceding range that spans the width given to it. Picking a tile
    moves only the amber underline of the picked tile.
  - Under the chart: the five pages, five referrers and five countries with the largest figures,
    as list rows, each list linking to its full list on Pages or Visitors; a page row links to
    its path view.
  - The hours grid shows for a range of 7 to 90 days only.
  - If the site's stored data begins inside the range, the tab says "Data starts" with the date
    and every change reads "no earlier data" in place of a percentage.
- Pages holds the pages list, the not-found paths and the path view. With a path in the URL the
  page title is the path, the Pages tab is marked as current, the status line is not shown and a
  "Whole site" link drops the path. A tile whose figure is not listed says "not listed" once and
  shows no change and no preceding figure.
- Visitors holds, in this order: referrers, countries, device classes, browsers. Where a dataset
  is unavailable the page says so, as it does elsewhere.
- Health opens on the checks, then a list of links to its sections: Errors, Blocked requests and
  bots, Speed and cache, Watched paths. Watched paths, the shares of who is asking and the most
  frequent user agents sit here; bytes served is here as a figure with its change.
- A tab whose lists cover fewer days than the range says so once, above the first list, as "Lists
  cover complete days: A to B", both dates inclusive.
- The overview shows, above the site rows, visits and page views summed over all sites, each with
  its change. Below 700 px a site row shows page views, the share of server errors and loading
  speed on a second line.
- The status page names each kind of data in words, gives times as in "Words", and folds the
  datasets with no failure, no gap and nothing unavailable into one line that gives their count,
  with their detail behind a disclosure.
- Every chart on every tab is one card: the title where the section has none, a readout line naming
  the peak (fixed height), the chart, a legend of fixed minimum height, and the figures as a table
  inside a disclosure. With the script, the readout line shows the bucket under the pointer: its
  label and the figures of the series the chart draws, in legend order, then the total of a stack
  (a column of the table); the full row stays in the table. A series name is cut to six
  characters in the reading. The Blocked chart's reading names its eight drawn rules and the
  total, not its "other rules" remainder.

### Charts

- Vertical bars, one per hour, day or month, with a small gap. Series that add up are stacked.
- Faint horizontal lines at each quarter, a baseline, no frame. Labels: on the value axis zero, the
  middle and the top; on the bucket axis the first, middle and last bucket.
- The value axis ends at a round number, 1, 2, 2.5 or 5 times a power of ten, at or above the
  largest drawn value.
- Labels have a fixed size of 11 to 13 px at 375 px and at 1280 px. They are text laid out around
  the plot, outside the scaled drawing, so the plot scales with the card and the labels do not.
- The legend names the series and only the marks that the chart really contains.
- The Traffic chart is a line, because it compares two ranges on one scale: the range as a solid
  amber line with a soft area under it, the preceding range as a dashed neutral line. Buckets are
  paired by index; a preceding bucket past the last bucket of the range is not drawn. A run of
  buckets with data is one stroke, a missing bucket ends it, a run of one is a dot. The last
  bucket, while it is not over, is a hollow marker at its value with no segment into it, named
  "so far" in the legend and the reading; it never draws as a fall to zero.
- With the script, the bucket being read shows a marker on each drawn series and its reading
  beside the bucket, inside the card; without the script the readout line is unchanged.
- The hours grid shows visits by weekday and UTC hour: 7 rows by 24 columns of cells in five
  steps of the accent, from the card's ground to the full accent. These are strengths of the
  existing accent, not a new colour. Each cell has a reading, and the figures are a table behind a
  disclosure, so the steps are never the only way to tell cells apart.

### Lists

- A ranked list shows its first 10 rows. Further rows sit behind a disclosure that names their
  count and opens without script. No list scrolls inside the page; the filter field belongs to the
  opened list.
- Each row carries a bar whose length is the row's figure as a share of the list's largest row,
  and the row's share of the list total as text, so the largest rows stand out.
- A country is shown by its English name, with the code where no name is known. A referrer is
  shown as a host, without scheme or path.
- At 375 px no column head or figure breaks inside a word or a number.

### Words

- Every label of a figure, column, check, section, state and mark comes from one table of terms:
  the plain name, the technical term where one exists, and one explanation of one sentence that
  uses no other technical term.
- The plain name comes first. The technical term follows in brackets, in the heading of its own
  section and in the explanation: "Server errors (status 500 to 599)", "Loading speed (LCP)".
- Each group of tiles, each check card, each chart card and each list offers the explanations of
  the terms it shows behind a disclosure that opens without script. A chart or list that shows an
  estimate, an unfinished bucket, no data, not yet collected or a value outside the day's stored
  top list explains that mark there.
- A state is written "Good", "Warning", "Bad" or "Not measured", and nowhere by another word.
- A value Cloudflare reports as a code (status code, cache status, security action) is shown as a
  plain word with the code in brackets; an unknown code stands as itself.
- A share on a check card is also given as a count in a round base ("about 13 in every 1,000
  requests").
- A date in text reads "11 Nov 2026"; in a chart reading it carries the weekday, "Wed 11 Nov"; a
  time reads "18:22 UTC". Each sits in a `time` element that carries the ISO form.

### States, never by colour alone

| State             | Mark in the chart                                     | In text                     |
| ----------------- | ----------------------------------------------------- | --------------------------- |
| No data           | full-height grey box with a dashed outline            | "no data"                   |
| Not yet collected | full-height empty box with a dotted outline           | "not yet collected"         |
| Not listed        | full-height box with a faint fill and a solid outline | "not listed"                |
| Estimate          | lighter bar with a dotted outline                     | `~` and "(estimate)"        |
| Partial           | lighter bar with a dashed outline                     | "(partial)"                 |
| Zero              | a line on the baseline                                | `0`                         |
| Change            | arrow up-right, down-right or right, in three sizes   | the sign and the percentage |

Not listed is a day stored without the path in its list (the path view only). It is neither zero
nor no data. Its box differs from no data by a lighter fill and a solid outline, and from not yet
collected by that fill, so no two of the three boxes share both fill and outline. Its legend
entry is a small box drawn the same way.

On the line chart the same states read as follows. Estimate: a hollow marker on the line.
Partial: the segment into the bucket is dashed; a partial bucket with no segment into it (it
starts a run) has a hollow marker with a dashed outline. An unfinished bucket is not drawn as
partial but as "so far": a hollow marker with no segment into it. No data: the same full-height
grey box, and the line breaks. Not yet collected: the same full-height empty box. Zero: a vertex on the
baseline. The preceding range is a dashed neutral line; it is the only dashed line in neutral, so
it differs from a partial segment (amber, dotted) in colour and in dash, in light and in dark.

A change is a direction, not a verdict: never green or red. It is drawn in one of three sizes by
its absolute value: under 5% muted; from 5% to under 25% in the text colour; 25% and above in the
text colour and a heavier weight. It keeps its arrow and sign.

In the Pages list each change also carries a neutral bar from a centre line, to the right for a
rise and to the left for a fall, its length the absolute change capped at 100%.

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
- 2026-11-22: the dashboard answers a site owner's questions in the order they ask them, in plain
  words:
  - A site page opens on Summary (headline, three tiles, chart, top lists, hours grid), then
    Pages, Visitors and Health. This replaces the Traffic tab and its four tiles above; bytes
    served moves to Health.
  - The range control is one row at 375 px.
  - Chart labels have a fixed size outside the scaled drawing, the value axis ends at a round
    number, and an unfinished bucket is a hollow "so far" marker.
  - Lists show ten rows then a disclosure, each row with a bar and its share; no list scrolls.
  - A change is drawn in three sizes and, in the Pages list, with a bar from a centre line.
  - Words come from one table: plain name first, technical term in brackets, one explanation per
    term behind a disclosure; dates read "11 Nov 2026".
  - No colour is added to the closed list below.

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
