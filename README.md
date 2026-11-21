# Vigia

Vigia copies Cloudflare's per-site traffic data to a local SQLite store once an hour and serves a
private, server-rendered dashboard from it. It is a single Bun process written in TypeScript with
no runtime dependencies. It collects the data and serves a status page and a health endpoint; the traffic pages come later.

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

## Security

The application has no login. It must sit behind an authenticating reverse proxy whenever other
machines can reach it. By default it listens on the loopback address only.

Two optional settings in the JSON file control who can reach it:

- `listen` - `{ "address": "<IP address>", "port": <1 to 65535> }`. Default `127.0.0.1` port `8787`.
- `allowedHosts` - the Host header values that are served, as lowercase host names. Default
  `["localhost", "127.0.0.1", "::1"]`. Behind a proxy, list the name the proxy uses.

A request whose Host header is missing or not listed gets `421` and no data. This includes health
probes: a probe must send a listed Host. Only `GET` and `HEAD` are served; any other method gets
`405`. Every response carries a content security policy, `X-Content-Type-Options: nosniff`,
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

## Checks

```
bun install --frozen-lockfile
bun run check
```
