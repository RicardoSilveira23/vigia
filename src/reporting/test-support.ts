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
import { createHandler, type HandlerDeps } from "./handler";
import { openReadStore, type ReportingStore } from "./read-store";
import { INCOMPLETE_MARK } from "./series";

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
        log: () => {},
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
  options: { method?: string; host?: string | null; cookie?: string } = {},
): Request {
  const headers = new Headers();
  const host = options.host === undefined ? "localhost" : options.host;
  if (host !== null) headers.set("host", host);
  if (options.cookie !== undefined) headers.set("cookie", options.cookie);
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
    .replace(/<tr[^>]*><th scope="row"><time [\s\S]*?<\/tr>/g, (row) =>
      row.replace(/<td data-label="[^"]*">/g, "<td>"),
    )
    .replace(
      /<th scope="row"><time datetime="([^"]*)">[^<]*<\/time><\/th>/g,
      (_, iso: string) =>
        `<th scope="row">${iso.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z$/, "$1 $2")}</th>`,
    );
}

/** A page's markup with each incomplete mark written as the words a text reader hears: " (incomplete)". */
export function readMarks(markup: string): string {
  return markup.replaceAll(INCOMPLETE_MARK.toString(), " (incomplete)");
}

export interface PageListRow {
  readonly rank: string;
  readonly path: string;
  readonly views: string;
  readonly share: string;
  readonly change: string;
  /** The row's link, unescaped; null for a row that is not a link. */
  readonly href: string | null;
}

/** R165: the rows of the Pages list in a served page, as the text each cell says. */
export function pageListRows(markup: string): PageListRow[] {
  const pages = readMarks(/<section id="pages">[\s\S]*?<\/section>/.exec(markup)?.[0] ?? "");
  return [...pages.matchAll(/<li><(a|div) class="page-row"([^>]*)>([\s\S]*?)<\/\1><\/li>/g)].map(
    (m) => {
      const text = (cls: string) =>
        (new RegExp(`<span class="${cls}[^"]*">([\\s\\S]*?)</span>\\n`).exec(m[3] ?? "")?.[1] ?? "")
          .replace(/<span class="visually-hidden">[^<]*<\/span>/g, "")
          .replace(/<svg[\s\S]*?<\/svg>/g, "")
          .replace(/<[^>]*>/g, "")
          .trim();
      return {
        rank: text("c-rank"),
        path: text("c-path"),
        views: text("c-views"),
        share: text("c-share"),
        change: text("c-change"),
        href:
          /href="([^"]*)"/
            .exec(m[2] ?? "")?.[1]
            ?.replaceAll("&amp;", "&")
            .replaceAll("&#39;", "'") ?? null,
      };
    },
  );
}
