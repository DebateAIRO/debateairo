import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CostEnvelopeGuard,
  END_STEP_CEILING_REFUSED,
  REAL_SPEND_IN_FLIGHT_ROOM_CEILINGS,
  decideRealSpendEnvelope,
  decideRunCostEnvelope,
  projectedCallCeilingMicros,
  type ListFallbackNote,
  type ModelSpendEntry,
  type ModelSpendStore,
  type ProviderTargetPrice
} from "@debateai/budget";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import { closeInvestigation } from "../../apps/runner/src/investigation-close.js";
import {
  closingOf, deepChain, investigationInput, memoryReports, settingsOver, team
} from "../support/investigation-close-world.js";

/**
 * The end-of-debate ceilings (the story's, a dig's rewrite and climb, the report family's plan reserves) admit a call while what
 * the step has REALLY spent is below the ceiling; a runaway guard keeps real spend plus the worst case of the step's calls in
 * flight within twice the ceiling. The figures below are the live ones: the story's 50,000 with its 20% overrun (60,000), Free's
 * report reserve of 50,000, and the reviewed list prices of the models that sit in those seats.
 */

const HAIKU: ProviderTargetPrice = Object.freeze({ inputMicrosPerMillionTokens: 100_000, outputMicrosPerMillionTokens: 500_000 });
const GLM: ProviderTargetPrice = Object.freeze({ inputMicrosPerMillionTokens: 150_000, outputMicrosPerMillionTokens: 500_000,
  reportedCostMember: "estimated_cost" as const });
const DEEPSEEK: ProviderTargetPrice = Object.freeze({ inputMicrosPerMillionTokens: 200_000, outputMicrosPerMillionTokens: 600_000,
  reportedCostMember: "estimated_cost" as const });
const MIMO: ProviderTargetPrice = Object.freeze({ inputMicrosPerMillionTokens: 430_000, outputMicrosPerMillionTokens: 870_000,
  reportedCostMember: "estimated_cost" as const });
/** The end-of-debate request line: (195,904 / 2) + 2,048 = 100,000 tokens. */
const LINE_BYTES = 195_904;
/** The live story row: 50,000 with a 2,000 basis-point overrun, so 60,000. */
const LIVE_STORY_POLICY = Object.freeze({ perRunCeilingMicros: 3_000_000, dailyCeilingMicros: 10_000_000,
  perStoryCeilingMicros: 50_000, perStoryOverrunBasisPoints: 2_000, serveReserveBasisPoints: 3_000, serveOverrunBasisPoints: 2_000 });
const STORY_CEILING = 60_000;

/** A store whose STORY and PATH_REWRITE totals are what the test charged (or a starting figure). */
function memoryStore(start: Readonly<{ story?: number; rewrite?: number }> = {}) {
  const rows: ModelSpendEntry[] = [];
  const sum = (sources: readonly string[], base: number) => rows.filter((row) => sources.includes(row.spendSource))
    .reduce((total, row) => total + row.chargeMicros, base);
  const store: ModelSpendStore = {
    recordSpend: async (entry) => { rows.push(entry); },
    recordSpendBasis: async () => true,
    readRunSpentMicros: async () => 0,
    readRunStorySpentMicros: async () => sum(["STORY", "STORY_UNANSWERED"], start.story ?? 0),
    readRunPathRewriteSpentMicros: async () => sum(["PATH_REWRITE"], start.rewrite ?? 0),
    readDaySpentMicros: async () => 0,
    admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
  };
  return { store, rows };
}

function guardOver(store: ModelSpendStore, notes: ListFallbackNote[] = []) {
  return new CostEnvelopeGuard({ store, policy: LIVE_STORY_POLICY, clock: () => new Date("2026-12-11T10:00:00.000Z"),
    reportListFallback: (note) => { notes.push(note); } });
}

const seamOf = (guard: CostEnvelopeGuard, price: ProviderTargetPrice) =>
  guard.storySeam({ runId: "run-1", price, requireReportedUsage: true });

