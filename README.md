# Vigia

Vigia copies Cloudflare's per-site traffic data to a local SQLite store once an hour and serves a
private, server-rendered dashboard from it. It is a single Bun process written in TypeScript with
no runtime dependencies. This is the project skeleton: configuration loading only.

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

## Checks

```
bun install --frozen-lockfile
bun run check
```
