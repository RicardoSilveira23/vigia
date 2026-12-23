// What the two notifications say (P8) and the form a device takes them in. Plain functions, no I/O.
import type { HomeView } from "../reporting/queries";
import { homeHref, siteHref } from "../reporting/routes";
import { formatNumber } from "../reporting/ui/format";
import type { Alert } from "../store";
import { weekdayOf } from "./rules";

/** The part of an alert that is said and opened. */
export type Said = Pick<Alert, "title" | "body" | "path">;

/** The most characters of a text that came with a hit (R459c). */
const MAX_TEXT = 80;

/** Text from a hit: one line of at most 80 characters that cannot turn the text around it. */
export function clean(text: string): string {
  const chars = [...text.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, "")];
  return chars.length <= MAX_TEXT ? chars.join("") : `${chars.slice(0, MAX_TEXT - 1).join("")}…`;
}

const visitsOf = (n: number) => `${formatNumber(n)} ${n === 1 ? "visit" : "visits"}`;

function changeWords(percent: number, same: boolean): string {
  const than = "the 7 days before";
  if (percent === 0) return `${same ? "" : "about "}as many as ${than}`;
  return `${formatNumber(Math.abs(percent))}% ${percent > 0 ? "more" : "fewer"} than ${than}`;
}

/**
 * The weekly summary, from what Home shows for 7 days (R453). A line without a figure is left out.
 * `late` names the day, for one raised in the quiet hours and read the morning after (R455).
 */
export function weeklySummary(view: HomeView, late: boolean): Said {
  const { visits, visitsChange, comparedVisits, previousVisits } = view.total;
  const span = `the 7 days to ${weekdayOf(view.today)}`;
  const lines: string[] = [];
  if (visits === null || visits === 0) {
    lines.push(late ? `No visits in ${span}.` : "No visits this week.");
  } else {
    const change =
      visitsChange === null
        ? ""
        : `, ${changeWords(visitsChange, comparedVisits === previousVisits)}`;
    lines.push(`${visitsOf(visits)}${late ? ` in ${span}` : ""}${change}.`);
  }
  const [top] = view.mostRead;
  if (top !== undefined) {
    const read = visitsOf(top.series.visits ?? 0);
    lines.push(`Most read: ${clean(top.page)} on ${top.site.host}, ${read}.`);
  }
  const rose = view.sites.find((site) => site.mostNewVisits);
  if (rose !== undefined) {
    const more = (rose.series.comparedVisits ?? 0) - (rose.series.previousVisits ?? 0);
    const words = `${formatNumber(more)} more ${more === 1 ? "visit" : "visits"}`;
    lines.push(`Biggest rise: ${rose.site.host}, ${words}.`);
  }
  return { title: "Weekly summary", body: lines.join("\n"), path: homeHref({ length: "7d" }) };
}

/** A site's busy day (R454). The times are rounded down: 3.9 times is not yet 4. */
export function busyDay(host: string, day: string, visits: number, usual: number): Said {
  const than =
    usual === 0
      ? "when it usually has none"
      : `${formatNumber(Math.floor(visits / usual))} times its usual`;
  return {
    title: `Busy day on ${host}`,
    body: `${visitsOf(visits)} on ${weekdayOf(day)}, ${than}.`,
    path: siteHref(host),
  };
}

/**
 * The text a device decrypts, in the form an iPhone can show by itself. A tap opens the dashboard at
 * the origin the device was added from (R459e).
 */
export function messageText(alert: Said & Pick<Alert, "tag">, origin: string): string {
  const { title, body, path, tag } = alert;
  return JSON.stringify({
    web_push: 8030,
    notification: { title, body, lang: "en", navigate: `${origin}${path}`, tag },
  });
}
