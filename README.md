# Vigia

Vigia 2 is being built: a small, self-hosted web analytics service that counts visits to your
own sites and shows them in a private dashboard. Nothing in this repository runs yet. The first
version, which copied Cloudflare's per-site data, stays readable in the history at commit
`76a22f9`.

## Running it

One container image, two ports: ingest (the only one for the internet) and the dashboard
(private). [docs/running.md](docs/running.md) covers the settings, the proxy in front, the
health answer, backup and restore, and rollback; `compose.example.yaml` is a starting point.

## Licence

Copyright 2026 Ricardo Silveira. Vigia is free software under the
[GNU General Public License, version 3 or later](LICENSE).
