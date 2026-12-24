/**
 * V4 start step, Task 34 (spec 2026-11-03 §4.2, §4.3, §5): the v2 decision and admission. The ONE v2 predicate
 * (`startStepWidthsFor`) answers widths only with the switch on for the plan, no VALID scorecard (v2 pins backup 0) and a
 * signed-in person (every version a debate is admitted on has the engine row in force); admission then mints shape
 * receipt v2 for a panel of two makers or more (one
 * maker keeps today's receipt), with engine 2's answer check at 0 (the map no longer opens the debate) and a web pack per
 * path on a paid plan that can search. The picker's role split reads a v2 receipt on its own terms: each path's root is a
 * POSITION call, no cross replies, and every path's answer so far is left out of SUPPORT_ATTACK (Task 40 prices those
 * calls on the fixed seats).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateAskAdmission, evaluationOrRefusal, type RunCreationSettings } from "@debateai/api";
import type { AskRequest } from "@debateai/contract";
import type { DiscoveredPanelMember } from "@debateai/db";
import {
  END_GAME_ATTACKERS_START, PATH_REWRITE_POLICY, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues,
  engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveDebateShape, resolveDebateShapeV2, webSitesOf,
  type DebateShapePolicy, type DebateShapeV2Input
} from "@debateai/register";
import { admittedShapeOf, admittedShapeV2Of, expectedCallsByRoleFromBasis } from "../../apps/api/src/ask-model-picker.js";
import {
  askShapesForPanel, askStartShapeOf, normaliseAskForDebateShape, startRunBuiltPaths, startStepWidthsFor, type StartStepGate
} from "../../apps/api/src/debate-shape-ask.js";
import { digParentOfAsk, webSitesForAsk } from "../../apps/api/src/engine-ask.js";
import { expectedPlanOf } from "../../apps/api/src/expected-room.js";
import { expectedQuestionOf } from "../../apps/api/src/ask-room.js";
import { startOfAsk, type AskStart } from "../../apps/api/src/start-paths-at-ask.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";

const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
const member = (providerRef: string, maker: string, modelId: string): DiscoveredPanelMember => Object.freeze({
  provider_ref: providerRef, maker, model_id: modelId, probe_evidence_ref: `probe:${providerRef}`, probed_at: "2026-11-04T00:00:00.000Z" });
/** The free plan's two local roster models (PLAN_TIER_ROSTERS.free), two makers. */
const PANEL = Object.freeze([member("development:codex-cli", "OpenAI", "gpt-5.6-luna"), member("development:claude-cli", "Anthropic", "claude-sonnet-5")]);
const ONE_MAKER = Object.freeze([member("development:codex-cli", "OpenAI", "gpt-5.6-luna"), member("development:claude-cli", "OpenAI", "claude-sonnet-5")]);
/** The switch absent: today's row (R22). */
const POLICY = debateShapePolicyStartValues();
/** The switch on (Task 11): the same row with the start step's widths. */
const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
/** Final review B-I1: this release's version, the switch on and the result policy (only such a version builds results). */
const POLICY_RESULT: DebateShapePolicy = { ...POLICY_ON, endGameAttackers: END_GAME_ATTACKERS_START };
const ENGINE = engineVersionPolicyStartValues();
const LENGTH_POLICY = lengthGuidancePolicyStartValues();
const SHAPED_DEPTH = Object.freeze({ depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const);
const ASK: AskRequest = { question_line: "Should cities price congestion?", risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:test", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "start step admission test",
  as_of: "2026-11-04T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [] };
const GATE: StartStepGate = Object.freeze({ policy: POLICY_ON, scorecardInForce: false, serverPrincipal: true });
const MENU_3 = Object.freeze({ paths: 3, pathsSource: "MENU" as const });

type Seen = { shape: unknown; shapeV2: unknown; web: unknown };
function settings(input: Readonly<{ engine?: boolean; panel?: readonly DiscoveredPanelMember[]; seen?: Seen[]; policy?: DebateShapePolicy }>): RunCreationSettings {
  return {
    strangerSampleRate: 0, releaseKey: TEST_RELEASE_KEY, registerVersion: 1, batteryVersion: "battery:start", settlementWatchHandle: "watch:start",
    resolveDiscoveredPanel: async () => input.panel ?? PANEL,
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web, oneCompany }) => {
      input.seen?.push({ shape, shapeV2: shapeV2 ?? null, web });
      return computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned,
        ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }),
        engine, ...(web === null ? {} : { web }), ...(oneCompany === true ? { oneCompany } : {}) });
    },
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({ effectiveRiskTier, tierSource, tierProvenanceRef }),
    debateShapePolicy: input.policy ?? POLICY_ON,
    ...(input.engine === true ? { lengthGuidancePolicy: LENGTH_POLICY, engineVersionPolicy: ENGINE } : {})
  };
}

