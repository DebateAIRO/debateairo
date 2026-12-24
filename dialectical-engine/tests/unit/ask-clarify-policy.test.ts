// tests/unit/ask-clarify-policy.test.ts
// Stage 1 repairs (2026-12-24, Task 4a): the owner's setting for how long the clarifying call may run. One optional register row: absent, its
// start value; a value out of its bounds, a fraction, or a key nobody knows is refused, so the API's start refuses it too.
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import {
  ASK_CLARIFY_CALL_LIMIT_MAX_MS, ASK_CLARIFY_CALL_LIMIT_MIN_MS, ASK_CLARIFY_POLICY_ROW_KEY, askClarifyPolicyRow, askClarifyPolicyStartValues,
  parseAskClarifyPolicy, readAskClarifyPolicy
} from "@debateai/register";

const START = { kind: "ASK_CLARIFY_POLICY", version: 1, call_limit_ms: 120_000 } as const;
const poolGiving = (rows: readonly unknown[]) => {
  const query = vi.fn().mockResolvedValue({ rows });
  return { query, pool: { query } as unknown as Pick<Pool, "query"> };
};

describe("the clarifying call's limit", () => {
  it("absent from the register, it reads as null; the start value is the owner's two minutes", async () => {
    const { query, pool } = poolGiving([]);
    await expect(readAskClarifyPolicy(pool, 12)).resolves.toBeNull();
    expect(query).toHaveBeenCalledWith("SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2", [12, "askClarifyPolicy"]);
    expect(askClarifyPolicyStartValues()).toEqual(START);
  });

  it("a row there is read, and one that does not parse throws", async () => {
    await expect(readAskClarifyPolicy(poolGiving([{ value_json: { ...START, call_limit_ms: 60_000 } }]).pool, 12)).resolves.toEqual({ ...START, call_limit_ms: 60_000 });
    await expect(readAskClarifyPolicy(poolGiving([{ value_json: { ...START, version: 2 } }]).pool, 12)).rejects.toThrow("ASK_CLARIFY_POLICY_INVALID:$.version");
  });

  it("both bounds are taken: 10 000 and 180 000", () => {
    expect([ASK_CLARIFY_CALL_LIMIT_MIN_MS, ASK_CLARIFY_CALL_LIMIT_MAX_MS]).toEqual([10_000, 180_000]);
    for (const call_limit_ms of [10_000, 180_000]) expect(parseAskClarifyPolicy({ ...START, call_limit_ms })).toEqual({ ...START, call_limit_ms });
  });

  it.each([["one under", { ...START, call_limit_ms: 9_999 }, "$.call_limit_ms"], ["one over", { ...START, call_limit_ms: 180_001 }, "$.call_limit_ms"],
    ["a fraction", { ...START, call_limit_ms: 60_000.5 }, "$.call_limit_ms"], ["a number in words", { ...START, call_limit_ms: "60000" }, "$.call_limit_ms"],
    ["a key nobody knows", { ...START, wait_ms: 1 }, "$.wait_ms"], ["another kind", { ...START, kind: "QUESTION_LANGUAGE_POLICY" }, "$.kind"], ["no object", null, "$"]
  ] as const)("%s is refused, with where", (_what, value, path) => {
    expect(() => parseAskClarifyPolicy(value)).toThrow(new TypeError(`ASK_CLARIFY_POLICY_INVALID:${path}`));
  });

  it("the row a publisher seals is canonical and reads back the same; a bad value or no source makes no row", () => {
    const row = askClarifyPolicyRow(START, "fixture-source");
    expect(row).toMatchObject({ rowKey: ASK_CLARIFY_POLICY_ROW_KEY, sourceRef: "fixture-source" });
    expect(row.valueJsonText).toBe('{"call_limit_ms":120000,"kind":"ASK_CLARIFY_POLICY","version":1}');
    expect(parseAskClarifyPolicy(JSON.parse(row.valueJsonText))).toEqual(START);
    expect(() => askClarifyPolicyRow({ ...START, call_limit_ms: 1 }, "fixture-source")).toThrow("ASK_CLARIFY_POLICY_INVALID:$.call_limit_ms");
    expect(() => askClarifyPolicyRow(START, " ")).toThrow("ASK_CLARIFY_POLICY_INVALID:sourceRef");
  });
});
