// tests/unit/site-paid-admission.test.ts
// A call or a search the site pays for (made again because our passage sweep took its earlier answer, 0253's Continue) is admitted
// outside the person's month wall and the run's own ceiling: a person at the wall who presses Continue is never paused, or shown the
// limit, for work they will not pay for, and the repeat is not counted against the debate's ceiling a second time. Every other call
// is admitted as before. Made-up spend over the real billingPlans v4 row.
import { describe, expect, it } from "vitest";
import { personWindowsFor } from "@debateai/billing-core";
import { CostEnvelopeGuard, isMonthWallReached, type ModelSpendEntry, type ModelSpendStore, type PersonAllowanceSource, type PersonWindow } from "@debateai/budget";
import { TypedDomainError } from "@debateai/kernel";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, planById } from "@debateai/register";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";

const plans = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
const ANCHOR = new Date("2026-10-01T00:00:00.000Z");
const OWNER = "7e1f6c1a-3b9d-4d5e-8f00-000000000001";
const NOW = new Date("2026-10-20T12:00:00.000Z");
const windowsOf = (now: Date): ReadonlyArray<PersonWindow> => personWindowsFor(planById(plans, "PLUS"), ANCHOR, now, 9_500);
const allowance: PersonAllowanceSource = { read: async (_owner, now) => windowsOf(now) };
const MONTH = windowsOf(NOW)[2]!;
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
const PROJECTION = Object.freeze({ requestBytes: 800, completionTokenCeiling: 64 });
const RUN_CEILING = 250_000;

/** A guard whose person has spent `monthSpent` of the month and whose run has spent `runSpent`. */
function guardOver(input: Readonly<{ monthSpent: number; runSpent: number; recorded?: ModelSpendEntry[]; inFlight?: ReturnType<typeof createRunInFlight> }>) {
  const recorded = input.recorded ?? [];
  const store: ModelSpendStore = {
    recordSpend: async (entry) => { recorded.push(entry); },
    readRunSpentMicros: async () => input.runSpent,
    readRunStorySpentMicros: async () => 0,
    readDaySpentMicros: async () => 0,
    admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
  };
  return new CostEnvelopeGuard({
    store, policy: { perRunCeilingMicros: RUN_CEILING, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 100_000, closingCeilingMicros: 440_000 },
    clock: () => NOW,
    ...(input.inFlight === undefined ? {} : { inFlight: input.inFlight }),
    sharedWall: { finishBasisPoints: null, persons: allowance,
      owners: { readRunChargeOwnerRef: async () => OWNER, readOwnerSpentMicros: async (_owner, from) => from.getTime() === MONTH.periodStart.getTime() ? input.monthSpent : 0 } }
  });
}
const outcome = (value: unknown) => Promise.resolve(value).then(() => "ADMITTED",
  (error: unknown) => isMonthWallReached(error) ? "MONTH_WALL" : error instanceof TypedDomainError ? error.code : "UNTYPED");
const call = (guard: CostEnvelopeGuard, sitePaid: boolean) => guard.providerSeam({ runId: "run-1", price: PRICE, requireReportedUsage: true, phase: "BODY",
  ...(sitePaid ? { sitePaid: true } : {}) }).assertCallAllowed(PROJECTION);
const search = (guard: CostEnvelopeGuard, sitePaid: boolean) => guard.searchSeam({ runId: "run-1" }).assertSearchAllowed(sitePaid ? { sitePaid: true } : {});

describe("a call or search the site pays for, for a person at the month wall", () => {
  it("an ordinary call and search meet the wall; the site-paid ones are admitted (no pause, no limit shown for them)", async () => {
    const atWall = guardOver({ monthSpent: MONTH.limitMicros, runSpent: 0 });
    expect(await outcome(call(atWall, false))).toBe("MONTH_WALL");
    expect(await outcome(search(atWall, false))).toBe("MONTH_WALL");
    expect(await outcome(call(atWall, true))).toBe("ADMITTED");
    expect(await outcome(search(atWall, true))).toBe("ADMITTED");
  });

  it("a debate at its own ceiling: an ordinary call and search are refused, the site-paid ones are admitted (not counted a second time)", async () => {
    const atCeiling = guardOver({ monthSpent: 0, runSpent: RUN_CEILING });
    expect(await outcome(call(atCeiling, false))).toBe("RUN_COST_ENVELOPE_MONEY_REACHED");
    expect(await outcome(search(atCeiling, false))).toBe("RUN_COST_ENVELOPE_MONEY_REACHED");
    expect(await outcome(call(atCeiling, true))).toBe("ADMITTED");
    expect(await outcome(search(atCeiling, true))).toBe("ADMITTED");
  });

  it("its charge is still written (the site's day counts it; the runner waives it after)", async () => {
    const recorded: ModelSpendEntry[] = [];
    const seam = guardOver({ monthSpent: MONTH.limitMicros, runSpent: 0, recorded }).searchSeam({ runId: "run-1" });
    const admission = await seam.assertSearchAllowed({ sitePaid: true });
    await seam.recordSearch({ outcome: "SUCCEEDED", attemptId: "9b1f2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d", ...(admission === undefined ? {} : { admission }) });
    expect(recorded).toEqual([expect.objectContaining({ runId: "run-1", chargeMicros: 1_000, attemptId: "9b1f2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d" })]);
  });

  it("in flight it counts for the runner (the site's day) but never against the run's own calls", async () => {
    const inFlight = createRunInFlight();
    const guard = guardOver({ monthSpent: 0, runSpent: RUN_CEILING - 1_000, inFlight });
    const held = guard.providerSeam({ runId: "run-1", price: PRICE, requireReportedUsage: true, phase: "BODY", sitePaid: true });
    expect(await outcome(held.assertCallAllowed({ requestBytes: 8_000, completionTokenCeiling: 640 }))).toBe("ADMITTED");
    expect(inFlight.projectedMicros("run-1")).toBe(0n);
    expect(inFlight.projectedMicrosAll()).toBeGreaterThan(0n);
    // The run's next ordinary search still has its last 1,000 of room: the site-paid call in flight takes none of it.
    const ordinary = guard.searchSeam({ runId: "run-1" });
    expect(await outcome(ordinary.assertSearchAllowed({}))).toBe("ADMITTED");
    ordinary.releaseInFlight();
    held.releaseInFlight?.();
    expect(inFlight.projectedMicrosAll()).toBe(0n);
  });
});