describe("startStepWidthsFor: the ONE v2 predicate", () => {
  it("answers the plan's widths when the switch is on, no scorecard is VALID and the person is signed in", () => {
    expect(startStepWidthsFor(GATE, "plus")).toEqual({ options: [3, 5, 7], default: 5 });
    expect(startStepWidthsFor(GATE, "free")).toEqual({ options: [3], default: 3 });
  });

  it("answers null for a VALID scorecard, a signed-out person, the row switched off, no row, or the switch absent", () => {
    for (const change of [{ scorecardInForce: true }, { serverPrincipal: false },
      { policy: { ...POLICY_ON, enabled: false } }, { policy: null }, { policy: POLICY }] as const) {
      expect(startStepWidthsFor({ ...GATE, ...change }, "plus"), JSON.stringify(Object.keys(change))).toBeNull();
    }
  });

  it("caps Free at 3 paths whatever the row says", () => {
    const wide: DebateShapePolicy = { ...POLICY_ON, startStep: { widths: { ...POLICY_ON.startStep!.widths, free: { options: [3, 5], default: 5 } } } };
    expect(startStepWidthsFor({ ...GATE, policy: wide }, "free")).toEqual({ options: [3], default: 3 });
  });
});

describe("the ask's start shape", () => {
  const PAID = Object.freeze({ options: Object.freeze([3, 5, 7]), default: 5 });
  it("an ask without verified paths (an old page's ask on a v2 version) is RUN_BUILT at the default width; Free at most 3", () => {
    expect(askStartShapeOf({ options: [3, 5, 7], default: 5 }, "plus", null)).toEqual({ paths: 5, pathsSource: "RUN_BUILT" });
    expect(askStartShapeOf({ options: [3], default: 3 }, "free", null)).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
    expect(startRunBuiltPaths(PAID, "plus")).toBe(5);
    expect(startRunBuiltPaths(PAID, "free")).toBe(3);
    // A dig that sends no paths builds one, on every plan; its verified paths (picks) keep their count.
    expect(askStartShapeOf(PAID, "plus", null, true)).toEqual({ paths: 1, pathsSource: "RUN_BUILT" });
    expect(askStartShapeOf({ options: [3], default: 3 }, "free", null, true)).toEqual({ paths: 1, pathsSource: "RUN_BUILT" });
    expect(askStartShapeOf(PAID, "plus", { source: "DIG_PICKS", paths: ["b1", "b2"] }, true)).toEqual({ paths: 2, pathsSource: "DIG_PICKS" });
  });

  it("verified paths keep their count and their source; no widths, no start", () => {
    expect(askStartShapeOf(PAID, "plus", { source: "MENU", paths: ["b1", "b2"] })).toEqual({ paths: 2, pathsSource: "MENU" });
    expect(askStartShapeOf(PAID, "pro", { source: "DIG_PICKS", paths: ["b1", "b2", "b3", "b4"] })).toEqual({ paths: 4, pathsSource: "DIG_PICKS" });
    expect(askStartShapeOf(null, "plus", null)).toBeNull();
    expect(askStartShapeOf(null, "plus", { source: "MENU", paths: ["b1"] })).toBeNull();
  });

  it("two makers or more with a start: shape v2 only; one maker: neither; no start: today's shape", () => {
    expect(askShapesForPanel(POLICY_ON, SHAPED_DEPTH, "plus", 1, { paths: 5, pathsSource: "MENU" })).toEqual({ shape: null, shapeV2: null });
    expect(askShapesForPanel(POLICY_ON, SHAPED_DEPTH, "plus", 4, { paths: 5, pathsSource: "MENU" })).toEqual({ shape: null,
      shapeV2: resolveDebateShapeV2(POLICY_ON, "plus", { ...SHAPED_DEPTH, paths: 5, pathsSource: "MENU" }, 4) });
    expect(askShapesForPanel(POLICY_ON, SHAPED_DEPTH, "plus", 4, null)).toEqual({ shapeV2: null,
      shape: resolveDebateShape({ policy: POLICY_ON, plan: "plus", makers: 4, settings: SHAPED_DEPTH }) });
    expect(askShapesForPanel(undefined, { depth: 1 }, "plus", 4, null)).toEqual({ shape: null, shapeV2: null });
  });
});

