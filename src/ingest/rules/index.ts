// The hit rules in one place: raw values in, the names to count or a drop reason out.
import { isBotUserAgent, isPrefetch } from "./bot";
import { classifyCampaign } from "./campaign";
import type { DropReason } from "./drop";
import type { Browser, Size, System } from "./lists/browsers";
import { cleanPath, queryOf } from "./path";
import { classifyReferrer, isSpamReferrer, pairReferrer } from "./referrer";
import { parseCountry } from "./request";
import { cleanTitle } from "./title";
import { classifyBrowser, classifySize, classifySystem } from "./ua";

export * from "./bot";
export * from "./campaign";
export * from "./distinct";
export * from "./drop";
export type { Browser, Size, System } from "./lists/browsers";
export { BROWSERS, SIZES, SYSTEMS } from "./lists/browsers";
export * from "./path";
export * from "./referrer";
export * from "./request";
export * from "./title";
export * from "./ua";

export interface HitInput {
  readonly userAgent: string | null | undefined;
  /** Values of the `Purpose`, `Sec-Purpose`, `X-Purpose` and `X-Moz` headers that were present. */
  readonly purposes: readonly (string | null | undefined)[];
  /** Path and query of the page address as sent. */
  readonly address: string;
  readonly title: string | null | undefined;
  readonly referrer: string | null | undefined;
  readonly width: number | null | undefined;
  readonly country: string | null | undefined;
  readonly siteHost: string;
  readonly siteHosts: readonly string[];
}

export interface ClassifiedHit {
  readonly path: string;
  readonly title: string | null;
  readonly referrer: string | null;
  /** The referrer's name beside the page (R411). */
  readonly pairReferrer: string | null;
  readonly campaign: string | null;
  readonly browser: Browser;
  readonly system: System;
  readonly size: Size;
  readonly country: string;
}

export type HitResult =
  | { readonly ok: true; readonly hit: ClassifiedHit }
  | { readonly ok: false; readonly reason: DropReason };

/** Bot, then spam, then path; the first that applies decides the reason. */
export function classifyHit(input: HitInput): HitResult {
  if (isBotUserAgent(input.userAgent) || isPrefetch(input.purposes))
    return { ok: false, reason: "bot" };
  if (isSpamReferrer(input.referrer)) return { ok: false, reason: "spam" };
  const path = cleanPath(input.address);
  if (!path.ok) return path;
  return {
    ok: true,
    hit: {
      path: path.path,
      title: cleanTitle(input.title),
      referrer: classifyReferrer(input.referrer, input.siteHost, input.siteHosts),
      pairReferrer: pairReferrer(input.referrer, input.siteHost, input.siteHosts),
      campaign: classifyCampaign(queryOf(input.address)),
      browser: classifyBrowser(input.userAgent),
      system: classifySystem(input.userAgent),
      size: classifySize(input.width),
      country: parseCountry(input.country),
    },
  };
}
