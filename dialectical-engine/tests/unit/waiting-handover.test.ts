/**
 * Whether a run that waited through an upload can go on in the new release on the same run (apps/api/src/waiting-handover.ts, migration
 * 0279), decided without an AI and without a write: the AIs it was admitted on, its receipt, and the choices its person made. The hand-over
 * itself is proven on a real database in tests/integration/waiting-run-handover-0279.test.ts. Made-up question and models.
 */
import { describe, expect, it, vi } from "vitest";
import { AskRefusal, type PlannedAskAdmission } from "@debateai/api";
import type { PathId, PurposeLines } from "@debateai/contract";
import type { DiscoveredPanelMember, StoredAsk, StoredStartPathSet } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import {
  END_GAME_ATTACKERS_START, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues
} from "@debateai/register";
import { engineForAsk } from "../../apps/api/src/engine-ask.js";
import { askShapesForPanel } from "../../apps/api/src/debate-shape-ask.js";
import { lengthGuidanceForAsk } from "../../apps/api/src/length-guidance-ask.js";
import { carriedPanelOf, planWaitingHandover, releaseTakesHandovers } from "../../apps/api/src/waiting-handover.js";

const TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1, finalRetryAttempts: 1, branchingFactor: 2,
  compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
const length = lengthGuidanceForAsk(lengthGuidancePolicyStartValues(), { depth: 1, answerLength: "standard" }, "free");
const engine = engineForAsk({ policy: engineVersionPolicyStartValues(), length, makers: 2, mapOpening: false });
const receipt = (extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({
  ...computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 1, backupSequencesProvisioned: 0, engine, ...(length === null ? {} : { length }) }), ...extra });
