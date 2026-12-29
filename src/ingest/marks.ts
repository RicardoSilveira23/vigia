// Marking a day of a site with what happened (R420 to R424, R542): the rules are plain functions;
// `markDay` and `unmarkDay` write through the store. Ingest owns every write, so the dashboard
// goes through here.
import { dayNumber, localDay, type Site, type Store } from "../store";

/** The most characters a mark holds, counted as a reader sees them: an emoji is one (R542). */
export const MAX_MARK_TEXT = 60;
/** The most days of one site that can be marked. */
export const MAX_MARKS = 500;

const CHARACTERS = new Intl.Segmenter();

/** Why a mark is refused, by the field it is about. */
export interface MarkErrors {
  readonly day?: "missing" | "before" | "after" | "taken" | "full";
  readonly text?: "empty" | "long";
}

export type MarkResult =
  { readonly ok: true } | { readonly ok: false; readonly errors: MarkErrors };

/** The text without control characters and the space around it. */
export function cleanMark(raw: string): string {
  return raw.replace(/[\p{Cc}\u2028\u2029]/gu, "").trim();
}

function textError(text: string): MarkErrors["text"] {
  // Joiners and direction marks alone would show as nothing.
  if (!/[^\s\p{Cf}]/u.test(text)) return "empty";
  return [...CHARACTERS.segment(text)].length > MAX_MARK_TEXT ? "long" : undefined;
}

/** Whether the text is a calendar day, `YYYY-MM-DD`. */
export function isDay(text: string): boolean {
  try {
    dayNumber(text);
    return true;
  } catch {
    return false;
  }
}

/** The days that can be marked: from the one the site was added on to today, both included (R421). */
export function markableDays(site: Pick<Site, "addedAt">, now: number, timeZone: string) {
  return { first: localDay(site.addedAt, timeZone), last: localDay(now, timeZone) };
}

/**
 * Marks a day of the site that has no mark yet (R542), or says why not. The time zone is the one
 * the charts cut their days in.
 */
export function markDay(
  store: Store,
  site: Site,
  typed: { readonly day: string; readonly text: string },
  at: { readonly now: number; readonly timeZone: string },
): MarkResult {
  const text = cleanMark(typed.text);
  const { first, last } = markableDays(site, at.now, at.timeZone);
  let day: MarkErrors["day"];
  if (!isDay(typed.day)) day = "missing";
  else if (typed.day > last) day = "after";
  else if (typed.day < first) day = "before";
  else {
    const marks = store.marks(site.id);
    if (marks.some((m) => m.day === typed.day)) day = "taken";
    else if (marks.length >= MAX_MARKS) day = "full";
  }
  const wrong = textError(text);
  if (day !== undefined || wrong !== undefined) {
    return {
      ok: false,
      errors: {
        ...(day === undefined ? {} : { day }),
        ...(wrong === undefined ? {} : { text: wrong }),
      },
    };
  }
  store.setMark(site.id, { day: typed.day, text });
  return { ok: true };
}

/** Takes the mark of a day away (R424); false when the day had none, or is no day. */
export function unmarkDay(store: Store, site: Site, day: string): boolean {
  return isDay(day) && store.removeMark(site.id, day);
}
