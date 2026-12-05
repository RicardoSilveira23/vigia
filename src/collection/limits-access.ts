import type { ErrorCode } from "../errors/catalogue";
import { coded } from "../errors/reason";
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

/** V214 when the plan does not provide the dataset, V215 for a query the limits turn down. */
function refusalCode(reason: string): ErrorCode {
  return reason === "disabled" || reason === "field-unavailable" || reason === "unknown-dataset"
    ? "V214"
    : "V215";
}

/** Why a planned query must not run, or undefined when it may. */
export function refusal(limits: Limits, query: PlannedQuery, now: Date): string | undefined {
  const result = canRun(limits, query, now);
  if (result.ok) return undefined;
  const field = result.field === undefined ? "" : ` (${result.field})`;
  return coded(
    refusalCode(result.reason),
    `${query.dataset} cannot be queried: ${result.reason}${field}`,
  );
}

/** Why the dataset cannot serve a query with these fields at all, or undefined when it can. */
export function usable(
  limits: Limits,
  dataset: string,
  fields: readonly string[],
  now: Date,
): string | undefined {
  const found = datasetOf(limits, dataset);
  if (found === undefined) {
    return coded("V214", `${dataset} cannot be queried: not reported by discovery`);
  }
  if (found.notOlderThanSeconds <= 0) {
    return coded("V214", `${dataset} cannot be queried: no history is served`);
  }
  return refusal(limits, { dataset, fields, start: now, end: now }, now);
}

/** Where a failed query was asked: a zone dataset or an account (browser analytics) dataset. */
export type Scope = "zone" | "account";

/** R204: the code of one client failure kind; missing access depends on the scope asked. */
export function failureCode(failure: Failure, scope: Scope): ErrorCode {
  switch (failure.kind) {
    case "timeout":
      return "V200";
    case "network":
      return "V201";
    case "server":
      return "V202";
    case "unauthorised":
      // An HTTP 401 or 403 refuses the token itself; an answer that says access is missing does not.
      if (failure.status !== undefined) return "V203";
      return scope === "zone" ? "V204" : "V205";
    case "rate-limited":
      return "V206";
    case "rejected":
      return "V207";
    case "invalid-request":
      return "V208";
    case "malformed":
      return "V209";
    case "missing":
      return "V216";
  }
}

/** The failure's own reason behind its code, which never holds a token or a response body (R24). */
export function describeFailure(label: string, failure: Failure, scope: Scope): string {
  return coded(failureCode(failure, scope), `${label}: ${failure.reason}`);
}

/** The longest period one query may span, in milliseconds, or undefined when the dataset is unknown. */
export function longestPeriodMs(limits: Limits, dataset: string): number | undefined {
  const found = datasetOf(limits, dataset);
  return found === undefined ? undefined : found.longestPeriodSeconds * 1000;
}
