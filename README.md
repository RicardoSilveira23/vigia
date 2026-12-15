<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/vigia-mark-dark.svg">
    <img src="docs/images/vigia-mark.svg" alt="The Vigia mark: a round porthole in amber, four rivets on its rim, a line of traffic rising inside it" width="96" height="96">
  </picture>
</p>

<h1 align="center">Vigia</h1>

<p align="center">
  Is anyone reading your sites, and is something broken?<br>
  A private dashboard for websites behind Cloudflare. Self-hosted, one process, no runtime dependencies.
</p>

<p align="center">
  <a href="https://github.com/RicardoSilveira23/vigia/actions/workflows/ci.yml"><img src="https://github.com/RicardoSilveira23/vigia/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-GPL%20v3%2B-a85b00" alt="Licence: GPL version 3 or later"></a>
</p>

<p align="center">
  <a href="https://demo-vigia.ricardosilveira.dev"><b>See the demo</b></a> ·
  <a href="#container">Run it</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#security">Security</a> ·
  <a href="#known-limits">Known limits</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/traffic-dark.png">
    <img src="docs/images/traffic-light.png" width="800" alt="The Traffic page of example.com over 30 days: visits and page views, each with its change against the 30 days before; a chart of visits per day as bars, with the Bars / Line control in its head and the same days before as a dashed line, its peak marked and explained under it; then the busiest pages, each with its page views and change.">
  </picture>
</p>