describe("admission mints shape receipt v2", () => {
  const freeAsk = normaliseAskForDebateShape(ASK, POLICY_ON, "free", LENGTH_POLICY);

  it("Free, three chosen paths: receipt v2 with engine 2's answer check at 0 and no web part", async () => {
    const seen: Seen[] = [];
    const v2 = await evaluateAskAdmission(settings({ engine: true, seen }), freeAsk, null, undefined, "free", MENU_3);
    expect(seen).toEqual([{ shape: null, shapeV2: expect.objectContaining({ paths: 3, pathsSource: "MENU" }), web: null }]);
    expect(v2.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", shape: { plan: "free", paths: 3, paths_source: "MENU",
      graders: 1, gap_rounds: 0, nodes: 12, path_outcome_sites: 6 }, engine: { sites: { answer_check: 0 } } });
    expect("web" in v2.envelopeBasis).toBe(false);
    // The same ask on a version without the engine row is refused: the older grading is retired, so no receipt is minted.
    await expect(evaluateAskAdmission(settings({}), normaliseAskForDebateShape(ASK, POLICY_ON, "free"), null, undefined, "free", MENU_3))
      .rejects.toMatchObject({ code: "ENGINE_ROW_REQUIRED" });
  });

  it("the shared reader and the role split read the v2 receipt on its own terms", async () => {
    const v2 = await evaluateAskAdmission(settings({ engine: true }), freeAsk, null, undefined, "free", MENU_3);
    expect(admittedShapeV2Of(v2.envelopeBasis)).toMatchObject({ shape: { paths: 3 }, counts: { nodes: 12, pathOutcomeSites: 6 } });
    expect(admittedShapeOf(v2.envelopeBasis)).toBeNull();
    expect(expectedCallsByRoleFromBasis(v2.envelopeBasis)).toEqual({ POSITION: 3, CROSS_EXCHANGE: 0, SUPPORT_ATTACK: 9,
      JUDGE: 12 + 2, REVIEWER: 12 + 2, ANSWER_WRITER: 3, ANSWER_CHECKER: 3 });
  });

  it("evaluationOrRefusal hands the start on", async () => {
    const v2 = await evaluationOrRefusal(settings({ engine: true }), freeAsk, null, "free", MENU_3);
    expect(v2).toMatchObject({ envelopeBasis: { formula_version: "DR-185-shape-v2" } });
  });

  // Changed on purpose (the one-company door): "one maker with a start" used to give today's receipt (DR-184-v4, the paths dropped). A
  // start on a one-company panel is now refused without the person's sign, and with it is a one-company receipt v2.
  it("no start (the switch absent or off): today's receipt, even with the switch on, and one company refused; one company with a start: refused, or v2 with the sign", async () => {
    const seen: Seen[] = [];
    const today = await evaluateAskAdmission(settings({ engine: true, seen }), freeAsk, null, undefined, "free");
    expect(seen).toEqual([{ shape: expect.objectContaining({ plan: "free", answers: 2 }), shapeV2: null, web: null }]);
    // Today's shape receipt (v1), on the new grading: its map opens the debate, so the engine's answer check is a site. Its
    // attempts: the shape's 160, plus the engine's 2 comparing judges (two makers), 2 investigations and the answer check,
    // each at the panel member's 3 attempts (15).
    expect(today.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v1", max_model_attempts: 175,
      per_site_attempts: { panel_member: 3 },
      engine: { sites: { comparing_judges: 2, investigations: 2, answer_check: 1, added_model_attempts: 15 } } });
    expect(admittedShapeV2Of(today.envelopeBasis)).toBeNull();
    expect(admittedShapeOf(today.envelopeBasis)).toMatchObject({ shape: { answers: 2 } });
    await expect(evaluateAskAdmission(settings({ engine: true, panel: ONE_MAKER }), freeAsk, null, undefined, "free", MENU_3))
      .rejects.toMatchObject({ name: "AskRefusal", code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    const oneMaker = await evaluateAskAdmission(settings({ engine: true, panel: ONE_MAKER }), { ...freeAsk, one_company_notice: true },
      null, undefined, "free", MENU_3);
    expect(oneMaker.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", one_company: true, no_structure_repair: true });
    expect(admittedShapeV2Of(oneMaker.envelopeBasis)).toMatchObject({ shape: { graders: 0, closeCallExtraGraders: 0, paths: 3 } });
    // Without a start, one company is refused, the sign or not: only a path debate has the notice that tells the person.
    for (const ask of [freeAsk, { ...freeAsk, one_company_notice: true as const }]) {
      await expect(evaluateAskAdmission(settings({ engine: true, panel: ONE_MAKER }), ask, null, undefined, "free"))
        .rejects.toMatchObject({ name: "AskRefusal", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    }
  });
});

// The live one-company case: the plan's roster names several companies, and the other companies' models failed their probe, so they
// are missing from the panel and one company is left. Without `&& !oneCompany` on the missing-model refusal, this ask would get
// today's "busy" refusal even with the sign.
describe("one company left because the other companies' models are missing from the panel", () => {
  const LUNA = member("development:codex-cli", "OpenAI", "gpt-5.6-luna");
  const refusal = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => (error as { code?: string }).code);

  it("Free (two makers on the roster), Anthropic's model missing: 409's code without the sign, a one-company receipt with it", async () => {
    expect(await refusal(evaluateAskAdmission(settings({ engine: true, panel: [LUNA] }), ASK, null, undefined, "free", MENU_3)))
      .toBe("ASK_ONE_COMPANY_NOTICE_REQUIRED");
    const admitted = await evaluateAskAdmission(settings({ engine: true, panel: [LUNA] }), { ...ASK, one_company_notice: true },
      null, undefined, "free", MENU_3);
    expect(admitted.discoveredPanel.map((one) => one.model_id)).toEqual(["gpt-5.6-luna"]);
    expect(admitted.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2", panel_size: 1, one_company: true,
      no_structure_repair: true, shape: { graders: 0, close_call_extra_graders: 0, paths: 3 } });
  });

  it("premium (three makers), one model missing, two companies left and no rotation: today's refusal, the sign or not", async () => {
    const premium = { ...ASK, plan_tier: "premium" as const };
    const two = [member("development:sol", "OpenAI", "gpt-5.6-sol"), member("development:opus", "Anthropic", "claude-opus-5")];
    for (const ask of [premium, { ...premium, one_company_notice: true as const }]) {
      expect(await refusal(evaluateAskAdmission(settings({ engine: true, panel: two }), ask, null, undefined, "plus", MENU_3)))
        .toBe("ASK_PLAN_TIER_MODEL_UNAVAILABLE");
    }
  });

  it("premium, two models missing, one company left: 409's code without the sign, one company with it", async () => {
    const premium = { ...ASK, plan_tier: "premium" as const };
    const one = [member("development:sol", "OpenAI", "gpt-5.6-sol")];
    expect(await refusal(evaluateAskAdmission(settings({ engine: true, panel: one }), premium, null, undefined, "plus", MENU_3)))
      .toBe("ASK_ONE_COMPANY_NOTICE_REQUIRED");
    const admitted = await evaluateAskAdmission(settings({ engine: true, panel: one }), { ...premium, one_company_notice: true },
      null, undefined, "plus", MENU_3);
    expect(admitted.envelopeBasis).toMatchObject({ one_company: true, panel_size: 1 });
  });

  it("no company at all: today's refusal, the sign or not; and no start step: today's refusal for one company left", async () => {
    for (const ask of [ASK, { ...ASK, one_company_notice: true as const }]) {
      expect(await refusal(evaluateAskAdmission(settings({ engine: true, panel: [] }), ask, null, undefined, "free", MENU_3)))
        .toBe("ASK_PLAN_TIER_MODEL_UNAVAILABLE");
      expect(await refusal(evaluateAskAdmission(settings({ engine: true, panel: [LUNA] }), ask, null, undefined, "free")))
        .toBe("ASK_PLAN_TIER_MODEL_UNAVAILABLE");
    }
  });
});

