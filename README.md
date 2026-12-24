<p align="center">
  <img src="docs/images/vigia-mark.svg" alt="The Vigia mark: a round porthole in amber, four rivets on its rim, a line of traffic rising inside it, on a graphite tile" width="96" height="96">
</p>

<h1 align="center">Vigia</h1>

<p align="center">
  <b>A small, self-hosted counter for your own sites.</b><br>
  One line of markup counts page views and visits; a private dashboard, made for a phone first, shows them.<br>
  Free and open source. One process and one SQLite file, built with Bun.
</p>

<p align="center">
  <a href="https://github.com/RicardoSilveira23/vigia/actions/workflows/ci.yml"><img src="https://github.com/RicardoSilveira23/vigia/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-GPL--3.0-6f4df6" alt="GPL-3.0 licence"></a>
</p>

<p align="center">
  <a href="https://demo-vigia.ricardosilveira.dev"><b>See the demo</b></a> ·
  <a href="#run-it">Run it</a> ·
  <a href="docs/running.md">Running</a> ·
  <a href="#what-it-counts-and-what-it-never-keeps">What it keeps</a> ·
  <a href="#building-from-source">Building</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-1280-dark.png">
    <img src="docs/images/demo-1280-light.png" width="800" alt="Home of the dashboard on sample data: visits over 30 days as a bar chart, then each site with its visits and change, and the most read pages">
  </picture>
</p>

> [!NOTE]
> The dashboard has no login: anyone who can reach its port sees every figure. Keep it on
> loopback or a private network, never behind the proxy or tunnel that serves the counting port;
> [Running Vigia](docs/running.md) says how.

## Run it

One container image, two ports: ingest, the only one meant for the internet, and the dashboard,
which stays private.

1. **Start it.** Copy `compose.example.yaml` to `compose.yaml`, set `VIGIA_INGEST_ORIGIN` to your
   counting address, then `docker compose up -d`, which pulls the published image
   (`ghcr.io/ricardosilveira23/vigia:2`, for amd64 and arm64).
2. **Put a proxy or tunnel in front of the ingest port only**, and set `VIGIA_ADDRESS_HEADER` to
   the header it puts the client address in.
3. **Add a site** in the dashboard, then put its line in each page:

```html
<script defer src="https://count.example.com/count.js"></script>
```

`count.example.com` stands for your own counting address. Without a container:
`bun install --frozen-lockfile`, set the same variables, `bun run start`.
[docs/running.md](docs/running.md) covers every setting, the proxy, the health answer, backup and
restore, and rollback.

To look around without any data, `bun run preview` serves the dashboard on sample data.

## What it shows

Visits and page views over 7 days, 30 days or 12 months, each against the range before it, and
stepped back as far as the counters go. In light and in dark, read on a phone first.

- **Home:** every site at a glance: the total over all of them with its change and chart, then
  one card per site and the three most read pages. At its foot, notifications for the device in hand: a
  weekly summary and an unusually busy day. They are off until you turn them on.
- **A site:** its chart, its pages, then where visitors came from and on what: referrers,
  campaigns, browsers, systems, screen sizes and countries. Its marked days, snippet
  and Remove sit at the foot: mark a day with what happened, and its bar on the site's charts
  has a dot and says it.
- **A page:** its visits over time, their change, its last hit and its page views, then where its
  visits came from: referrers, campaigns and countries.
- **A source:** one referrer, campaign or country, its visits and the pages it led to.

Every figure is text in the page and every chart is SVG: no figure needs
scripting; notifications do. Over https the browser keeps the last screens it showed, so the
dashboard opens at once, and without a connection too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-390-dark.png">
    <img src="docs/images/demo-390-light.png" width="260" alt="The same Home on a phone, with the tab bar at the foot">
  </picture>
</p>

The pictures come from the public demo: the dashboard on made-up sample data, written as static
pages (`bun run snapshot <dir>`).

## What it counts, and what it never keeps

Each page load sends one hit: the page address, its title, the referrer and the screen width. So
does a change of path without a load, on a site that navigates through the history. Vigia turns it
into counters at once: page, referrer name, campaign, browser family, system family, screen-size
class and country code, per hour. Each page is also counted together with the
referrer, the campaign and the country of its hits.

- **No cookies.** The script reads and writes nothing on the visitor's device.
- **No stored addresses or user agents.** Both are used in memory only, to tell visits apart, to
  limit the rate and to name the browser, and are never written or logged.
- **No link between days.** A visit is told apart by a keyed hash under a random salt of the day.
  At the day's end the salt and every key are deleted, so nothing links one day's visitor to the
  next.
- **Nothing sent elsewhere, but for notifications you turn on.** The counters stay in one file on your
  machine. A notification goes through the push service of your browser, encrypted: the service learns
  the device, the time, the size, the contact address you set and the network address it comes from, not
  the text.

## Why Vigia

A personal site needs a few numbers: how many people came, to which pages, from where and on
what. Vigia counts them with one line of script, keeps only counters, in one file on a machine
you run, and shows them on a dashboard that reads well on a phone. The first version read a CDN's
traffic data instead; it stays readable in the history at commit `76a22f9`.

## Known limits

- **Only pages that run the script are counted.** A visitor who blocks it or turns scripting
  off is not; nor are framed pages, automated browsers and local addresses, which the script
  skips on purpose.
- **Countries need a header** from your proxy or CDN (`VIGIA_COUNTRY_HEADER`). Without one,
  every country is Unknown.

The rest, with what a backup leaves out and how to go back a version: [Running Vigia](docs/running.md).

## Building from source

Needs the Bun version in `.bun-version` and nothing else: Vigia has no runtime dependency.

```sh
bun install --frozen-lockfile
bun run check
```

`bun run check` runs the type check, the lint and the tests. `bun run preview` serves the
dashboard on sample data, and `bun run snapshot <dir>` writes it as static pages, as the demo
does. Before a push, `bun run check:exposure` keeps identifiers, local paths and personal
addresses out of the tracked files. [CONTRIBUTING.md](CONTRIBUTING.md) says more.

To build the image yourself, `docker build -t vigia .`, or uncomment `build: .` in
`compose.yaml` and run `docker compose build`.

## Layout

```text
src/main.ts         the entry: one process, the ingest and dashboard listeners
src/ingest/         every write: the counting endpoints, visits, the rate limit
src/reporting/      the dashboard, which only reads: queries, screens, charts, assets
src/store/          the SQLite store and its schema
src/beacon/         count.js, the line each site loads
src/push/           encrypts and sends notifications
src/alerts/         what to notify of, and when
src/health/         the health answer
src/config/         settings from environment variables
src/errors/         error codes, the log and bun run explain
scripts/            preview, snapshot, icons and the slow checks
docs/               running.md, and images/ with the README's pictures
```

## Issues and security

Vigia is a one-person project: bugs and ideas go in
[Issues](https://github.com/RicardoSilveira23/vigia/issues/new/choose), and pull requests are
open to collaborators only. [CONTRIBUTING.md](CONTRIBUTING.md) says more. Report a security
problem privately, as [SECURITY.md](SECURITY.md) says.

## Licence

Copyright 2026 Ricardo Silveira. Vigia is free software under the
[GNU General Public License v3.0 or later](LICENSE): you may use it, change it and share it,
and any copy you hand out, changed or not, stays under the same licence, with its source.

The dashboard carries subsets of Inter, under the SIL Open Font License; its licence file is in
`src/reporting/assets/fonts/`.

Vigia is Portuguese for a lookout, the one who keeps watch, and for a ship's porthole; hence the
round window.
