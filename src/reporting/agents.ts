// Plain functions: no I/O. R285: a user-agent string as words a reader knows: the browser and the system
// it runs on, or the name a crawler gives itself. What is none of those keeps its string as its name.

import { classifyUserAgent } from "./client-class";

export interface AgentName {
  /** "Chrome on Windows" or "ExampleBot"; the string itself when no rule names it. */
  readonly name: string;
  /** Whether the string names a bot, crawler or spider (R285). */
  readonly crawler: boolean;
}

/** The browser of a string, the most specific token first: Edge, Opera and Samsung also say Chrome. */
const BROWSERS: readonly (readonly [string, RegExp])[] = [
  ["Edge", /\bEdgA?\/|\bEdge\/|\bEdgiOS\//],
  ["Opera", /\bOPR\/|\bOpera\b/],
  ["Samsung Internet", /\bSamsungBrowser\//],
  ["Firefox", /\bFirefox\/|\bFxiOS\//],
  ["Chrome", /\bChrome\/|\bCriOS\/|\bChromium\//],
  ["Safari", /\bSafari\//],
  ["Internet Explorer", /\bMSIE\b|\bTrident\//],
];

/** The system of a string; an iPhone says "like Mac OS X", so Apple's phones come before the Mac. */
const SYSTEMS: readonly (readonly [string, RegExp])[] = [
  ["Windows", /\bWindows\b/],
  ["Android", /\bAndroid\b/],
  ["iOS", /\biPhone\b|\biPod\b/],
  ["iPadOS", /\biPad\b/],
  ["macOS", /\bMac OS X\b|\bMacintosh\b/],
  ["ChromeOS", /\bCrOS\b/],
  ["Linux", /\bLinux\b|\bX11\b/],
];

/** A token that names a bot, crawler or spider, as the string spells it, without its version. */
const CRAWLER_TOKEN = /(?<![\w/.:-])[\w.-]*?(?:bot|crawler|spider|slurp)[\w.-]*/i;

const first = (table: readonly (readonly [string, RegExp])[], agent: string): string | null =>
  table.find(([, pattern]) => pattern.test(agent))?.[0] ?? null;

/**
 * R285: the words for one stored user-agent string. A crawler is named by its own token; a browser by its
 * name and its system ("Chrome on Windows"); anything else, or a browser whose name no rule knows, is
 * its own string, so no figure is ever hidden behind a guess.
 */
export function describeAgent(agent: string): AgentName {
  const kind = classifyUserAgent(agent);
  if (kind === "crawler") {
    return { name: CRAWLER_TOKEN.exec(agent)?.[0] ?? agent, crawler: true };
  }
  if (kind === "browser") {
    const browser = first(BROWSERS, agent);
    if (browser !== null) {
      const system = first(SYSTEMS, agent);
      return { name: system === null ? browser : `${browser} on ${system}`, crawler: false };
    }
  }
  return { name: agent, crawler: false };
}
