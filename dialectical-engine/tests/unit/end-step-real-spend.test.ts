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
import type { MakerLineage } from "@debateai/contract";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import { runStoryLoop } from "@debateai/story";
import { endStepCallsInFlight } from "../../packages/budget/src/model-spend.js";
import { closeInvestigation } from "../../apps/runner/src/investigation-close.js";
import {
  closingOf, deepChain, investigationInput, memoryReports, settingsOver, team
} from "../support/investigation-close-world.js";

/**
 * The end-of-debate ceilings (the story's, a dig's rewrite and climb, the report family's plan reserves) admit a call while what
 * the step has REALLY spent (its answered calls) is below the ceiling; a runaway guard keeps real spend, plus the worst cases
 * booked for its tries that were never answered, plus the worst case of its calls in flight, within twice the ceiling. The figures below are the live ones: the story's 50,000 with its 20% overrun (60,000), Free's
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
const LINEAGE: MakerLineage = Object.freeze({ maker: "maker:test", model_id: "model:test", transport: "openai-compatible-http",
  provider_ref: "provider:test" });

/**
 * A store whose totals are what the test charged (or a starting figure), read as the shipped store reads them: the story's
 * answered calls (STORY) apart from the worst cases booked for its tries that were never answered (STORY_UNANSWERED).
 */
