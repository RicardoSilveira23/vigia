// R19: browser, system and screen-size names. Order matters: the first pattern that matches the
// user agent wins, so a browser that also says "Chrome" (Edge, Opera) is listed before Chrome.
// Every classified value is a name from these lists, or Other / Unknown.
//
// To update: add a pattern above the family it also matches, and a test line in `../ua.test.ts`.

export const BROWSERS = [
  "Edge",
  "Opera",
  "Samsung Internet",
  "Firefox",
  "Chrome",
  "Safari",
  "Other",
] as const;
export type Browser = (typeof BROWSERS)[number];

export const BROWSER_PATTERNS: readonly (readonly [Exclude<Browser, "Other">, RegExp])[] = [
  ["Edge", /\b(?:edg|edga|edgios|edge)\//i],
  ["Opera", /\b(?:opr|opt|opios)\/|\bopera\b/i],
  ["Samsung Internet", /\bsamsungbrowser\//i],
  ["Firefox", /\b(?:firefox|fxios)\//i],
  ["Chrome", /\b(?:chrome|crios|chromium)\//i],
  ["Safari", /\bversion\/[\d.]+.*\bsafari\//i],
];

export const SYSTEMS = [
  "Windows",
  "macOS",
  "iOS",
  "Android",
  "ChromeOS",
  "Linux",
  "Other",
] as const;
export type System = (typeof SYSTEMS)[number];

export const SYSTEM_PATTERNS: readonly (readonly [Exclude<System, "Other">, RegExp])[] = [
  ["iOS", /\b(?:iphone|ipad|ipod)\b|\bcpu os \d/i],
  ["Android", /\bandroid\b/i],
  ["ChromeOS", /\bcros\b/i],
  ["Windows", /\bwindows\b|\bwin(?:32|64)\b/i],
  ["macOS", /\bmacintosh\b|\bmac os x\b/i],
  ["Linux", /\b(?:linux|x11|ubuntu|fedora|debian)\b/i],
];

export const SIZES = ["Phone", "Tablet", "Laptop", "Large screen", "Unknown"] as const;
export type Size = (typeof SIZES)[number];

/** Upper edge (exclusive) of each size, in CSS pixels. */
export const SIZE_EDGES: readonly (readonly [Exclude<Size, "Unknown" | "Large screen">, number])[] =
  [
    ["Phone", 768],
    ["Tablet", 1024],
    ["Laptop", 1440],
  ];
