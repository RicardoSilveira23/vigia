import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { Secret } from "../config/secret";
import {
  CLOUDFLARE_API_URL,
  createAnalyticsClient,
  type Failure,
  guardFetch,
  type QueryRequest,
} from "./client";
import { FakeClock, fakeFetch, type Reply } from "./fakes";
import { array, count, number, object, record, string } from "./shape";

const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");
const MARKER = "marker-token-7f3a9c-do-not-leak";

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function json(name: string): { status?: number; body?: unknown; [key: string]: unknown } {
  return JSON.parse(fixture(name));
}

const hourlyShape = object({
  viewer: object({
    zones: array(
      object({
        t: array(
          object({
            count,
            avg: object({ sampleInterval: number }),
            dimensions: object({ datetimeHour: string, clientRequestHTTPHost: string }),
            sum: object({ visits: count, edgeResponseBytes: count }),
          }),
        ),
      }),
    ),
  }),
});

type Hourly = typeof hourlyShape extends (...a: never[]) => infer R
  ? R extends { ok: true; value: infer V }
    ? V
    : never
  : never;

const request: QueryRequest<Hourly> = {
  query: fixture("http-hourly.graphql"),
  variables: {
    zoneTag: "0".repeat(32),
    start: "2024-01-15T00:00:00Z",
    end: "2024-01-16T00:00:00Z",
  },
  shape: hourlyShape,
};

const okFixture: Reply = { kind: "json", status: 200, body: json("http-hourly.json") };
const seen: Failure[] = [];

async function run(replies: readonly Reply[]) {
  const clock = new FakeClock();
  const { fetch, calls } = fakeFetch(clock, replies);
  const client = createAnalyticsClient({ token: new Secret(MARKER), fetch, clock });
  const result = await client.query(request);
  if (!result.ok) seen.push(result.failure);
  return { clock, calls, result };
}

function failureOf(result: { ok: boolean; failure?: Failure }): Failure {
  if (result.ok || result.failure === undefined) throw new Error("expected a failure");
  return result.failure;
}

function mutated(edit: (row: Record<string, unknown>) => void): Reply {
  const body = json("http-hourly.json") as {
    data: { viewer: { zones: { t: Record<string, unknown>[] }[] } };
  };
  const row = body.data.viewer.zones[0]?.t[0];
  if (row === undefined) throw new Error("fixture has no rows");
  edit(row);
  return { kind: "json", status: 200, body };
}

let logs: string[];
const spies: { mockRestore(): void }[] = [];

beforeEach(() => {
  logs = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    spies.push(
      spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args.map((a) => (typeof a === "string" ? a : inspect(a))).join(" "));
      }),
    );
  }
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe("R25 fixed address", () => {
  test("R25: a good answer is validated and sent to the fixed address only", async () => {
    const { result, calls } = await run([okFixture]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.viewer.zones[0]?.t.length).toBeGreaterThan(0);
    expect(calls.map((c) => c.url)).toEqual([CLOUDFLARE_API_URL]);
    expect(CLOUDFLARE_API_URL).toBe("https://api.cloudflare.com/client/v4/graphql");
  });

  test("R25: the guard refuses any URL other than the Cloudflare API address", async () => {
    const clock = new FakeClock();
    const { fetch, calls } = fakeFetch(clock, [okFixture]);
    const guarded = guardFetch(fetch);
    for (const url of [
      "https://example.com/client/v4/graphql",
      "http://api.cloudflare.com/client/v4/graphql",
      "https://api.cloudflare.com/client/v4/graphql?x=1",
      "https://api.cloudflare.com.example.com/client/v4/graphql",
    ]) {
      await expect(guarded(url, {})).rejects.toThrow("refused");
    }
    expect(calls).toHaveLength(0);
  });

  test("R25: the guard passes the fixed address and forbids redirects", async () => {
    const clock = new FakeClock();
    const { fetch, calls } = fakeFetch(clock, [okFixture]);
    await guardFetch(fetch)(CLOUDFLARE_API_URL, {});
    expect(calls[0]?.init.redirect).toBe("error");
  });
});