function memoryStore(start: Readonly<{ story?: number; rewrite?: number }> = {}) {
  const rows: ModelSpendEntry[] = [];
  const sum = (sources: readonly string[], base: number) => rows.filter((row) => sources.includes(row.spendSource))
    .reduce((total, row) => total + row.chargeMicros, base);
  const store: ModelSpendStore = {
    recordSpend: async (entry) => { rows.push(entry); },
    recordSpendBasis: async () => true,
    readRunSpentMicros: async () => 0,
    readRunStorySpentMicros: async () => sum(["STORY"], start.story ?? 0),
    readRunStoryUnansweredMicros: async () => sum(["STORY_UNANSWERED"], 0),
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
      decideRealSpendEnvelope({ spentMicros, unansweredMicros: 0, inFlightMicros, projectedMicros, ceilingMicros: STORY_CEILING });
    expect(at(59_999, 0, 60_001)).toMatchObject({ kind: "WITHIN" });
    expect(at(60_000, 0, 1)).toMatchObject({ kind: "WOULD_CROSS", reason: "REAL_SPEND_REACHED" });
    expect(at(59_999, 0, 60_002)).toMatchObject({ kind: "WOULD_CROSS", reason: "RUNAWAY_GUARD" });
    expect(at(10_000, 50_000, 60_001)).toMatchObject({ kind: "WOULD_CROSS", reason: "RUNAWAY_GUARD" });
  });

  it("counts the worst cases of unanswered tries in the guard only, never as real spend", () => {
    const at = (spentMicros: number, unansweredMicros: number, inFlightMicros: number, projectedMicros: number) =>
      decideRealSpendEnvelope({ spentMicros, unansweredMicros, inFlightMicros, projectedMicros, ceilingMicros: STORY_CEILING });
    // Unanswered tries far past the ceiling do not make it "reached": only the guard reads them.
    expect(at(0, 100_000, 0, 20_000)).toMatchObject({ kind: "WITHIN", unansweredMicros: 100_000 });
    expect(at(59_999, 30_000, 0, 30_001)).toMatchObject({ kind: "WITHIN" });
    expect(at(59_999, 30_001, 0, 30_001)).toMatchObject({ kind: "WOULD_CROSS", reason: "RUNAWAY_GUARD" });
    expect(at(10_000, 50_000, 10_000, 50_001)).toMatchObject({ kind: "WOULD_CROSS", reason: "RUNAWAY_GUARD" });
    expect(at(60_000, 0, 0, 1)).toMatchObject({ kind: "WOULD_CROSS", reason: "REAL_SPEND_REACHED" });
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

describe("the story-lane calls in flight", () => {
  it("each envelope's view counts its own calls on a run, and every call it holds in all: taking one's own call away is never negative", () => {
    const counter = endStepCallsInFlight();
    const story = counter.of("STORY");
    const rewrite = counter.of("PATH_REWRITE");
    const releaseStory = story.begin("run-1", 50_756n);
    const releaseRewrite = rewrite.begin("run-1", 30_000n);
    expect(story.projectedMicros("run-1")).toBe(50_756n);
    expect(rewrite.projectedMicros("run-1")).toBe(30_000n);
    expect(story.projectedMicros("run-2")).toBe(0n);
    // What the admission computes as the others of the whole counter, after counting its own call: never below zero.
    expect(story.projectedMicrosAll() - 50_756n).toBe(30_000n);
    expect(rewrite.projectedMicrosAll() - 30_000n).toBe(50_756n);
    releaseStory();
    releaseStory();
    expect(story.projectedMicros("run-1")).toBe(0n);
    expect(rewrite.projectedMicrosAll()).toBe(30_000n);
    releaseRewrite();
    expect(story.projectedMicrosAll()).toBe(0n);
  });

  it("two envelopes on one run at once stay apart: the rewrite's call is not counted in the story's guard, nor the story's in the rewrite's", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const paidWriter = { requestBytes: LINE_BYTES, completionTokenCeiling: 81_920 };
    const guard = guardOver(memoryStore().store);
    const rewriteOf = () => guard.pathRewriteSeam({ runId: "run-1", price: HAIKU, requireReportedUsage: true });
    // Two story writers in flight (101,512) and two rewrite writers in flight (101,512) on the same run, all admitted.
    await expect(seamOf(guard, HAIKU).assertCallAllowed(paidWriter)).resolves.toBeUndefined();
    await expect(seamOf(guard, HAIKU).assertCallAllowed(paidWriter)).resolves.toBeUndefined();
    await expect(rewriteOf().assertCallAllowed(paidWriter)).resolves.toBeUndefined();
    await expect(rewriteOf().assertCallAllowed(paidWriter)).resolves.toBeUndefined();
    // A third of either is refused by its own envelope's guard, which counts only its own two.
    await expect(seamOf(guard, HAIKU).assertCallAllowed(paidWriter)).rejects.toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
    await expect(rewriteOf().assertCallAllowed(paidWriter)).rejects.toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
    expect(alarmsIn(warn).map((alarm) => [alarm.ceiling, alarm.reason, alarm.inFlightMicros])).toEqual([
      ["STORY", "RUNAWAY_GUARD", 101_512], ["PATH_REWRITE", "RUNAWAY_GUARD", 101_512]]);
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

  it("a timed-out Paid writer, then the same bytes re-sent and answered: the checker is admitted and the story is served", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const paidWriter = { requestBytes: LINE_BYTES, completionTokenCeiling: 81_920 };
    const check = { requestBytes: 120_000, completionTokenCeiling: 16_384 };
    const { store, rows } = memoryStore();
    const guard = guardOver(store);
    const writes: number[] = [];
    // The gateway's attempt loop, as it runs one writer call: the first try is admitted and times out (booked at its worst case),
    // the second is admitted and takes the answer the gate kept, charged at the vendor's figure (65,000 in, 6,000 out: 9,500).
    const writeStory = async (input: Readonly<{ round: number }>) => {
      writes.push(input.round);
      const writer = seamOf(guard, HAIKU);
      await writer.assertCallAllowed(paidWriter);
      await writer.recordUnanswered!({ providerRef: "ref-haiku", usage: undefined, projection: paidWriter, attemptId: "w1" });
      await writer.assertCallAllowed(paidWriter);
      await writer.recordCall({ providerRef: "ref-haiku", usage: { prompt_tokens: 65_000, completion_tokens: 6_000 }, projection: paidWriter,
        attemptId: "w2" });
      writer.releaseInFlight?.();
      return { artifactRef: "artifact:writer", callSiteKey: "STORY:STORYTELLER:1", lineage: LINEAGE, body: { text: "draft" } };
    };
    const checkStory = async () => {
      const checker = seamOf(guard, GLM);
      await checker.assertCallAllowed(check);
      await checker.recordCall({ providerRef: "ref-glm", usage: { prompt_tokens: 30_000, completion_tokens: 1_000 }, projection: check,
        attemptId: "c1" });
      checker.releaseInFlight?.();
      return { artifactRef: "artifact:checker", callSiteKey: "STORY:CHECKER:1", lineage: LINEAGE,
        verdict: { satisfied: true, objection: null, misleading: false } };
    };
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, { writeStory, checkStory });
    expect(outcome).toMatchObject({ outcome: "READY", body: { text: "draft" }, servedRound: 1 });
    expect(writes).toEqual([1]);
    // The vendor billed the writer once (9,500); the timed-out try's 50,756 is booked, and read by the runaway guard only:
    // the old total (50,756 + 9,500 = 60,256) would have refused the checker.
    expect(rows.map((row) => [row.spendSource, row.chargeMicros])).toEqual([["STORY_UNANSWERED", 50_756], ["STORY", 9_500], ["STORY", 5_000]]);
    expect(alarmsIn(warn)).toEqual([]);
  });

  it("stops a loop of timed-out tries: two Paid writer tries are admitted, the third is refused by the runaway guard", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const paidWriter = { requestBytes: LINE_BYTES, completionTokenCeiling: 81_920 };
    const { store, rows } = memoryStore();
    const guard = guardOver(store);
    const writer = seamOf(guard, HAIKU);
    let admitted = 0;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      try {
        await writer.assertCallAllowed(paidWriter);
      } catch (error) {
        expect(error).toMatchObject({ code: "STORY_COST_ENVELOPE_REACHED" });
        break;
      }
      admitted += 1;
      await writer.recordUnanswered!({ providerRef: "ref-haiku", usage: undefined, projection: paidWriter, attemptId: `a${String(attempt)}` });
    }
    // After two: 101,512 booked + 50,756 for the third = 152,268, past 120,000.
    expect(admitted).toBe(2);
    expect(rows.map((row) => row.chargeMicros)).toEqual([50_756, 50_756]);
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ alarm: END_STEP_CEILING_REFUSED, reason: "RUNAWAY_GUARD", ceiling: "STORY",
      spentMicros: 0, unansweredMicros: 101_512, inFlightMicros: 0, projectedMicros: 50_756, ceilingMicros: 60_000 })]);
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

