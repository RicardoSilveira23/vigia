# Running Vigia

Vigia is one process with two listeners on one SQLite file:

- **ingest** (port 8080): serves `/count.js`, `POST /count` and `/count.gif`, and nothing else.
  It is the only port meant for the internet.
- **dashboard** (port 8081): the dashboard and `/health`. It is private: reach it over a private
  network, never through the proxy or tunnel that serves the ingest port.

## The image

Each release publishes `ghcr.io/ricardosilveira23/vigia` for `linux/amd64` and `linux/arm64`,
tagged with its full version (`2.0.0`). The `2.0`, `2` and `latest` tags move to a release only
when it is the highest of its minor line, its major line or all releases. Both platforms are
smoke-tested before anything is pushed (arm64 under emulation).

```sh
docker pull ghcr.io/ricardosilveira23/vigia:2.4.0
```

Each image carries an SBOM and a build provenance attestation. This checks that an image was
built by this repository's release workflow from the tag of its version:

```sh
gh attestation verify oci://ghcr.io/ricardosilveira23/vigia:<version> --repo RicardoSilveira23/vigia \
  --signer-workflow RicardoSilveira23/vigia/.github/workflows/release.yml \
  --source-ref refs/tags/v<version>
```

To build from source instead: `docker build -t vigia:<version> .`

The image runs as a user other than root and writes only to `/data`, where the store lives
(`/data/vigia.db`). It opens no connection of its own except to send
notifications (below). `compose.example.yaml` is a starting point: copy it to `compose.yaml`
(ignored by git), adjust it, then `docker compose up -d`.

Inside the container the dashboard listens on all interfaces so its port can be published.
Publish it on the host's loopback only (`127.0.0.1:8081:8081`), as the example does.

Without a container: `bun install --frozen-lockfile`, set the variables below, `bun run start`.
`VIGIA_INGEST_ORIGIN` has no default and must be set either way.
The dashboard then binds to loopback unless `VIGIA_DASHBOARD_ADDRESS` says otherwise.

## Settings

All settings are environment variables. Error messages name a variable, never its value.

| Variable                  | Default                                           | Meaning                                                                                                                       |
| ------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `VIGIA_STORE`             | `/data/vigia.db` in the image; required otherwise | Path of the store file                                                                                                        |
| `VIGIA_TIME_ZONE`         | `UTC`                                             | IANA zone the day is cut in, for example `Europe/Lisbon`                                                                      |
| `VIGIA_INGEST_ORIGIN`     | required                                          | Public https origin the snippet loads `/count.js` from, for example `https://count.example.com` (plain http only on loopback) |
| `VIGIA_INGEST_PORT`       | `8080`                                            | Port of the ingest listener                                                                                                   |
| `VIGIA_INGEST_HOST`       | all interfaces                                    | IP address the ingest listener binds to                                                                                       |
| `VIGIA_ADDRESS_HEADER`    | unset: the socket address                         | Header holding the client address; required behind a proxy or tunnel                                                          |
| `VIGIA_COUNTRY_HEADER`    | unset: every country is Unknown                   | Header holding a two-letter country code                                                                                      |
| `VIGIA_DASHBOARD_PORT`    | `8081`                                            | Port of the dashboard listener                                                                                                |
| `VIGIA_DASHBOARD_ADDRESS` | `127.0.0.1`; `0.0.0.0` in the image               | Address the dashboard binds to                                                                                                |
| `VIGIA_DASHBOARD_HOSTS`   | none                                              | Comma-separated names a private proxy reaches the dashboard under, for example `vigia.example.com`                            |
| `VIGIA_PUSH_CONTACT`      | unset: no notifications                           | `mailto:` or `https:` address where a push service can reach you, for example `https://example.com/contact`                   |
| `VIGIA_PUSH_PROXY`        | unset: straight to the push service               | HTTP proxy every notification goes through, for example `http://proxy.example.com:3128`                                       |

## Behind a proxy or tunnel

Point the proxy or tunnel at the ingest port only, for example `https://count.example.com` to
`127.0.0.1:8080`. Sites load `https://count.example.com/count.js`.

Set `VIGIA_ADDRESS_HEADER` whenever a proxy or tunnel is in front: without it every visitor
shares the proxy's address, and is counted as one. Set it to the header your proxy puts the
client address in, for example `X-Forwarded-For`. It must be a
header the proxy **overwrites or appends to**: Vigia reads the last entry, so with a header the
proxy passes through untouched, a visitor could choose the address they are counted under. When
the header is set, the ingest port must be reachable only through that proxy. A header whose
last entry is not an IP address falls back to the socket address.

`VIGIA_COUNTRY_HEADER` works the same way for a country header your proxy or CDN sets.

## Notifications through a proxy