/**
 * Admits one call and charges it at `realMicros`, as the gateway does after the reply: the vendor's counts are set so their list price
 * is exactly that (output tokens at 500,000 micros per million, the output price of every price this test charges through it).
 */
async function callCosting(guard: CostEnvelopeGuard, price: ProviderTargetPrice, projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>,
  realMicros: number): Promise<void> {
  const seam = seamOf(guard, price);
  const admission = await seam.assertCallAllowed(projection);
  await seam.recordCall({ providerRef: "ref", usage: { prompt_tokens: 0, completion_tokens: realMicros * 2 },
    ...(admission === undefined ? {} : { admission }), projection, attemptId: "a1" });
  seam.releaseInFlight?.();
}

const alarmsIn = (spy: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): Record<string, unknown>[] =>
  spy.mock.calls.map((call: readonly unknown[]) => String(call[0]))
    .filter((line: string) => line.includes(TEAM_ALARM_KIND)).map((line: string) => JSON.parse(line) as Record<string, unknown>);

afterEach(() => { vi.restoreAllMocks(); });

describe("the real-spend rule", () => {
  it("admits while real spend is below the ceiling; the guard keeps real spend plus the calls in flight within twice the ceiling", () => {
    expect(REAL_SPEND_IN_FLIGHT_ROOM_CEILINGS).toBe(1);
    const at = (spentMicros: number, inFlightMicros: number, projectedMicros: number) =>
      decideRealSpendEnvelope({ spentMicros, inFlightMicros, projectedMicros, ceilingMicros: STORY_CEILING });
    expect(at(59_999, 0, 60_001)).toMatchObject({ kind: "WITHIN" });
    expect(at(60_000, 0, 1)).toMatchObject({ kind: "WOULD_CROSS", reason: "REAL_SPEND_REACHED" });
    expect(at(59_999, 0, 60_002)).toMatchObject({ kind: "WOULD_CROSS", reason: "RUNAWAY_GUARD" });
    expect(at(10_000, 50_000, 60_001)).toMatchObject({ kind: "WOULD_CROSS", reason: "RUNAWAY_GUARD" });
  });
});