> [!NOTE]
> Vigia has no login. Anyone who can reach it sees every figure, so keep it on `127.0.0.1` or put
> it behind a reverse proxy that signs people in; [No login](#no-login) says how.

## Why Vigia

Cloudflare already counts every request to a site it serves, but its dashboards show far more than
a personal site needs and keep detail for only a month. Vigia copies Cloudflare's per-site traffic
data to a local SQLite store once an hour and serves one plain dashboard from it: visits and page
views first, then the pages, where visitors come from, and whether anything is broken. It needs a
Cloudflare zone with a read-only API token, and nothing on the sites themselves.

## What it shows

The dashboard is server-rendered: every figure is text in the page, every chart is SVG, and every
control is a link or a form, so it works with scripting off. With scripting on, a view changes
without a reload: its one script fetches the same page the link names, from the dashboard itself.
It is read on a phone first and on a desktop second, in light and in dark.

- **Overview:** one sentence with the visits of all sites and their change, and on its own line
  the site that needs a look and why; visits and page views for all sites; today's visits so far
  against a usual day by the same hour; each site with a mark for its checks (a circle, triangle or square in the state's colour), its
  visits and their change; then Rising and Falling, the pages that grew and shrank most
  against the range before.
- **Traffic:** one site's visits and page views over a range you choose (24 hours to 12 months,
  all time, or two dates in the address), each against the range before it. Pick one to chart it
  per day or per hour: bars by default, or a line over an area with the Bars / Line control in the
  chart head, which the dashboard remembers like the theme (a cookie; it works without script).
  The range before is one straight dashed line; the peak is marked and a line under the chart
  says where its visits went and came from. Below it, the busiest pages, where visitors come from,
  their countries, their devices and browsers, and when they come, by weekday and hour. A
  half-filled circle marks a figure from a range with hours that were not collected.
- **Pages:** the site's pages with their views and how they changed, most viewed or
  most changed first: ten rows and a link to the rest, and a filter that searches every page of the
  range. A page opens its own view: its views per day, as bars or a line, against the range before and its share of
  the site.
- **Health:** what is wrong first. Each check is rated Good, Warning, Bad or Not measured and has
  its own line with its figure and its limits: loading speed, responsiveness, layout shift, the
  paths you watch, pages not found, server errors, the share served by Cloudflare's cache and what
  was blocked or challenged; the good ones fold under one line. Below them: pages not found and
  server errors as a share of requests per day with their paths, the watched paths, the blocked
  rules, who is asking (people or crawlers) and the data served.
- **Status:** per dataset, the last successful run, the last failure and its reason, and the gaps
  in the store.
- **Theme, sharing and CSV:** the button in the header switches between light and dark on every
  page. A site page also has CSV (the view you are on as a file, the one-page view included; or
  `format=csv` in the address) and Share view, which copies the address of the view: buttons in the
  header, links in the footer on a phone.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-overview-dark.png">
    <img src="docs/images/phone-overview-light.png" width="240" alt="The overview on a phone: the sentence with all sites' visits and the slow site that needs a look, visits and page views, today so far, each site with its visits and change, and the pages that rose most.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-traffic-dark.png">
    <img src="docs/images/phone-traffic-light.png" width="240" alt="Traffic on a phone: visits and page views with their changes and the chart of visits per day as bars, with the Bars / Line control beside its reading and the days before as a dashed line, and the first pages.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-pages-dark.png">
    <img src="docs/images/phone-pages-light.png" width="240" alt="Pages on a phone: the filter, the order, and each page with its page views and change.">
  </picture>
</p>

Every day is a UTC day. Figures Cloudflare estimates or has not finished are marked, never shown
as exact.

## Known limits

- **Only what Cloudflare collects.** Visits are counted per site, not per page, and there are no
  unique visitors or referrers per page; devices and browsers need Cloudflare's browser analytics
  on the site.
- **History starts with what Cloudflare still holds.** The first run copies about a year of daily
  totals and a month of detail; from then on, Vigia keeps everything it copied.

[docs/data-sources.md](docs/data-sources.md) lists every dataset and its limits on the Free plan.

## Requirements

Bun 1.4.5 (see `.bun-version`).

## Configuration

Copy `config.example.json` to an untracked file (`config.json` is ignored by git) and fill in your
own values. Settings come from the environment:

- `VIGIA_CONFIG` - path to the JSON file.
- `VIGIA_CF_TOKEN` or `VIGIA_CF_TOKEN_FILE` - the API token, or a file holding it. Set one.
- `VIGIA_DATA` - the data directory.

To run it without a container, with the token in a file only you can read (Container shows how to make one):

```sh
bun install --frozen-lockfile
export VIGIA_CONFIG=config.json
export VIGIA_DATA=./data
export VIGIA_CF_TOKEN_FILE=cf-token.txt
bun run start
```

A missing or invalid setting stops the program with a non-zero exit code and a message that names
the setting, never its value.

### API token

Vigia only reads, so the token needs two read permissions and no other:

- **Zone > Analytics > Read**, on the zone of your sites: the traffic, security and path data.
- **Account > Account Analytics > Read**, on the account: the browser analytics (referrers, page
  speed). Without it those views are missing, and while `browserAnalyticsTag` is set on a site the
  hourly limits discovery for the account fails every run with V205 or V203 on the status page. Leaving
  `browserAnalyticsTag` unset avoids that.

Create the token in the Cloudflare dashboard under My Profile > API Tokens, or Manage Account >
API Tokens, with Create Token and a custom token. A dataset the plan does not include stays
unavailable whatever the token allows. When the token is refused or lacks a permission, the log
line carries a code: `bun run explain <code>` says what to do.

## Container

`Dockerfile` builds an image from the pinned Bun version. It runs as a non-root numeric user, keeps
the data in the `/data` volume (`VIGIA_DATA=/data`) and holds no setting value. Run it with
compose: copy the two examples and edit `config.json` (see Configuration), then create an empty
token file only you can read and paste the token into it in an editor, so it stays out of the shell
history.

```sh
cp compose.example.yaml compose.yaml
cp config.example.json config.json
install -m 600 /dev/null cf-token.txt
${EDITOR:-nano} cf-token.txt
chmod 400 cf-token.txt && sudo chown 10001 cf-token.txt
docker compose up -d --build
```

The token file is mounted into the container as it is on the host, so it belongs to the
container's user (10001) and no one else can read it. Never make it readable by every user.

The example runs with a read-only root file system, the configuration file mounted read-only, the
token as a compose secret read through `VIGIA_CF_TOKEN_FILE`, and the port published on the host's
loopback address only. Without compose, run the image with `--read-only --tmpfs /tmp`, a volume on
`/data` and the port published on loopback only (`-p 127.0.0.1:8787:8787`). In `config.json`:

- set `"listen": { "address": "0.0.0.0", "port": 8787 }`, so the published port reaches the
  server inside the container;
- keep `"localhost"` in `allowedHosts`: the image health check calls `/health` with
  `Host: localhost`. Add the name your browser or reverse proxy sends (a request with another Host
  gets `421`).

Make a backup of the running container with
`docker compose exec vigia bun src/main.ts backup /data/backup.sqlite`.

### Moving the data to another machine

Stop the container (`docker compose down`), copy the data volume's contents, or the backup file
(see Backup for the restore steps), into the new machine's data volume (the store file is
`vigia.sqlite`), keep the files owned by user 10001, and start the container there. Settings and
the token are not in the data: bring `config.json` and the token file too, with the token file's
owner and mode as above.

