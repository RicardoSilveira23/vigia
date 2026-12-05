import type { Secret } from "../config/secret";
import type { Clock } from "./clock";
import type { Shape } from "./shape";

/** The only address this program talks to (R25). Not configurable. */
export const CLOUDFLARE_API_URL = "https://api.cloudflare.com/client/v4/graphql";

export const REQUEST_TIMEOUT_MS = 30_000;
/** Waits before retry 1, 2 and 3 (R14). */
export const RETRY_WAITS_MS: readonly number[] = [2_000, 8_000, 30_000];

export type FailureKind =
  | "network"
  | "timeout"
  | "server"
  | "unauthorised"
  | "rate-limited"
  | "rejected"
  | "invalid-request"
  | "malformed"
  /** The answer is well formed but holds nothing for the zone or account tag asked about. Set by limits discovery, never by the client. */
  | "missing";

/**
 * Why a call failed. `reason` is built from fixed words, HTTP statuses, error codes and response
 * paths; it never holds the token, a response body or a message taken from Cloudflare (R24).
 */
export interface Failure {
  readonly kind: FailureKind;
  readonly status?: number;
  readonly reason: string;
  readonly attempts: number;
}

export type QueryResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure };

export interface QueryRequest<T> {
  readonly query: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly shape: Shape<T>;
}

export interface AnalyticsClient {
  query<T>(request: QueryRequest<T>): Promise<QueryResult<T>>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Wraps a fetch so that it can only reach the fixed address (R25). */
export function guardFetch(inner: FetchLike): FetchLike {
  return (url, init) => {
    if (url !== CLOUDFLARE_API_URL) {
      return Promise.reject(new Error("refused: only the Cloudflare API address may be called"));
    }
    return inner(url, { ...init, redirect: "error" });
  };
}

export interface ClientOptions {
  readonly token: Secret;
  readonly fetch: FetchLike;
  readonly clock: Clock;
}

type Attempt<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly kind: FailureKind;
      readonly status?: number;
      readonly reason: string;
    };

const RETRYABLE: ReadonlySet<FailureKind> = new Set(["network", "timeout", "server"]);
// Only codes known here are repeated in a failure; anything else in a body is never copied (R24).
const KNOWN_CODES: ReadonlySet<string> = new Set(["authz", "unauthorized", "budget", "limit"]);
const BUDGET_MESSAGE = /budget|rate limit|too many requests/i;
const ACCESS_MESSAGE = /does not have access|not authori[sz]ed|unauthori[sz]ed|authentication/i;

function bad<T>(kind: FailureKind, reason: string, status?: number): Attempt<T> {
  return status === undefined ? { ok: false, kind, reason } : { ok: false, kind, reason, status };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Classifies the `errors` list of a 200 answer; access and budget errors count like 403 and 429. */
function classifyErrors<T>(errors: readonly unknown[]): Attempt<T> {
  let code: string | undefined;
  let access = false;
  let budget = false;
  for (const error of errors) {
    if (!isRecord(error)) continue;
    const ext = isRecord(error.extensions) ? error.extensions : {};
    const c = typeof ext.code === "string" && KNOWN_CODES.has(ext.code) ? ext.code : undefined;
    const message = typeof error.message === "string" ? error.message : "";
    if (c === "authz" || c === "unauthorized" || ACCESS_MESSAGE.test(message)) access = true;
    if (c === "budget" || c === "limit" || BUDGET_MESSAGE.test(message)) budget = true;
    code ??= c;
  }
  const suffix = code === undefined ? "" : `: ${code}`;
  if (access) return bad("unauthorised", `missing access reported in response body${suffix}`);
  if (budget) return bad("rate-limited", `query budget spent, reported in response body${suffix}`);
  return bad("rejected", `query rejected by Cloudflare${suffix}`);
}

export function createAnalyticsClient(options: ClientOptions): AnalyticsClient {
  const token = options.token;
  const send = guardFetch(options.fetch);
  const { clock } = options;

  async function attempt<T>(request: QueryRequest<T>): Promise<Attempt<T>> {
    let headers: Record<string, string>;
    let payload: string;
    try {
      headers = {
        authorization: `Bearer ${token.reveal()}`,
        "content-type": "application/json",
      };
      payload = JSON.stringify({ query: request.query, variables: request.variables });
    } catch {
      // A programming error (for example a value JSON cannot hold): never retried.
      return bad("invalid-request", "the request could not be built");
    }
    const controller = new AbortController();
    let timedOut = false;
    const cancel = clock.after(REQUEST_TIMEOUT_MS, () => {
      timedOut = true;
      controller.abort();
    });
    let status: number;
    let text: string;
    try {
      const response = await send(CLOUDFLARE_API_URL, {
        method: "POST",
        headers,
        body: payload,
        signal: controller.signal,
      });
      status = response.status;
      text = status >= 200 && status < 300 ? await response.text() : "";
    } catch {
      // The thrown error is dropped on purpose: its message is not ours to pass on.
      return timedOut
        ? bad("timeout", `no answer within ${REQUEST_TIMEOUT_MS / 1000} s`)
        : bad("network", "the request failed before an answer arrived");
    } finally {
      cancel();
    }

    if (status === 401 || status === 403) return bad("unauthorised", `HTTP ${status}`, status);
    if (status === 429) return bad("rate-limited", "HTTP 429", 429);
    if (status >= 500 && status <= 599) return bad("server", `HTTP ${status}`, status);
    if (status < 200 || status >= 300) return bad("rejected", `HTTP ${status}`, status);

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return bad("malformed", "the body is not JSON", status);
    }
    if (!isRecord(body)) return bad("malformed", "the body is not an object", status);
    if (Array.isArray(body.errors) && body.errors.length > 0) return classifyErrors(body.errors);
    let parsed: ReturnType<Shape<T>>;
    try {
      parsed = request.shape(body.data, "data");
    } catch {
      return bad("malformed", "the response shape check failed", status);
    }
    if (!parsed.ok) return bad("malformed", `${parsed.path}: ${parsed.problem}`, status);
    return { ok: true, data: parsed.value };
  }

  return {
    async query<T>(request: QueryRequest<T>): Promise<QueryResult<T>> {
      for (let tries = 1; ; tries++) {
        const result = await attempt(request);
        if (result.ok) return { ok: true, data: result.data };
        const wait = RETRY_WAITS_MS[tries - 1];
        if (wait === undefined || !RETRYABLE.has(result.kind)) {
          const failure: Failure =
            result.status === undefined
              ? { kind: result.kind, reason: result.reason, attempts: tries }
              : {
                  kind: result.kind,
                  status: result.status,
                  reason: result.reason,
                  attempts: tries,
                };
          return { ok: false, failure };
        }
        await clock.sleep(wait);
      }
    },
  };
}
