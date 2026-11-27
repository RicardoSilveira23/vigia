# Data sources

What Cloudflare's GraphQL Analytics API (`https://api.cloudflare.com/client/v4/graphql`) offers a
zone and an account on the Free plan, checked against the live API in November 2026. Each query
named below is in `tests/fixtures/cloudflare/<name>.graphql`, and the matching `<name>.json` is a
response with the real shape and made-up values. Requirement numbers refer to the collection spec.

## Limits

From each dataset's `settings` node. R13 reads these again at run time; the values here are the
ones seen.

| Dataset                              | Scope   | Enabled | Oldest data     | Longest period per query | Fields per query |
| ------------------------------------ | ------- | ------- | --------------- | ------------------------ | ---------------- |
| `httpRequestsAdaptiveGroups`         | zone    | yes     | 31 days         | 30 days                  | 40               |
| `firewallEventsAdaptive`             | zone    | yes     | 31 days         | 30 days                  | 40               |
| `firewallEventsAdaptiveByTimeGroups` | zone    | yes     | 31 days         | 30 days                  | 30               |
| `firewallEventsAdaptiveGroups`       | zone    | **no**  | -               | -                        | -                |
| `httpRequests1hGroups`               | zone    | yes     | 3 days 1 hour   | 3 days                   | 30               |
| `httpRequests1dGroups`               | zone    | yes     | 365 days 1 hour | 365 days 1 hour          | 30               |
| `rumPageloadEventsAdaptiveGroups`    | account | yes     | 184 days        | 93 days                  | 30               |
| `rumWebVitalsEventsAdaptiveGroups`   | account | yes     | 184 days        | 93 days                  | 30               |
| `rumPerformanceEventsAdaptiveGroups` | account | yes     | 184 days        | 93 days                  | 30               |

Every dataset returns at most 10,000 rows per query. A query over a longer period than allowed
fails with an error naming the limit (`error-time-range`).

## Behaviour that matters for collection

- Errors come back as HTTP 200 with `data: null` and an `errors` list, not as an HTTP error
  status. A dataset the plan does not include answers with `extensions.code: "authz"`
  (`error-no-access`); a field the schema does not have answers with an unknown-field message
  (`error-unknown-field`).
- Adaptive datasets are sampled even on small sites: `avg { sampleInterval }` above 1 showed up
  on days with a few hundred requests. `count` is already the estimated total: summing
  `sampleInterval` over raw security events gave the grouped `count` exactly.
- `requestSource: "eyeball"` separates visitors' requests from subrequests made by a site's own
  Worker code (`edgeWorkerFetch`) (`http-request-sources`).
- Requests answered from Workers static assets appear in the HTTP dataset: per host and status,
  the static-assets dataset (`workersAssetsRequestsAdaptiveGroups`) and the HTTP dataset gave
  close counts, the gap no larger than the HTTP dataset's sampling.
- Requests blocked by security rules also appear in the HTTP dataset, with status 403 and a
  `securityAction` other than `"unknown"`.
- Rows for the current day and hour are available; no delay was seen.

## Per requirement

**R3 hourly totals.** `httpRequestsAdaptiveGroups`, filter `requestSource: "eyeball"`,
dimensions `datetimeHour` and `clientRequestHTTPHost`; `count` (requests), `sum { visits
edgeResponseBytes }`, `avg { sampleInterval }` (`http-hourly`). Page views: the same with
`edgeResponseContentTypeName: "html"`, `edgeResponseStatus_geq: 200`, `edgeResponseStatus_lt:
300` (`http-hourly-pageviews`); the content-type field exists, so the spec's definition holds.
Cached requests: dimension `cacheStatus` (`http-cache-status`); values seen were `hit`, `miss`
and `none`, and `hit` counts as cached. Per-site hourly data goes back 31 days; the zone-wide
`httpRequests1hGroups` only 3 days.

**R4 daily breakdowns.** Same dataset and filter, one query per dimension, ordered by
`count_DESC`:

| Breakdown              | Field                                                     | Query                  |
| ---------------------- | --------------------------------------------------------- | ---------------------- |
| Path (page views only) | `clientRequestPath` with the page-view filter             | `http-paths-pageviews` |
| Referrer host          | **not available**: the HTTP dataset has no referrer field | -                      |
| Country                | `clientCountryName` (ISO 3166 alpha-2 code)               | `http-countries`       |
| Response status        | `edgeResponseStatus`                                      | `http-statuses`        |
| Cache status           | `cacheStatus`                                             | `http-cache-status`    |
| User agent             | `userAgent` (full string)                                 | `http-user-agents`     |

**R131 device classes and browser families.** Same dataset, host filter and page-view filter as
the path breakdown, under the same cap and "other" row: `clientDeviceType` stored as
`device_type` (`http-device-types`) and `userAgentBrowser` stored as `browser_family`
(`http-browser-families`). Both fields are in the zone's field list; the two queries were not
probed, and their fixtures are made up, not recordings. Values are stored as Cloudflare reports
them. If Cloudflare rejects either field, that dataset fails visibly in the run log and nothing
else is affected (R132).

