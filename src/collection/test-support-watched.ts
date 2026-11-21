import { DAY_MS } from "./window";

// The part of the fake Cloudflare that answers the watched path queries (R9).

export interface WatchedOptions {
  sampleInterval?: number;
  /** Adds statuses outside 200 to 599 (101 and 600) to the feed. */
  oddStatuses?: boolean;
  /** The answer for the day with this date (YYYY-MM-DD) holds a negative count. */
  malformedDay?: string;
  /** Answers with as many groups as the query's limit. */
  overLimit?: boolean;
  /** No requests at all on this date (YYYY-MM-DD). */
  silentDay?: string;
}

/** The paths the fake holds requests for, on every host. */
export const WATCHED_PATHS = [
  "/feed.xml",
  "/downloads/a.zip",
  "/downloads/b.zip",
  "/a_b/x",
  "/aXb/y",
  "/50%/z",
] as const;

/** The second host holds other figures than the first, so a missing host filter shows. */
const SECOND_HOST = "blog.example.com";

/** The groups of one path, host and date, as [status, count]. */
export function watchedStatuses(
  host: string,
  path: string,
  date: string,
  options: WatchedOptions = {},
): [number, number][] {
  const index = WATCHED_PATHS.indexOf(path as (typeof WATCHED_PATHS)[number]);
  if (index < 0 || date === options.silentDay) return [];
  const day = Math.floor(Date.parse(date) / DAY_MS);
  const base = (host === SECOND_HOST ? 100 : 0) + day;
  if (index === 0) {
    const out: [number, number][] = [
      [200, 20 + (base % 5)],
      [304, 4],
      [404, base % 2],
      [503, base % 3 === 0 ? 1 : 0],
      [301, 2],
    ];
    if (options.oddStatuses) out.push([101, 7], [600, 9]);
    return out.filter(([, n]) => n > 0);
  }
  return [
    [200, 5 + index + (base % 3)],
    [206, 2],
    [301, 1],
  ];
}

const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/g;

function literal(char: string): string {
  return char.replace(REGEXP_SPECIAL, "\\$&");
}

/** Whether a LIKE value (backslash escapes, % and _) matches a value. */
export function likeMatches(value: string, like: string): boolean {
  let source = "";
  for (let i = 0; i < like.length; i++) {
    const c = like.charAt(i);
    if (c === "\\" && i + 1 < like.length) {
      i++;
      source += literal(like.charAt(i));
    } else if (c === "%") {
      source += ".*";
    } else if (c === "_") {
      source += ".";
    } else {
      source += literal(c);
    }
  }
  return new RegExp(`^${source}$`, "s").test(value);
}

export function watchedAnswer(
  query: string,
  variables: { start?: string; end?: string; host?: string; path?: string },
  options: WatchedOptions,
): unknown[] {
  const host = variables.host ?? "";
  const path = variables.path ?? "";
  const like = query.includes("clientRequestPath_like");
  const limit = Number(/limit: (\d+)/.exec(query)?.[1] ?? "0");
  const avg = { sampleInterval: options.sampleInterval ?? 1 };
  const groups: { count: number; avg: unknown; dimensions: Record<string, unknown> }[] = [];
  const from = Math.floor(Date.parse(variables.start ?? "") / DAY_MS) * DAY_MS;
  for (let d = from; d < Date.parse(variables.end ?? ""); d += DAY_MS) {
    const date = new Date(d).toISOString().slice(0, 10);
    const sums = new Map<number, number>();
    for (const held of WATCHED_PATHS) {
      if (like ? !likeMatches(held, path) : held !== path) continue;
      for (const [status, count] of watchedStatuses(host, held, date, options)) {
        sums.set(status, (sums.get(status) ?? 0) + count);
      }
    }
    for (const [status, count] of sums) {
      groups.push({
        count: date === options.malformedDay ? -1 : count,
        avg,
        dimensions: { date, edgeResponseStatus: status },
      });
    }
  }
  const fallback = { count: 1, avg, dimensions: { date: "2024-01-15", edgeResponseStatus: 200 } };
  while (options.overLimit && groups.length < limit) groups.push(groups[0] ?? fallback);
  return options.overLimit ? groups : groups.slice(0, limit);
}
