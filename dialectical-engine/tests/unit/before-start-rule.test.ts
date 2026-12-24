import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { BEFORE_START_RULE, PostgresModelSpendStore, linkBeforeStartCalls, readRunQuotaUsed, type BeforeStartRule } from "@debateai/budget";

/**
 * The one setting that says which calls before Start the rule in force reads, and that every reader of a person's use follows it. The two rules
 * against real rows are tests/integration/before-start-switch-database.test.ts.
 */
const OWNER = "11111111-1111-4111-8111-111111111111";
const FROM = new Date("2026-12-01T00:00:00.000Z");
const TO = new Date("2027-01-01T00:00:00.000Z");
const AT = "2026-12-20T00:00:00.000Z";
const GRANT = { kind: "INTERNAL", grantId: "g", grantEventId: "e" } as never;

async function statements(rule?: BeforeStartRule): Promise<Record<"window" | "ranges" | "withdrawal" | "grant" | "failed" | "share" | "charges" | "link", string>> {
  let last = "";
  const pool = { query: async (text: string, values: readonly unknown[]) => {
    last = text;
    return { rows: Array.isArray(values[1]) ? [{ ordinal: "1", total: "0" }] : [{ total: "0", spent: "0", live_runs: 0, used: "NONE", given: 0, plan_id: null, run_id: "r", charge: "0" }] };
  } } as unknown as Pool;
  const store = rule === undefined ? new PostgresModelSpendStore(pool) : new PostgresModelSpendStore(pool, rule);
  const asked = async (ask: () => Promise<unknown>) => { await ask(); return last; };
  return {
    window: await asked(() => store.readOwnerSpentMicros(OWNER, FROM, TO)),
    ranges: await asked(() => store.readOwnerSpentInRangesMicros(OWNER, [{ from: FROM, to: TO }])),
    withdrawal: await asked(() => store.readWithdrawalSpend(OWNER, FROM, TO)),
    grant: await asked(() => store.readOwnerSpentMicros(OWNER, FROM, TO, GRANT, "PERSON_GRANT")),
    failed: await asked(() => readRunQuotaUsed(pool, { ownerRef: OWNER, runId: "r" }, ...(rule === undefined ? [] : [rule]) as [])),
    share: await asked(() => store.readOwnerRunCharge(OWNER, "r")),
    charges: await asked(() => store.readOwnerChargesMicros(OWNER, FROM, TO)),
    link: await asked(() => linkBeforeStartCalls(pool, { ownerRef: OWNER, tryRef: "t", runId: "r" }, ...(rule === undefined ? [] : [rule]) as []))
  };
}

describe("which calls before Start the rule in force reads", () => {
  it("is set to everything, old debates included, and every reader follows it with the new readers alone", async () => {
    expect(BEFORE_START_RULE).toEqual({ kind: "EVERYTHING" });
    const asked = await statements();
    for (const of of ["window", "ranges", "withdrawal"] as const) {
      expect(asked[of].match(/identity\.read_before_start_spent_v2\(/gu), of).toHaveLength(1);
      expect(asked[of], of).not.toMatch(/read_ask_clarify_spent|read_pre_start_spent|read_before_start_spent\(/u);
    }
    expect(asked.grant).toContain("- identity.read_before_start_given_back_v2($1::uuid, $4::uuid, $5::uuid, $2::timestamptz, $3::timestamptz, $6::boolean)");
    expect(asked.failed).toBe("SELECT identity.read_run_quota_used_v3($1::uuid, $2::uuid) AS used");
    expect(asked.link).toBe("SELECT identity.link_before_start_calls_v2($1::uuid, $2::text, $3::uuid) AS given");
    // What a set-aside gave back counts again at the finish, in every reader of a debate's own calls.
    for (const of of ["window", "ranges", "withdrawal", "share", "charges"] as const) expect(asked[of].match(/ledger\.read_set_aside_finishes\(/gu), of).toHaveLength(1);
  });

  it("from a time on: each window is read in two halves that meet at it, and an older debate keeps its old answer", async () => {
    const asked = await statements({ kind: "CALLS_FROM", at: AT });
    for (const [of, from, to] of [["window", "$2::timestamptz", "$3::timestamptz"], ["withdrawal", "$2::timestamptz", "$3::timestamptz"],
      ["ranges", "window_range.from_at", "window_range.to_at"]] as const) {
      const at = `'${AT}'::timestamptz`;
      for (const half of [`identity.read_ask_clarify_spent($1::uuid, ${from}, least(${to}, ${at}))`, `identity.read_pre_start_spent($1::uuid, ${from}, least(${to}, ${at}))`,
        `identity.read_before_start_spent($1::uuid, greatest(${from}, ${at}), ${to})`]) expect(asked[of], of).toContain(half);
    }
    expect(asked.grant).toContain(`CASE WHEN $6::boolean THEN '${AT}'::timestamptz ELSE greatest($2::timestamptz, '${AT}'::timestamptz) END`);
    expect(asked.failed).toContain("ELSE identity.read_run_quota_used($1::uuid, $2::uuid) END AS used");
    expect(asked.link).toBe("SELECT identity.link_before_start_calls($1::uuid, $2::text, $3::uuid) AS given");
    // Nothing counts again under this setting, so nothing of the newer readers is asked.
    for (const [of, text] of Object.entries(asked)) expect(text, of).not.toMatch(/read_set_aside_finishes|_spent_v2|_given_back_v2|_used_v3|_calls_v2/u);
  });

  it("takes only a whole time with its zone: nothing else reaches a statement", async () => {
    for (const at of ["", "2026-12-20", "tomorrow", "2026-12-20T00:00:00Z", "2026-12-20T00:00:00.000Z' OR true --"]) {
      await expect(statements({ kind: "CALLS_FROM", at }), at).rejects.toThrow("BEFORE_START_RULE_TIME_INVALID");
    }
  });
});