/**
 * Intent first, part 3a, Task 7: an ask whose person asked for a thing (an answer of the final purpose lines carries `result`: the
 * page's, or the server's own for "Just answer it") is admitted as a result debate, its receipt minted with the result's calls; a dig,
 * which copies its first debate's lines and never builds a result (the runner's `resultDebateOf`), never is.
 */
describe("a result ask is admitted with the result's calls on its receipt", () => {
  const RECIPE = Object.freeze({ answers: [Object.freeze({ question: "What do you want to get?", answer: "A recipe I can cook tonight",
    result: true as const, brief: "A full panettone recipe" })] });
  const JUDGEMENT = Object.freeze({ answers: [Object.freeze({ question: "What is it for?", answer: "To decide" })] });
  const FREE_WIDTHS = Object.freeze({ options: Object.freeze([3]), default: 3 });
  const startOf = (extra: Partial<AskRequest>) => startOfAsk({ widths: FREE_WIDTHS, plan: "free", registerVersion: 1, ask: { ...ASK, ...extra },
    handOver: null, policy: POLICY_RESULT });

  it("the ask's start marks a result from the final lines; never a dig's, never lines that ask for no thing", () => {
    expect(startOf({ purpose_lines: RECIPE })!.shape).toEqual({ paths: 3, pathsSource: "RUN_BUILT", result: true });
    expect(startOf({ purpose_lines: JUDGEMENT })!.shape).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
    expect(startOf({})!.shape).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
    const parent = Object.freeze({ parent_run_id: "3c0a3c1e-5c0e-4c4e-8a38-000000000247", places: ["p:n7"], mode: "quick" }) as unknown as AskRequest["parent"];
    expect(startOf({ purpose_lines: RECIPE, parent })!.shape).toEqual({ paths: 1, pathsSource: "RUN_BUILT" });
    const publicParent = { public_ref: "88888888-8888-4888-8888-888888888888", places: ["p:n7"], mode: "quick" } as unknown as AskRequest["public_parent"];
    expect(startOf({ purpose_lines: RECIPE, public_parent: publicParent })!.shape).toEqual({ paths: 1, pathsSource: "RUN_BUILT" });
  });

  it("Free, three chosen paths, a result asked: the end-game formula, no attacker, today's author sites and role split", async () => {
    const freeAsk = normaliseAskForDebateShape(ASK, POLICY_RESULT, "free", LENGTH_POLICY);
    const result = await evaluateAskAdmission(settings({ engine: true, policy: POLICY_RESULT }), freeAsk, null, undefined, "free", { ...MENU_3, result: true });
    expect(result.envelopeBasis).toMatchObject({ formula_version: "DR-185-shape-v2-end-game",
      serve_leg: { attack_sites: 0 },
      shape: { plan: "free", paths: 3, path_outcome_sites: 6, end_game_attackers: 0 } });
    const plain = await evaluateAskAdmission(settings({ engine: true, policy: POLICY_RESULT }), freeAsk, null, undefined, "free", MENU_3);
    expect(plain.envelopeBasis.formula_version).toBe("DR-185-shape-v2");
    expect(expectedCallsByRoleFromBasis(result.envelopeBasis)).toEqual(expectedCallsByRoleFromBasis(plain.envelopeBasis));
    expect((result.envelopeBasis.call_sites as { author: number }).author).toBe((plain.envelopeBasis.call_sites as { author: number }).author);
    expect(askShapesForPanel(POLICY_RESULT, SHAPED_DEPTH, "plus", 4, { paths: 5, pathsSource: "MENU", result: true }).shapeV2)
      .toMatchObject({ endGameAttackers: 2 });
  });

  // The end game, stage 2: the tries a debate or a dig holds for each key are stage 1's, number for number: a send-back is a second call at a
  // key whose tries are already held. (The money held at Start does follow the figure's high member: start-step-room.)
  it("a possible send-back adds no try to the receipt: every plan, depth and a dig hold what stage 1 held", async () => {
    const premiumPanel = [member("development:sol", "OpenAI", "gpt-5.6-sol"), member("development:opus", "Anthropic", "claude-opus-5"),
      member("development:grok", "xAI", "grok-4.7-build")];
    const triesOf = async (plan: "free" | "plus", depth: number, start: AskStart["shape"]) => {
      const asked: AskRequest = { ...ASK, plan_tier: plan === "free" ? "free" : "premium", depth_params: { depth } };
      const ask = normaliseAskForDebateShape(asked, POLICY_RESULT, plan, LENGTH_POLICY);
      const { envelopeBasis: basis } = await evaluateAskAdmission(settings({ engine: true, policy: POLICY_RESULT,
        ...(plan === "free" ? {} : { panel: premiumPanel }) }), ask, null, undefined, plan, start);
      const { path_outcome_sites: pathTexts } = basis.shape as { path_outcome_sites: number };
      return { most: basis.max_model_attempts, each: basis.per_site_attempts, sites: basis.call_sites,
        serve: basis.serve_leg, reserve: basis.serve_reserve_attempts, pathTexts };
    };
    const each = { judge: 3, organ: 3, panel_member: 3, cooldown_site: 4 };
    const serve = { synthesis_loop_sites: 6, selected: "SYNTHESIS_LOOP" };
    expect(await triesOf("free", 1, { ...MENU_3, result: true })).toEqual({ most: 186, each,
      sites: { author: 18, panel: 12, reviewer: 12, serve: 6 }, serve: { ...serve, attack_sites: 0 }, reserve: 18, pathTexts: 6 });
    expect(await triesOf("plus", 1, { paths: 5, pathsSource: "MENU", result: true })).toEqual({ most: 486, each,
      sites: { author: 47, panel: 50, reviewer: 25, serve: 8 }, serve: { ...serve, attack_sites: 2 }, reserve: 24, pathTexts: 20 });
    expect(await triesOf("plus", 2, { paths: 5, pathsSource: "MENU", result: true })).toEqual({ most: 766, each,
      sites: { author: 67, panel: 90, reviewer: 45, serve: 8 }, serve: { ...serve, attack_sites: 2 }, reserve: 24, pathTexts: 20 });
    expect(await triesOf("plus", 1, { paths: 2, pathsSource: "DIG_PICKS" })).toEqual({ most: 205, each,
      sites: { author: 18, panel: 20, reviewer: 10, serve: 6 }, serve, reserve: 18, pathTexts: 8 });
    // A dig's own text is written after its receipt's calls, on the rewrite's own tries.
    expect([PATH_REWRITE_POLICY.maxRounds, PATH_REWRITE_POLICY.freeMaxRounds, PATH_REWRITE_POLICY.writerBound.maxAttempts]).toEqual([2, 1, 3]);
  });

  it("the price shown before Start plans the end game's calls for an ask that asked for a thing", () => {
    const settingsClass = { planTier: "premium", depth: 1, shape: { plan: "pro", depthMode: "adaptive", scrutiny: "standard", answerLength: "standard",
      paths: 3 } } as unknown as Parameters<typeof expectedQuestionOf>[0]["settingsClass"];
    const room = (result: boolean) => expectedQuestionOf({ access: { ownerRef: "o", legacyAskerId: null }, settingsClass,
      expected: { origin: "START", web: null, pathsSource: "MENU", digLevel: 1, ...(result ? { result: true as const } : {}) } }, 3)!;
    const panel = ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "zai-org/GLM-5.3-Flash", "XiaomiMiMo/MiMo-V2.6-Pro"];
    const kinds = (result: boolean) => expectedPlanOf({ question: room(result), shapePolicy: POLICY_RESULT, enginePolicy: ENGINE,
      panelModels: panel })!.filter((call) => call.endGame === true).map((call) => [call.kind, call.calls]);
    expect(kinds(true)).toEqual([["COMPOSER:SYNTHESIZER", 1], ["POST_COMPOSE_R9:EVALUATOR", 1], ["ENDGAME:ATTACK", 3], ["PATH_OUTCOME:WRITER", 3]]);
    expect(kinds(false)).toEqual([]);
  });
});

