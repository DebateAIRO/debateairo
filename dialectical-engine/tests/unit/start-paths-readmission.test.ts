/**
 * V4 start step, Task 39 (spec 2026-11-03 §4.2; side-by-side spec 2026-10-21 §4, O3): a path debate that waited in line
 * across an upload is re-admitted with the paths its person chose, or asked again — never started without them.
 *
 *  - The plan (`planReadmission`) reads the waiting run's sealed set: its count and source are the start the new release
 *    prices (receipt v2). A set this version no longer offers is ASK_AGAIN, before any probe: the start step off for the
 *    person (no widths), more paths than How wide's widest (a menu's or a dig's picks alike), or more than 3 paths on Free.
 *    Task 39b (owner answer Q8, 4 Nov): Start's rule, so a menu whose width How wide no longer offers is kept as chosen
 *    when its paths fit. A set whose new evaluation is not receipt v2 (one maker on the panel) is ASK_AGAIN too.
 *  - Without a set, the run builds its own list at the default width where the step runs (RUN_BUILT), and no start where
 *    it does not (today's re-admission: `evaluate` is called exactly as C10 calls it, with no start argument).
 *  - The carry-on box (`carry_on_to_report`) stays on the new run only on receipt v2.
 *  - The new run (`#readmit`): the set is sealed again under its own key (`copyStartPathsForReadmission`), then the waiting
 *    run's purpose lines are recorded for it, both before the memory question; a copy that does not find what the plan read
 *    (a planned set gone, or a set where the plan read none) fails the new run (RUN_SETUP_FAILED:READMISSION) and the old
 *    run waits on, to be planned again.
 * Made-up question, paths and lines; no real figure anywhere.
 */
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const parent = vi.hoisted(() => ({ reads: [] as unknown[], lines: null as unknown }));

vi.mock("../../apps/api/src/purpose-lines.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/api/src/purpose-lines.js")>()),
  // The waiting run's lines, opened under its key: what a re-admitted path debate keeps.
  readPurposeLinesOf: async (_pool: unknown, ownerRef: string, runId: string) => {
    parent.reads.push({ ownerRef, runId });
    return parent.lines;
  },
  // The waker's read, which tells lines that could not be read now, and lines gone for good, from a run that has none.
  openPurposeLinesOf: async (_pool: unknown, ownerRef: string, runId: string) => {
    parent.reads.push({ ownerRef, runId });
    return parent.lines;
  }
}));

import { AskRefusal, PostgresAskApplication, type PlannedAskAdmission, type RunCreationSettings } from "@debateai/api";
import { TypedDomainError } from "@debateai/kernel";
import { WorkItemRepository } from "@debateai/battery";
import type { AskRequest, PathId, PurposeLines } from "@debateai/contract";
import {
  RunRepository, type DiscoveredPanelMember, type StartPathsStore, type StoredAsk, type StoredStartPath, type StoredStartPathSet,
  type WaitingRun
} from "@debateai/db";
import {
  END_GAME_ATTACKERS_START, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues,
  isShapeReceiptV2, lengthGuidancePolicyStartValues, type DebateShapePlanKey, type DebateShapePolicy, type DebateShapeWidths
} from "@debateai/register";
import { ServeRepository } from "@debateai/serve";
import type { Pool, PoolClient, QueryResult } from "pg";
import type { AskWaitingLinePort, Readmission, WaitingStart } from "../../apps/api/src/ask-room.js";
import { askShapesForPanel, type AskStartShape } from "../../apps/api/src/debate-shape-ask.js";
import { webSitesForAsk } from "../../apps/api/src/engine-ask.js";
import type { PurposeLinesPort } from "../../apps/api/src/purpose-lines.js";
import { planReadmission, readmittedAskContract, type ReadmissionPlan } from "../../apps/api/src/readmission.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";

const OLD_RUN = "11111111-1111-4111-8111-111111111111";
const NEW_RUN = "22222222-2222-4222-8222-222222222222";
const OWNER_REF = "44444444-4444-4444-8444-444444444444";
const OLD_RELEASE = ["r16", "0123456789ab"].join("-");
const TX = Object.freeze({ marker: "the start's own transaction" }) as unknown as PoolClient;
const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
/** The switch on (Task 11). */
const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
/** This release's version, with the end-game policy (only such a version writes end games), and the same with the owner's switch off. */
const POLICY_END_GAME: DebateShapePolicy = { ...POLICY_ON, endGameAttackers: END_GAME_ATTACKERS_START };
const POLICY_OFF: DebateShapePolicy = { ...POLICY_END_GAME, endGame: false };
const FREE: DebateShapeWidths = Object.freeze({ options: Object.freeze([3]), default: 3 });
const PAID: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 5, 7]), default: 5 });

const Q = "Should our village keep its small school open?";
const LINES: PurposeLines = Object.freeze({ place: "A village in the hills", time: "Before next autumn" });

function stored(overrides: Partial<StoredAsk> = {}): StoredAsk {
  return Object.freeze({
    runId: OLD_RUN, releaseKey: OLD_RELEASE, registerVersion: 16, questionLine: Q,
    askContract: Object.freeze({ decision_scope: "start paths readmission", steering_presets: Object.freeze([]),
      steering_annotations: Object.freeze([]), critic_unavailable_cap: Object.freeze({ applied: false }) }),
    askerId: `owner:${OWNER_REF}`, sessionId: "33333333-3333-4333-8333-333333333333", callerScope: "ASKER",
    asOf: new Date("2026-11-04T09:00:00.000Z"), askerRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:readmission",
    compositionBudgetTier: "low", planTier: "free", depthParams: Object.freeze({ depth: 1 }), argumentLanguageTag: "en",
    argumentLanguageName: "English", contentEncrypted: true, ...overrides
  });
}

const pathOf = (no: number): StoredStartPath => Object.freeze({
  pathId: `b${no}` as PathId, pathNo: no, author: "AI_SUGGESTION" as const, title: `Path ${String(no)}`, question: `What does path ${String(no)} weigh?`,
  viewpoints: Object.freeze([{ viewpointId: `pt1${String(no)}`, pickNo: null, title: `Path ${String(no)}`, question: `What does path ${String(no)} weigh?`, own: false }]),
  ownWords: Object.freeze([])
});
/** A set the waiting run sealed: MENU, How wide 3, two paths chosen. */
const setOf = (extra: Partial<StoredStartPathSet> & Readonly<{ count?: number }> = {}): StoredStartPathSet => {
  const { count = 2, ...rest } = extra;
  return Object.freeze({ runId: OLD_RUN, source: "MENU", width: 3, chosenBy: "PERSON", carryOnToReport: false,
    paths: Object.freeze(Array.from({ length: count }, (_, index) => pathOf(index + 1))), menu: null, ...rest });
};