/** A debate its person started on one company's AIs, as admission mints its receipt: the member comes with a path debate's shape only. */
const ONE_COMPANY = computeStructuralCeilingBasis({ ...TERMS, panelSize: 2, depth: 1, backupSequencesProvisioned: 0, engine, oneCompany: true,
  ...(length === null ? {} : { length }), shapeV2: askShapesForPanel({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() },
    { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" }, "free", 1, { paths: 2, pathsSource: "MENU" }, true).shapeV2! });
const seat = (maker: string, model: string): DiscoveredPanelMember => Object.freeze({ provider_ref: `gate:${model}`, maker, model_id: model,
  probe_evidence_ref: `probe:${model}`, probed_at: "2026-11-04T00:00:00.000Z" });
/** The AIs this release asks, each at its own address. */
const ais = (...models: readonly string[]) => models.map((model) => ({ model_id: model, provider_ref: `gate:${model}` }));
const PANEL = Object.freeze([seat("Red", "red-1"), seat("Red", "red-2"), seat("Blue", "blue-1")]);

describe("the release keys a hand-over can name", () => {
  it("takes a released key only: a local site and the first release hand nothing over", () => {
    expect(releaseTakesHandovers(["r17", "0123456789ab"].join("-"))).toBe(true);
    for (const key of ["legacy", "", "r0-0123456789ab", "r17-0123456789AB", "r17-0123"]) expect(releaseTakesHandovers(key), key).toBe(false);
  });
});

describe("the AIs a waiting run keeps", () => {
  it("those of its own panel the release still offers, when two companies are left", () => {
    expect(carriedPanelOf({ panel: PANEL, receipt: receipt() }, ais("red-2", "blue-1", "green-1"))).toEqual([PANEL[1], PANEL[2]]);
    expect(carriedPanelOf({ panel: PANEL, receipt: receipt() }, ais("red-1", "red-2"))).toBeNull();
    expect(carriedPanelOf({ panel: PANEL, receipt: receipt() }, ais())).toBeNull();
  });

  it("only at the address it was admitted on, where the release names its addresses: a renamed gate is not the run's", () => {
    const moved = [...ais("red-1", "red-2"), { model_id: "blue-1", provider_ref: "gate:renamed" }];
    expect(carriedPanelOf({ panel: PANEL, receipt: receipt() }, moved)).toBeNull();
    expect(carriedPanelOf({ panel: PANEL, receipt: receipt() }, [...moved, { model_id: "blue-1", provider_ref: "gate:blue-1" }])).toEqual([...PANEL]);
    // A site with no addresses of its own to compare names the models alone.
    expect(carriedPanelOf({ panel: PANEL, receipt: receipt() }, [{ model_id: "red-1" }, { model_id: "blue-1" }])).toEqual([PANEL[0], PANEL[2]]);
  });

  it("one company is enough only for a debate its person started on one company's AIs", () => {
    const alone = { panel: PANEL.slice(0, 2), receipt: ONE_COMPANY };
    expect(carriedPanelOf(alone, ais("red-1"))).toEqual([PANEL[0]]);
    expect(carriedPanelOf(alone, ais("blue-1"))).toBeNull();
  });

  it("none on a receipt the runner would refuse at pickup: malformed, or without an engine", () => {
    const { engine: _engine, ...older } = receipt();
    void _engine;
    for (const bad of [null, {}, { ...receipt(), max_model_attempts: "many" }, older]) {
      expect(carriedPanelOf({ panel: PANEL, receipt: bad }, ais("red-1", "blue-1"))).toBeNull();
    }
  });
});

describe("what becomes of a run that waited through an upload", () => {
  const stored = (depthParams: StoredAsk["depthParams"] = { depth: 1 }): StoredAsk => ({
    runId: "11111111-1111-4111-8111-111111111111", releaseKey: ["r16", "0123456789ab"].join("-"), registerVersion: 16, questionLine: "Should the mill reopen?",
    askContract: { decision_scope: "test", steering_presets: [], steering_annotations: [], critic_unavailable_cap: { applied: false } },
    askerId: "owner:44444444-4444-4444-8444-444444444444", sessionId: "33333333-3333-4333-8333-333333333333", callerScope: "ASKER",
    asOf: new Date("2026-11-04T09:00:00.000Z"), askerRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:test", compositionBudgetTier: "low",
    planTier: "free", depthParams, argumentLanguageTag: "en", argumentLanguageName: "English", contentEncrypted: true });
  const plan = (input: Readonly<{ offered?: readonly string[]; answer?: AskRefusal; receipt?: unknown; depthParams?: StoredAsk["depthParams"] }> = {}) => {
    const asked = vi.fn(async (): Promise<PlannedAskAdmission | AskRefusal> => input.answer ?? ({ envelopeBasis: receipt(), discoveredPanel: PANEL,
      risk: { effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:test" }, criticUnavailableCap: { applied: false } } as unknown as PlannedAskAdmission));
    const evaluate = vi.fn((_panel: readonly DiscoveredPanelMember[], _oneCompany: boolean) => asked);
    return { asked, evaluate, result: planWaitingHandover({ stored: stored(input.depthParams), planId: null, evaluate, offered: ais(...input.offered ?? ["red-1", "blue-1"]),
      settings: { debateShapePolicy: debateShapePolicyStartValues(), lengthGuidancePolicy: lengthGuidancePolicyStartValues() },
      admission: { panel: PANEL, receipt: input.receipt ?? receipt(), storyTier: "low", rotated: false, dig: false } }) };
  };

  it("HAND_OVER when this version still takes every choice, evaluated over the AIs it keeps", async () => {
    const { result, evaluate } = plan();
    expect(await result).toEqual({ kind: "HAND_OVER", planId: null });
    expect(evaluate).toHaveBeenCalledWith([PANEL[0], PANEL[2]], false);
  });

  it("NOT_CARRIED, asking this version nothing, when too few of its AIs are left", async () => {
    const { result, evaluate } = plan({ offered: ["red-1"] });
    expect(await result).toEqual({ kind: "NOT_CARRIED" });
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("ASK_AGAIN when this version refuses a choice for good; NOT_NOW, by its code, for a refusal that may pass", async () => {
    const refused = (code: string) => plan({ answer: new AskRefusal(new TypedDomainError(code, "test")) }).result;
    expect(await refused("STRUCTURAL_CEILING_DEPTH_ABOVE_SEALED_MAXIMUM")).toEqual({ kind: "ASK_AGAIN" });
    expect(await refused("ASK_PLAN_TIER_MODEL_UNAVAILABLE")).toEqual({ kind: "NOT_NOW", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
  });

  // The end game, stage 1: a debate whose person asked for a thing. The run itself goes on, so its receipt, its lines and its paths stay as they are; what is
  // decided here is only whether they can still be read, by the re-admission's own rule.
  const THING: PurposeLines = Object.freeze({ harm: true as const, answers: [
    Object.freeze({ question: "What do you want to get?", answer: "A full plan", result: true as const, brief: "Every step, with its date" }),
    Object.freeze({ question: "Who is it for?", answer: "The whole village", assumed: true as const })] });
  const START_POLICY = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
  const withAnswer = computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 1, backupSequencesProvisioned: 0, engine, ...(length === null ? {} : { length }),
    shapeV2: askShapesForPanel({ ...START_POLICY, endGameAttackers: END_GAME_ATTACKERS_START }, { depth: 1 }, "free", 2, { paths: 2, pathsSource: "MENU", result: true }).shapeV2! });
  const PATHS: StoredStartPathSet = Object.freeze({ runId: "11111111-1111-4111-8111-111111111111", source: "MENU", width: 3, chosenBy: "PERSON", carryOnToReport: false, menu: null,
    paths: Object.freeze([1, 2].map((no) => Object.freeze({ pathId: `b${String(no)}` as PathId, pathNo: no, author: "AI_SUGGESTION" as const, title: `Path ${String(no)}`,
      question: `What does path ${String(no)} weigh?`, ownWords: Object.freeze([]), viewpoints: Object.freeze([{ viewpointId: `pt1${String(no)}`, pickNo: null, title: `Path ${String(no)}`,
        question: `What does path ${String(no)} weigh?`, own: false }]) }))) });
  const planThing = (lines: PurposeLines | null | "UNREADABLE" | "GONE", dig = false) => {
    const asked = vi.fn(async (): Promise<PlannedAskAdmission | AskRefusal> => ({ envelopeBasis: withAnswer, discoveredPanel: PANEL,
      risk: { effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:test" }, criticUnavailableCap: { applied: false } } as unknown as PlannedAskAdmission));
    const own = stored();
    return { asked, result: planWaitingHandover({ stored: dig ? { ...own, askContract: { ...own.askContract, dig_run: true } } : own, planId: null, evaluate: () => asked,
      offered: [{ model_id: "red-1" }, { model_id: "blue-1" }], startPaths: PATHS, startedAttackers: dig ? null : 0, readPurposeLines: async () => lines,
      startWidths: () => ({ options: [3], default: 3 }), settings: { debateShapePolicy: START_POLICY, lengthGuidancePolicy: lengthGuidancePolicyStartValues() },
      admission: { panel: PANEL, receipt: dig ? receipt() : withAnswer, storyTier: "medium", rotated: false, dig } }) };
  };

  it("a debate that asked for a thing is handed over with it, though this version writes no such answers", async () => {
    const { asked, result } = planThing(THING);
    expect(await result).toEqual({ kind: "HAND_OVER", planId: null });
    expect(asked).toHaveBeenCalledWith(expect.anything(), "free", expect.objectContaining({ paths: 2, pathsSource: "MENU", result: true, keptAttackers: 0 }));
  });

  it("its lines cannot be read now: it keeps its place; gone or never stored: it is closed by the code the operator reads, nothing evaluated", async () => {
    const later = planThing("UNREADABLE");
    expect(await later.result).toEqual({ kind: "NOT_NOW", code: "READMISSION_PURPOSE_LINES_UNREADABLE" });
    for (const lines of ["GONE", null] as const) {
      const lost = planThing(lines);
      expect(await lost.result, String(lines)).toEqual({ kind: "ASK_AGAIN", code: "READMISSION_END_GAME_NOT_KEPT" });
      expect(lost.asked).not.toHaveBeenCalled();
    }
    expect(later.asked).not.toHaveBeenCalled();
  });

  it("a dig has no lines of its own: it is handed over, whatever a read of them would say", async () => {
    expect(await planThing("UNREADABLE", true).result).toEqual({ kind: "HAND_OVER", planId: null });
  });
});
