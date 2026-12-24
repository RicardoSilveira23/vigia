# Security

## Reporting a problem

Report it privately through GitHub's
[form](https://github.com/RicardoSilveira23/vigia/security/advisories/new), never in a public
issue. Vigia is a one-person project, so replies come when they can, usually within a week.

## Supported versions

Only the latest version gets fixes.

## What matters most

Vigia takes hits from the internet and keeps a private dashboard of the counts, so these matter
most when you run it:

- The ingest listener is the only part meant to face the internet. It serves the beacon routes
  and nothing else, and every request is held to size and rate limits. Point a proxy or tunnel at
  the ingest port only.
- The dashboard has no login. Keep its listener on loopback or on a private network that only
  you can reach, and never publish its port. It answers only the host names it is configured
  with, and accepts a form post only from its own origin.
- Set `VIGIA_ADDRESS_HEADER` only when a proxy or tunnel in front sets that header on every
  request, and the ingest port can be reached only through it.
- The store holds counters, page titles, the site list and marked days, and for the current day
  only a salt and the visitor keys hashed under it. The salt and the keys are deleted when the next day
  starts. No address or user agent is ever written or logged. A new store file is readable by
  its owner only; keep its folder and its backups the same.
- Vigia opens a connection of its own only to send a notification, and only once `VIGIA_PUSH_CONTACT` is
  set and a device has turned one on. It goes to the push service of that device's browser, one of a
  short list of names in [Running Vigia](docs/running.md), encrypted so that the service cannot read it. With
  `VIGIA_PUSH_PROXY` set it goes through that proxy and never around it. The setting may hold the
  proxy's password: keep it as you keep any other secret.
- With notifications in use the store also holds the key messages are signed with and the push address
  and keys of each device. They are in no log, page or backup. An answer names none of them. The
  notifications of about the last day are kept too, with the sites, page and figures they name. They
  are in no log or backup either. A notification shows its text on the device's lock screen, as the device is set.
- Over https a browser keeps copies of the last screens it showed, figures included. They are not shown
  after 7 days, and are deleted the next time the dashboard is opened after that. If a sign-in in front of the
  dashboard ends, they are deleted at the next answer, not before. Before you lend or give away a device, clear
  the browser's data for the dashboard's address.
- Every page the dashboard writes carries a content security policy, and fonts, icons and script
  are served by the dashboard itself. There are no runtime dependencies: `dependencies` in
  `package.json` stays empty.

[Running Vigia](docs/running.md) has the settings and the proxy setup.