/** A receipt as admission mints it for `makers` makers: v2 with a start and two makers or more, today's otherwise. */
function basisFor(ask: AskRequest, plan: DebateShapePlanKey, start: AskStartShape | null, makers = 2): Readonly<Record<string, unknown>> {
  const { shape, shapeV2 } = askShapesForPanel(POLICY_ON, ask.depth_params, plan, makers, start);
  return computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize: makers, depth: 1, backupSequencesProvisioned: 0,
    ...(shape === null ? {} : { shape }), ...(shapeV2 === null ? {} : { shapeV2 }) });
}

function admission(envelopeBasis: Readonly<Record<string, unknown>>): PlannedAskAdmission {
  return Object.freeze({
    risk: Object.freeze({ effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:readmission" }),
    envelopeBasis, discoveredPanel: Object.freeze([]), criticUnavailableCap: Object.freeze({ applied: false })
  }) as unknown as PlannedAskAdmission;
}

/** The plan's `evaluate`: the start only when there is one (absent: today's call, exactly as C10 made it). */
type Evaluate = (ask: AskRequest, shapePlan: DebateShapePlanKey, start?: AskStartShape) => Promise<PlannedAskAdmission | AskRefusal>;

function plan(input: Readonly<{
  stored?: StoredAsk; planId?: "FREE" | "PLUS" | "PRO" | "MAX" | null; set?: StoredStartPathSet | null;
  widths?: DebateShapeWidths | null; makers?: number; evaluate?: Evaluate;
}> = {}) {
  const evaluate = vi.fn<Evaluate>(input.evaluate
    ?? (async (ask, shapePlan, start) => admission(basisFor(ask, shapePlan, start ?? null, input.makers))));
  const startWidths = vi.fn((_plan: DebateShapePlanKey) => input.widths === undefined ? FREE : input.widths);
  const result = planReadmission({
    stored: input.stored ?? stored(), planId: input.planId ?? null,
    settings: { debateShapePolicy: POLICY_ON, lengthGuidancePolicy: lengthGuidancePolicyStartValues() },
    evaluate, startPaths: input.set ?? null, startWidths
  });
  return { result, evaluate, startWidths };
}

function readmitted(value: ReadmissionPlan): Extract<ReadmissionPlan, { kind: "READMIT" }> {
  if (value.kind !== "READMIT") throw new Error(`expected READMIT, got ${JSON.stringify(value)}`);
  return value;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("planReadmission keeps the chosen paths (Task 39)", () => {
  it("READMIT with the stored set's count and source: the new evaluation prices them, and the class counts them", async () => {
    const set = setOf();
    const { result, evaluate, startWidths } = plan({ set });
    const value = readmitted(await result);
    expect(startWidths).toHaveBeenCalledWith("free");
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate).toHaveBeenCalledWith(value.ask, "free", { paths: 2, pathsSource: "MENU" });
    expect(value.start).toEqual({ paths: 2, pathsSource: "MENU" });
    expect(value.startPaths).toBe(set);
    expect(isShapeReceiptV2(value.evaluation.envelopeBasis)).toBe(true);
    expect(value.evaluation.envelopeBasis).toMatchObject({ shape: { paths: 2, paths_source: "MENU" } });
    expect(value.settingsClass.shape?.paths).toBe(2);
  });

  it("a dig's picks keep their source; under How wide's widest they are re-admitted", async () => {
    const value = readmitted(await plan({ stored: stored({ planTier: "premium" }), planId: "PLUS", widths: PAID,
      set: setOf({ source: "DIG_PICKS", width: 6, count: 6 }) }).result);
    expect(value.start).toEqual({ paths: 6, pathsSource: "DIG_PICKS" });
    expect(value.shapePlan).toBe("plus");
  });

  it("ASK_AGAIN, before any probe, when the start step is off for the person (no widths) and the run has a set", async () => {
    const { result, evaluate } = plan({ set: setOf(), widths: null });
    expect(await result).toEqual({ kind: "ASK_AGAIN" });
    expect(evaluate).not.toHaveBeenCalled();
  });

  // Task 39b (owner answer Q8, 4 Nov): Start's rule (`startPathsFit`): chosen paths that fit the version's widest are kept
  // as chosen, whatever How wide now offers; the set keeps its width.
  it("a MENU set whose width the version no longer offers is re-admitted when its paths fit the widest", async () => {
    const without5: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 7]), default: 3 });
    const set = setOf({ width: 5, count: 4 });
    const { result, evaluate } = plan({ stored: stored({ planTier: "premium" }), planId: "PLUS", widths: without5, set });
    const value = readmitted(await result);
    expect(value.start).toEqual({ paths: 4, pathsSource: "MENU" });
    expect(evaluate).toHaveBeenCalledWith(value.ask, "plus", { paths: 4, pathsSource: "MENU" });
    expect(value.startPaths).toBe(set);
    expect(value.evaluation.envelopeBasis).toMatchObject({ shape: { paths: 4, paths_source: "MENU" } });
  });

  // Review of Task 39b: the paths chosen decide, not the How wide they were chosen at. Four paths chosen at How wide 7
  // (the AIs found fewer) fit a version whose widest is 5, as at Start.
  it("a MENU set chosen at a How wide above the widest is re-admitted when its paths fit: the count decides", async () => {
    const narrower: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 5]), default: 5 });
    const set = setOf({ width: 7, count: 4 });
    const { result, evaluate } = plan({ stored: stored({ planTier: "premium" }), planId: "PLUS", widths: narrower, set });
    const value = readmitted(await result);
    expect(value.start).toEqual({ paths: 4, pathsSource: "MENU" });
    expect(evaluate).toHaveBeenCalledWith(value.ask, "plus", { paths: 4, pathsSource: "MENU" });
    expect(value.startPaths).toBe(set);
  });

  it("ASK_AGAIN, before any probe, when its paths are more than the widest; the control is re-admitted", async () => {
    const narrower: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 5]), default: 5 });
    const paid = { stored: stored({ planTier: "premium" }), planId: "PLUS" } as const;
    const { result, evaluate } = plan({ ...paid, widths: narrower, set: setOf({ width: 7, count: 7 }) });
    expect(await result).toEqual({ kind: "ASK_AGAIN" });
    expect(evaluate).not.toHaveBeenCalled();
    expect(readmitted(await plan({ ...paid, widths: PAID, set: setOf({ width: 7, count: 7 }) }).result).start)
      .toEqual({ paths: 7, pathsSource: "MENU" });
  });

  it("ASK_AGAIN, before any probe, when a dig's picks are wider than How wide's widest", async () => {
    const narrower: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 5]), default: 5 });
    const { result, evaluate } = plan({ stored: stored({ planTier: "premium" }), planId: "PLUS", widths: narrower,
      set: setOf({ source: "DIG_PICKS", width: 6, count: 6 }) });
    expect(await result).toEqual({ kind: "ASK_AGAIN" });
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("ASK_AGAIN, before any probe, for more than 3 paths on Free, whatever widths the row gives", async () => {
    for (const set of [setOf({ width: 5, count: 4 }), setOf({ source: "DIG_PICKS", width: 4, count: 4 })]) {
      const { result, evaluate } = plan({ widths: PAID, set });
      expect(await result, set.source).toEqual({ kind: "ASK_AGAIN" });
      expect(evaluate).not.toHaveBeenCalled();
    }
  });

  it("ASK_AGAIN when the new evaluation is not receipt v2 (one maker): the chosen paths would be dropped", async () => {
    const { result, evaluate } = plan({ set: setOf(), makers: 1 });
    expect(await result).toEqual({ kind: "ASK_AGAIN" });
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0]![2]).toEqual({ paths: 2, pathsSource: "MENU" });
  });

  it("without a set the run builds its own list at the plan's default width (RUN_BUILT): 5 paid, 3 Free", async () => {
    const paid = plan({ stored: stored({ planTier: "premium" }), planId: "PLUS", widths: PAID });
    const value = readmitted(await paid.result);
    expect(paid.evaluate).toHaveBeenCalledWith(value.ask, "plus", { paths: 5, pathsSource: "RUN_BUILT" });
    expect(value.start).toEqual({ paths: 5, pathsSource: "RUN_BUILT" });
    expect(value.evaluation.envelopeBasis).toMatchObject({ shape: { paths: 5, paths_source: "RUN_BUILT" } });
    expect(value.settingsClass.shape?.paths).toBe(5);
    expect(readmitted(await plan().result).start).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
  });

  it("without a set or widths, one company: admission refuses it as at the ask, so the run keeps its place (NOT_NOW)", async () => {
    const refused = new AskRefusal(new TypedDomainError("ASK_PLAN_TIER_MODEL_UNAVAILABLE", "test: one company"));
    const { result, evaluate } = plan({ widths: null, evaluate: async () => refused });
    expect(await result).toEqual({ kind: "NOT_NOW", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it("no widths and no set: no start (null), today's receipt and class", async () => {
    const { result, evaluate } = plan({ widths: null });
    const value = readmitted(await result);
    expect(evaluate.mock.calls).toEqual([[value.ask, "free"]]);
    expect(value.start).toBeNull();
    expect(value.startPaths).toBeNull();
    expect(isShapeReceiptV2(value.evaluation.envelopeBasis)).toBe(false);
    expect(value.settingsClass.shape).not.toHaveProperty("paths");
  });

  it("a caller that hands neither a set nor widths gets today's re-admission: no start", async () => {
    const evaluate = vi.fn<Evaluate>(async (ask, shapePlan, start) => admission(basisFor(ask, shapePlan, start ?? null)));
    const value = readmitted(await planReadmission({ stored: stored(), planId: null,
      settings: { debateShapePolicy: POLICY_ON, lengthGuidancePolicy: lengthGuidancePolicyStartValues() }, evaluate }));
    expect(evaluate.mock.calls).toEqual([[value.ask, "free"]]);
    expect(value.start).toBeNull();
  });
});

describe("readmittedAskContract keeps the carry-on box only on receipt v2 (Task 39)", () => {
  const carryOn = stored({ askContract: { ...stored().askContract, carry_on_to_report: true } });

  it("kept on v2", async () => {
    const value = readmitted(await plan({ stored: carryOn, set: setOf({ carryOnToReport: true }) }).result);
    expect(readmittedAskContract(value)).toMatchObject({ carry_on_to_report: true });
    const built = readmitted(await plan({ stored: carryOn }).result);
    expect(readmittedAskContract(built)).toMatchObject({ carry_on_to_report: true });
  });

  it("dropped on today's receipt, and never added when the waiting run did not ask", async () => {
    expect(readmittedAskContract(readmitted(await plan({ stored: carryOn, widths: null }).result))).not.toHaveProperty("carry_on_to_report");
    expect(readmittedAskContract(readmitted(await plan({ stored: carryOn, makers: 1 }).result))).not.toHaveProperty("carry_on_to_report");
    expect(readmittedAskContract(readmitted(await plan({ set: setOf() }).result))).not.toHaveProperty("carry_on_to_report");
  });
});

// ---- The waker: `#startReadmitted` reads the set and plans with it; `#readmit` keeps it, then the lines ----

const member = (providerRef: string, maker: string, modelId: string): DiscoveredPanelMember => Object.freeze({
  provider_ref: providerRef, maker, model_id: modelId, probe_evidence_ref: `probe:${providerRef}`, probed_at: "2026-11-04T00:00:00.000Z" });
/** The free plan's two local roster models (PLAN_TIER_ROSTERS.free), two makers. */
const PANEL = Object.freeze([member("development:codex-cli", "OpenAI", "gpt-5.6-luna"), member("development:claude-cli", "Anthropic", "claude-sonnet-5")]);
const ONE_MAKER = Object.freeze(PANEL.map((seat) => Object.freeze({ ...seat, maker: "OpenAI" })));

/** The paid plans' three local roster models (PLAN_TIER_ROSTERS.premium), three makers. */
const THREE_MAKERS = Object.freeze([member("development:codex-cli", "OpenAI", "gpt-5.6-sol"), member("development:claude-cli", "Anthropic", "claude-opus-5"),
  member("development:grok-cli", "xAI", "grok-4.7-build")]);
/** The final step-2 lines of a person who asked for a thing. */
const RECIPE: PurposeLines = Object.freeze({ answers: [Object.freeze({ question: "What do you want to get?", answer: "A recipe I can cook tonight",
  result: true as const, brief: "A full panettone recipe" })] });
/** A waiting run's own receipt, as admission minted it on Plus: with an end game, and today's. */
const receiptOf = (policy: DebateShapePolicy, plan: DebateShapePlanKey = "plus", makers = 3) => computeStructuralCeilingBasis({ ...CEILING_TERMS,
  panelSize: makers, depth: 1, backupSequencesProvisioned: 0,
  shapeV2: askShapesForPanel(policy, { depth: 1 }, plan, makers, { paths: 2, pathsSource: "MENU", result: true }).shapeV2! });
const END_GAME_RECEIPT = receiptOf(POLICY_END_GAME);
const TODAYS_RECEIPT = receiptOf(POLICY_ON);

/** `basis`: what the waiting run's stored receipt reads as (its one-company sign and its end game); absent, no receipt member. */
function stubPool(basis?: Readonly<Record<string, unknown>>): Pool {
  const query = vi.fn(async () => ({ rows: [{ locked: true, unlocked: true, ...(basis === undefined ? {} : { basis }) }], rowCount: 1 } as unknown as QueryResult));
  const client = Object.assign(new EventEmitter(), { query, release: vi.fn() }) as unknown as PoolClient;
  return { connect: vi.fn(async () => client), query } as unknown as Pool;
}

const waiting: WaitingRun = Object.freeze({
  runId: OLD_RUN, waitingSince: new Date("2026-11-04T09:00:00.000Z"), releaseKey: OLD_RELEASE, ownerRef: OWNER_REF, legacyAskerId: null,
  planTier: "free", compositionBudgetTier: "low", depth: 1, makerCount: 2, waitsFor: "SITE", personRecheckAt: null,
  reasonAt: new Date("2026-11-04T09:00:00.000Z")
});

type Waker = Readonly<{ policy?: DebateShapePolicy; panel?: readonly DiscoveredPanelMember[]; set?: StoredStartPathSet | null;
  copy?: "COPIED" | "NONE"; store?: boolean; stored?: StoredAsk; run?: WaitingRun; receipt?: Readonly<Record<string, unknown>>;
  /** The person's plan as the room reads it now; absent, none (the tier decides). */
  planId?: "PLUS" | "PRO";
  /** The site has the search gate: a paid path debate has a web part, by the ask's own rule. */
  web?: true }>;

function arrangeWaker(input: Waker = {}) {
  const order: string[] = [];
  const started: Array<Parameters<RunRepository["startReadmittedRun"]>[0]> = [];
  const copies: unknown[] = [];
  const recordedLines: unknown[] = [];
  const recorded: unknown[] = [];
  const dispatched: string[] = [];
  parent.reads.length = 0;
  parent.lines = LINES;
  vi.spyOn(RunRepository.prototype, "readStoredAsk").mockImplementation(async () => input.stored ?? stored());
  vi.spyOn(RunRepository.prototype, "listUnstartedReadmissions").mockImplementation(async () => []);
  vi.spyOn(RunRepository.prototype, "startReadmittedRun").mockImplementation(async (run) => {
    order.push("startReadmittedRun");
    started.push(run);
    return NEW_RUN;
  });
  vi.spyOn(ServeRepository.prototype, "recordMemoryQuestion").mockImplementation(async () => { order.push("recordMemoryQuestion"); });
  vi.spyOn(WorkItemRepository.prototype, "listStalledStarts").mockImplementation(async () => []);
  vi.spyOn(WorkItemRepository.prototype, "enqueueOn").mockImplementation(async (_client, job) => `job:${job.runId ?? ""}`);
  vi.spyOn(WorkItemRepository.prototype, "recordSetupFailure").mockImplementation(async (record) => {
    recorded.push((record as { runId: string; reason: string }));
    return "closed-setup-job";
  });
  const startPaths: StartPathsStore = {
    recordStartPaths: async () => { throw new Error("test: a re-admission seals by copy only"); },
    readStartPaths: async (runId) => {
      order.push(`readStartPaths:${runId}`);
      return input.set === undefined ? setOf({ carryOnToReport: true }) : input.set;
    },
    readStartPathIds: async () => null,
    copyStartPathsForReadmission: async (fromRunId, toRunId) => {
      order.push("copyStartPathsForReadmission");
      copies.push({ fromRunId, toRunId });
      return input.copy ?? "COPIED";
    },
    recordCarryOnDue: async () => "NOT_ASKED",
    claimCarryOnDue: async () => [],
    readCarryOnBegun: async () => [],
    recordCarryOnDone: async () => "NOT_BEGUN"
  };
  const purposeLines: PurposeLinesPort = {
    record: async (ownerRef, runId, lines) => {
      order.push("recordPurposeLines");
      recordedLines.push({ ownerRef, runId, lines });
      return "RECORDED";
    }
  };
  let calls = 0;
  let probed = 0;
  const waitingLine: AskWaitingLinePort = {
    wakeCandidates: async ({ after }) => (after === null ? [input.run ?? waiting] : []),
    startWaiting: async <T,>(run: WaitingRun, enqueue: (tx: PoolClient, runId: string) => Promise<T>, readmission?: Readmission):
      Promise<WaitingStart<T>> => {
      calls += 1;
      if (calls === 1) return { kind: "NEEDS_READMISSION", planId: input.planId ?? null };
      if (readmission?.plan.kind !== "READMIT") return { kind: "ASK_AGAIN" };
      const runId = await readmission.createRun();
      return { kind: "STARTED", runId, value: await enqueue(TX, runId) };
    }
  };
  const webMember = (web: ReturnType<typeof webSitesForAsk>, shapeV2: Parameters<typeof webSitesForAsk>[0]["shapeV2"], depth: number) => {
    const found = input.web === true ? webSitesForAsk({ searchGate: true, shape: null, shapeV2, depth, parent: undefined }) : web;
    return found === null ? {} : { web: found };
  };
  const settings: RunCreationSettings = {
    strangerSampleRate: 0, releaseKey: TEST_RELEASE_KEY, registerVersion: 1, batteryVersion: "battery:readmission",
    settlementWatchHandle: "watch:readmission",
    resolveDiscoveredPanel: async () => { probed += 1; return input.panel ?? PANEL; },
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web, oneCompany }) =>
      computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned,
        ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }),
        ...(engine === null ? {} : { engine }), ...webMember(web, shapeV2 ?? null, Number(depthParams.depth)), ...(oneCompany === true ? { oneCompany } : {}) }),
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({ effectiveRiskTier, tierSource: tierSource as never, tierProvenanceRef }),
    debateShapePolicy: input.policy ?? POLICY_ON,
    lengthGuidancePolicy: lengthGuidancePolicyStartValues(),
    engineVersionPolicy: engineVersionPolicyStartValues(),
    ...(input.store === false ? {} : { startPaths }),
    purposeLines,
    waitingLine
  };
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const application = new PostgresAskApplication(stubPool(input.receipt), { dispatch: vi.fn(async ({ runId }) => { dispatched.push(runId); }) }, settings,
    { read: async () => [] }, stubPool(), { server: stubPool(), legacy: stubPool() });
  const lines = () => errors.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { application, order, started, copies, recordedLines, recorded, dispatched, lines, probes: () => probed };
}