### No login

The application has no login. Whenever other machines can reach it, put an authenticating reverse
proxy in front. In outline: keep the published port on loopback; run a proxy on the same machine
that requires a sign-in (single sign-on, basic authentication over HTTPS or similar) and forwards
to `127.0.0.1:8787`; terminate TLS there; pass the public name as the Host and list it in
`allowedHosts`; add the security headers to every response; do not expose the port itself.

## Security

The application has no login. It must sit behind an authenticating reverse proxy whenever other
machines can reach it. By default it listens on the loopback address only.

Two optional settings in the JSON file control who can reach it:

- `listen` - `{ "address": "<IP address>", "port": <1 to 65535> }`. Default `127.0.0.1` port `8787`.
- `allowedHosts` - the Host header values that are served, as lowercase host names. Default
  `["localhost", "127.0.0.1", "::1"]`. Behind a proxy, list the name the proxy uses.

A request whose Host header is missing or not listed gets `421` and no data. This includes health
probes: a probe must send a listed Host. Only `GET` and `HEAD` are served; any other method gets
`405`. Every response the dashboard writes carries a content security policy, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer` and `Cache-Control: no-store`. The server opens the store read-only. The reverse proxy should add the same security headers to every response it serves.

## Routes

- `/` - the overview: the configured sites. `/site/<host name>` - one site. Both accept `range`
  (`24h`, `7d`, `30d`, `90d`, `12m`, `all` or `custom`), `from` and `to` (`YYYY-MM-DD`, UTC) and
  `end` (the last day of a range stepped back). A site page also takes `tab` (`traffic`, `pages`
  or `health`), `measure` and `grain` (the chart), `page` (one page's view), `order=changed`,
  `more=1` and `filter` (the Pages list) and `format=csv`. An invalid parameter gets `400`, an
  unknown site `404`.
- `/status` - per dataset: the last successful run, the last failure and its reason, the gaps in
  the store and what the plan does not provide.
- `/health` - `200` with `ok` when the last successful hourly run ended less than 3 hours ago, `503` with
  `stale` otherwise.

## Backup

```sh
bun run start backup <path> [--force]
```

Writes a consistent copy of the database to `<path>` while the program may be running. It reads
only `VIGIA_DATA`: it needs no configuration file or API token, and it starts neither the
collector nor the server. The copy is made with SQLite's `VACUUM INTO`, which takes a snapshot in
one read transaction, so it is consistent; the collector waits briefly for it rather than failing.
The target directory must exist, and the target may not be the store file or a file beside it. An
existing file is not overwritten unless `--force` is given. The copy is written to a temporary
file in the same directory and then moved into place, so a failed backup leaves no partial file at
the target. On an interrupt (SIGINT, SIGTERM) the temporary file is removed; a process killed
outright can leave a `.tmp` file beside the target.

The copy is a normal SQLite file: open it with any SQLite tool, and pick it up with any backup
tool. To restore, stop the program, remove the store file's side files (`-journal`, and `-wal` and
`-shm` if present), replace the store file with the copy and start the program again.

## Error codes

```sh
bun run explain <text>... | -
```

A code (`V` and three digits) in a log line says what failed, why and what to do. `explain` finds the
codes in its arguments, or in standard input for `-`, and prints each one's entry. It needs no
settings, store or network: `docker compose logs vigia | bun src/main.ts explain -`.

## Checks

```sh
bun install --frozen-lockfile
bun run check
```

Run `bun run check:exposure` before a push: it keeps identifiers, local paths and personal
addresses out of the tracked files. Nothing runs it for you. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Issues and security

Vigia is a one-person project: bugs and ideas go in the repository's Issues, and pull requests
are open to collaborators only. [CONTRIBUTING.md](CONTRIBUTING.md) says more. Report a security
problem privately, as [SECURITY.md](SECURITY.md) says.

## Licence

Copyright 2026 Ricardo Silveira. Vigia is free software under the
[GNU General Public License, version 3 or later](LICENSE): you may use it, change it and share it, and
any copy you hand out, changed or not, stays under the same licence, with its source.

Vigia is Portuguese for a lookout, the one who keeps watch, and for a ship's porthole; hence the round window.

Not affiliated with or endorsed by Cloudflare.