A notification goes to the push service of the browser it is for, encrypted so that only that
device can read it. The push service sees the address in `VIGIA_PUSH_CONTACT`; without that
setting nothing is sent. Vigia connects to port 443 of these names and no other:

- `fcm.googleapis.com` (Chrome)
- `updates.push.services.mozilla.com` (Firefox)
- names below `push.apple.com` (Safari)
- names below `notify.windows.com` (Edge)

Where Vigia has no way out of its own, set `VIGIA_PUSH_PROXY` to an HTTP proxy that takes
`CONNECT` and allows those names. It is `http://` or `https://`, an IP address or a name of
letters, digits, hyphens and dots (no underscore), and an optional port (80 or 443 when left
out), with nothing after it. Credentials go before the name (`http://user:password@proxy:3128`),
with any special character percent-encoded.

With the setting, no notification goes around the proxy, also when it is down: the message is
tried again. `NO_PROXY`, `HTTPS_PROXY` and the like are not read, with or without it.

A proxy may allow only some push services. A browser that uses another one can still turn a switch on:
the line under the switches says that the push service did not answer once a notification has failed,
and the log has `V503`.

### Turning notifications on

With `VIGIA_PUSH_CONTACT` set, open the dashboard on the device over https (or on the server itself at
`localhost`) and turn a switch on under Notifications in Settings. On an iPhone or iPad, add Vigia to the
Home Screen first and open it from there. The line under the switches says why when a device cannot have
them. Each device has switches of its own, at most 10 devices are kept, and turning both off removes the
device.

### What is sent

- **Weekly summary**: on Sunday at 19:00, the visits and change that Overview shows for 7 days, the most read
  page and the site that rose most.
- **Busy day**: when a site's visits today reach 3 times the median of the last 4 same weekdays, and at least 30.
  It comes once for a site and day, and needs those 4 weekdays counted whole.

Vigia looks every 5 minutes, on the clock of `VIGIA_TIME_ZONE`. Nothing is sent from 22:00 to 08:00 or more
than 24 hours late. When a push service does not answer, the message is tried again 5 minutes later.

The log says `notifications can be sent` at the start when a contact is set, `notification raised` with its
kind, and `notification taken by its push service`. A failure has a code from `V500` on, or `V101` or
`V102` when the store is the cause. No line names a device, a site or a text.

## Screens kept on the device

Over https (or on the server itself at `localhost`), a browser keeps the last 30 screens it showed, with
their style sheet, script and fonts, so that the dashboard opens at once and also without a
connection. Each is brought up to date as soon as it opens. Without a connection it shows the figures it
had and does not say so; a tap on something that was not kept says "No connection". After 7 days a kept
screen is no longer shown.

These delete all of them: a form sent from the dashboard, clearing the browser's data for its address,
and the first answer after an upgrade, after going back to an older version or after a sign-in in front
of Vigia has ended. Until that answer comes the kept screen shows, so a device that stays offline can
show it for up to 7 days.

A proxy in front must pass on the answer header `x-vigia-page` and the `ETag` of the files, and let the
page's script ask for pages too, not only the browser: otherwise nothing is kept, and links may load as
whole pages.

## Health

`GET /health` on the dashboard port answers JSON:

```json
{
  "status": "ok",
  "store": { "reachable": true },
  "lastHitAt": "2026-01-01T12:00:00.000Z",
  "dropsToday": { "bot": 3 }
}
```

It answers 200 while the store is reachable and 503 when it is not. `lastHitAt` is the last
accepted hit, or `null`; `dropsToday` counts today's dropped hits by reason. Point a monitor at
it, and alert when it is not 200 or `lastHitAt` grows old. The image's health check polls it.
The ingest port answers 404 to `/health`.

Nothing tells you when a single site goes quiet, as when its pages lose the code: Settings lists each site
with its last visit.

Logs are one line per event on standard error, each failure with a code: `bun run explain <code>`
(or paste a log line) gives the cause and the fix.

## Backup

```sh
mkdir -p ~/vigia-backups
docker compose exec vigia bun run backup /data/backup-2026-01-01.db
docker compose cp vigia:/data/backup-2026-01-01.db ~/vigia-backups/
chmod 600 ~/vigia-backups/backup-2026-01-01.db
docker compose exec vigia rm /data/backup-2026-01-01.db
```

`bun run backup <file>` writes a consistent copy of the store named by `VIGIA_STORE` while
Vigia runs: hits are written once a second, and each write is either all in the copy or not in
it. The file must not exist yet, and is written readable by its owner only. Copy it to a folder
outside the repository checkout, then delete it from the live volume. Keep copies off the host.
Take one before every upgrade.

The copy takes as much room as the store: free disk on the volume, or free memory when the file is
written to a folder kept in memory, as `/tmp` is in the example (`docker compose cp` cannot read one there).

