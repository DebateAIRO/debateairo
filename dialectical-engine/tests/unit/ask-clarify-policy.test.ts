// tests/unit/ask-clarify-policy.test.ts
// Stage 1 repairs (2026-12-24, Task 4a): the owner's two waits of the clarifying call: how long it may run, and after how long the person may go
// on. One optional register row: absent, or without one of them, the start value; a value out of its bounds, a fraction, or a key nobody knows is
// refused, so the API's start refuses it too.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import {
  ASK_CLARIFY_CALL_LIMIT_MAX_MS, ASK_CLARIFY_CALL_LIMIT_MIN_MS, ASK_CLARIFY_GO_ON_MAX_MS, ASK_CLARIFY_GO_ON_MIN_MS, ASK_CLARIFY_POLICY_ROW_KEY, askClarifyPolicyRow, askClarifyPolicyStartValues,
  parseAskClarifyPolicy, readAskClarifyPolicy
} from "@debateai/register";

const START = { kind: "ASK_CLARIFY_POLICY", version: 1, call_limit_ms: 120_000, go_on_ms: 15_000 } as const;
const poolGiving = (rows: readonly unknown[]) => {
  const query = vi.fn().mockResolvedValue({ rows });
  return { query, pool: { query } as unknown as Pick<Pool, "query"> };
};

describe("the clarifying call's two waits", () => {
  it("absent from the register, it reads as null; the start values are the owner's two minutes and 15 seconds", async () => {
    const { query, pool } = poolGiving([]);
    await expect(readAskClarifyPolicy(pool, 12)).resolves.toBeNull();
    expect(query).toHaveBeenCalledWith("SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2", [12, "askClarifyPolicy"]);
    expect(askClarifyPolicyStartValues()).toEqual(START);
  });

  it("a row there is read, and one that does not parse throws", async () => {
    await expect(readAskClarifyPolicy(poolGiving([{ value_json: { ...START, call_limit_ms: 60_000 } }]).pool, 12)).resolves.toEqual({ ...START, call_limit_ms: 60_000 });
    await expect(readAskClarifyPolicy(poolGiving([{ value_json: { ...START, version: 2 } }]).pool, 12)).rejects.toThrow("ASK_CLARIFY_POLICY_INVALID:$.version");
  });

  it("a row that leaves one of them out has the owner's number for it", () => {
    const { go_on_ms: _goOn, ...limitOnly } = START;
    const { call_limit_ms: _limit, ...goOnOnly } = START;
    expect(parseAskClarifyPolicy({ ...limitOnly, call_limit_ms: 60_000 })).toEqual({ ...START, call_limit_ms: 60_000 });
    expect(parseAskClarifyPolicy({ ...goOnOnly, go_on_ms: 12_000 })).toEqual({ ...START, go_on_ms: 12_000 });
  });

  it("the person may go on after 5 to 20 seconds, both bounds taken", () => {
    expect([ASK_CLARIFY_GO_ON_MIN_MS, ASK_CLARIFY_GO_ON_MAX_MS]).toEqual([5_000, 20_000]);
    for (const go_on_ms of [5_000, 20_000]) expect(parseAskClarifyPolicy({ ...START, go_on_ms })).toEqual({ ...START, go_on_ms });
  });

  it("the API's start hands both to the clarifying step, and the limit to a dig's brief", () => {
    const main = readFileSync(resolve(import.meta.dirname, "../../apps/api/src/main.ts"), "utf8");
    const step = (create: string): string => main.slice(main.indexOf(`${create}({`), main.indexOf("transportFor:", main.indexOf(`${create}({`)));
    expect(step("createAskClarify")).toContain("  deadlineMs: askClarifyPolicy.call_limit_ms,\n  goOnMs: askClarifyPolicy.go_on_ms,\n");
    // The brief before a dig takes the same limit, never below the 20 s it always had (tests/unit/dig-brief.test.ts).
    expect(step("createDigBrief")).toContain("  deadlineMs: Math.max(20_000, askClarifyPolicy.call_limit_ms),\n");
  });

  it("both bounds are taken: 10 000 and 180 000", () => {
    expect([ASK_CLARIFY_CALL_LIMIT_MIN_MS, ASK_CLARIFY_CALL_LIMIT_MAX_MS]).toEqual([10_000, 180_000]);
    for (const call_limit_ms of [10_000, 180_000]) expect(parseAskClarifyPolicy({ ...START, call_limit_ms })).toEqual({ ...START, call_limit_ms });
  });

  it.each([["one under", { ...START, call_limit_ms: 9_999 }, "$.call_limit_ms"], ["one over", { ...START, call_limit_ms: 180_001 }, "$.call_limit_ms"],
    ["to go on, one under", { ...START, go_on_ms: 4_999 }, "$.go_on_ms"], ["to go on, one over", { ...START, go_on_ms: 20_001 }, "$.go_on_ms"],
    ["a fraction", { ...START, call_limit_ms: 60_000.5 }, "$.call_limit_ms"], ["a number in words", { ...START, call_limit_ms: "60000" }, "$.call_limit_ms"],
    ["a key nobody knows", { ...START, wait_ms: 1 }, "$.wait_ms"], ["another kind", { ...START, kind: "QUESTION_LANGUAGE_POLICY" }, "$.kind"], ["no object", null, "$"]
  ] as const)("%s is refused, with where", (_what, value, path) => {
    expect(() => parseAskClarifyPolicy(value)).toThrow(new TypeError(`ASK_CLARIFY_POLICY_INVALID:${path}`));
  });

  it("the row a publisher seals is canonical and reads back the same; a bad value or no source makes no row", () => {
    const row = askClarifyPolicyRow(START, "fixture-source");
    expect(row).toMatchObject({ rowKey: ASK_CLARIFY_POLICY_ROW_KEY, sourceRef: "fixture-source" });
    expect(row.valueJsonText).toBe('{"call_limit_ms":120000,"go_on_ms":15000,"kind":"ASK_CLARIFY_POLICY","version":1}');
    expect(parseAskClarifyPolicy(JSON.parse(row.valueJsonText))).toEqual(START);
    expect(() => askClarifyPolicyRow({ ...START, call_limit_ms: 1 }, "fixture-source")).toThrow("ASK_CLARIFY_POLICY_INVALID:$.call_limit_ms");
    expect(() => askClarifyPolicyRow(START, " ")).toThrow("ASK_CLARIFY_POLICY_INVALID:sourceRef");
  });
});