describe("the story's ceiling under the live 60,000", () => {
  // Paid storyteller, Haiku at 81,920 out on a request at the line: 9,796 + 40,960 = 50,756.
  const paidWriter = { requestBytes: LINE_BYTES, completionTokenCeiling: 81_920 };
  // Round two on about 100 KB of material: the material, the draft and the problems, about 172 KB: 8,600 + 40,960 = 49,560.
  const roundTwo = { requestBytes: 172_000, completionTokenCeiling: 81_920 };

  it("one Paid writer call at its real cost, then round two, a repair and a late retry on about 100 KB: all admitted", async () => {
    expect(projectedCallCeilingMicros(HAIKU, paidWriter)).toBe(50_756);
    expect(projectedCallCeilingMicros(HAIKU, roundTwo)).toBe(49_560);
    const { store, rows } = memoryStore();
    const guard = guardOver(store);
    await callCosting(guard, HAIKU, paidWriter, 6_100);
    await callCosting(guard, GLM, { requestBytes: 120_000, completionTokenCeiling: 16_384 }, 6_500);
    // What the old rule said of round two: 12,600 + 49,560 = 62,160 > 60,000, refused.
    expect(decideRunCostEnvelope({ spentMicros: 12_600, projectedMicros: 49_560, ceilingMicros: STORY_CEILING }).kind).toBe("WOULD_CROSS");
    await callCosting(guard, HAIKU, roundTwo, 6_400);
    // A repair inside round two (its packet carries the draft and the issues), and a late retry of the whole story after it.
    await callCosting(guard, HAIKU, roundTwo, 5_900);
    await callCosting(guard, HAIKU, paidWriter, 6_100);
    expect(rows.reduce((total, row) => total + row.chargeMicros, 0)).toBe(31_000);
  });

  it("admits a DeepSeek backup writer with nothing spent, though its worst case (68,743) is past the ceiling", async () => {
    const backup = { requestBytes: LINE_BYTES, completionTokenCeiling: 81_920 };
    expect(projectedCallCeilingMicros(DEEPSEEK, backup)).toBe(68_743);
    const { store } = memoryStore();
    await expect(seamOf(guardOver(store), DEEPSEEK).assertCallAllowed(backup)).resolves.toBeUndefined();
  });

  it("refuses a call once the story's real spend has reached the ceiling, and records the refusal as a team alarm", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { store } = memoryStore({ story: 60_000 });
    await expect(seamOf(guardOver(store), HAIKU).assertCallAllowed({ requestBytes: 2_000, completionTokenCeiling: 1_000 }))
      .rejects.toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ alarm: END_STEP_CEILING_REFUSED, code: "STORY_COST_ENVELOPE_REACHED",
      reason: "REAL_SPEND_REACHED", ceiling: "STORY", runId: "run-1", spentMicros: 60_000, inFlightMicros: 0, projectedMicros: 600,
      ceilingMicros: 60_000 })]);
  });

  it("stops a loop: calls of 7,000 each are admitted nine times, the tenth is refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { store } = memoryStore();
    const guard = guardOver(store);
    let admitted = 0;
    for (let call = 0; call < 20; call += 1) {
      try {
        await callCosting(guard, HAIKU, { requestBytes: 60_000, completionTokenCeiling: 16_384 }, 7_000);
        admitted += 1;
      } catch (error) {
        expect(error).toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
        break;
      }
    }
    expect(admitted).toBe(9);
  });

  it("stops a loop of calls sent at once: two Paid writer calls may be in flight, the third is refused by the runaway guard", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { store } = memoryStore();
    const guard = guardOver(store);
    const first = seamOf(guard, HAIKU);
    const second = seamOf(guard, HAIKU);
    const third = seamOf(guard, HAIKU);
    await expect(first.assertCallAllowed(paidWriter)).resolves.toBeUndefined();
    // 50,756 in flight + 50,756 = 101,512, within 120,000.
    await expect(second.assertCallAllowed(paidWriter)).resolves.toBeUndefined();
    // 101,512 in flight + 50,756 = 152,268, past 120,000.
    await expect(third.assertCallAllowed(paidWriter)).rejects.toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ reason: "RUNAWAY_GUARD", inFlightMicros: 101_512, projectedMicros: 50_756 })]);
    // Once the first has settled, a new call fits again.
    first.releaseInFlight?.();
    await expect(third.assertCallAllowed(paidWriter)).resolves.toBeUndefined();
  });

  it("the dig's rewrite keeps the same rule: a MiMo backup checker is admitted with nothing spent, refused by the guard near the ceiling", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const check = { requestBytes: LINE_BYTES, completionTokenCeiling: 32_768 };
    expect(projectedCallCeilingMicros(MIMO, check)).toBe(70_629);
    const rewriteSeam = (spent: number) => guardOver(memoryStore({ rewrite: spent }).store)
      .pathRewriteSeam({ runId: "dig-1", price: MIMO, requireReportedUsage: true });
    await expect(rewriteSeam(0).assertCallAllowed(check)).resolves.toBeUndefined();
    await expect(rewriteSeam(49_371).assertCallAllowed(check)).resolves.toBeUndefined();
    await expect(rewriteSeam(49_372).assertCallAllowed(check)).rejects.toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
  });
});