Also available, not required: `userAgentOS`, `verifiedBotCategory`, `edgeResponseContentTypeName`
(`http-content-types`). Referrer hosts come only from browser analytics (R8). `clientIP` and
`clientRequestQuery` exist and are never requested (R18).

**R5 cap.** No API support needed: `limit: 200` with `orderBy: [count_DESC]`, and "other" is the
day's total from R3 minus the sum of the 200 rows.

**R6 error paths.** `edgeResponseStatus: 404` (`http-paths-404`) and `edgeResponseStatus_geq:
500, edgeResponseStatus_lt: 600` (`http-paths-5xx`), dimensions `clientRequestHTTPHost`,
`clientRequestPath`.

**R7 security events.** The grouped dataset `firewallEventsAdaptiveGroups` is not on the plan.
Two datasets cover the requirement:

- Counts by rule and action: `firewallEventsAdaptiveByTimeGroups`, dimensions `date` and
  `description` (the rule's description), filtered by `clientRequestHTTPHost` and `action`, so one
  query per action (`security-events-by-rule`). `action`, `ruleId` and `clientRequestPath` are
  listed in its settings but the schema rejects them as dimensions; they work only as filters.
- Most blocked paths: `httpRequestsAdaptiveGroups` with `securityAction_neq: "unknown"`,
  dimensions `securityAction`, `securitySource`, `clientRequestPath` (`http-security-paths`).

Raw sampled events (`firewallEventsAdaptive`, with `ruleId`, `action`, `clientRequestPath` and
`sampleInterval` per row, 10,000 rows per page) are a fallback (`security-events-raw`).

**R8 browser analytics.** Account scope, filter `siteTag` (the site's browser-analytics tag) and
`date`. Data goes back 184 days, which is longer than the edge data.

- Page views and visits: `rumPageloadEventsAdaptiveGroups`, `count` and `sum { visits }`,
  dimensions `requestHost`, `requestPath`, `refererHost`, `countryName`, `date`
  (`rum-pageloads`, `rum-paths`, `rum-referrers`, `rum-countries`). A `bot` dimension exists.
- LCP, INP and CLS: `rumWebVitalsEventsAdaptiveGroups`, `quantiles { largestContentfulPaintP75
  interactionToNextPaintP75 cumulativeLayoutShiftP75 }` (`rum-web-vitals`).
- Page load time: `rumPerformanceEventsAdaptiveGroups`, `quantiles { pageLoadTimeP75 }`
  (`rum-page-load-time`).
- Every query also filters by `requestHost`, because sites may share one tag. The host filter on
  the two vitals datasets is unverified (they were not probed); if Cloudflare rejects it there,
  the dataset fails visibly.
- Times appear to be in microseconds (judged from their size; the schema does not say). CLS has
  no unit.

**R9 watched paths.** `httpRequestsAdaptiveGroups` filtered by `clientRequestHTTPHost`,
`requestSource: "eyeball"` and the path, with dimensions `date` and `edgeResponseStatus`; the same
fields as R6 (`http-watched-paths` is a made-up fixture, not a recording). An exact path uses
`clientRequestPath: $path`; a path ending in `*` uses `clientRequestPath_like: $path` with the
prefix escaped for LIKE (`\`, `%`, `_`) and `%` appended. The path is always a query variable. One
query covers one path and up to 30 days (the zone's period limit, never more than 31). Only
statuses 200 to 599 are counted.

Not probed: the `date` dimension on this dataset, and the `clientRequestPath_like` operator. Both
are assumed from the field list and the filter documentation. If Cloudflare rejects either, the
`watched_paths` dataset fails visibly in the run log and nothing else is affected.

**R10 zone daily totals.** `httpRequests1dGroups`, zone-wide only (no hostname dimension),
dimension `date`; `sum { requests pageViews bytes cachedRequests cachedBytes threats }` and `uniq
{ uniques }` (`zone-daily`). It also has per-day maps by status, content type, country and
browser. The period is capped at 365 days and 1 hour, so a full-year request must start no more
than 365 days back. A zone returns rows only from the day it was added.

## Not answered

- Rate limits were not measured. Cloudflare documents 300 queries per 5 minutes per token.
- The spelling of the challenge actions (`challenge`, `jschallenge`, `managed_challenge` are used
  in the collector, unverified) in the filters of R7.
- `cacheStatus` and `securityAction` values other than those seen (no challenges and no stale
  cache hits occurred during the probe).
- No 5xx responses occurred, so the row shape of `http-paths-5xx` is taken from the 404 query.
- The time unit of the browser-analytics quantiles is inferred, not documented. The collector stores
  them as returned, in columns named `_us_unconfirmed`; CLS has no unit.
