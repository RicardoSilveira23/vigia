import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeClock } from "../collection/fakes";
import type { DatasetLimits, Limits } from "../collection/limits";
import { usable } from "../collection/limits-access";
import {
  type HourlyRow,
  hourIso,
  openStore,
  type RunLogEntry,
  type Store,
} from "../collection/store";
import { HOUR_MS } from "../collection/window";
import { renderBlocked } from "./bots";
import { renderErrors } from "./errors";
import { createHandler, type HandlerDeps } from "./handler";
import { resolveRange } from "./range";
import { openReadStore, type ReportingStore } from "./read-store";
import { parseQuery } from "./rules";
import { renderSpeed } from "./speed";
import { earliestOf, estimateNote } from "./traffic";

export const SITES = ["example.com", "blog.example.com"] as const;
export const ALLOWED = ["localhost", "127.0.0.1", "::1", "vigia.example.com"] as const;
export const DATASET_NAMES = ["hourly_totals", "daily_paths", "zone_daily", "never_run"] as const;
export const HOSTILE = `<script>alert(1)</script>"'</title>${String.fromCodePoint(0, 7, 0x202e)}`;

export interface Fixture {
  readonly dir: string;
  readonly store: Store;
  readonly reading: ReportingStore;
  readonly clock: FakeClock;
  handler(overrides?: Partial<HandlerDeps>): (request: Request) => Response;
  /** Logs one run that ended at the fake clock's current time. */
  run(entry: Partial<RunLogEntry> & { dataset: string }): void;
  close(): void;
}

export function fixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "vigia-reporting-"));
  const store = openStore(dir);
  const reading = openReadStore(dir);
  const clock = new FakeClock();
  return {
    dir,
    store,
    reading,
    clock,
    handler: (overrides = {}) =>
      createHandler({
        sites: SITES,
        allowedHosts: ALLOWED,
        datasets: DATASET_NAMES,
        store: reading,
        clock,
        ...overrides,
      }),
    run(entry) {
      const at = clock.now().toISOString();
      store.logRun({ startedAt: at, endedAt: at, outcome: "ok", reason: null, ...entry });
    },
    close() {
      reading.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** One site's hours from `from` up to, not including, `to`, leaving out the hours in `skip`. */
export function hours(site: string, from: string, to: string, skip: readonly string[] = []) {
  const rows: HourlyRow[] = [];
  for (let t = Date.parse(from); t < Date.parse(to); t += HOUR_MS) {
    const hour = hourIso(new Date(t));
    if (skip.includes(hour)) continue;
    rows.push({ site, hour, requests: 1, pageViews: 1, visits: 1, bytes: 1, cachedRequests: 0 });
  }
  return rows;
}

export function request(
  path: string,
  options: { method?: string; host?: string | null } = {},
): Request {
  const headers = new Headers();
  const host = options.host === undefined ? "localhost" : options.host;
  if (host !== null) headers.set("host", host);
  return new Request(`http://localhost${path}`, { method: options.method ?? "GET", headers });
}

const EDGE = "httpRequestsAdaptiveGroups";
const OPEN: DatasetLimits = {
  enabled: true,
  availableFields: ["count"],
  notOlderThanSeconds: 86_400 * 30,
  longestPeriodSeconds: 86_400,
  maxFields: 10,
  maxPageSize: 100,
};

/**
 * The reason collection writes to the run log when the plan does not serve the edge dataset: the
 * very text `usable` returns, which `daily.ts` stores for a failed run.
 */
export function refusedReason(
  kind: "disabled" | "field-unavailable" | "unknown-dataset" | "no-history",
  now: Date,
): string {
  const limits: Limits =
    kind === "disabled"
      ? { [EDGE]: { ...OPEN, enabled: false } }
      : kind === "field-unavailable"
        ? { [EDGE]: { ...OPEN, availableFields: [] } }
        : kind === "no-history"
          ? { [EDGE]: { ...OPEN, notOlderThanSeconds: 0 } }
          : {};
  const reason = usable(limits, EDGE, ["count"], now);
  if (reason === undefined) throw new Error("the limits refused nothing");
  return reason;
}

/** The address with `tab` added to its query. */
export function tabbed(path: string, tab: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}tab=${tab}`;
}

/** The response of the first tab, and the bodies of the named tabs of a site page one after another. */
export async function getTabs(
  handler: (request: Request) => Response,
  path: string,
  tabs: readonly string[],
): Promise<{ response: Response; body: string }> {
  let first: Response | undefined;
  let body = "";
  for (const tab of tabs) {
    const response = handler(request(tabbed(path, tab)));
    first ??= response;
    body += await response.text();
  }
  if (first === undefined) throw new Error("no tab named");
  return { response: first, body };
}

/**
 * A page with each bucket row head written as its ISO form (the `datetime` of its `time` element,
 * an hour as `YYYY-MM-DD HH:MM`), so a test can key a row by its bucket. The reader's form of a
 * label is asserted by the R140 tests.
 */
export function isoRowHeads(body: string): string {
  // The figure cells of a bucket row lose their `data-label` too (R111; asserted on its own), so a test reads a row as cells only.
  return body
    .replace(/<tr><th scope="row"><time [\s\S]*?<\/tr>/g, (row) =>
      row.replace(/<td data-label="[^"]*">/g, "<td>"),
    )
    .replace(
      /<th scope="row"><time datetime="([^"]*)">[^<]*<\/time><\/th>/g,
      (_, iso: string) =>
        `<th scope="row">${iso.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z$/, "$1 $2")}</th>`,
    );
}

/**
 * The sections the Health tab drew before it became cards and ordered sections (R166, R167):
 * their render functions are still the code behind the requirements they test (R35 to R37, R39 to
 * R43, R52), so these tests read them from here, one after another, followed by the named tabs.
 */
export async function getTabsWithSections(
  fx: Fixture,
  path: string,
  tabs: readonly string[],
  deps: Partial<HandlerDeps> = {},
): Promise<{ response: Response; body: string }> {
  const url = new URL(path, "http://localhost");
  const query = parseQuery(url.searchParams, fx.clock.now());
  const site = decodeURIComponent(url.pathname.split("/")[2] ?? "");
  if (!query.ok) return getTabs(fx.handler(deps), path, tabs);
  const now = fx.clock.now();
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom"
      ? earliestOf(fx.reading, [site], false)
      : null,
  );
  const sections = [
    renderErrors(fx.reading, site, range, now),
    renderBlocked(fx.reading, site, range, now),
    renderSpeed(fx.reading, site, range, now),
  ];
  const legacy =
    String(estimateNote(sections.some((s) => s.estimate)) ?? "") +
    sections.map((s) => String(s.markup)).join("");
  // The sections stand where the Health tab stood among the named tabs.
  const bodies: string[] = [];
  for (const tab of tabs) {
    bodies.push(tab === "health" ? legacy : (await getTabs(fx.handler(deps), path, [tab])).body);
  }
  const body = bodies.join("");
  return { response: fx.handler(deps)(request(tabbed(path, "health"))), body };
}