A backup holds no day salt and no visitor key (I1), so after a restore in the middle of a day a
visitor who returns that day is counted as a new visit once more. It holds no push signing key, no
device and no notification either: after a restore, turn notifications on again on each device. This
holds for a backup made by the version that wrote the store: an older one does not know what to leave out.

## Restore

Stop Vigia, move the old store and its `-wal` and `-shm` files into a dated folder (left
beside a restored store, they would be applied to it), put the copy in place, then start Vigia.

```sh
docker compose stop vigia &&
docker compose cp ~/vigia-backups/backup-2026-01-01.db vigia:/data/restore.db &&
docker compose run --rm --no-deps --user 0 \
  --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER vigia sh -c '
  set -e
  cd /data
  [ -s restore.db ]
  old="replaced-$(date +%Y%m%d-%H%M%S)"
  mkdir "$old"
  chown 10001:10001 "$old"
  for f in vigia.db vigia.db-wal vigia.db-shm; do
    if [ -e "$f" ]; then mv "$f" "$old/"; fi
  done
  install -o 10001 -g 10001 -m 600 restore.db vigia.db
  rm restore.db' &&
docker compose up -d vigia
```

The step runs as root because a file copied in with `docker compose cp` may belong to root and
be readable by root only; `install` hands the restored store to Vigia's user (10001). The
example drops every capability, so this one step adds back the three it needs to move and hand
over files in `/data`. It stops
at the first failure, and before moving anything when `restore.db` is missing or empty. Check
`/health` and the dashboard after the start. Vigia also starts directly from a copy when
`VIGIA_STORE` names it.

Then delete the dated folder, the same day: the old store in it still holds that day's salt and
visitor keys (I1), and the signing key and devices of notifications, and Vigia clears only the store it
has open. To keep the old counts, back that store up first, with the version that wrote it; the copy
holds no keys and can leave the volume as in Backup.

```sh
docker compose exec vigia ls /data
# only to keep the old counts:
docker compose exec -e VIGIA_STORE=/data/replaced-20260101-120000/vigia.db vigia \
  bun run backup /data/replaced-2026-01-01.db
docker compose exec vigia rm -r /data/replaced-20260101-120000
```

## Upgrade

Read the release notes, take a backup (above), then pull the new tag and start it on the same
store:

```sh
mkdir -p ~/vigia-backups &&
[ ! -e ~/vigia-backups/before-2.4.0.db ] &&
docker compose exec vigia bun run backup /data/before-2.4.0.db &&
docker compose cp vigia:/data/before-2.4.0.db ~/vigia-backups/ &&
chmod 600 ~/vigia-backups/before-2.4.0.db &&
docker compose exec vigia rm /data/before-2.4.0.db &&
docker compose pull vigia &&
docker compose up -d vigia
```

Name the backup after the version you upgrade to. The commands stop at the first that fails, and when a
backup of that name is already there: it may be the only one the older version can open. If only the
pull failed, run the last two commands again.

With `image: ghcr.io/ricardosilveira23/vigia:2` the pull takes the latest 2.x release. To choose
when to upgrade, pin the full version (`:2.4.0`) and change it for each release. A new major
version may change what is kept: its notes say what to do.

## Rollback

Set the image back to the previous version and start it on the same store with
`docker compose up -d vigia`. A release whose notes say it changes the store cannot be rolled back
that way: the older version refuses the newer store and stops with `V103`. 2.3.0 is such a release,
2.4.0 is not.

### From 2.4 back to 2.3.0

2.3.0 opens the store as 2.4 left it, with its visits, notes and notifications, and nothing has to be
restored. The addresses that came with 2.4, as `/sources` and `/settings`, answer Not found there.

### From 2.3 or 2.4 back to 2.2.1

2.2.1 needs the backup taken before the upgrade from it: `before-2.3.0.db`, or `before-2.4.0.db` when 2.3 was
skipped. What was counted or noted since then is not in it.

1. To keep the later counts, take a backup now, as in Backup, while the newer version still runs. The
   backup command of 2.2.1 must not be used on its store: it would copy the signing key and the
   devices too.
2. In `compose.yaml` set `image: ghcr.io/ricardosilveira23/vigia:2.2.1`, then `docker compose pull vigia`.
3. Follow Restore with that backup as the copy. Its last command must be
   `docker compose up -d vigia`: `docker compose start` would start the newer version again, which
   upgrades the restored store.
4. Check `/health` and the dashboard, then delete the dated folder the same day, without a backup of it.

The `VIGIA_PUSH_` settings can stay: 2.2.1 does not read them. On the devices there is nothing to do:
kept screens are deleted at the first answer, and no notification comes. After upgrading again, turn
notifications on again on each device.