describe("an attempt that was sent and never answered", () => {
  it("is charged at its worst case, at plain prices, marked as a fallback when its vendor states each call's cost", async () => {
    const notes: ListFallbackNote[] = [];
    const { store, rows } = memoryStore();
    const guard = guardOver(store, notes);
    const projection = { requestBytes: LINE_BYTES, completionTokenCeiling: 16_384 };
    await seamOf(guard, GLM).recordUnanswered!({ providerRef: "ref-glm", usage: undefined, projection, attemptId: "a1" });
    expect(rows[0]).toMatchObject({ spendSource: "STORY_UNANSWERED", chargeMicros: 22_885 });
    expect(notes).toEqual([expect.objectContaining({ spendSource: "STORY_UNANSWERED", fallback: "MISSING" })]);
    // A Haiku attempt over 100,000 guessed tokens is charged at the plain prices it was admitted at, never the 5x step.
    const haikuSteps: ProviderTargetPrice = { ...HAIKU, vendorPrices: {
      lower: { cacheWriteMicrosPerMillionTokens: 125_000, cacheWriteOneHourMicrosPerMillionTokens: 200_000, cacheReadMicrosPerMillionTokens: 10_000 },
      upper: { abovePromptTokens: 100_000, inputMicrosPerMillionTokens: 500_000, outputMicrosPerMillionTokens: 2_500_000,
        cacheWriteMicrosPerMillionTokens: 625_000, cacheWriteOneHourMicrosPerMillionTokens: 1_000_000, cacheReadMicrosPerMillionTokens: 50_000 } } };
    const big = { requestBytes: 262_144, completionTokenCeiling: 32_768 };
    await seamOf(guard, haikuSteps).recordUnanswered!({ providerRef: "ref-haiku", usage: undefined, projection: big, attemptId: "a2" });
    expect(rows[1]).toMatchObject({ spendSource: "STORY_UNANSWERED", chargeMicros: projectedCallCeilingMicros(HAIKU, big) });
    expect(rows[1]!.chargeMicros).toBe(29_492);
  });

  it("counts in the story's real spend: one unanswered Paid writer leaves the story going, a second stops it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const paidWriter = { requestBytes: LINE_BYTES, completionTokenCeiling: 81_920 };
    const { store } = memoryStore();
    const guard = guardOver(store);
    const unanswered = async (attemptId: string) => {
      const seam = seamOf(guard, HAIKU);
      await seam.assertCallAllowed(paidWriter);
      await seam.recordUnanswered!({ providerRef: "ref-haiku", usage: undefined, projection: paidWriter, attemptId });
    };
    await unanswered("a1");
    await unanswered("a2");
    await expect(seamOf(guard, GLM).assertCallAllowed({ requestBytes: 20_000, completionTokenCeiling: 16_384 }))
      .rejects.toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
  });
});

describe("Free's report reserve under the live 50,000", () => {
  it("admits the story's check on a large dossier while the closing's real spend is under the reserve", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = memoryReports();
    const vendors = team();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const base = settingsOver({ store, vendors, logged, free: true, reserveMicros: { paid: 200_000, free: 50_000 },
      dossier: investigationInput({ digs: deepChain(4) }) });
    // The world charges each call at its worst case; a real vendor bill is about half of it, so the closing reads half.
    const settings = { ...base, admission: { ...base.admission, spentMicros: async () => Math.floor(store.charged / 2) } };
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY" });
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:STORY_CHECK:1"]);
    // Worst cases 13,980 + 24,886 + 13,925 before the story's check of 25,032: the old rule (real 26,395 + 25,032 > 50,000) refused it.
    expect(Math.floor(store.charged / 2)).toBeLessThan(50_000);
    expect(store.charged).toBeGreaterThan(50_000);
    expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING")).toEqual([]);
    expect(alarmsIn(warn)).toEqual([]);
  });

  it("refuses a report call once the closing's real spend has reached the reserve, and records it as a team alarm", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const base = settingsOver({ store, vendors: team(), logged, free: true, reserveMicros: { paid: 200_000, free: 50_000 } });
    const settings = { ...base, admission: { ...base.admission, spentMicros: async () => (store.charged > 0 ? 50_000 : 0) } };
    await closeInvestigation(settings, closingOf());
    expect(logged.find((entry) => entry.event === "INVESTIGATION_REPORT_CEILING")?.detail)
      .toMatchObject({ callSiteKey: "INVESTIGATION_REPORT:ANSWER_CHECK:1", spentMicros: 50_000, reserve: 50_000, reason: "REAL_SPEND_REACHED" });
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ alarm: END_STEP_CEILING_REFUSED, code: "STORY_COST_ENVELOPE_REACHED",
      reason: "REAL_SPEND_REACHED", ceiling: "FREE_RESERVE", spentMicros: 50_000, ceilingMicros: 50_000 })]);
  });
});