describe("R14 retries", () => {
  test("R14: retries a 503 three times with 2s, 8s, 30s waits", async () => {
    const f = json("failure-503.json");
    const { result, clock, calls } = await run([{ kind: "json", status: 503, body: f.body }]);
    expect(calls).toHaveLength(4);
    expect(clock.sleeps).toEqual([2000, 8000, 30000]);
    expect(failureOf(result)).toMatchObject({ kind: "server", status: 503, attempts: 4 });
  });

  test("R14: a network failure is retried and a later success is returned", async () => {
    const { result, clock, calls } = await run([
      { kind: "throw", message: "connection reset" },
      { kind: "throw", message: "connection reset" },
      okFixture,
    ]);
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(clock.sleeps).toEqual([2000, 8000]);
  });

  test("R14: a network failure that never clears fails as network after 3 retries", async () => {
    const { result, clock } = await run([{ kind: "throw", message: "offline" }]);
    expect(clock.sleeps).toEqual([2000, 8000, 30000]);
    expect(failureOf(result).kind).toBe("network");
  });

  test("R14: a call that takes longer than 30 s times out and is retried three times", async () => {
    const { result, clock, calls } = await run([{ kind: "hang" }]);
    expect(calls).toHaveLength(4);
    expect(clock.sleeps).toEqual([2000, 8000, 30000]);
    expect(failureOf(result).kind).toBe("timeout");
    expect(clock.delays).toEqual([30000, 30000, 30000, 30000]);
  });

  test("R14: the statuses 500 and 599 count as server errors", async () => {
    for (const status of [500, 599]) {
      const { result, calls } = await run([{ kind: "json", status, body: {} }]);
      expect(calls).toHaveLength(4);
      expect(failureOf(result).status).toBe(status);
    }
  });
});

describe("R15 no retry", () => {
  for (const name of ["failure-401.json", "failure-429.json"]) {
    test(`R15: ${name} is not retried and carries the status`, async () => {
      const f = json(name);
      const { result, clock, calls } = await run([
        { kind: "json", status: f.status as number, body: f.body },
      ]);
      expect(calls).toHaveLength(1);
      expect(clock.sleeps).toEqual([]);
      const failure = failureOf(result);
      expect(failure.status).toBe(f.status as number);
      expect(failure.kind).toBe(f.status === 401 ? "unauthorised" : "rate-limited");
      expect(failure.attempts).toBe(1);
    });
  }

  test("R15: a 403 is not retried", async () => {
    const { result, calls, clock } = await run([{ kind: "json", status: 403, body: {} }]);
    expect(calls).toHaveLength(1);
    expect(clock.sleeps).toEqual([]);
    expect(failureOf(result)).toMatchObject({ kind: "unauthorised", status: 403 });
  });

  test("R15: a missing-access error in a 200 body is not retried and is unauthorised", async () => {
    const { result, calls, clock } = await run([
      { kind: "json", status: 200, body: json("error-no-access.json") },
    ]);
    expect(calls).toHaveLength(1);
    expect(clock.sleeps).toEqual([]);
    expect(failureOf(result).kind).toBe("unauthorised");
    expect(failureOf(result).reason).toContain("authz");
  });

  test("R15: a spent-budget error in a 200 body is not retried and is rate-limited", async () => {
    const { result, calls, clock } = await run([
      { kind: "json", status: 200, body: json("error-budget.json") },
    ]);
    expect(calls).toHaveLength(1);
    expect(clock.sleeps).toEqual([]);
    expect(failureOf(result).kind).toBe("rate-limited");
  });

  test("R15: other body errors are not retried either and are reported as rejected", async () => {
    for (const name of ["error-time-range.json", "error-unknown-field.json"]) {
      const { result, calls } = await run([{ kind: "json", status: 200, body: json(name) }]);
      expect(calls).toHaveLength(1);
      expect(failureOf(result).kind).toBe("rejected");
    }
  });
});

describe("R16 validation", () => {
  test("R16: a body with a wrong type fails the whole response", async () => {
    const { result, calls } = await run([
      { kind: "json", status: 200, body: json("failure-malformed.json") },
    ]);
    expect(calls).toHaveLength(1);
    expect(failureOf(result).kind).toBe("malformed");
    expect(failureOf(result).reason).toContain(".count");
  });

  test("R16: a missing field fails the whole response", async () => {
    const { result } = await run([mutated((row) => delete row.sum)]);
    expect(failureOf(result).kind).toBe("malformed");
    expect(failureOf(result).reason).toContain("sum");
  });

  test("R16: a negative count fails the whole response", async () => {
    const { result } = await run([mutated((row) => (row.count = -1))]);
    expect(failureOf(result).kind).toBe("malformed");
    expect(failureOf(result).reason).toContain("negative");
  });

  test("R16: a negative count in a nested sum fails the whole response", async () => {
    const { result } = await run([
      mutated((row) => {
        (row.sum as Record<string, number>).visits = -5;
      }),
    ]);
    expect(failureOf(result).kind).toBe("malformed");
  });

  test("R16: a body that is not JSON is malformed and not retried", async () => {
    const { result, calls } = await run([{ kind: "text", status: 200, body: "<html>oops</html>" }]);
    expect(calls).toHaveLength(1);
    expect(failureOf(result).kind).toBe("malformed");
  });

  test("R16: a null data without errors is malformed", async () => {
    const { result } = await run([{ kind: "json", status: 200, body: { data: null } }]);
    expect(failureOf(result).kind).toBe("malformed");
  });
});

