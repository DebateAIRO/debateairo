import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RunProjectionSchema } from "@debateai/contract";
import type { BillingPlans } from "@debateai/register";
import { runQuotaShareBasisPoints, runQuotaShareOf } from "../../apps/api/src/billing/usage.js";
import { runShareLine } from "../../apps/ui/lib/v4/money.js";

/**
 * A finished debate or dig tells its owner what it took from their month: its counted charges over the monthly quota of
 * the plan it ran on, as a share with one decimal, never an amount. The quota figures below are made-up test numbers.
 */
const MONTH = 10_000_000;

describe("a run's share of the month, in basis points", () => {
  it("rounds to the nearest basis point, half up, and says nothing for a run that took nothing", () => {
    expect(runQuotaShareBasisPoints(320_000, MONTH)).toBe(320);
    expect(runQuotaShareBasisPoints(500, MONTH)).toBe(1);
    expect(runQuotaShareBasisPoints(499, MONTH)).toBe(0);
    expect(runQuotaShareBasisPoints(MONTH * 2, MONTH)).toBe(20_000);
    expect(runQuotaShareBasisPoints(0, MONTH)).toBeNull();
    expect(() => runQuotaShareBasisPoints(-1, MONTH)).toThrow("BILLING_RUN_SHARE_INPUT_INVALID");
    expect(() => runQuotaShareBasisPoints(1, 0)).toThrow("BILLING_RUN_SHARE_INPUT_INVALID");
  });

  it("divides by the monthly quota of the plan the run was admitted on, and says nothing for another person's run", async () => {
    const plans = { plans: [{ planId: "PLUS", monthlyCreditMicros: MONTH }, { planId: "PRO", monthlyCreditMicros: MONTH * 2 }] } as unknown as BillingPlans;
    const runs: Record<string, Readonly<{ planId: string; chargeMicros: number }>> = {
      plus: { planId: "PLUS", chargeMicros: 320_000 }, pro: { planId: "PRO", chargeMicros: 320_000 }, gone: { planId: "MAX", chargeMicros: 1 }
    };
    const share = runQuotaShareOf({ readOwnerRunCharge: async (_owner, runId) => runs[runId] ?? null }, plans);
    expect(await share("owner", "plus")).toBe(320);
    expect(await share("owner", "pro")).toBe(160);
    expect(await share("owner", "gone")).toBeNull();
    expect(await share("owner", "someone-else")).toBeNull();
  });
});

describe("the page's line", () => {
  const english = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
  const say = (line: ReturnType<typeof runShareLine>): string | null => line === null ? null
    : english[line.key]!.replace(/\{(\w+)\}/gu, (_whole, name: string) => String(line.values[name]));

  it("says the debate's or the dig's share with one decimal, and less than 0.1% below that", () => {
    expect(say(runShareLine(320, false, "en"))).toBe("This debate used 3.2% of your month's quota.");
    expect(say(runShareLine(1_000, false, "en"))).toBe("This debate used 10.0% of your month's quota.");
    expect(say(runShareLine(114, true, "en"))).toBe("This dig used 1.1% of your month's quota.");
    expect(say(runShareLine(10, true, "en"))).toBe("This dig used 0.1% of your month's quota.");
    expect(say(runShareLine(9, false, "en"))).toBe("This debate used less than 0.1% of your month's quota.");
    expect(say(runShareLine(0, true, "en"))).toBe("This dig used less than 0.1% of your month's quota.");
    expect(runShareLine(320, false, "ro")?.values.percent).toBe("3,2");
  });

  it("shows nothing without a share, and no line carries an amount of money", () => {
    for (const absent of [null, undefined, -1, 3.5]) expect(runShareLine(absent as number | null | undefined, false, "en")).toBeNull();
    for (const key of ["v4.share.debateUsed", "v4.share.debateUsedTiny", "v4.share.digUsed", "v4.share.digUsedTiny"]) {
      expect(english[key], key).toMatch(/% of your month's quota\.$/u);
      expect(english[key], key).not.toMatch(/[$€£]|\bUSD\b|\bEUR\b|\bRON\b|\blei\b|\bcents?\b/iu);
    }
  });

  it("the run read carries the share only on a finished run", () => {
    const run = { run_ref: "run:share", question_line: "Messi or Ronaldo?", terminal_reason: null, hold_until: null };
    expect(RunProjectionSchema.parse({ ...run, state: "SETTLED", quota_share_basis_points: 320 }).quota_share_basis_points).toBe(320);
    expect(RunProjectionSchema.safeParse({ ...run, state: "RUNNING", quota_share_basis_points: 320 }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...run, state: "SETTLED", quota_share_basis_points: 3.2 }).success).toBe(false);
  });
});
