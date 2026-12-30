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
    <img src="docs/images/demo-1280-light.png" width="800" alt="Overview of the dashboard on sample data: six sites, each with its visits over 30 days, how many more or fewer than before and a bar in its own colour, beside a graph of all visits by day; below, where visits come from and the most visited pages">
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

Visits over 7 days, 30 days or 12 months, each compared with the days before, and stepped back as far
as the counters go. A change is a number of visits, not a percentage. In light and in dark, made for a
phone first.

- **Overview:** your sites, each with its visits, what changed and a bar in its own colour, and a graph
  of all of them, which on a phone opens from the line at the foot. A wide screen adds where visits come
  from and the most visited pages.
- **Sources:** where visits come from, for all sites or one: referrers, countries and campaigns, each
  with its change, and screen sizes, browsers and systems. A source opens on the sites and pages it led to.
- **Pages:** the most visited ones, for all sites or one, and those that gained and lost most. A page
  opens on its visits over time and where they came from.
- **A site:** its graph, its sources, pages and countries, its usual week, and your notes: write down what
  happened on a day, and it stands over that day on the graph.
- **Settings:** light or dark, your sites, the code to paste, and notifications for the device in hand: a
  weekly summary and an unusually busy day. They are off until you turn them on.

Draw a finger along a graph, or point at it, and every list on the screen shows that one day.

Every screen works without scripting, its figures text and its graphs SVG; reading a day, comparing it
with the days before, the choice of light or dark and notifications need it. Over https the browser keeps
the last screens it showed, so the dashboard opens at once, and without a connection too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-390-dark.png">
    <img src="docs/images/demo-390-light.png" width="260" alt="The same Overview on a phone: the six sites with their bars, the line with all visits under them, and the bar with Overview, Sources, Pages and Settings at the foot">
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
src/reporting/      the dashboard, which only reads: queries, screens, graphs, assets
src/store/          the SQLite store and its schema
src/beacon/         count.js, the line each site loads
src/push/           encrypts and sends notifications
src/alerts/         what to notify of, and when
src/health/         the health answer
src/config/         settings from environment variables
src/errors/         error codes, the log and bun run explain
src/preview.ts      the dashboard on sample data
scripts/            the public demo, the icons, the browser checks and the speed checks
docs/               running.md, the rules of the look, the release notes and the pictures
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

The dashboard carries Hanken Grotesk, under the SIL Open Font License; its licence file is in
`src/reporting/assets/fonts/`. The country flags are under the MIT licence; theirs is in
`src/reporting/assets/flags/`.

Vigia is Portuguese for a lookout, the one who keeps watch, and for a ship's porthole; hence the
round window.
