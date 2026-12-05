import { describe, expect, test } from "bun:test";
import { CATALOGUE, type ErrorCode } from "../errors/catalogue";
import { coded, splitCode } from "../errors/reason";
import type { Failure, FailureKind } from "./client";
import type { Limits } from "./limits";
import { describeFailure, failureCode, refusal, usable } from "./limits-access";

const NOW = new Date("2024-01-15T12:00:00Z");
const failure = (kind: FailureKind, status?: number): Failure =>
  status === undefined
    ? { kind, reason: "why text", attempts: 1 }
    : { kind, status, reason: "why text", attempts: 1 };

describe("failure codes", () => {
  test("R204: each client failure kind has its own catalogued code", () => {
    const cases: [Failure, "zone" | "account", ErrorCode][] = [
      [failure("timeout"), "zone", "V200"],
      [failure("network"), "zone", "V201"],
      [failure("server", 502), "zone", "V202"],
      [failure("unauthorised", 403), "zone", "V203"],
      [failure("unauthorised", 401), "account", "V203"],
      [failure("unauthorised"), "zone", "V204"],
      [failure("unauthorised"), "account", "V205"],
      [failure("rate-limited", 429), "zone", "V206"],
      [failure("rejected"), "zone", "V207"],
      [failure("invalid-request"), "zone", "V208"],
      [failure("malformed"), "zone", "V209"],
      [failure("missing"), "zone", "V216"],
      [failure("missing"), "account", "V216"],
    ];
    for (const [f, scope, code] of cases) {
      expect(failureCode(f, scope)).toBe(code);
      expect(Object.hasOwn(CATALOGUE, code)).toBe(true);
    }
    expect(new Set(cases.map(([, , code]) => code)).size).toBe(11);
  });

  test("R216: a reason is the code, a space and the unchanged text, without cause or fix", () => {
    const reason = describeFailure("daily_paths", failure("unauthorised", 403), "zone");
    expect(reason).toBe("V203 daily_paths: why text");
    expect(reason).not.toContain("Why:");
    expect(reason).not.toContain("Fix:");
    expect(coded("V213", "nothing to fetch")).toBe("V213 nothing to fetch");
  });

  test("R216, R217: a stored reason splits into its code and text, and an uncoded one has no code", () => {
    expect(splitCode("V204 limits discovery: x")).toEqual({
      code: "V204",
      text: "limits discovery: x",
    });
    expect(splitCode("limits discovery: x")).toEqual({
      code: undefined,
      text: "limits discovery: x",
    });
    // A code the catalogue lacks, a code not followed by a space and a code mid-text are text.
    for (const text of ["V999 x", "V204x", "x V204 y", "V20 x"]) {
      expect(splitCode(text)).toEqual({ code: undefined, text });
    }
  });

  test("R204: limits refusals carry V214 for a plan refusal and V215 for a limit", () => {
    const open = {
      enabled: true,
      availableFields: ["count"],
      notOlderThanSeconds: 86_400 * 30,
      longestPeriodSeconds: 86_400,
      maxFields: 10,
      maxPageSize: 100,
    };
    const edge = (patch: Partial<typeof open>): Limits => ({ e: { ...open, ...patch } });
    const query = { dataset: "e", fields: ["count"], start: NOW, end: NOW };
    expect(refusal(edge({ enabled: false }), query, NOW)).toBe(
      "V214 e cannot be queried: disabled",
    );
    expect(refusal(edge({ availableFields: [] }), query, NOW)).toBe(
      "V214 e cannot be queried: field-unavailable (count)",
    );
    expect(refusal(edge({ maxFields: 0 }), query, NOW)).toBe(
      "V215 e cannot be queried: too-many-fields",
    );
    expect(usable({}, "e", ["count"], NOW)).toBe(
      "V214 e cannot be queried: not reported by discovery",
    );
    expect(usable(edge({ notOlderThanSeconds: 0 }), "e", ["count"], NOW)).toBe(
      "V214 e cannot be queried: no history is served",
    );
    expect(refusal(edge({}), query, NOW)).toBeUndefined();
  });
});

describe("token fixes", () => {
  test("R213: access missing names the permission, where a token is made and the plan", () => {
    for (const [code, permission] of [
      ["V204", "Zone > Analytics > Read"],
      ["V205", "Account > Account Analytics > Read"],
    ] as const) {
      const { fix } = CATALOGUE[code];
      expect(fix).toContain(permission);
      expect(fix).toContain("API Tokens");
      expect(fix).toContain("My Profile");
      expect(fix).toContain("plan may not include the dataset");
    }
  });

  test("R214: a refused token is told how to check it is active and how to replace it", () => {
    const { fix } = CATALOGUE.V203;
    expect(fix).toContain("API Tokens");
    expect(fix).toContain("active");
    expect(fix).toContain("roll it or create a new one");
    expect(fix).toContain("VIGIA_CF_TOKEN");
  });
});
