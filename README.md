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
`Referrer-Policy: no-referrer` and `Cache-Control: no-store`. The server opens the store read-only. The runtime itself answers a few malformed or oversized requests before the application sees them, so the reverse proxy should add the same response headers.

## Routes

- `/` - the overview: the configured sites. `/site/<host name>` - one site. Both accept `range`
  (`24h`, `7d`, `30d`, `90d`, `12m`, `all` or `custom`), and `from` and `to` (`YYYY-MM-DD`, UTC).
  An invalid parameter gets `400`, an unknown site `404`.
- `/status` - per dataset: the last successful run, the last failure and its reason, the gaps in
  the store and what the plan does not provide.
- `/health` - `200` with `ok` when the last successful run ended less than 3 hours ago, `503` with
  `stale` otherwise.

## Checks

```
bun install --frozen-lockfile
bun run check
```
