// R18: the campaign name from the page's query string. Pure.

export const MAX_CAMPAIGN = 64;
const FIRST = ["utm_campaign", "campaign"] as const;
const THEN = ["utm_source", "ref", "src", "source"] as const;

function tidy(value: string | null): string | null {
  if (value === null) return null;
  const text = value
    .replace(/\p{Cc}+/gu, " ")
    .trim()
    .toLowerCase();
  let end = Math.min(text.length, MAX_CAMPAIGN);
  // URLSearchParams gives well-formed text, so a high surrogate always has its pair after it.
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  const out = text.slice(0, end).trim();
  return out === "" ? null : out;
}

/** `search` is the query as written, with or without the leading `?`. */
export function classifyCampaign(search: string | null | undefined): string | null {
  const params = new URLSearchParams(search ?? undefined);
  for (const key of [...FIRST, ...THEN]) {
    const found = tidy(params.get(key));
    if (found !== null) return found;
  }
  return null;
}