describe("R16 more validation", () => {
  test("R16: a count that is not a whole number fails the response", async () => {
    const { result } = await run([mutated((row) => (row.count = 1.5))]);
    expect(failureOf(result).kind).toBe("malformed");
  });

  test("R16: a shape check that throws gives a malformed failure, not a rejected promise", async () => {
    const clock = new FakeClock();
    const { fetch } = fakeFetch(clock, [okFixture]);
    const client = createAnalyticsClient({ token: new Secret(MARKER), fetch, clock });
    const result = await client.query({
      query: "q",
      variables: {},
      shape: () => {
        throw new Error(`boom ${MARKER}`);
      },
    });
    expect(failureOf(result).kind).toBe("malformed");
    expect(failureOf(result).attempts).toBe(1);
    expect(JSON.stringify(result)).not.toContain(MARKER);
  });
});

describe("R15 request that cannot be built", () => {
  test("R15: a value JSON cannot hold is a typed failure and is not retried", async () => {
    const clock = new FakeClock();
    const { fetch, calls } = fakeFetch(clock, [okFixture]);
    const client = createAnalyticsClient({ token: new Secret(MARKER), fetch, clock });
    const result = await client.query({ ...request, variables: { big: 10n } });
    expect(failureOf(result).kind).toBe("invalid-request");
    expect(failureOf(result).attempts).toBe(1);
    expect(calls).toHaveLength(0);
    expect(clock.sleeps).toEqual([]);
  });
});

describe("R24 token", () => {
  test("R24: a response key with a marker and markup never reaches the failure", async () => {
    const clock = new FakeClock();
    const key = `${MARKER}<script>alert(1)</script>`;
    const { fetch } = fakeFetch(clock, [
      { kind: "json", status: 200, body: { data: { [key]: "not a number", ok_1: 1 } } },
    ]);
    const client = createAnalyticsClient({ token: new Secret(MARKER), fetch, clock });
    const result = await client.query({ query: "q", variables: {}, shape: record(count) });
    const failure = failureOf(result);
    expect(failure.kind).toBe("malformed");
    expect(failure.reason).toBe("data.<key>: type");
    expect(JSON.stringify(failure)).not.toContain(MARKER);
    expect(JSON.stringify(failure)).not.toContain("<script>");
  });

  test("R24: the marker token is sent as the bearer token and nowhere else in the request", async () => {
    const { calls } = await run([okFixture]);
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${MARKER}`);
    expect(String(calls[0]?.init.body)).not.toContain(MARKER);
  });

  test("R24: the marker is absent from console output and from every failure value", async () => {
    const leaky = `fetch failed for Bearer ${MARKER}`;
    const scenarios: Reply[][] = [
      [{ kind: "throw", message: leaky }],
      [{ kind: "hang" }],
      [{ kind: "json", status: 503, body: { echo: MARKER } }],
      [{ kind: "json", status: 401, body: { echo: MARKER } }],
      [{ kind: "json", status: 429, body: { echo: MARKER } }],
      [{ kind: "json", status: 200, body: { data: null, errors: [{ message: MARKER }] } }],
      [
        {
          kind: "json",
          status: 200,
          body: { data: null, errors: [{ message: MARKER, extensions: { code: MARKER } }] },
        },
      ],
      [{ kind: "text", status: 200, body: MARKER }],
      [{ kind: "json", status: 200, body: { data: { viewer: MARKER } } }],
    ];
    seen.length = 0;
    for (const replies of scenarios) {
      const { result } = await run(replies);
      expect(result.ok).toBe(false);
    }
    expect(seen).toHaveLength(scenarios.length);
    for (const failure of seen) {
      expect(JSON.stringify(failure)).not.toContain(MARKER);
      expect(inspect(failure)).not.toContain(MARKER);
    }
    expect(logs).toEqual([]);
  });

  test("R24: the guard's refusal does not repeat the URL it refused", async () => {
    const clock = new FakeClock();
    const { fetch } = fakeFetch(clock, [okFixture]);
    const url = `https://example.com/?token=${MARKER}`;
    const error = await guardFetch(fetch)(url, {}).catch((e: Error) => e);
    expect(String(error)).not.toContain(MARKER);
  });
});
