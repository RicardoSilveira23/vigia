// The closed set of reasons a hit is not counted. Rules return one of these; the listener maps
// each to its response (R12) and to the drop counter. A new reason is a spec change.

export const DROP_REASONS = ["origin", "bot", "spam", "reload", "limit", "bound", "path"] as const;
export type DropReason = (typeof DROP_REASONS)[number];

/** Beyond these many distinct values for a site in a day, new ones count under Other (R21). */
export const DISTINCT_LIMITS = { pages: 2000, referrers: 500, campaigns: 100 } as const;

export const OTHER = "Other";
