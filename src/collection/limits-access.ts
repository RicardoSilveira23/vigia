import type { Failure } from "./client";
import { canRun, type Limits, type PlannedQuery } from "./limits";
import { ceilHour } from "./window";

// Everything the datasets need from the limits module goes through here, so a change to the
// limits API touches this file only.

/** Cloudflare checks the age when the request arrives, after any retries: keep clear of it. */
const AGE_MARGIN_MS = 15 * 60 * 1000;

function datasetOf(limits: Limits, dataset: string) {
  return Object.hasOwn(limits, dataset) ? limits[dataset] : undefined;
}

/**
 * The first whole hour at or after `now - notOlderThan + 15 minutes`, or undefined when the
 * dataset is unknown or reaches back no time at all.
 */
export function oldestHour(limits: Limits, dataset: string, now: Date): Date | undefined {
  const found = datasetOf(limits, dataset);
  if (found === undefined || found.notOlderThanSeconds <= 0) return undefined;
  return ceilHour(new Date(now.getTime() - found.notOlderThanSeconds * 1000 + AGE_MARGIN_MS));
}

/** Why a planned query must not run, or undefined when it may. */
export function refusal(limits: Limits, query: PlannedQuery, now: Date): string | undefined {
  const result = canRun(limits, query, now);
  if (result.ok) return undefined;
  const field = result.field === undefined ? "" : ` (${result.field})`;
  return `${query.dataset} cannot be queried: ${result.reason}${field}`;
}

/** Why the dataset cannot serve a query with these fields at all, or undefined when it can. */
export function usable(
  limits: Limits,
  dataset: string,
  fields: readonly string[],
  now: Date,
): string | undefined {
  const found = datasetOf(limits, dataset);
  if (found === undefined) return `${dataset} cannot be queried: not reported by discovery`;
  if (found.notOlderThanSeconds <= 0) return `${dataset} cannot be queried: no history is served`;
  return refusal(limits, { dataset, fields, start: now, end: now }, now);
}

/** The failure's own reason, which never holds a token or a response body (R24). */
export function describeFailure(label: string, failure: Failure): string {
  return `${label}: ${failure.reason}`;
}

/** The longest period one query may span, in milliseconds, or undefined when the dataset is unknown. */
export function longestPeriodMs(limits: Limits, dataset: string): number | undefined {
  const found = datasetOf(limits, dataset);
  return found === undefined ? undefined : found.longestPeriodSeconds * 1000;
}