describe("the paid plans' report reserve of 200,000", () => {
  const PAID_RESERVES = Object.freeze({ paid: 200_000, free: 50_000 });

  it("admits every report call while the closing's real spend is below 200,000", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = memoryReports();
    const vendors = team();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const base = settingsOver({ store, vendors, logged, reserveMicros: PAID_RESERVES });
    const settings = { ...base, admission: { ...base.admission, spentMicros: async () => 199_999 } };
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY" });
    expect(vendors.haiku.requests.length).toBeGreaterThan(0);
    expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING")).toEqual([]);
    expect(alarmsIn(warn)).toEqual([]);
  });

  it("refuses the first report call once the closing's real spend has reached 200,000, with the paid reserve's alarm", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = memoryReports();
    const vendors = team();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const base = settingsOver({ store, vendors, logged, reserveMicros: PAID_RESERVES });
    const settings = { ...base, admission: { ...base.admission, spentMicros: async () => 200_000 } };
    await closeInvestigation(settings, closingOf());
    expect(vendors.haiku.requests).toEqual([]);
    expect(vendors.glm.requests).toEqual([]);
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED" });
    expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING").map((entry) => entry.detail))
      .toEqual([expect.objectContaining({ spentMicros: 200_000, reserve: 200_000, reason: "REAL_SPEND_REACHED" })]);
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ alarm: END_STEP_CEILING_REFUSED, code: "STORY_COST_ENVELOPE_REACHED",
      reason: "REAL_SPEND_REACHED", ceiling: "PAID_RESERVE", spentMicros: 200_000, ceilingMicros: 200_000 })]);
  });
});

describe("a plans row with no report reserve", () => {
  it("refuses every report call with reason NO_RESERVE and its alarm line; nothing is sent and the report is stored FAILED", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = memoryReports();
    const vendors = team();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    await closeInvestigation(settingsOver({ store, vendors, logged, reserveMicros: { paid: 0, free: 0 } }), closingOf());
    expect(vendors.haiku.requests).toEqual([]);
    expect(vendors.glm.requests).toEqual([]);
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED" });
    expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING").map((entry) => entry.detail))
      .toEqual([expect.objectContaining({ spentMicros: 0, reserve: 0, reason: "NO_RESERVE" })]);
    expect(alarmsIn(warn)).toEqual([expect.objectContaining({ alarm: END_STEP_CEILING_REFUSED, code: "STORY_COST_ENVELOPE_REACHED",
      reason: "NO_RESERVE", ceiling: "PAID_RESERVE", spentMicros: 0, ceilingMicros: 0 })]);
  });
});
