import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { RUN_LEVEL_SPEND_STOP_CODES, TypedDomainError, isRunLevelSpendStop } from "@debateai/kernel";
import { PROVIDER_COST_ENVELOPE_REFUSAL_CODES } from "@debateai/providers";
import { SERVE_DISCLOSURE_BODY_STOPS, SERVE_DISCLOSURE_SERVE_STOPS } from "@debateai/db";
import { AnswerWritingStopSchema, ArguingStopSchema } from "@debateai/contract";
import {
  CostEnvelopeGuard,
  projectedCallCeilingMicros,
  type InFlightSpend,
  type RunOwnerSpendReader
} from "@debateai/budget";
import { endGameAttackKey } from "@debateai/story";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import {
  ENVELOPE_STOP_CODES,
  ENVELOPE_STOP_REASONS,
  FIRST_POSITION_CALL_SITE_KEY,
  envelopeStopKind,
  expansionPhaseStop,
  firstCallCeilingFailure,
  panelSpendStop,
  plansUnresolvedPersonAllowance,
  providerCallCostEnvelopePhase,
  providerCallSharedWall,
  reviewFailureOutcome,
  serveLoopStopOf
} from "../../apps/runner/src/index.js";

/**
 * B9b (budget spec §2.9, paid-plans spec §2.4.1) — A PERSON'S ALLOWANCE STOPS THE ARGUING, NEVER THE DEBATE.
 * Its own stop kind (ALLOWANCE) and its own reason, so the operator is never sent to lift the wrong limit
 * (ruling R-C); a stop in every run-body phase; never the first call's failure, because the first position's
 * own call is never walled.
 */
const PERSON = () => new TypedDomainError("PERSON_ALLOWANCE_REACHED", "x");

describe("B9b · the person's allowance is a stop kind of its own", () => {
  it("maps to ALLOWANCE and lifts as itself", () => {
    expect(envelopeStopKind(PERSON())).toBe("ALLOWANCE");
    expect(ENVELOPE_STOP_CODES.PERSON_ALLOWANCE_REACHED).toBe("ALLOWANCE");
    expect(ENVELOPE_STOP_REASONS.ALLOWANCE).toBe("PERSON_ALLOWANCE_REACHED");
  });

  it("stops authoring, expansion, reviewing and the first root's panel instead of failing the run", () => {
    expect(expansionPhaseStop(PERSON())).toBe("ALLOWANCE");
    expect(reviewFailureOutcome(PERSON())).toEqual({ kind: "BUDGET_STOP", stop: "ALLOWANCE" });
    expect(panelSpendStop(PERSON(), "AUTHOR_ONLY")).toBe("ALLOWANCE");
    expect(panelSpendStop(PERSON(), "TRAVEL")).toBeNull();
  });

  it("is never the first call's ceiling failure, nor is the site's day", () => {
    expect(firstCallCeilingFailure(PERSON())).toBeNull();
    expect(firstCallCeilingFailure(new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "x"))).toBeNull();
  });

  it("travels untouched through the panel and the gateway's retry loop", () => {
    expect(RUN_LEVEL_SPEND_STOP_CODES).toContain("PERSON_ALLOWANCE_REACHED");
    expect(isRunLevelSpendStop(PERSON())).toBe(true);
    expect(PROVIDER_COST_ENVELOPE_REFUSAL_CODES).toContain("PERSON_ALLOWANCE_REACHED");
  });

  it("names a serve stop, and the owner's disclosure row and read can carry it", () => {
    expect(serveLoopStopOf(PERSON())).toBe("ALLOWANCE");
    expect(SERVE_DISCLOSURE_BODY_STOPS).toContain("ALLOWANCE");
    expect(SERVE_DISCLOSURE_SERVE_STOPS).toContain("ALLOWANCE");
    expect(ArguingStopSchema.parse("ALLOWANCE")).toBe("ALLOWANCE");
    expect(AnswerWritingStopSchema.parse("ALLOWANCE")).toBe("ALLOWANCE");
  });
});