describe("the runner's gateway: which of the run's own rules bind a call", () => {
  it("a site-paid call meets neither the run's attempt ceiling nor its money ceiling and walls; every other call is as before", async () => {
    const { providerCallRunRules } = await import("../../apps/runner/src/index.js");
    const plain = { authenticatedEvaluatorScope: false, storyScope: false };
    expect(providerCallRunRules({}, plain)).toEqual({ sitePaid: false, runCeilingBinds: true });
    expect(providerCallRunRules({ sitePaid: true }, plain)).toEqual({ sitePaid: true, runCeilingBinds: false });
    // A story's or the evaluator's call keeps its own seam, marked or not.
    expect(providerCallRunRules({ sitePaid: true }, { ...plain, storyScope: true })).toEqual({ sitePaid: false, runCeilingBinds: false });
    expect(providerCallRunRules({ sitePaid: true }, { ...plain, authenticatedEvaluatorScope: true })).toEqual({ sitePaid: false, runCeilingBinds: false });
  });

  it("the site-paid seam is built EXEMPT and marked, so the month pause never wraps it", async () => {
    const { readFileSync } = await import("node:fs");
    const runner = readFileSync(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
    expect(runner).toContain(`: sitePaid ? buildCostEnvelopeSeam?.(leasedRunId, costEnvelopePhase, "EXEMPT", { sitePaid: true })`);
    for (const composition of ["../../apps/runner/src/main.ts", "../../tools/preview-practice/practice-runner-composition.ts"]) {
      expect(readFileSync(new URL(composition, import.meta.url), "utf8"), composition)
        .toContain("providerSeam({ runId, price, requireReportedUsage: true, phase, sharedWall, ...(options?.sitePaid === true ? { sitePaid: true } : {}) })");
    }
  });
});

describe("a call or search the site pays for, on a team-funded debate", () => {
  /** PostgreSQL's refusal as billing.reserve_internal_provider_call raises it (RAISE EXCEPTION '<code>'). */
  const refusalOf = (message: string) => Object.assign(new Error(message), { code: "P0001" });
  /** A guard over a team grant whose reservation answers `refusal` (null: the grant has room). */
  function teamGuard(refusal: string | null) {
    const store: ModelSpendStore = {
      recordSpend: async () => undefined,
      readRunSpentMicros: async () => 0,
      readRunStorySpentMicros: async () => 0,
      readDaySpentMicros: async () => 0,
      admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 }),
      reserveInternalCall: async () => { if (refusal !== null) throw refusalOf(refusal); return true; },
      settleInternalCall: async () => undefined
    };
    return new CostEnvelopeGuard({ store, clock: () => NOW,
      policy: { perRunCeilingMicros: RUN_CEILING, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 100_000, closingCeilingMicros: 440_000 } });
  }

  it("a grant whose allowance is used refuses the person's call and search; the site's are admitted as ordinary calls", async () => {
    const used = teamGuard("INTERNAL_ALLOWANCE_REACHED");
    await expect(call(used, false)).rejects.toMatchObject({ message: "INTERNAL_ALLOWANCE_REACHED" });
    await expect(search(used, false)).rejects.toMatchObject({ message: "INTERNAL_ALLOWANCE_REACHED" });
    expect(await call(used, true)).toMatchObject({ kind: "ORDINARY" });
    expect(await search(used, true)).toMatchObject({ kind: "ORDINARY" });
  });

  it("every other refusal of the reservation still refuses the site's call: an account on security hold, a grant no longer valid", async () => {
    for (const refusal of ["RUN_PROVIDER_ACCOUNT_UNAVAILABLE", "INTERNAL_FUNDING_UNAVAILABLE", "REQUEST_OWNER_MISMATCH"]) {
      await expect(call(teamGuard(refusal), true)).rejects.toMatchObject({ message: refusal });
      await expect(search(teamGuard(refusal), true)).rejects.toMatchObject({ message: refusal });
    }
  });

  it("a grant with room reserves the site's call as before", async () => {
    expect(await call(teamGuard(null), true)).toMatchObject({ kind: "INTERNAL" });
  });
});
