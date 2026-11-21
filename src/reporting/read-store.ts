import { Database } from "bun:sqlite";
import { join } from "node:path";
import { dayIso, hourIso, STORE_FILE } from "../collection/store";
import { DAY_MS, floorDay, floorHour, HOUR_MS } from "../collection/window";

/** The last successful run of a dataset, and what that run recorded as unavailable (R13). */
export interface SuccessSummary {
  readonly endedAt: string;
  readonly unavailable: string | null;
}

export interface FailureSummary {
  readonly endedAt: string;
  readonly reason: string | null;
}

export interface RunSummary {
  readonly lastSuccess: SuccessSummary | null;
  readonly lastFailure: FailureSummary | null;
}

/** A run of missing hours (`2024-01-15T03:00:00Z`) or days (`2024-01-15`), both ends included. */
export interface GapRange {
  readonly scope: string;
  readonly from: string;
  readonly to: string;
  readonly count: number;
}

export interface GapReport {
  /** Missing hours or days, over all ranges. */
  readonly missing: number;
  /** The number of ranges, shown or not. */
  readonly ranges: number;
  /** The newest ranges first, at most `MAX_GAP_RANGES`. */
  readonly shown: readonly GapRange[];
  readonly unit: "hour" | "day";
  /** Configured scopes (a site, or a site and a watched path) with nothing stored. */
  readonly empty: readonly string[];
}

/** Everything the pages read from the store. Reads only. */
export interface ReportingStore {
  /** When the latest successful run of the dataset ended, or null when there is none. */
  lastSuccessfulRun(dataset: string): string | null;
  runSummary(dataset: string): RunSummary;
  /** Null when the dataset has no stored time series to check. */
  gaps(dataset: string, now: Date, configured?: readonly string[]): GapReport | null;
  close(): void;
}

export const MAX_GAP_RANGES = 20;

type GapSource =
  | { readonly kind: "hourly" }
  | { readonly kind: "days"; readonly breakdown: string }
  | { readonly kind: "watched" }
  | { readonly kind: "zone" };

/** Where each dataset keeps its time series: by dataset name, as the collection module names them. */
export const GAP_SOURCES: Readonly<Record<string, GapSource>> = {
  hourly_totals: { kind: "hourly" },
  daily_paths: { kind: "days", breakdown: "path" },
  daily_countries: { kind: "days", breakdown: "country" },
  daily_statuses: { kind: "days", breakdown: "status" },
  daily_cache: { kind: "days", breakdown: "cache" },
  daily_user_agents: { kind: "days", breakdown: "user_agent" },
  daily_paths_404: { kind: "days", breakdown: "path_404" },
  daily_paths_5xx: { kind: "days", breakdown: "path_5xx" },
  security_rules: { kind: "days", breakdown: "security_rule" },
  security_paths: { kind: "days", breakdown: "security_path" },
  browser_totals: { kind: "days", breakdown: "browser_totals" },
  browser_vitals: { kind: "days", breakdown: "browser_vitals" },
  browser_paths: { kind: "days", breakdown: "browser_path" },
  browser_referrers: { kind: "days", breakdown: "browser_referrer" },
  browser_countries: { kind: "days", breakdown: "browser_country" },
  watched_paths: { kind: "watched" },
  zone_daily: { kind: "zone" },
};

/**
 * Two fixed queries for every dataset: `?1` picks the source ('hourly', 'days', 'watched' or
 * 'zone') and `?2` the breakdown of 'days'. The first reads, per scope, the first and last stored
 * unit and how many there are; a scope with as many units as a gapless run would hold needs no more.
 */
const SCOPES_SQL = `
WITH src AS (
  SELECT site AS scope, hour AS unit FROM hourly_totals WHERE ?1 = 'hourly'
  UNION ALL
  SELECT site, day FROM daily_days WHERE ?1 = 'days' AND breakdown = ?2 AND complete = 1
  UNION ALL
  SELECT site || ' ' || pattern, day FROM watched_counts WHERE ?1 = 'watched' AND complete = 1
  UNION ALL
  SELECT 'zone', day FROM zone_daily WHERE ?1 = 'zone' AND complete = 1
)
SELECT scope, MIN(unit) AS first, MAX(unit) AS last, COUNT(*) AS units FROM src GROUP BY scope
`;

/** The same sources for one scope (`?4`): the newest gaps between stored units (`?3` seconds) and their total. */
const GAPS_SQL = `
WITH src AS (
  SELECT hour AS unit FROM hourly_totals WHERE ?1 = 'hourly' AND site = ?4
  UNION ALL
  SELECT day FROM daily_days WHERE ?1 = 'days' AND breakdown = ?2 AND complete = 1 AND site = ?4
  UNION ALL
  SELECT day FROM watched_counts WHERE ?1 = 'watched' AND complete = 1 AND site || ' ' || pattern = ?4
  UNION ALL
  SELECT day FROM zone_daily WHERE ?1 = 'zone' AND complete = 1 AND ?4 = 'zone'
),
u AS (SELECT CAST(strftime('%s', unit) AS INTEGER) AS t FROM src),
g AS (SELECT t AS a, LEAD(t) OVER (ORDER BY t) AS b FROM u),
d AS (SELECT a, b FROM g WHERE b - a > ?3)
SELECT 'gap' AS kind, a, b FROM (SELECT a, b FROM d ORDER BY a DESC LIMIT 20)
UNION ALL
SELECT 'total', COUNT(*), COALESCE(SUM((b - a) / ?3 - 1), 0) FROM d
`;

