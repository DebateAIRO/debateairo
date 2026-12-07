import { describe, expect, it } from "vitest";
import { personWindowsFor } from "@debateai/billing-core";
import {
  CostEnvelopeGuard,
  isMonthWallReached,
  projectedCallCeilingMicros,
  type ModelSpendStore,
  type PersonWindow
} from "@debateai/budget";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, planById } from "@debateai/register";
import { TypedDomainError } from "@debateai/kernel";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";

/**
 * THE MONTH WALL AND THE CALLS IN FLIGHT. A debate sends several calls at once. Each is counted in flight at the most
 * it could cost (every two bytes of its prompt a token, and the whole answer limit), which on a small month is several
 * percent of the month for one call, while a call usually costs well under one percent. The month wall must not read
 * those maximums as money already spent: a debate with a fifth of the month left is not at the wall.
 */

const plans = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
const ANCHOR = new Date("2026-10-01T00:00:00.000Z");
const NOW = new Date("2026-10-20T12:00:00.000Z");
const OWNER = "7e1f6c1a-3b9d-4d5e-8f00-000000000001";
const RUN = "run-1";

const freeMonth: PersonWindow = personWindowsFor(planById(plans, "FREE"), ANCHOR, NOW, 9_500)
  .find((window) => window.scope === "PERSON_MONTH")!;

/** One micro-unit a token, so a projection reads as its token count. */
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** A debate call as it is sent: its prompt, and an answer limit of 8,192 tokens. */
const CALL = Object.freeze({ requestBytes: 10_016, completionTokenCeiling: 8_192 });
const CALL_MAXIMUM = projectedCallCeilingMicros(PRICE, CALL);

function guardAt(monthSpentMicros: number) {
  const store: ModelSpendStore = {
    recordSpend: async () => undefined,
    readRunSpentMicros: async () => 0,
    readRunStorySpentMicros: async () => 0,
    readRunPathRewriteSpentMicros: async () => 0,
    readRunInvestigationReportSpentMicros: async () => 0,
    readDaySpentMicros: async () => 0,
    admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
  };
  return new CostEnvelopeGuard({
    store,
    policy: { perRunCeilingMicros: 10_000_000, dailyCeilingMicros: 100_000_000, perStoryCeilingMicros: 100_000, closingCeilingMicros: 440_000 },
    clock: () => NOW,
    inFlight: createRunInFlight(),
    sharedWall: {
      finishBasisPoints: null,
      persons: { read: async () => [freeMonth] },
      owners: { readRunChargeOwnerRef: async () => OWNER, readOwnerSpentMicros: async () => monthSpentMicros }
    }
  });
}

/** Sends `count` calls of one debate one after another, none answered yet: each stays in flight. */
async function callsInFlight(guard: CostEnvelopeGuard, count: number): Promise<string[]> {
  const outcomes: string[] = [];
  for (let call = 0; call < count; call += 1) {
    const seam = guard.providerSeam({ runId: RUN, price: PRICE, requireReportedUsage: true, phase: "BODY" });
    outcomes.push(await Promise.resolve(seam.assertCallAllowed(CALL)).then(() => "ADMITTED",
      (error: unknown) => isMonthWallReached(error) ? "MONTH_WALL" : error instanceof TypedDomainError ? error.code : "UNTYPED"));
  }
  return outcomes;
}

describe("the month wall with several calls of one debate in flight", () => {
  it("the made-up case: one call's maximum is 4% of the Free month", () => {
    expect(CALL_MAXIMUM * 100).toBe(freeMonth.limitMicros * 4);
  });

  it("a Free month at 80% real use: seven calls in flight at once are all sent, the debate is not paused", async () => {
    const eightyPercent = (freeMonth.limitMicros * 80) / 100;
    expect(await callsInFlight(guardAt(eightyPercent), 7)).toEqual(Array.from({ length: 7 }, () => "ADMITTED"));
  });

  it("a month whose real use is at its limit: no call is sent", async () => {
    expect(await callsInFlight(guardAt(freeMonth.limitMicros), 1)).toEqual(["MONTH_WALL"]);
  });

  it("one micro-unit below the limit: the calls go out while their maximums together stay inside the tolerance", async () => {
    const room = freeMonth.finishOverflowMicros! + 1;
    const fitting = Math.floor(room / CALL_MAXIMUM);
    const outcomes = await callsInFlight(guardAt(freeMonth.limitMicros - 1), fitting + 1);
    expect(outcomes).toEqual([...Array.from({ length: fitting }, () => "ADMITTED"), "MONTH_WALL"]);
  });
});
