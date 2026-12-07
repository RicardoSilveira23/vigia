<p align="center">
  <img src="docs/images/vigia-mark.svg" alt="The Vigia mark: a lighthouse in amber, a beam on each side" width="96" height="96">
</p>

<h1 align="center">Vigia</h1>

<p align="center">
  Is anyone reading your sites, and is something broken?<br>
  A private dashboard for websites behind Cloudflare. Self-hosted, one process, no runtime dependencies.
</p>

<p align="center">
  <a href="https://github.com/RicardoSilveira23/vigia/actions/workflows/ci.yml"><img src="https://github.com/RicardoSilveira23/vigia/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-GPL%20v3%2B-c26a00" alt="Licence: GPL version 3 or later"></a>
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
    <img src="docs/images/traffic-light.png" width="800" alt="The Traffic page of example.com over 30 days: visits, page views, loading speed and pages not found, each with its change against the 30 days before; a chart of visits per day against the same days before; then the busiest pages, each with a small trend.">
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

- **Overview:** visits and page views for all sites, each site with a coloured dot for its
  checks, its visits, their change against the range before and a small trend, then the pages that
  changed most. A banner says when a site needs a look.
- **Traffic:** one site's visits, page views, loading speed and pages not found over a range you
  choose (24 hours to 12 months, all time, or two dates in the address), each against the range
  before it. Pick one to chart it per day or per hour against the same days before. Below it, the
  busiest pages, where visitors come from, their countries, and when they come, by weekday and
  hour. A half-filled circle marks a figure from a range with hours that were not collected.
- **Pages:** every page of the site with its views and how they changed, in the order you pick.
- **Health:** the checks behind the banner, each rated Good, Warning, Bad or Not measured: server
  errors, what was blocked or challenged, speed, the share served by Cloudflare's cache, collection,
  pages not found, responsiveness, layout shift and the paths you watch. Below them, most telling
  first: the answers by status class per day, the paths not found and with server errors, speed,
  the watched paths, the blocked rules, the most frequent user agents and the data served.
- **Status:** per dataset, the last successful run, the last failure and its reason, and the gaps
  in the store.
- **Theme, sharing and CSV:** the button in the header switches between light and dark, Share view
  copies the address of the view you are on, and CSV (or `format=csv` on a site page) downloads the
  tab you are on as a file.

<table>
  <tr>
    <td align="center" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-overview-dark.png">
        <img src="docs/images/phone-overview-light.png" width="240" alt="The overview on a phone: visits and page views for all sites, a banner about a slow site, each site with its visits and change, and the pages that changed most.">
      </picture>
      <br><sub>Overview</sub>
    </td>
    <td align="center" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-traffic-dark.png">
        <img src="docs/images/phone-traffic-light.png" width="240" alt="Traffic on a phone: the site's figures with their changes and the chart of visits per day.">
      </picture>
      <br><sub>Traffic</sub>
    </td>
    <td align="center" width="33%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-pages-dark.png">
        <img src="docs/images/phone-pages-light.png" width="240" alt="Pages on a phone: every page with its page views and change.">
      </picture>
      <br><sub>Pages</sub>
    </td>
  </tr>
</table>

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
  (`24h`, `7d`, `30d`, `90d`, `12m`, `all` or `custom`), and `from` and `to` (`YYYY-MM-DD`, UTC).
  An invalid parameter gets `400`, an unknown site `404`.
- `/status` - per dataset: the last successful run, the last failure and its reason, the gaps in
  the store and what the plan does not provide.
- `/health` - `200` with `ok` when the last successful hourly run ended less than 3 hours ago, `503` with
  `stale` otherwise.

## Backup

```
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

```
bun run explain <text>... | -
```

A code (`V` and three digits) in a log line says what failed, why and what to do. `explain` finds the
codes in its arguments, or in standard input for `-`, and prints each one's entry. It needs no
settings, store or network: `docker compose logs vigia | bun src/main.ts explain -`.

## Container

`Dockerfile` builds an image from the pinned Bun version. It runs as a non-root numeric user, keeps
the data in the `/data` volume (`VIGIA_DATA=/data`) and holds no setting value. Run it with
compose:

```
cp compose.example.yaml compose.yaml
cp config.example.json config.json   # edit it: see below
install -m 600 /dev/null cf-token.txt   # an empty file only you can read
${EDITOR:-nano} cf-token.txt            # paste the token: it stays out of the shell history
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

## Checks

```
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

Vigia is Portuguese for a lookout, the one who keeps watch; hence the lighthouse.

Not affiliated with or endorsed by Cloudflare.