describe("the v2 role split and the strict reader on a paid run that builds its own list", () => {
  const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
    maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
    reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
  const plusBuilt: DebateShapeV2Input = resolveDebateShapeV2(POLICY_ON, "plus", { ...SHAPED_DEPTH, paths: 5, pathsSource: "RUN_BUILT" }, 4);
  const basis = computeStructuralCeilingBasis({ ...TERMS, panelSize: 4, depth: 1, shapeV2: plusBuilt });

  it("POSITION = paths + the run's list writers, their merge, the choose and the gap rounds; SUPPORT_ATTACK = the points", () => {
    // map sites 2 + 4 writers + 2 gap rounds = 8; 5 roots; 5 x 4 points; 5 x 2 x 2 answer-so-far sites.
    expect(admittedShapeV2Of(basis)).toMatchObject({ counts: { mapSites: 8, nodes: 25, pathOutcomeSites: 20 } });
    expect(expectedCallsByRoleFromBasis(basis)).toMatchObject({ POSITION: 13, CROSS_EXCHANGE: 0, SUPPORT_ATTACK: 20 });
  });

  it("a v2 receipt the strict parser refuses is refused by both readers, never read as no shape", () => {
    const broken = { ...basis, shape: { ...(basis.shape as Record<string, unknown>), nodes: 26 } };
    expect(() => admittedShapeV2Of(broken)).toThrow(expect.objectContaining({ code: "ASK_MODEL_ASSIGNMENT_INVALID" }));
    expect(() => admittedShapeOf(broken)).toThrow(expect.objectContaining({ code: "ASK_MODEL_ASSIGNMENT_INVALID" }));
    expect(() => expectedCallsByRoleFromBasis(broken)).toThrow(expect.objectContaining({ code: "ASK_MODEL_ASSIGNMENT_INVALID" }));
  });
});