describe("the waker re-admits a path debate with its paths and lines (Task 39)", () => {
  it("v2: the set is copied to the new run, then the waiting run's lines, both before the memory question", async () => {
    const carryOn = stored({ askContract: { ...stored().askContract, carry_on_to_report: true } });
    const { application, order, started, copies, recordedLines, dispatched } = arrangeWaker({ stored: carryOn });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "copyStartPathsForReadmission", "recordPurposeLines",
      "recordMemoryQuestion"]);
    expect(copies).toEqual([{ fromRunId: OLD_RUN, toRunId: NEW_RUN }]);
    expect(parent.reads).toEqual([{ ownerRef: OWNER_REF, runId: OLD_RUN }]);
    expect(recordedLines).toEqual([{ ownerRef: OWNER_REF, runId: NEW_RUN, lines: LINES }]);
    expect(started).toHaveLength(1);
    expect(isShapeReceiptV2(started[0]!.envelopeBasis)).toBe(true);
    expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", shape: { plan: "free", paths: 2, paths_source: "MENU" } });
    expect(started[0]!.askContract).toMatchObject({ carry_on_to_report: true });
    expect(started[0]!.principal).toEqual({ kind: "readmitted-owner", ownerRef: OWNER_REF });
    expect(dispatched).toEqual([NEW_RUN]);
  });

  // The end game, stage 1 (Task 5): a waiting debate keeps the side it started on. Its own receipt says which: with an end game, the new
  // receipt has one too, whatever the version woken under now writes; without one, the new receipt is today's. The lines are read once
  // (the plan's read is the one the new run is given).
  it("started with an end game: the new receipt has one, on every version, the owner's switch off included", async () => {
    for (const [name, policy] of [["on", POLICY_END_GAME], ["off", POLICY_OFF], ["a version before this release", POLICY_ON]] as const) {
      const { application, started, recordedLines } = arrangeWaker({ policy, receipt: END_GAME_RECEIPT, planId: "PLUS", stored: stored({ planTier: "premium" }),
        panel: THREE_MAKERS });
      parent.lines = RECIPE;
      await expect(application.wakeWaitingRuns(), name).resolves.toMatchObject({ started: 1, failed: 0 });
      expect(parent.reads, name).toEqual([{ ownerRef: OWNER_REF, runId: OLD_RUN }]);
      expect(recordedLines, name).toEqual([{ ownerRef: OWNER_REF, runId: NEW_RUN, lines: RECIPE }]);
      expect(isShapeReceiptV2(started[0]!.envelopeBasis), name).toBe(true);
      expect(started[0]!.envelopeBasis, name).toMatchObject({ formula_version: "DR-185-shape-v2-end-game",
        serve_leg: { attack_sites: 2 }, shape: { plan: "plus", paths: 2, paths_source: "MENU", end_game_attackers: 2 } });
      vi.restoreAllMocks();
    }
  });

  // The count is the waiting debate's own too: neither the plan's count changed meanwhile, nor more companies back, changes it.
  it("the plan's count raised to 3, lowered to 0, or the switch off meanwhile: the new receipt keeps the 2 it started with", async () => {
    const counted = (plus: number): DebateShapePolicy => ({ ...POLICY_ON, endGameAttackers: { ...END_GAME_ATTACKERS_START, plus } });
    // Three makers allow 2 attackers at most, so a raised count shows on the debate that started with 1 (with four makers, 2 stays 2 when the
    // plan's count is raised to 3: debate-shape-v2.test.ts).
    const ONE = receiptOf(counted(1));
    for (const [name, policy, receipt, count] of [["raised", counted(3), END_GAME_RECEIPT, 2], ["raised, started with 1", counted(3), ONE, 1],
      ["lowered", counted(0), END_GAME_RECEIPT, 2], ["switched off", { ...counted(0), endGame: false }, END_GAME_RECEIPT, 2]] as const) {
      const { application, started } = arrangeWaker({ policy, receipt, planId: "PLUS", stored: stored({ planTier: "premium" }), panel: THREE_MAKERS });
      parent.lines = RECIPE;
      await expect(application.wakeWaitingRuns(), name).resolves.toMatchObject({ started: 1, failed: 0 });
      expect(started[0]!.envelopeBasis, name).toMatchObject({ formula_version: "DR-185-shape-v2-end-game",
        serve_leg: { attack_sites: count }, shape: { plan: "plus", end_game_attackers: count } });
      vi.restoreAllMocks();
    }
  });

  it("started on two companies with 1 attacker, more companies back: still 1, though its plan has 3", async () => {
    const receipt = receiptOf(POLICY_END_GAME, "pro", 2);
    expect(receipt).toMatchObject({ shape: { plan: "pro", end_game_attackers: 1 } });
    const { application, started } = arrangeWaker({ policy: POLICY_END_GAME, receipt, planId: "PRO", stored: stored({ planTier: "premium" }),
      panel: THREE_MAKERS });
    parent.lines = RECIPE;
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2-end-game",
      serve_leg: { attack_sites: 1 }, shape: { plan: "pro", end_game_attackers: 1 } });
  });

  // A short failure while the lines are read is not "has none": the debate would start without its end game and without its lines.
  it("the lines cannot be read now: NOT_NOW, the run keeps its place and nothing is written; read again, it starts with its end game", async () => {
    const input = { policy: POLICY_END_GAME, receipt: END_GAME_RECEIPT, planId: "PLUS" as const, stored: stored({ planTier: "premium" }), panel: THREE_MAKERS };
    for (const receipt of [END_GAME_RECEIPT, TODAYS_RECEIPT]) {
      const { application, order, recorded, dispatched, started, recordedLines } = arrangeWaker({ ...input, receipt });
      parent.lines = "UNREADABLE";
      await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0 });
      expect(order).toEqual([`readStartPaths:${OLD_RUN}`]);
      expect([recorded, dispatched, started, recordedLines]).toEqual([[], [], [], []]);
      const said = vi.mocked(console.info).mock.calls.map(([line]) => JSON.parse(String(line)) as unknown);
      expect(said).toContainEqual({ event: "api.wait.readmission_not_now", runId: OLD_RUN, code: "READMISSION_PURPOSE_LINES_UNREADABLE" });
      vi.restoreAllMocks();
    }
    const again = arrangeWaker(input);
    parent.lines = RECIPE;
    await expect(again.application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(again.started[0]!.envelopeBasis).toMatchObject({ shape: { end_game_attackers: 2 } });
    vi.restoreAllMocks();
  });

  // Lines that cannot come back never hold the line: a debate without an end game starts without them, as before.
  it("no end game, and lines never stored or gone for good: it starts on today's receipt, without lines", async () => {
    for (const lines of [null, "GONE"]) {
      const { application, started, recordedLines, dispatched } = arrangeWaker({ policy: POLICY_END_GAME, receipt: TODAYS_RECEIPT });
      parent.lines = lines;
      await expect(application.wakeWaitingRuns(), String(lines)).resolves.toMatchObject({ started: 1, failed: 0 });
      expect(started[0]!.envelopeBasis, String(lines)).toMatchObject({ formula_version: "DR-185-shape-v2" });
      expect(recordedLines, String(lines)).toEqual([]);
      expect(dispatched, String(lines)).toEqual([NEW_RUN]);
      vi.restoreAllMocks();
    }
  });

  // The thing a person asked for is never dropped silently: a debate that started with an end game either wakes with one or closes with
  // "please ask again", before any model is probed, and it never waits for what cannot come back.
  it("an end game the new start would not write, whatever the reason: the run closes CHOICE_UNAVAILABLE, nothing is probed or written", async () => {
    const paid = { policy: POLICY_END_GAME, receipt: END_GAME_RECEIPT, planId: "PLUS" as const, stored: stored({ planTier: "premium" }), panel: THREE_MAKERS };
    const asDig = stored({ planTier: "premium", askContract: { ...stored().askContract, dig_run: true } });
    for (const [name, input, lines] of [
      ["lines gone for good, or not fitting this release", paid, "GONE"],
      ["lines never stored", paid, null],
      ["lines never stored, no chosen paths", { ...paid, set: null }, null],
      ["lines that ask for no thing", paid, LINES],
      ["the start step off, no chosen paths", { ...paid, policy: debateShapePolicyStartValues(), set: null }, RECIPE],
      ["marked as a dig", { ...paid, stored: asDig }, RECIPE]
    ] as const) {
      const { application, recorded, dispatched, started, recordedLines, probes } = arrangeWaker(input);
      parent.lines = lines;
      await expect(application.wakeWaitingRuns(), name).resolves.toMatchObject({ started: 0, failed: 1 });
      expect(recorded, name).toEqual([expect.objectContaining({ runId: OLD_RUN, reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" })]);
      expect([dispatched, started, recordedLines, probes()], name).toEqual([[], [], [], 0]);
      const said = vi.mocked(console.info).mock.calls.map(([line]) => JSON.parse(String(line)) as unknown);
      expect(said, name).toContainEqual({ event: "api.wait.readmission_ask_again", runId: OLD_RUN, code: "READMISSION_END_GAME_NOT_KEPT" });
      vi.restoreAllMocks();
    }
  });

  it("an end game whose debate has no chosen paths wakes with its count, on a list the run builds itself", async () => {
    const { application, started } = arrangeWaker({ policy: POLICY_END_GAME, receipt: END_GAME_RECEIPT, planId: "PLUS", set: null, copy: "NONE",
      stored: stored({ planTier: "premium" }), panel: THREE_MAKERS });
    parent.lines = RECIPE;
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2-end-game", shape: { paths_source: "RUN_BUILT", end_game_attackers: 2 } });
  });

  it("started without one (the switch off, or the release before): today's receipt under a version that writes end games, the lines kept", async () => {
    for (const receipt of [TODAYS_RECEIPT, undefined, { formula_version: "DR-185-shape-v2-end-game", shape: { version: 2, end_game_attackers: 2 } }]) {
      const { application, started, recordedLines } = arrangeWaker({ policy: POLICY_END_GAME, ...(receipt === undefined ? {} : { receipt }) });
      parent.lines = RECIPE;
      await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
      expect(recordedLines).toEqual([{ ownerRef: OWNER_REF, runId: NEW_RUN, lines: RECIPE }]);
      expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", shape: { plan: "free", paths: 2, paths_source: "MENU" } });
      expect((started[0]!.envelopeBasis as { shape: Readonly<Record<string, unknown>> }).shape).not.toHaveProperty("end_game_attackers");
      expect((started[0]!.envelopeBasis as { serve_leg: Readonly<Record<string, unknown>> }).serve_leg).not.toHaveProperty("attack_sites");
      vi.restoreAllMocks();
    }
  });

  // A dig never writes its first debate's end game, and lines that ask for no thing have none, whatever the version writes.
  it("a run marked as a dig, or whose lines ask for no thing: today's receipt", async () => {
    const asDig = stored({ askContract: { ...stored().askContract, dig_run: true } });
    for (const [input, lines] of [[{ stored: asDig }, RECIPE], [{}, LINES]] as const) {
      const { application, started } = arrangeWaker({ ...input, policy: POLICY_END_GAME, receipt: TODAYS_RECEIPT });
      parent.lines = lines;
      await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
      expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", shape: { plan: "free", paths: 2, paths_source: "MENU" } });
      expect((started[0]!.envelopeBasis as { shape: Readonly<Record<string, unknown>> }).shape).not.toHaveProperty("end_game_attackers");
      vi.restoreAllMocks();
    }
  });

  it("a dig that works for its debate's answer keeps its mark as it was stored, whatever the version it wakes under writes; without one it gets none", async () => {
    const wokenAskOf = async (askContract: Readonly<Record<string, unknown>>, policy: DebateShapePolicy) => {
      const { application, started } = arrangeWaker({ stored: stored({ askContract }), policy, receipt: TODAYS_RECEIPT });
      parent.lines = RECIPE;
      await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
      vi.restoreAllMocks();
      return started[0]!.askContract as Readonly<Record<string, unknown>>;
    };
    const dig = { ...stored().askContract, dig_run: true };
    for (const mark of [{ version: null, ref: null }, { version: "first", ref: "N5" }]) {
      for (const policy of [POLICY_END_GAME, POLICY_OFF]) {
        for (const onPage of [true, false]) {
          expect((await wokenAskOf({ ...dig, dig_end_game: mark, dig_on_page: onPage }, policy)).dig_on_page).toBe(onPage);
        }
        const woken = await wokenAskOf({ ...dig, dig_end_game: mark }, policy);
        expect(woken).not.toHaveProperty("dig_on_page");
        expect(woken.dig_run).toBe(true);
        expect(woken.dig_end_game).toEqual(mark);
      }
    }
    expect(await wokenAskOf(dig, POLICY_END_GAME)).not.toHaveProperty("dig_end_game");
  });

  // The end game, stage 2, Task 28b: a first debate woken on this release is a new run with a receipt of its own, so it is marked anew by it,
  // though it was asked before the mark existed; a dig carries what it was stored with.
  it("a waiting debate that reads its own examples: a first debate is marked anew by its new receipt, a dig keeps its mark as stored", async () => {
    const wokenAskOf = async (input: Waker, lines: PurposeLines) => {
      const { application, started } = arrangeWaker({ panel: THREE_MAKERS, planId: "PLUS", web: true, ...input });
      parent.lines = lines;
      await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
      vi.restoreAllMocks();
      return started[0]!.askContract as Readonly<Record<string, unknown>>;
    };
    const paid = stored({ planTier: "premium" });
    const asked = (extra: Readonly<Record<string, unknown>>) => stored({ planTier: "premium", askContract: { ...paid.askContract, ...extra } });
    const thing = { policy: POLICY_END_GAME, receipt: END_GAME_RECEIPT } as const;
    for (const one of [paid, asked({ own_examples: true })]) expect(await wokenAskOf({ ...thing, stored: one }, RECIPE)).toMatchObject({ own_examples: true });
    // A judgement, and a debate whose new receipt has no web part.
    expect(await wokenAskOf({ policy: POLICY_END_GAME, receipt: TODAYS_RECEIPT, stored: paid }, LINES)).not.toHaveProperty("own_examples");
    expect(await wokenAskOf({ ...thing, stored: paid, web: undefined as never }, RECIPE)).not.toHaveProperty("own_examples");
    const dig = { dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: true };
    for (const policy of [POLICY_END_GAME, POLICY_OFF]) {
      expect(await wokenAskOf({ policy, receipt: TODAYS_RECEIPT, stored: asked({ ...dig, own_examples: true }) }, RECIPE)).toMatchObject({ ...dig, own_examples: true });
      expect(await wokenAskOf({ policy, receipt: TODAYS_RECEIPT, stored: asked(dig) }, RECIPE)).not.toHaveProperty("own_examples");
    }
  });

  // The end game, stage 2, Task 35a: a thorough first debate keeps the mark that half of its extra rounds wait, taken from its new receipt.
  it("a waiting thorough debate that asks for a thing: its held rounds are marked anew, by its new receipt alone; one whose new receipt holds no end game loses the mark, and a dig never gets it", async () => {
    const paid = stored({ planTier: "premium", depthParams: Object.freeze({ depth: 2, depthMode: "adaptive", scrutiny: "deep", answerLength: "standard" }) });
    const marked = { ...paid, askContract: Object.freeze({ ...paid.askContract, held_rounds: true }) };
    const wokenOf = async (input: Waker, lines: PurposeLines) => {
      const { application, started } = arrangeWaker({ panel: THREE_MAKERS, planId: "PLUS", policy: POLICY_END_GAME, receipt: END_GAME_RECEIPT, ...input });
      parent.lines = lines;
      await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
      vi.restoreAllMocks();
      return started[0]!;
    };
    for (const one of [paid, marked]) {
      const woken = await wokenOf({ stored: one }, RECIPE);
      expect(woken.askContract).toMatchObject({ held_rounds: true });
      // The receipt still says what was paid for at most: every round, which a release that does not know the mark argues.
      expect(woken.envelopeBasis).toMatchObject({ shape: { scrutiny_rounds_per_point: 2, scrutiny_points_per_debate: 6 } });
      // The owner's switch off meanwhile: a debate asked with an end game still writes it (stage 1, Task 5), so its receipt and its mark stay.
      const switchedOff = await wokenOf({ stored: one, policy: POLICY_OFF }, RECIPE);
      expect([switchedOff.askContract, switchedOff.envelopeBasis]).toMatchObject([{ held_rounds: true }, { shape: { end_game_attackers: 2 } }]);
      // One whose new receipt holds none, whatever its stored ask says.
      for (const [policy, lines] of [[POLICY_OFF, RECIPE], [POLICY_END_GAME, LINES]] as const) {
        const without = await wokenOf({ stored: one, policy, receipt: TODAYS_RECEIPT }, lines);
        expect((without.envelopeBasis as Readonly<{ shape: object }>).shape).not.toHaveProperty("end_game_attackers");
        expect(without.askContract).not.toHaveProperty("held_rounds");
      }
      expect((await wokenOf({ stored: { ...one, askContract: { ...one.askContract, dig_run: true } }, receipt: TODAYS_RECEIPT }, RECIPE)).askContract).not.toHaveProperty("held_rounds");
    }
    // A quick look has no extra round to hold.
    expect((await wokenOf({ stored: stored({ planTier: "premium" }) }, RECIPE)).askContract).not.toHaveProperty("held_rounds");
  });

  it("v2 without a set (RUN_BUILT): nothing to copy, the lines are kept", async () => {
    const { application, order, recordedLines, started } = arrangeWaker({ set: null, copy: "NONE" });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "copyStartPathsForReadmission", "recordPurposeLines",
      "recordMemoryQuestion"]);
    expect(started[0]!.envelopeBasis).toMatchObject({ shape: { paths: 3, paths_source: "RUN_BUILT" } });
    expect(recordedLines).toEqual([{ ownerRef: OWNER_REF, runId: NEW_RUN, lines: LINES }]);
  });

  // Changed on purpose (the one-company door): a set on a one-company panel used to be ASK_AGAIN (the waiting run closed
  // CHOICE_UNAVAILABLE), because admission dropped the paths for one company. Now admission refuses such an ask until its person was
  // told (ASK_ONE_COMPANY_NOTICE_REQUIRED), and a waiting run's person never was, so it keeps its place in line (NOT_NOW), as for
  // models that are busy, until several companies can be reached again.
  it("a set on a one-company panel, the run admitted on several: NOT_NOW, the run keeps its place and nothing is written", async () => {
    const { application, order, recorded, dispatched, started, lines } = arrangeWaker({ panel: ONE_MAKER });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`]);
    expect(recorded).toEqual([]);
    expect(started).toEqual([]);
    expect(dispatched).toEqual([]);
    void lines;
  });

  it("a run admitted on one company (its receipt's member) is re-admitted on one company, with its paths", async () => {
    const { application, order, started } = arrangeWaker({ panel: ONE_MAKER, receipt: { one_company: true } });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "copyStartPathsForReadmission", "recordPurposeLines",
      "recordMemoryQuestion"]);
    expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", one_company: true, shape: { graders: 0 } });
  });

  it("a run admitted on one company, re-admitted while several companies can be reached: an ordinary debate, no member", async () => {
    const { application, started } = arrangeWaker({ receipt: { one_company: true } });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2" });
    expect(started[0]!.envelopeBasis).not.toHaveProperty("one_company");
  });

  // A waiting one-company debate whose lines ask for a thing keeps both facts and its plan's attackers; once several companies are back,
  // the attackers are capped by the other companies (here one).
  it("a run admitted on one company with an end game: one company and its plan's attackers; several companies back: capped", async () => {
    const paid = { policy: POLICY_END_GAME, receipt: { ...END_GAME_RECEIPT, one_company: true }, planId: "PLUS" as const };
    const alone = arrangeWaker({ ...paid, panel: ONE_MAKER });
    parent.lines = RECIPE;
    await expect(alone.application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(alone.started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2-end-game", one_company: true, no_structure_repair: true,
      serve_leg: { attack_sites: 2 }, shape: { plan: "plus", graders: 0, end_game_attackers: 2 } });
    expect(alone.recordedLines).toEqual([{ ownerRef: OWNER_REF, runId: NEW_RUN, lines: RECIPE }]);
    vi.restoreAllMocks();
    const back = arrangeWaker(paid);
    parent.lines = RECIPE;
    await expect(back.application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(back.started[0]!.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2-end-game", shape: { plan: "plus", end_game_attackers: 1 } });
    expect(back.started[0]!.envelopeBasis).not.toHaveProperty("one_company");
  });

  it("a set where the start step is off: ASK_AGAIN; no set there: today's re-admission, byte for byte", async () => {
    const off = arrangeWaker({ policy: debateShapePolicyStartValues() });
    await expect(off.application.wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 1 });
    expect(off.recorded).toEqual([expect.objectContaining({ runId: OLD_RUN, reason: "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE" })]);
    vi.restoreAllMocks();
    const carryOn = stored({ askContract: { ...stored().askContract, carry_on_to_report: true } });
    const today = arrangeWaker({ policy: debateShapePolicyStartValues(), set: null, stored: carryOn });
    await expect(today.application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(today.order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "recordMemoryQuestion"]);
    expect(isShapeReceiptV2(today.started[0]!.envelopeBasis)).toBe(false);
    expect(today.started[0]!.askContract).not.toHaveProperty("carry_on_to_report");
    expect(today.recordedLines).toEqual([]);
  });

  it("the start step off and only one company to be reached: never re-admitted on it, the run keeps its place and nothing is written", async () => {
    const { application, order, recorded, started, dispatched } = arrangeWaker({ policy: debateShapePolicyStartValues(), set: null, panel: ONE_MAKER });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 0 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`]);
    expect([recorded, started, dispatched]).toEqual([[], [], []]);
  });

  it("a planned set the copy cannot find: the new run is recorded FAILED (READMISSION), no memory question, no dispatch", async () => {
    const { application, order, recorded, dispatched, lines } = arrangeWaker({ copy: "NONE" });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 1 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "copyStartPathsForReadmission"]);
    expect(recorded).toEqual([expect.objectContaining({ runId: NEW_RUN, reason: "RUN_SETUP_FAILED:READMISSION" })]);
    expect(dispatched).toEqual([]);
    expect(lines()).toContainEqual(expect.objectContaining({ event: "api.wait.readmission_failed", runId: OLD_RUN, newRunId: NEW_RUN }));
  });

  it("a set the plan did not read (the run was to build its own list) but the copy found: the new run FAILED (READMISSION) too", async () => {
    const { application, order, recorded, dispatched, started } = arrangeWaker({ set: null, copy: "COPIED" });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 0, failed: 1 });
    expect(started[0]!.envelopeBasis).toMatchObject({ shape: { paths: 3, paths_source: "RUN_BUILT" } });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "copyStartPathsForReadmission"]);
    expect(recorded).toEqual([expect.objectContaining({ runId: NEW_RUN, reason: "RUN_SETUP_FAILED:READMISSION" })]);
    expect(dispatched).toEqual([]);
  });

  // Review of Task 39: the start step runs only for a signed-in person (submit's `principal.kind === "server"`); a waiting
  // run asked signed out (no content key, no owner) is re-admitted as today's debate on a version that runs the step.
  it("a signed-out person's waiting run (no content key) is re-admitted as today's debate: no start, no copy, no lines", async () => {
    const legacy: WaitingRun = Object.freeze({ ...waiting, ownerRef: null, legacyAskerId: "legacy:readmission" });
    const { application, order, started, recordedLines } = arrangeWaker({ run: legacy, set: null,
      stored: stored({ contentEncrypted: false, askerId: "legacy:readmission" }) });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(order).toEqual([`readStartPaths:${OLD_RUN}`, "startReadmittedRun", "recordMemoryQuestion"]);
    expect(started[0]!.principal).toEqual({ kind: "legacy", legacyAskerId: "legacy:readmission" });
    expect(isShapeReceiptV2(started[0]!.envelopeBasis)).toBe(false);
    expect(recordedLines).toEqual([]);
  });

  it("no store composed: no set is read, and a run that builds its own list keeps only its lines", async () => {
    const { application, order, started } = arrangeWaker({ store: false });
    await expect(application.wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(order).toEqual(["startReadmittedRun", "recordPurposeLines", "recordMemoryQuestion"]);
    expect(started[0]!.envelopeBasis).toMatchObject({ shape: { paths: 3, paths_source: "RUN_BUILT" } });
  });
});