describe("B9b · which calls the shared wall measures", () => {
  it.each([
    ["the first position's own call", { role: "JUDGE", lane: "served", callSiteKey: FIRST_POSITION_CALL_SITE_KEY }, "EXEMPT"],
    ["the first root's panel seat", { role: "JUDGE", lane: "served", callSiteKey: "PANEL:root:provider:b" }, "APPLY"],
    ["the secondary root", { role: "JUDGE", lane: "served", callSiteKey: "JUDGE:root:secondary" }, "APPLY"],
    ["an expansion leg", { role: "JUDGE", lane: "served", callSiteKey: "JUDGE:critic:root0:r1:p0" }, "APPLY"],
    ["a review", { role: "JUDGE", lane: "served", callSiteKey: "JUDGE:review:node-1" }, "APPLY"],
    ["the answer-writer", { role: "SYNTHESIZER", lane: "served", callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1" }, "EXEMPT"],
    ["the answer's checker", { role: "EVALUATOR", lane: "served", callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1" }, "EXEMPT"],
    ["an attack on the end game", { role: "EVALUATOR", lane: "served", callSiteKey: "ENDGAME:ATTACK:1" }, "EXEMPT"],
    ["an attack's structure repair", { role: "EVALUATOR", lane: "served", callSiteKey: "REPAIR:STRUCTURE:ENDGAME:ATTACK:2:turn:1" }, "EXEMPT"],
    ["the first call of a leftover", { role: "JUDGE", lane: "served", callSiteKey: "LEFTOVER:ATTACK:1" }, "EXEMPT"],
    ["a leftover's reply", { role: "JUDGE", lane: "served", callSiteKey: "LEFTOVER:REPLY:3" }, "EXEMPT"],
    ["a leftover's structure repair", { role: "JUDGE", lane: "served", callSiteKey: "REPAIR:STRUCTURE:LEFTOVER:REPLY:3" }, "EXEMPT"],
    ["the story", { role: "SYNTHESIZER", lane: "story", callSiteKey: "STORY:STORYTELLER:1" }, "EXEMPT"],
    ["the evaluator add-on", { role: "JUDGE", lane: "evaluator", callSiteKey: "evaluator.grade-judge-output.v1" }, "EXEMPT"]
  ] as const)("%s → %s", (_name, request, expected) => {
    expect(providerCallSharedWall(request)).toBe(expected);
  });

  it("the end game's calls, its attackers' too, are the answer's own money (SERVE), on every turn", () => {
    for (const [role, keys] of [["SYNTHESIZER", ["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:9"]],
      ["EVALUATOR", ["POST_COMPOSE_R9:EVALUATOR:1", endGameAttackKey(1, 0), endGameAttackKey(3, 2)]]] as const) {
      for (const callSiteKey of keys) for (const key of [callSiteKey, `REPAIR:STRUCTURE:${callSiteKey}`]) {
        expect(providerCallCostEnvelopePhase({ role, lane: "served", callSiteKey: key }), key).toBe("SERVE");
      }
    }
    // A path's answer so far stays the debate's.
    expect(providerCallCostEnvelopePhase({ role: "SYNTHESIZER", lane: "served", callSiteKey: "PATH_OUTCOME:WRITER:1:1" })).toBe("BODY");
  });

  it("a leftover's two calls are the debate's money, as the rounds held back for them were: never the answer's own", () => {
    for (const callSiteKey of ["LEFTOVER:ATTACK:1", "LEFTOVER:REPLY:3", "REPAIR:STRUCTURE:LEFTOVER:ATTACK:3"]) {
      const request = { role: "JUDGE", lane: "served", callSiteKey } as const;
      expect([providerCallCostEnvelopePhase(request), providerCallSharedWall(request)], callSiteKey).toEqual(["BODY", "EXEMPT"]);
    }
  });

  it("is the primary root author's own call site", () => {
    expect(FIRST_POSITION_CALL_SITE_KEY).toBe("JUDGE");
  });
});

describe("B9b · the shipped runner builds the wall from exactly what A20 allows it to read", () => {
  /**
   * Side-by-side spec §13 (S14): the wall is built by the runner's site reads (`readRunnerSiteContext`,
   * apps/runner/src/run-settings.ts), the one function main.ts, the preview practice and check-version's runner half
   * share; main.ts calls it with its money in-flight counter. The pins below read that function's body.
   */
  const siteReads = async (): Promise<string> => {
    const loader = await readFile(new URL("../../apps/runner/src/run-settings.ts", import.meta.url), "utf8");
    const start = loader.indexOf("export async function readRunnerSiteContext(");
    const end = loader.indexOf("export async function declaredContractHashRefusals(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return loader.slice(start, end);
  };
  const mainSource = () => readFile(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8");

  it("reads the costEnvelopePolicy band and the billingPlans row and the owner's windows, never billingPolicy", async () => {
    const main = await mainSource();
    const site = await siteReads();
    expect(main).toContain("const { site: runnerSite } = await readRunnerSiteContext({ pool, environment, moneyInFlight });");
    // The band's one reader (B1), never the members re-derived here. The band switches only the site-day half.
    expect(site).toContain("const envelopeBand = costEnvelopePolicy === null ? null : costEnvelopeBand(costEnvelopePolicy);");
    expect(site).toContain("finishBasisPoints: envelopeBand === null ? null : envelopeBand.finishBasisPoints");
    expect(site).toContain("closeBasisPoints: envelopeBand === null ? 10_000 : envelopeBand.closeBasisPoints");
    // The plans are read whenever hosted, band or no band, so the person half never depends on the band (R-19).
    expect(site).toContain("const billingPlans = costEnvelopePolicy === null ? null : await readBillingPlans(pool, environment.REGISTER_VERSION)");
    expect(site).toContain("owners: modelSpendStore");
    for (const source of [main, site]) {
      expect(source).not.toContain("readBillingPolicy");
      expect(source).not.toContain("assertBillingReady");
      // No SQL of its own over billing's schema: the owner comes through the spend store.
      expect(source).not.toMatch(/(?:FROM|JOIN|INTO|UPDATE)\s+billing\./iu);
    }
  });

  it("hands the guard the wall it built, so a hosted run is walled mid-run and not only by its own ceiling", async () => {
    const main = await mainSource();
    const site = await siteReads();
    // Side-by-side spec §13 (S6): the site's money hands its one store and its one wall to every version's guard; the
    // loader builds each guard over them (the same cut tests/unit/m7-story-margin.test.ts makes). S14: that money is
    // built by the site reads, never by main.ts itself.
    expect(main).not.toContain("new CostEnvelopeGuard(");
    expect(main).not.toContain("new PostgresModelSpendStore(");
    const money = site.slice(site.indexOf("money: costEnvelopePolicy === null ? null : Object.freeze({"), site.indexOf("return Object.freeze({\n    site: runnerSite,"));
    expect(money).toContain("store: modelSpendStore,");
    expect(money).toContain("...(sharedWallTerms === null ? {} : { sharedWall: sharedWallTerms })");
    const loader = await readFile(new URL("../../apps/runner/src/run-settings.ts", import.meta.url), "utf8");
    expect(loader.split("new CostEnvelopeGuard(")).toHaveLength(2);
    const guard = loader.slice(loader.indexOf("new CostEnvelopeGuard({"), loader.indexOf("const loaded: RunnerVersionSettings"));
    expect(guard).toContain("store: money.store,");
    expect(guard).toContain("...(money.sharedWall === undefined ? {} : { sharedWall: money.sharedWall })");
    expect(guard).toContain("inFlight: money.inFlight");
    // The wall is built whenever hosted: its switch is the policy row, never the band.
    expect(site).toContain("const sharedWallTerms = costEnvelopePolicy === null");
    expect(site).not.toContain("const sharedWallTerms = envelopeBand === null");
  });

  it("fails the person wall closed when the register version sealed no billingPlans, and says so once at boot", async () => {
    const site = await siteReads();
    expect(site).toContain("? plansUnresolvedPersonAllowance()");
    expect(site).toContain("if (costEnvelopePolicy !== null && billingPlans === null) {");
    expect(site).toContain('console.warn(JSON.stringify({ kind: "DEBATEAI_PERSON_WALL", event: "PLANS_UNRESOLVED" }));');
    // The open source (no person windows at all) is never what a missing plans row falls back to.
    expect(site).not.toContain("NO_PERSON_ALLOWANCE");
    expect(await mainSource()).not.toContain("NO_PERSON_ALLOWANCE");
  });

  it("takes the allowance source from billing-core, over the read-only port that never writes (R-1, R-12)", async () => {
    const loader = await readFile(new URL("../../apps/runner/src/run-settings.ts", import.meta.url), "utf8");
    const site = await siteReads();
    expect(loader).toContain('import { BillingPersonAllowanceSource, FundingAwarePersonAllowanceSource } from "@debateai/billing-core";');
    expect(site).toContain("new BillingPersonAllowanceSource({");
    expect(site).toContain("entitlements: new EntitlementRepository(pool).readOnlyPort(),");
    // The full repository (whose `current` lazily appends a Free sign-up) is never handed to the runner's source.
    expect(site).not.toMatch(/entitlements:\s*new EntitlementRepository\(pool\)\s*[,}]/u);
    for (const source of [loader, await mainSource()]) {
      expect(source).not.toMatch(/import\s*\{[^}]*BillingPersonAllowanceSource[^}]*\}\s*from\s*"@debateai\/db"/u);
    }
    const manifest = JSON.parse(await readFile(new URL("../../apps/runner/package.json", import.meta.url), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies["@debateai/billing-core"]).toBe("workspace:*");
  });
});

describe("B9b · the person wall fails closed when the runner cannot read the plans (ruling R-19)", () => {
  // B6 writes a charge scope only when hosted billing is on, so a run that HAS one was admitted and charged
  // against windows. A runner whose register version lacks billingPlans, or lacks the band too (a mismatched
  // REGISTER_VERSION, a staggered restart), must not then argue unbounded by the person's allowance.
  const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
  const owners = (ownerRef: string | null): RunOwnerSpendReader => ({
    readRunChargeOwnerRef: async () => ownerRef,
    readOwnerSpentMicros: async () => 0
  });
  const decide = (ownerRef: string | null, finishBasisPoints: number | null = 11_500): Promise<string> => new CostEnvelopeGuard({
    store: {
      recordSpend: async () => undefined,
      readRunSpentMicros: async () => 0,
      readRunStorySpentMicros: async () => 0,
      readDaySpentMicros: async () => 0,
      admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
    },
    policy: { perRunCeilingMicros: 250_000, dailyCeilingMicros: 2_000_000 },
    sharedWall: { finishBasisPoints, persons: plansUnresolvedPersonAllowance(), owners: owners(ownerRef) }
  }).providerSeam({ runId: "run-b9b", price: PRICE, requireReportedUsage: true, phase: "BODY" })
    .assertCallAllowed({ requestBytes: 800, completionTokenCeiling: 64 })
    .then(() => "ADMITTED", (error: unknown) => (error instanceof TypedDomainError ? error.code : "UNTYPED"));

  it("refuses every walled call of a run billing pinned an owner on, as that person's allowance", async () => {
    expect(await decide("owner-b9b")).toBe("PERSON_ALLOWANCE_REACHED");
  });

  it("never touches a run with no charge scope", async () => {
    expect(await decide(null)).toBe("ADMITTED");
  });

  it("still fails closed when the runner's register version has no band either (no site-day wall)", async () => {
    // The wall the shipped runner builds on a version without the band: finishBasisPoints null, no plans.
    expect(await decide("owner-b9b", null)).toBe("PERSON_ALLOWANCE_REACHED");
    expect(await decide(null, null)).toBe("ADMITTED");
  });
});

/**
 * Parallel AI calls (spec 2026-10-12 §3.5), Task 8 — THE MONEY SEAM COUNTS THE CALLS IN FLIGHT. A charge is written
 * only after its call, so with several calls of one debate in flight each would read the same spent total. The seam
 * now registers its own call's projected maximum before it reads anything, and adds every OTHER call of the run in
 * flight to the run's spend, and every other call of the runner in flight to the site's day. A person's windows add
 * the run's own other calls in flight only (never a stranger's debate).
 */
describe("Parallel calls · the money seam adds the calls in flight", () => {
  const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
  const PROJECTION = Object.freeze({ requestBytes: 800, completionTokenCeiling: 64 });
  const P = projectedCallCeilingMicros(PRICE, PROJECTION);
  const RUN_CEILING = 250_000;
  const RUN = "run-inflight";

  function guardOver(input: {
    readonly runSpent?: number;
    readonly daySpent?: number;
    readonly ownerSpent?: number;
    readonly ownerLimit?: number;
    readonly inFlight?: InFlightSpend;
    readonly slowReads?: boolean;
    readonly onRecordSpend?: () => void;
  }) {
    const read = async (value: number) => {
      if (input.slowReads === true) await new Promise((resolve) => setTimeout(resolve, 0));
      return value;
    };
    return new CostEnvelopeGuard({
      store: {
        recordSpend: async () => { await new Promise((resolve) => setTimeout(resolve, 0)); input.onRecordSpend?.(); },
        readRunSpentMicros: () => read(input.runSpent ?? 0),
        readRunStorySpentMicros: async () => 0,
        readDaySpentMicros: () => read(input.daySpent ?? 0),
        admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
      },
      policy: { perRunCeilingMicros: RUN_CEILING, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 50_000 },
      sharedWall: {
        finishBasisPoints: 10_000,
        persons: {
          read: async () => input.ownerLimit === undefined ? [] : [{
            scope: "PERSON_MONTH" as const,
            limitMicros: input.ownerLimit,
            periodStart: new Date(0),
            resetsAt: new Date(8_640_000_000_000),
            finishBasisPoints: 10_000,
            closeBasisPoints: 10_000
          }]
        },
        owners: {
          readRunChargeOwnerRef: async () => (input.ownerLimit === undefined ? null : "owner-inflight"),
          readOwnerSpentMicros: async () => input.ownerSpent ?? 0
        }
      },
      ...(input.inFlight === undefined ? {} : { inFlight: input.inFlight })
    });
  }
  const seamOf = (guard: CostEnvelopeGuard, runId = RUN) =>
    guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase: "BODY" });
  const outcome = (promise: Promise<unknown>): Promise<string> =>
    promise.then(() => "ADMITTED", (error: unknown) => (error instanceof TypedDomainError ? error.code : String(error)));

  it("refuses a call that fits alone but not beside another call of the run in flight", async () => {
    const runSpent = RUN_CEILING - 2 * P + 1;
    expect(await outcome(seamOf(guardOver({ runSpent, inFlight: createRunInFlight() })).assertCallAllowed(PROJECTION)))
      .toBe("ADMITTED");
    const inFlight = createRunInFlight();
    const other = inFlight.begin(RUN, BigInt(P));
    expect(await outcome(seamOf(guardOver({ runSpent, inFlight })).assertCallAllowed(PROJECTION)))
      .toBe("RUN_COST_ENVELOPE_MONEY_REACHED");
    // The refused call released its own projection; the other call is still counted.
    expect(inFlight.projectedMicros(RUN)).toBe(BigInt(P));
    other();
    // Another run's call in flight is not this run's spend.
    inFlight.begin("run-other", BigInt(P));
    expect(await outcome(seamOf(guardOver({ runSpent, inFlight })).assertCallAllowed(PROJECTION)))
      .toBe("ADMITTED");
  });

  it("admits exactly one of two calls of the run that both read the same spent total", async () => {
    const inFlight = createRunInFlight();
    const guard = guardOver({ runSpent: RUN_CEILING - 2 * P + 1, inFlight, slowReads: true });
    const results = await Promise.all([
      outcome(seamOf(guard).assertCallAllowed(PROJECTION)),
      outcome(seamOf(guard).assertCallAllowed(PROJECTION))
    ]);
    expect(results.filter((result) => result === "ADMITTED")).toHaveLength(1);
    expect(inFlight.attempts(RUN)).toBe(1);
  });

  it("holds the call's projection from admission until its charge is written, then releases it", async () => {
    const inFlight = createRunInFlight();
    const duringWrite: bigint[] = [];
    const seam = seamOf(guardOver({ inFlight, onRecordSpend: () => duringWrite.push(inFlight.projectedMicros(RUN)) }));
    await seam.assertCallAllowed(PROJECTION);
    expect(inFlight.projectedMicros(RUN)).toBe(BigInt(P));
    expect(inFlight.projectedMicrosAll()).toBe(BigInt(P));
    await seam.recordCall({
      providerRef: "provider:test",
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      projection: PROJECTION
    });
    expect(duringWrite).toEqual([BigInt(P)]);
    expect(inFlight.attempts(RUN)).toBe(0);
    expect(inFlight.projectedMicrosAll()).toBe(0n);
  });

  it("releases a call that produced no charge: at the next attempt, and when the gateway's call ends", async () => {
    const inFlight = createRunInFlight();
    const seam = seamOf(guardOver({ inFlight }));
    await seam.assertCallAllowed(PROJECTION);
    // A transport failure: no recordCall, then the retry's own admission.
    await seam.assertCallAllowed(PROJECTION);
    expect(inFlight.attempts(RUN)).toBe(1);
    expect(inFlight.projectedMicros(RUN)).toBe(BigInt(P));
    seam.releaseInFlight?.();
    seam.releaseInFlight?.();
    expect(inFlight.attempts(RUN)).toBe(0);
    expect(inFlight.projectedMicrosAll()).toBe(0n);
  });

  it("adds every other call of the runner in flight to the site's day", async () => {
    const daySpent = 2_000_000 - 2 * P + 1;
    expect(await outcome(seamOf(guardOver({ daySpent, inFlight: createRunInFlight() })).assertCallAllowed(PROJECTION)))
      .toBe("ADMITTED");
    const inFlight = createRunInFlight();
    inFlight.begin("run-other", BigInt(P));
    expect(await outcome(seamOf(guardOver({ daySpent, inFlight })).assertCallAllowed(PROJECTION)))
      .toBe("DAILY_COST_ENVELOPE_REACHED");
    // The wall's refusal released the call's own projection too.
    expect(inFlight.projectedMicros(RUN)).toBe(0n);
    expect(inFlight.projectedMicrosAll()).toBe(BigInt(P));
  });

  it("adds the run's own other calls in flight to the person's windows, and never a stranger's", async () => {
    const ownerLimit = 1_000_000;
    const ownerSpent = ownerLimit - 2 * P + 1;
    const stranger = createRunInFlight();
    stranger.begin("run-of-someone-else", BigInt(P));
    expect(await outcome(seamOf(guardOver({ ownerSpent, ownerLimit, inFlight: stranger })).assertCallAllowed(PROJECTION)))
      .toBe("ADMITTED");
    const sameRun = createRunInFlight();
    sameRun.begin(RUN, BigInt(P));
    expect(await outcome(seamOf(guardOver({ ownerSpent, ownerLimit, inFlight: sameRun })).assertCallAllowed(PROJECTION)))
      .toBe("PERSON_ALLOWANCE_REACHED");
  });

  it("never counts the story's calls, which spend their own envelope", async () => {
    const inFlight = createRunInFlight();
    const story = guardOver({ inFlight }).storySeam({ runId: RUN, price: PRICE, requireReportedUsage: true });
    await story.assertCallAllowed(PROJECTION);
    expect(inFlight.attempts(RUN)).toBe(0);
    expect(inFlight.projectedMicrosAll()).toBe(0n);
  });

  it("refuses a counter it could not ask", () => {
    expect(() => guardOver({ inFlight: { begin: () => () => undefined } as unknown as InFlightSpend }))
      .toThrow("COST_ENVELOPE_GUARD_INPUT_INVALID");
  });
});
