// R16a: the title stored once per page. `cleanTitle` is pure; `TitleTracker` keeps its small
// count in memory and loses it on restart, as the requirement says.

export const MAX_TITLE = 200;
/** A different title replaces the stored one after more than this many hits carried it. */
export const TITLE_REPLACE_AFTER = 10;

/** Trimmed, control characters turned into a space and collapsed, cut to 200; null when empty. */
export function cleanTitle(raw: string | null | undefined): string | null {
  const text = (raw ?? "").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
  if (text === "") return null;
  let end = Math.min(text.length, MAX_TITLE);
  const code = text.charCodeAt(end - 1);
  if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
  // A slice shares the storage of the text it was cut from: the copy lets that text go.
  return Buffer.from(text.slice(0, end).trim(), "utf16le").toString("utf16le");
}

interface PageTitles {
  stored: string | null;
  counts: Map<string, number>;
}

const MAX_PAGES = 5000;
const MAX_CANDIDATES = 20;

export class TitleTracker {
  private readonly pages = new Map<string, PageTitles>();

  /**
   * Record one hit's title for a page (any key that names site and path). Returns the title to
   * write, or null when the stored one stays. The first title for a page is written at once.
   */
  record(pageKey: string, rawTitle: string | null | undefined): string | null {
    const title = cleanTitle(rawTitle);
    if (title === null) return null;
    let page = this.pages.get(pageKey);
    if (page === undefined) {
      if (this.pages.size >= MAX_PAGES) this.pages.delete(this.pages.keys().next().value as string);
      page = { stored: null, counts: new Map() };
      this.pages.set(pageKey, page);
    }
    if (page.stored === null || page.stored === title) {
      if (page.stored === title) return null;
      page.stored = title;
      return title;
    }
    const count = (page.counts.get(title) ?? 0) + 1;
    if (count > TITLE_REPLACE_AFTER) {
      page.stored = title;
      page.counts.clear();
      return title;
    }
    if (page.counts.size < MAX_CANDIDATES || page.counts.has(title)) page.counts.set(title, count);
    return null;
  }
}
