// tests/unit/site-paid-admission.test.ts
// A call or a search the site pays for (made again because our passage sweep took its earlier answer, 0253's Continue) is admitted
// outside the person's month wall and the run's own ceiling: a person at the wall who presses Continue is never paused, or shown the
// limit, for work they will not pay for, and the repeat is not counted against the debate's ceiling a second time. Every other call
// is admitted as before. Made-up spend over the real billingPlans v4 row.
import { afterEach, describe, expect, it, vi } from "vitest";
import { personWindowsFor } from "@debateai/billing-core";
import { CostEnvelopeGuard, END_STEP_CEILING_REFUSED, isMonthWallReached, projectedCallCeilingMicros, type ModelSpendEntry, type ModelSpendStore, type PersonAllowanceSource, type PersonWindow } from "@debateai/budget";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, planById } from "@debateai/register";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import type { Pool } from "pg";
import type { ProviderCallRequest, ProviderCostEnvelopeSeam } from "@debateai/providers";
import { createPostgresProviderGateway } from "@debateai/runner";
import { fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { framedFixturePacket } from "../support/framed-packet.js";
import { withStructureRepair } from "@debateai/providers";
import { HAIKU_REF, previewGlmHarness, scriptedRepairGateway } from "../support/lg-a-harness.js";
import { WRAPPED_QUALITY, panelRequest, scoreRequest } from "../support/structure-salvage-shapes.js";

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

describe("the runner's gateway: a call site's allowance for a call the site pays for", () => {
  const PASSED = "TEST_SEAM_REACHED_AFTER_THE_ALLOWANCE";
  const EARLIER = ["0e8c1d2a-1b3c-4d5e-8f60-718293a4b5c6", "1f9d2e3b-2c4d-4e6f-9071-8293a4b5c6d7", "2a0e3f4c-3d5e-4f70-8182-93a4b5c6d7e8"];
  /**
   * The ledger at one call site: the earlier copy's tries (EARLIER) and `ownTries` of this copy. The site's count leaves out the
   * attempts it is handed, as packages/ledger countModelAttempts does with `leaveOut`; the run's own count says 0.
   */
  function ledgerPool(ownTries: number) {
    return {
      query: async (sql: string, values?: readonly unknown[]) => {
        if (sql.includes("debate_deletion.is_leaving")) return { rows: [{ leaving: false }] };
        if (sql.includes("SELECT envelope_basis")) return { rows: [{ envelope_basis: fixtureStructuralCeiling(40) }] };
        if (sql.includes("SELECT count(*)::text") && sql.includes("NOT LIKE 'STORY:%'")) return { rows: [{ count: "0" }] };
        if (sql.includes("SELECT count(*)::text")) {
          const leftOut = sql.includes("attempt_id = ANY ($5::uuid[])") ? (values?.[4] as readonly string[]) : [];
          return { rows: [{ count: String(EARLIER.filter((id) => !leftOut.includes(id)).length + ownTries) }] };
        }
        throw new Error(`UNEXPECTED_QUERY:${sql}`);
      },
      connect: async () => ({
        query: async (sql: string, values?: readonly unknown[]) => {
          if (sql.includes("pg_try_advisory_lock")) return { rows: [{ acquired: true }] };
          if (sql.includes("run_private_content_is_live")) return { rows: [{ run_id: String((values?.[0] as readonly string[])[0]), live: true }] };
          if (sql.includes("pg_advisory_unlock")) return { rows: [{ unlocked: true }] };
          throw new Error(`UNEXPECTED_CLIENT_QUERY:${sql}`);
        },
        release: () => undefined
      })
    } as unknown as Pool;
  }
  /** The gateway over that ledger; its money seam refuses with PASSED, so reaching it means the allowance let the call through. */
  const gatewayOver = (ownTries: number) => createPostgresProviderGateway(ledgerPool(ownTries), {
    endpoint: "http://127.0.0.1:1", model: "test/model", maker: "test-maker",
    buildCostEnvelopeSeam: (): ProviderCostEnvelopeSeam => ({
      assertCallAllowed: () => { throw new TypedDomainError(PASSED, "reached the money seam"); },
      recordCall: () => undefined, assertUsageReported: () => undefined
    })
  });
  const readAgain = (overrides: Partial<ProviderCallRequest> = {}): ProviderCallRequest => ({
    runId: "run:site-paid", subjectItemId: "work:site-paid", callSiteKey: "WEB:read-top:0:2", role: "JUDGE", lane: "served",
    bound: { maxAttempts: 3, tokenCeiling: 64, deadlineMs: 1_000 }, contractHash: "a".repeat(64), providerRef: "provider:test",
    packet: framedFixturePacket("read the page again"), ...overrides
  });
  const tried = (gateway: ReturnType<typeof gatewayOver>, request: ProviderCallRequest) =>
    gateway.call(request).then(() => "SENT", (error: unknown) => error instanceof TypedDomainError ? error.code : "UNTYPED");

  it("the earlier copy's tries at the site do not spend the repeat's allowance; an ordinary call still meets them", async () => {
    // The first copy answered on its last allowed try (3 of 3) before our sweep took the answer.
    expect(await tried(gatewayOver(0), readAgain())).toBe("CALL_BUDGET_EXHAUSTED");
    expect(await tried(gatewayOver(0), readAgain({ sitePaid: true, earlierCopyAttemptIds: EARLIER }))).toBe(PASSED);
    // Without the earlier copy's ids (no book), or on a call that is not the site's, they count as before.
    expect(await tried(gatewayOver(0), readAgain({ sitePaid: true }))).toBe("CALL_BUDGET_EXHAUSTED");
    expect(await tried(gatewayOver(0), readAgain({ earlierCopyAttemptIds: EARLIER }))).toBe("CALL_BUDGET_EXHAUSTED");
  });

  it("the repeat's own tries still spend the allowance, so a repeat that keeps failing stops", async () => {
    expect(await tried(gatewayOver(2), readAgain({ sitePaid: true, earlierCopyAttemptIds: EARLIER }))).toBe(PASSED);
    expect(await tried(gatewayOver(3), readAgain({ sitePaid: true, earlierCopyAttemptIds: EARLIER }))).toBe("CALL_BUDGET_EXHAUSTED");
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

describe("the structure repair of a call the site pays for", () => {
  /** A panel call whose every reply stays broken in form, so it ends for the one copy call (Haiku), which records what it was asked. */
  async function repairAsked(request: ProviderCallRequest): Promise<ProviderCallRequest> {
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: "{\"evidence.quality\": {\"value\": 0.5}}" }, { content: WRAPPED_QUALITY }]);
    const haiku = scriptedRepairGateway(new Error("copy not needed for this test"));
    await withStructureRepair(glm.gateway, { providerRef: HAIKU_REF, gateway: haiku.gateway, bound: { tokenCeiling: 32768, deadlineMs: 1_260_000 } })
      .call(request).catch(() => undefined);
    expect(haiku.requests).toHaveLength(1);
    return haiku.requests[0]!;
  }

  it("is the site's too: sent marked as the site's, with the earlier copies' tries to leave out of its allowance", async () => {
    const held = ["0e8c1d2a-1b3c-4d5e-8f60-718293a4b5c6"];
    const repair = await repairAsked({ ...panelRequest(scoreRequest()), sitePaid: true, earlierCopyAttemptIds: held });
    expect(repair.callSiteKey.startsWith("REPAIR:STRUCTURE:")).toBe(true);
    expect(repair).toMatchObject({ sitePaid: true, earlierCopyAttemptIds: held });
  });

  it("the repair of the person's own call stays the person's, as before", async () => {
    const repair = await repairAsked(panelRequest(scoreRequest()));
    expect(repair.sitePaid).toBeUndefined();
    expect(repair.earlierCopyAttemptIds).toBeUndefined();
  });
});

describe("a site-paid call beside a story at its real-spend limit", () => {
  const STORY_LIMIT = 100_000;
  const alarmsIn = (spy: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): Record<string, unknown>[] =>
    spy.mock.calls.map((line) => String(line[0])).filter((line) => line.includes(TEAM_ALARM_KIND))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  afterEach(() => { vi.restoreAllMocks(); });

  /** One run whose debate is at its own ceiling, whose person is at the month wall, and whose story has really spent `storySpent`. */
  function guardBeside(storySpent: number, inFlight: ReturnType<typeof createRunInFlight>) {
    const store: ModelSpendStore = {
      recordSpend: async () => undefined,
      readRunSpentMicros: async () => RUN_CEILING,
      readRunStorySpentMicros: async () => storySpent,
      readRunStoryUnansweredMicros: async () => 0,
      readDaySpentMicros: async () => 0,
      admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
    };
    return new CostEnvelopeGuard({
      store, policy: { perRunCeilingMicros: RUN_CEILING, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: STORY_LIMIT, closingCeilingMicros: 440_000 },
      clock: () => NOW, inFlight,
      sharedWall: { finishBasisPoints: null, persons: allowance,
        owners: { readRunChargeOwnerRef: async () => OWNER, readOwnerSpentMicros: async (_owner, from) => from.getTime() === MONTH.periodStart.getTime() ? MONTH.limitMicros : 0 } }
    });
  }
  const storyCall = (guard: CostEnvelopeGuard, projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>) =>
    guard.storySeam({ runId: "run-1", price: PRICE, requireReportedUsage: true }).assertCallAllowed(projection);

  it("the site-paid call is admitted, held in flight apart from the story's own count; the ordinary story call is refused by real spend", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const inFlight = createRunInFlight();
    const guard = guardBeside(STORY_LIMIT, inFlight);
    const sitePaid = guard.providerSeam({ runId: "run-1", price: PRICE, requireReportedUsage: true, phase: "BODY", sitePaid: true });
    expect(await outcome(sitePaid.assertCallAllowed(PROJECTION))).toBe("ADMITTED");
    // Held for the runner, not the run: the debate's own calls and the story's runaway guard see none of it.
    expect(inFlight.projectedMicros("run-1")).toBe(0n);
    expect(inFlight.projectedMicrosAll()).toBe(BigInt(projectedCallCeilingMicros(PRICE, PROJECTION)));
    expect(await outcome(storyCall(guard, PROJECTION))).toBe("STORY_COST_ENVELOPE_REACHED");
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ alarm: END_STEP_CEILING_REFUSED, code: "STORY_COST_ENVELOPE_REACHED",
      reason: "REAL_SPEND_REACHED", ceiling: "STORY", runId: "run-1", spentMicros: STORY_LIMIT, inFlightMicros: 0 })]);
    // The debate's own ordinary call still meets the run's worst-case ceiling.
    expect(await outcome(call(guard, false))).toBe("RUN_COST_ENVELOPE_MONEY_REACHED");
    sitePaid.releaseInFlight?.();
    expect(inFlight.projectedMicrosAll()).toBe(0n);
  });

  it("one unit of real spend short of the limit, the same story call is admitted by real spend, though its worst case passes the limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const guard = guardBeside(STORY_LIMIT - 1, createRunInFlight());
    const projection = { requestBytes: 8_000, completionTokenCeiling: 640 };
    expect(projectedCallCeilingMicros(PRICE, projection)).toBeGreaterThan(1);
    expect(await outcome(storyCall(guard, projection))).toBe("ADMITTED");
  });
});