function sourceOf(source: GapSource): { kind: string; breakdown: string } {
  return { kind: source.kind, breakdown: source.kind === "days" ? source.breakdown : "" };
}

/**
 * Opens the store file the collection module writes, read-only: a write through it fails. The
 * file must exist; this module never creates it and never migrates it.
 */
export function openReadDatabase(dataDir: string): Database {
  const db = new Database(join(dataDir, STORE_FILE), { readonly: true });
  // A function call, not an assignment: it changes the connection, not the file.
  db.exec("PRAGMA busy_timeout(2000)");
  return db;
}

/** The queries the pages need, over `openReadDatabase`. */
export function openReadStore(dataDir: string): ReportingStore {
  const db = openReadDatabase(dataDir);

  return {
    lastSuccessfulRun(dataset) {
      const row = db
        .query(
          "SELECT ended_at FROM run_log WHERE dataset = ? AND outcome = 'ok' ORDER BY id DESC LIMIT 1",
        )
        .get(dataset) as { ended_at: string } | null;
      return row === null ? null : row.ended_at;
    },

    runSummary(dataset) {
      const latest = (outcome: string) =>
        db
          .query(
            "SELECT ended_at, reason FROM run_log WHERE dataset = ? AND outcome = ? ORDER BY id DESC LIMIT 1",
          )
          .get(dataset, outcome) as { ended_at: string; reason: string | null } | null;
      const ok = latest("ok");
      const failed = latest("failed");
      return {
        lastSuccess: ok === null ? null : { endedAt: ok.ended_at, unavailable: ok.reason },
        lastFailure: failed === null ? null : { endedAt: failed.ended_at, reason: failed.reason },
      };
    },

    gaps(dataset, now, configured = []) {
      const source = Object.hasOwn(GAP_SOURCES, dataset) ? GAP_SOURCES[dataset] : undefined;
      if (source === undefined) return null;
      const hourly = source.kind === "hourly";
      const stepSeconds = (hourly ? HOUR_MS : DAY_MS) / 1000;
      const seconds = (unit: string) => Math.floor(Date.parse(unit) / 1000);
      const format = (t: number) =>
        hourly ? hourIso(new Date(t * 1000)) : dayIso(new Date(t * 1000));
      // The newest unit that must be stored: collection runs hourly and fetches a day when the
      // next run finds it ended, so the last two hours and the last two days are not yet due.
      const lastDue =
        (hourly ? floorHour(now).getTime() - 2 * HOUR_MS : floorDay(now).getTime() - 2 * DAY_MS) /
        1000;

      const own = sourceOf(source);
      const scopes = db.query(SCOPES_SQL).all(own.kind, own.breakdown) as {
        scope: string;
        first: string;
        last: string;
        units: number;
      }[];
      const found: GapRange[] = [];
      let missing = 0;
      let ranges = 0;
      for (const scope of scopes) {
        const first = seconds(scope.first);
        const last = seconds(scope.last);
        if (scope.units < (last - first) / stepSeconds + 1) {
          const rows = db
            .query(GAPS_SQL)
            .all(own.kind, own.breakdown, stepSeconds, scope.scope) as {
            kind: "gap" | "total";
            a: number;
            b: number;
          }[];
          for (const r of rows) {
            if (r.kind === "total") {
              ranges += r.a;
              missing += r.b;
            } else {
              found.push({
                scope: scope.scope,
                from: format(r.a + stepSeconds),
                to: format(r.b - stepSeconds),
                count: (r.b - r.a) / stepSeconds - 1,
              });
            }
          }
        }
        if (last < lastDue) {
          const count = (lastDue - last) / stepSeconds;
          missing += count;
          ranges += 1;
          found.push({
            scope: scope.scope,
            from: format(last + stepSeconds),
            to: format(lastDue),
            count,
          });
        }
      }
      // The newest ranges are the ones that can still be acted on.
      found.sort((x, y) => (x.from < y.from ? 1 : x.from > y.from ? -1 : 0));
      const stored = new Set(scopes.map((r) => r.scope));
      return {
        missing,
        ranges,
        shown: found.slice(0, MAX_GAP_RANGES),
        unit: hourly ? "hour" : "day",
        empty: configured.filter((scope) => !stored.has(scope)),
      };
    },

    close() {
      db.close();
    },
  };
}
