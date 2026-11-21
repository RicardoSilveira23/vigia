import { DAY_MS } from "./window";

// The part of the fake Cloudflare that answers the whole-zone daily query (R10).

export interface ZoneOptions {
  /** Days of history the zone settings report and the fake holds, today included (default 365). */
  history?: number;
  /** The zone was added on this date (YYYY-MM-DD): there are no rows before it. */
  addedOn?: string;
  /** No row at all for this date (YYYY-MM-DD): a day without traffic. */
  silentDay?: string;
  /** The row of this date (YYYY-MM-DD) holds a negative count. */
  malformedDay?: string;
  /** The row of this date (YYYY-MM-DD) holds a text instead of a number. */
  wrongTypeDay?: string;
  /** Answers with as many rows as the query's limit. */
  overLimit?: boolean;
  /** Answers this date (YYYY-MM-DD) twice. */
  duplicateDay?: string;
  /** Answers one row dated after today. */
  futureRow?: boolean;
  /** Added to every day's requests, so a later run sees changed data. */
  offset?: number;
}

/** The fake's today: the date of the fake clock. */
export const ZONE_TODAY = "2024-01-15";

/** The days of history the fake holds when nothing says otherwise. */
export const ZONE_HISTORY_DAYS = 365;

/** What the fake holds for one date. */
export function zoneDayTotals(date: string, offset = 0) {
  const day = Math.floor(Date.parse(date) / DAY_MS);
  const requests = 100 + (day % 50) + offset;
  return {
    requests,
    pageViews: Math.floor(requests / 3),
    bytes: requests * 1000,
    cachedRequests: Math.floor(requests / 2),
    cachedBytes: Math.floor(requests / 2) * 700,
    threats: day % 3,
    uniques: Math.floor(requests / 4),
  };
}

export function zoneDailyAnswer(
  query: string,
  variables: { startDate?: string },
  options: ZoneOptions,
): unknown[] {
  const limit = Number(/limit: (\d+)/.exec(query)?.[1] ?? "0");
  const today = Date.parse(ZONE_TODAY);
  const held = options.history ?? ZONE_HISTORY_DAYS;
  const oldest = Math.max(
    today - (held - 1) * DAY_MS,
    options.addedOn === undefined ? 0 : Date.parse(options.addedOn),
    Date.parse(variables.startDate ?? ""),
  );
  const groups: { dimensions: { date: string }; sum: Record<string, unknown>; uniq: unknown }[] =
    [];
  for (let d = oldest; d <= today; d += DAY_MS) {
    const date = new Date(d).toISOString().slice(0, 10);
    if (date === options.silentDay) continue;
    const { uniques, ...totals } = zoneDayTotals(date, options.offset);
    const sum: Record<string, unknown> = totals;
    if (date === options.malformedDay) sum.requests = -1;
    if (date === options.wrongTypeDay) sum.requests = "many";
    groups.push({ dimensions: { date }, sum, uniq: { uniques } });
  }
  const twice = groups.find((g) => g.dimensions.date === options.duplicateDay);
  if (twice !== undefined) groups.push(twice);
  if (options.futureRow) {
    const date = new Date(today + DAY_MS).toISOString().slice(0, 10);
    const { uniques, ...sum } = zoneDayTotals(date);
    groups.push({ dimensions: { date }, sum, uniq: { uniques } });
  }
  const fallback = groups[0] ?? {
    dimensions: { date: ZONE_TODAY },
    sum: zoneDayTotals(ZONE_TODAY),
    uniq: { uniques: 1 },
  };
  while (options.overLimit && groups.length < limit) groups.push(fallback);
  return options.overLimit ? groups : groups.slice(0, limit);
}
