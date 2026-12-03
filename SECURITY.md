# Security

## Reporting a problem

Report it privately through GitHub's
[form](https://github.com/RicardoSilveira23/vigia/security/advisories/new), never in a public
issue. Vigia is a one-person project, so replies come when they can, usually within a week.

## Supported versions

Only the latest version gets fixes.

## What matters most

Vigia holds a Cloudflare API token and serves traffic figures, so these matter most:

- The API token comes from `VIGIA_CF_TOKEN` or from the file `VIGIA_CF_TOKEN_FILE` names. It is
  held in an object that prints as `[redacted]`, is sent only in the `Authorization` header of the
  requests to Cloudflare's GraphQL address, and never appears in a log, an error or a page. An
  error names the setting, never its value.
- Cloudflare is only read. The collector sends GraphQL queries to one address and nothing else
  leaves the process; the token needs read access to analytics and nothing more. The dashboard
  only reads the local store.
- The server listens on `127.0.0.1` unless the `listen` setting says otherwise.
- A request whose `Host` header is missing or not in `allowedHosts` gets `421` and no data, and
  only `GET` and `HEAD` are served.
- Every response the dashboard writes carries a content security policy, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
- There is no login. Whenever other machines can reach Vigia, it belongs behind a reverse proxy
  that signs people in; the README's section [No login](README.md#no-login) says how.
- There are no runtime dependencies: `dependencies` in `package.json` stays empty.

Problems in Cloudflare itself belong to Cloudflare.
