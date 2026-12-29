// How figures, changes and times read on every screen. Plain functions, no I/O.

const NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const MINUS = "\u2212";

/** A whole figure in full, with thousands separators: 34,053 (I5: never shortened). */
export function formatNumber(value: number): string {
  return NUMBER.format(value);
}

/** A change in whole percent: "+8%", "\u22123%", "0%"; null (nothing to compare) is "". */
export function formatChange(percent: number | null): string {
  if (percent === null) return "";
  if (percent > 0) return `+${formatNumber(percent)}%`;
  if (percent < 0) return `${MINUS}${formatNumber(-percent)}%`;
  return "0%";
}

/** Kept by zone and shape: making one costs far more than using it, and a chart names every bar. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${timeZone} ${Object.entries(options).join(" ")}`;
  let found = formatters.get(key);
  if (found === undefined) {
    found = new Intl.DateTimeFormat("en-GB", { timeZone, ...options });
    formatters.set(key, found);
  }
  return found;
}

function parts(at: number, timeZone: string, options: Intl.DateTimeFormatOptions) {
  const out: Record<string, string> = {};
  for (const p of formatter(timeZone, options).formatToParts(at)) {
    out[p.type] = p.value;
  }
  return out;
}

/** The clock time in the instance's time zone: "14:02". */
export function formatTime(at: number, timeZone: string): string {
  const p = parts(at, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${p.hour}:${p.minute}`;
}

/** The months in three letters each: "Sep", where the locale writes "Sept". */
export const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** The calendar day in the instance's time zone: "8 Dec", with the year when it is not `now`'s. */
export function formatDay(at: number, timeZone: string, now: number): string {
  const p = parts(at, timeZone, { day: "numeric", month: "numeric", year: "numeric" });
  const day = `${Number(p.day)} ${MONTHS[Number(p.month) - 1]}`;
  const year = parts(now, timeZone, { year: "numeric" }).year;
  return p.year === year ? day : `${day} ${p.year}`;
}

/** A `YYYY-MM-DD` day with its month in full: "7 December", with the year when it is not today's. */
export function longDay(day: string, today: string): string {
  const year = day.slice(0, 4) === today.slice(0, 4) ? {} : ({ year: "numeric" } as const);
  return formatter("UTC", { day: "numeric", month: "long", ...year }).format(Date.parse(day));
}

/** Whether two instants fall on the same calendar day in the time zone. */
export function sameDay(a: number, b: number, timeZone: string): boolean {
  const o: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  const x = parts(a, timeZone, o);
  const y = parts(b, timeZone, o);
  return x.year === y.year && x.month === y.month && x.day === y.day;
}

/**
 * The heights of a chart's bars in percent of the tallest, one decimal (the chart scale shared by
 * every chart). A bar of null (a day not counted) stays null; all zeros give all zeros.
 */
export function chartScale(values: readonly (number | null)[]): (number | null)[] {
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  return values.map((v) => (v === null ? null : max === 0 ? 0 : Math.round((v / max) * 1000) / 10));
}

/** A whole figure in thousands or millions: "142K", "1.42M", "14.2M". For 100,000 and up. */
function shortened(value: number): string {
  // Each unit is left when the rounded figure reaches the next one: 999,500 is "1.00M".
  const thousands = Math.round(value / 1_000);
  if (thousands < 1_000) return `${thousands}K`;
  const hundredths = Math.round(value / 10_000);
  if (hundredths < 1_000) return `${(hundredths / 100).toFixed(2)}M`;
  return `${(Math.round(value / 100_000) / 10).toFixed(1)}M`;
}

/**
 * A figure in a row, the total line or the small top bar: in full under 100,000, shortened from
 * there (R517). Its spoken name is formatNumber.
 */
export function rowFigure(value: number): string {
  return value < 100_000 ? formatNumber(value) : shortened(value);
}

/** A headline figure: in full under 10,000,000, shortened from there (R517). */
export function headlineFigure(value: number): string {
  return value < 10_000_000 ? formatNumber(value) : shortened(value);
}
