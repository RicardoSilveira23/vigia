# Vigia

A small, self-hosted counter for your own sites. One line of markup on each site counts page
views and visits; a private dashboard, made for a phone first, shows how many people came, to
which pages, from where and on what. One process and one SQLite file, nothing else to run.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-1280-dark.png">
  <img alt="Home of the dashboard on sample data: visits over 30 days as a bar chart, then each site with its visits and change" src="docs/images/demo-1280-light.png" width="800">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-390-dark.png">
  <img alt="The same Home on a phone, with the tab bar at the foot" src="docs/images/demo-390-light.png" width="260">
</picture>

The pictures come from the public demo: the dashboard on made-up sample data, written as static
pages (`bun run snapshot <dir>`).

## The snippet

Add a site in the dashboard, then put its line in each page:

```html
<script defer src="https://count.example.com/count.js"></script>
```

`count.example.com` stands for your own counting address.

## What it counts, and what it never keeps

Each page load sends one hit: the page address, its title, the referrer and the screen width.
Vigia turns it into counters at once: page, referrer name, campaign, browser family, system
family, screen-size class and country code, per hour.

- No cookies. The script reads and writes nothing on the visitor's device.
- No stored addresses or user agents. Both are used in memory only, to tell visits apart, to
  limit the rate and to name the browser, and are never written or logged.
- A visit is told apart by a keyed hash under a random salt of the day. At the day's end the salt
  and every key are deleted, so nothing links one day's visitor to the next.
- The counters stay in one file on your machine. Nothing is sent anywhere else.

## Running it yourself

One container image, two ports: ingest (the only one for the internet) and the dashboard
(private). [docs/running.md](docs/running.md) covers the settings, the proxy in front, the
health answer, backup and restore, and rollback; `compose.example.yaml` is a starting point.

To look around without any data, `bun install --frozen-lockfile` then `bun run preview` serves
the dashboard on sample data.

The first version of Vigia stays readable in the history at commit `76a22f9`.

## Licence

Copyright 2026 Ricardo Silveira. Vigia is free software under the
[GNU General Public License, version 3 or later](LICENSE).