describe("the web part of a path debate", () => {
  const BASE = Object.freeze({ searchGate: true, shape: null, shapeV2: Object.freeze({ plan: "plus", paths: 5 }), depth: 1,
    parent: undefined });
  it("a pack per path: 4 searches each on a Quick look, Thorough from depth 2", () => {
    expect(webSitesForAsk(BASE)).toEqual(webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 5, origin: "START" }));
    expect(webSitesForAsk(BASE)).toMatchObject({ kind: "PATHS", origin: "START", packs: 5, searches: 20 });
    expect(webSitesForAsk({ ...BASE, depth: 2 })).toMatchObject({ kind: "PATHS", depth: "THOROUGH", searches: 40 });
  });

  it("a dig searches in its own mode, from a dig's origin (5 results per search)", () => {
    const pick = { kind: "OWN_VIEW", suggestion_id: null, place: "w", text: "x" } as const;
    expect(webSitesForAsk({ ...BASE, shapeV2: { plan: "plus", paths: 2 }, parent: { mode: "thorough", picks: [pick, pick] } }))
      .toMatchObject({ kind: "PATHS", origin: "DIG", depth: "THOROUGH", packs: 2, resultsPerSearch: 5 });
    expect(webSitesForAsk({ ...BASE, shapeV2: { plan: "plus", paths: 2 }, depth: 3, parent: { mode: "quick" } }))
      .toMatchObject({ kind: "PATHS", origin: "DIG", depth: "QUICK" });
  });

  it("a dig on a public debate is priced as the same dig on the person's own map: its public parent's mode and picks, a dig's origin", () => {
    const pick = { kind: "OWN_VIEW", suggestion_id: null, place: "path:p1", text: "x" } as const;
    const publicParent = { public_ref: "11111111-1111-4111-8111-111111111111", places: ["path:p1"], mode: "thorough" as const, picks: [pick, pick] };
    const privateParent = { parent_run_id: "22222222-2222-4222-8222-222222222222", places: ["path:p1"], mode: "thorough" as const, picks: [pick, pick] };
    expect(digParentOfAsk({ public_parent: publicParent })).toEqual({ mode: "thorough", picks: [pick, pick], public: true });
    expect(digParentOfAsk({ parent: privateParent })).toEqual({ mode: "thorough", picks: [pick, pick] });
    expect(digParentOfAsk({})).toBeUndefined();
    // Depth 1 with a Thorough public dig: before, priced as a new question (START, Quick from the depth, 10 results a search).
    const picked = { plan: "plus", paths: 2, pathsSource: "DIG_PICKS" as const };
    const asPublic = webSitesForAsk({ ...BASE, shapeV2: picked, parent: digParentOfAsk({ public_parent: publicParent }) });
    expect(asPublic).toEqual(webSitesForAsk({ ...BASE, shapeV2: picked, parent: digParentOfAsk({ parent: privateParent }) }));
    expect(asPublic).toMatchObject({ kind: "PATHS", origin: "DIG", depth: "THOROUGH", resultsPerSearch: 5 });
    expect(webSitesForAsk({ ...BASE, shapeV2: { plan: "plus", paths: 2 } })).toMatchObject({ origin: "START", depth: "QUICK", resultsPerSearch: 10 });
    // A v1 shape: the public dig counts its picks in its own mode, as a private one does.
    expect(webSitesForAsk({ ...BASE, shape: { plan: "plus", answers: 4 }, shapeV2: null, parent: digParentOfAsk({ public_parent: publicParent }) }))
      .toMatchObject({ kind: "DIG", depth: "THOROUGH", packs: 2 });
  });

  it("none on Free or without the search gate", () => {
    for (const other of [{ shapeV2: { plan: "free", paths: 3 } }, { searchGate: false }]) {
      expect(webSitesForAsk({ ...BASE, ...other })).toBeNull();
    }
  });

  it("a v1 shape keeps today's START sites; no shape, no web", () => {
    const v1 = { ...BASE, shape: { plan: "plus", answers: 4 }, shapeV2: null };
    expect(webSitesForAsk(v1)).toEqual(webSitesOf({ kind: "START", depth: "QUICK", paths: 4 }));
    expect(webSitesForAsk({ ...v1, shape: null })).toBeNull();
  });
});

describe("the wiring (source pins)", () => {
  const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");
  it("both admission paths hand shape v2 and the web part on; the scorecard path never mints v2; the composition passes shape v2", () => {
    const api = read("apps/api/src/index.ts");
    expect(api.split("web: webOfAsk(settings, ask, shape, shapeV2)")).toHaveLength(3);
    // A public dig's receipt is a dig's: the web part reads the public parent beside the private one.
    expect(api).toContain("shape, shapeV2,\n    depth: Number(ask.depth_params.depth), parent: digParentOfAsk(ask) });");
    expect(api).toContain("askShapesForPanel(settings.debateShapePolicy, ask.depth_params, input.shapePlan, makers, null)");
    expect(api).toContain("askShapesForPanel(settings.debateShapePolicy, ask.depth_params, shapePlan, makers, start, oneCompany)");
    expect(read("apps/api/src/admission-settings.ts")).toContain("...(input.shapeV2 == null ? {} : { shapeV2: input.shapeV2 })");
  });
});
