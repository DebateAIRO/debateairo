// tests/unit/result-debate-settings-version.test.ts (final review B-I1).
// ONE definition of a result debate, gated on the run's settings version: only a version whose shape row carries the result policy
// (`endGameAttackers`, written only for this release) builds results. Under any other, an ask whose person asked for a thing is admitted as
// today: the ask's start (`startOfAsk`), a readmission (`planReadmission`), the shape and its estimate (`resolveDebateShapeV2`,
// `expectedPlanOf`), the list writers' wording, and the runner (`answerRoleOfRun`, read back from the receipt) all agree, and the receipt
// is byte for byte the one the release before (835a6d892) mints, parsing under its own strict schema. Made-up data only.
import { describe, expect, it } from "vitest";
import { evaluateAskAdmission, type PlannedAskAdmission, type RunCreationSettings } from "@debateai/api";
import type { AskRequest, PurposeLines } from "@debateai/contract";
import type { DiscoveredPanelMember, StoredAsk } from "@debateai/db";
import {
  END_GAME_ATTACKERS_START, askWritesEndGame, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeReceiptV2Schema,
  debateShapeStartStepStartValues, debateShapeV2OfReceipt, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, policyWritesEndGame,
  debateShapePolicyRow, parseDebateShapePolicy, resolveDebateShapeV2, endGamePolicyFor, type DebateShapePolicy
} from "@debateai/register";
import { sourceRowsWithEndGameChoice } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";
import { normaliseAskForDebateShape } from "../../apps/api/src/debate-shape-ask.js";
import { expectedPlanOf } from "../../apps/api/src/expected-room.js";
import { expectedQuestionOf } from "../../apps/api/src/ask-room.js";
import { planReadmission } from "../../apps/api/src/readmission.js";
import { startOfAsk } from "../../apps/api/src/start-paths-at-ask.js";
import { answerRoleOfRun } from "../../apps/runner/src/result-debate.js";
import * as wayBack from "../fixtures/way-back-835a6d892/strict-shapes.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";

const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
const member = (providerRef: string, maker: string, modelId: string): DiscoveredPanelMember => Object.freeze({
  provider_ref: providerRef, maker, model_id: modelId, probe_evidence_ref: `probe:${providerRef}`, probed_at: "2026-12-21T00:00:00.000Z" });
/** The free plan's two local roster models (PLAN_TIER_ROSTERS.free), two makers, as tests/unit/start-step-admission.test.ts. */
const PANEL = Object.freeze([member("development:codex-cli", "OpenAI", "gpt-5.6-luna"), member("development:claude-cli", "Anthropic", "claude-sonnet-5")]);
/** A settings version before this release: the start step on, no result policy. */
const OLD_VERSION: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
/** This release's version: the same row with the result policy. */
const NEW_VERSION: DebateShapePolicy = { ...OLD_VERSION, endGameAttackers: END_GAME_ATTACKERS_START };
const ENGINE = engineVersionPolicyStartValues();
const LENGTH_POLICY = lengthGuidancePolicyStartValues();
const THING: PurposeLines = Object.freeze({ answers: [Object.freeze({ question: "What do you want to get?", answer: "A recipe I can bake on Sunday",
  result: true as const, brief: "A full panettone recipe" })] });
const ASK: AskRequest = { question_line: "How do I bake a panettone at home?", risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:test", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "result debate settings version",
  as_of: "2026-12-21T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: [] };
const WIDTHS = Object.freeze({ options: Object.freeze([3]), default: 3 });

function settings(policy: DebateShapePolicy): RunCreationSettings {
  return {
    strangerSampleRate: 0, releaseKey: TEST_RELEASE_KEY, registerVersion: 1, batteryVersion: "battery:start", settlementWatchHandle: "watch:start",
    resolveDiscoveredPanel: async () => PANEL,
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web }) =>
      computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned,
        ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }),
        engine, ...(web === null ? {} : { web }) }),
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({ effectiveRiskTier, tierSource, tierProvenanceRef }),
    debateShapePolicy: policy, lengthGuidancePolicy: LENGTH_POLICY, engineVersionPolicy: ENGINE
  };
}

/** What the ask route does: the start under the version, then the admission it mints. */
async function admitted(policy: DebateShapePolicy, lines: PurposeLines | undefined) {
  const ask = normaliseAskForDebateShape({ ...ASK, ...(lines === undefined ? {} : { purpose_lines: lines }) }, policy, "free", LENGTH_POLICY);
  const start = startOfAsk({ widths: WIDTHS, plan: "free", registerVersion: 1, ask, handOver: null, policy })!;
  const admission = await evaluateAskAdmission(settings(policy), ask, null, undefined, "free", start.shape) as PlannedAskAdmission;
  return { start, basis: admission.envelopeBasis as Readonly<Record<string, unknown>> };
}
/** What the runner reads back: the receipt's shape, and whether it is a result debate. */
async function runnerOf(basis: Readonly<Record<string, unknown>>, lines: PurposeLines | null): Promise<boolean> {
  const shape = debateShapeV2OfReceipt(debateShapeReceiptV2Schema.parse(basis.shape));
  const role = await answerRoleOfRun({ pathsSource: shape.pathsSource, readAskContract: async () => ({ decision_scope: "personal" }), lines,
    receiptResult: shape.endGameAttackers !== undefined, publicAskedFor: async () => "NOT_JOINED_YET", wait: async () => undefined,
    startedAt: 0, now: () => 0, log: () => undefined });
  return role?.role === "FIRST";
}

describe("final review B-I1: a result debate only under a settings version that builds results", () => {
  it("the one definition: a version without the result policy builds none; this release's does, never for a dig or a dig's picks", () => {
    expect(policyWritesEndGame(OLD_VERSION)).toBe(false);
    expect(policyWritesEndGame(null)).toBe(false);
    expect(policyWritesEndGame(NEW_VERSION)).toBe(true);
    const of = (policy: DebateShapePolicy, change: Partial<Parameters<typeof askWritesEndGame>[0]> = {}) =>
      askWritesEndGame({ policy, dig: false, pathsSource: "MENU", lines: THING, ...change });
    expect(of(OLD_VERSION)).toBe(false);
    expect(of(NEW_VERSION)).toBe(true);
    expect(of(NEW_VERSION, { dig: true })).toBe(false);
    expect(of(NEW_VERSION, { pathsSource: "DIG_PICKS" })).toBe(false);
    expect(of(NEW_VERSION, { lines: null })).toBe(false);
  });

  it("an old version and a thing asked: the start is today's and the receipt is the release before's, byte for byte, under its schema", async () => {
    const old = await admitted(OLD_VERSION, THING);
    expect(old.start.shape).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
    expect(old.basis.formula_version).toBe(wayBack.DEBATE_SHAPE_V2_FORMULA_VERSION);
    expect(old.basis.shape).not.toHaveProperty("end_game_attackers");
    expect(old.basis.serve_leg).not.toHaveProperty("attack_sites");
    expect(wayBack.debateShapeReceiptV2Schema.safeParse(old.basis.shape).success).toBe(true);
    expect(wayBack.isShapeReceiptV2(old.basis)).toBe(true);
    // The same ask with no thing asked: the same receipt, member for member.
    const plain = await admitted(OLD_VERSION, undefined);
    expect(JSON.stringify(old.basis)).toBe(JSON.stringify(plain.basis));
    // The runner agrees: no result debate.
    expect(await runnerOf(old.basis, THING)).toBe(false);
    // Even told `result`, the shape under that version adds nothing.
    expect(resolveDebateShapeV2(OLD_VERSION, "plus", { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 3,
      pathsSource: "MENU", result: true }, 3)).not.toHaveProperty("endGameAttackers");
    expect(resolveDebateShapeV2(NEW_VERSION, "plus", { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 3,
      pathsSource: "MENU", result: true }, 3)).toMatchObject({ endGameAttackers: 2 });
  });

  it("this release's version and a thing asked: the start, the receipt and the runner all say result debate", async () => {
    const fresh = await admitted(NEW_VERSION, THING);
    expect(fresh.start.shape).toEqual({ paths: 3, pathsSource: "RUN_BUILT", result: true });
    expect(fresh.basis.formula_version).toBe("DR-185-shape-v2-end-game");
    // Free: no attacker; the answer's reserve is today's.
    expect(fresh.basis.shape).toMatchObject({ end_game_attackers: 0 });
    expect(fresh.basis.serve_leg).toMatchObject({ attack_sites: 0 });
    expect(await runnerOf(fresh.basis, THING)).toBe(true);
    // Completion round, item 3 (a), written down, not changed: the release before does not take this receipt for a path debate's (its
    // formula and its member), so after a way back its run read shows a finished result debate without its paths and carry-on. Its strict
    // parser also refuses it: its shape and its serve leg each hold a member that release does not know.
    expect(wayBack.isShapeReceiptV2(fresh.basis)).toBe(false);
    // No thing asked under this version: today's receipt, and no result debate.
    const plain = await admitted(NEW_VERSION, undefined);
    expect(plain.basis.formula_version).toBe(wayBack.DEBATE_SHAPE_V2_FORMULA_VERSION);
    expect(await runnerOf(plain.basis, null)).toBe(false);
  });

  // A version published over a base from before the end game stays without it unless the publish says `on`; `off` gives that version back.
  it("a version published with no word mints today's receipt over the stored old row; with `on` a result receipt; with `off` after it, today's again", async () => {
    const storedRow = { ...debateShapePolicyRow(OLD_VERSION, "stored before this release") };
    const publishedOver = (row: typeof storedRow, choice: "on" | "off" | null) => sourceRowsWithEndGameChoice([], [row], choice)
      .map((entry) => ({ ...entry })) as (typeof storedRow)[];
    const readOf = (row: typeof storedRow) => parseDebateShapePolicy(JSON.parse(row.valueJsonText));
    // No word, and `off`: no source row, so the kit carries the stored one as it is.
    expect(publishedOver(storedRow, null)).toEqual([]);
    expect(publishedOver(storedRow, "off")).toEqual([]);
    const stored = await admitted(readOf(storedRow), THING);
    expect(stored.basis.formula_version).toBe(wayBack.DEBATE_SHAPE_V2_FORMULA_VERSION);
    expect(await runnerOf(stored.basis, THING)).toBe(false);
    const [on] = publishedOver(storedRow, "on");
    expect(readOf(on!)).toEqual(NEW_VERSION);
    const fresh = await admitted(readOf(on!), THING);
    expect(fresh.basis.formula_version).toBe("DR-185-shape-v2-end-game");
    expect(await runnerOf(fresh.basis, THING)).toBe(true);
    // The word after it: `off` is the stored row again, byte for byte; none leaves it on.
    expect(publishedOver(on!, null)).toEqual([]);
    expect(publishedOver(on!, "off")).toEqual([storedRow]);
  });

  it("endGamePolicyFor: no word is the row itself; on keeps the row's own attackers and takes the owner's switch out; off takes both members out", () => {
    const owned = { ...END_GAME_ATTACKERS_START, plus: 1 };
    expect(endGamePolicyFor(NEW_VERSION, null)).toBe(NEW_VERSION);
    expect(endGamePolicyFor(OLD_VERSION, "off")).toBe(OLD_VERSION);
    expect(endGamePolicyFor(OLD_VERSION, "on")).toEqual(NEW_VERSION);
    expect(endGamePolicyFor({ ...OLD_VERSION, endGameAttackers: owned, endGame: false }, "on")).toEqual({ ...OLD_VERSION, endGameAttackers: owned });
    expect(endGamePolicyFor({ ...OLD_VERSION, endGameAttackers: owned, endGame: false }, "off")).toEqual(OLD_VERSION);
    expect(() => endGamePolicyFor({ ...OLD_VERSION, enabled: false }, "on")).toThrow("END_GAME_NEEDS_DEBATE_SHAPE");
  });

  // Final review E2 (release guide round): the owner's off switch. Under it a thing asked is admitted, priced, started and run as today,
  // byte for byte as under a version before this release, whatever testers the row names; a publish keeps the switch.
  it("endGame: false is off for every reader: today's start, receipt, price and runner; a publish keeps it", async () => {
    const OFF: DebateShapePolicy = { ...NEW_VERSION, endGame: false };
    expect(policyWritesEndGame(OFF)).toBe(false);
    expect(askWritesEndGame({ policy: OFF, dig: false, pathsSource: "MENU", lines: THING })).toBe(false);
    expect(parseDebateShapePolicy(JSON.parse(JSON.stringify(OFF)))).toEqual(OFF);
    expect(() => parseDebateShapePolicy({ ...JSON.parse(JSON.stringify(NEW_VERSION)), endGame: true })).toThrow("DEBATE_SHAPE_POLICY_INVALID:endGame");
    const off = await admitted(OFF, THING);
    const old = await admitted(OLD_VERSION, THING);
    expect(off.start.shape).toEqual(old.start.shape);
    expect(JSON.stringify(off.basis)).toBe(JSON.stringify(old.basis));
    expect(await runnerOf(off.basis, THING)).toBe(false);
    expect(resolveDebateShapeV2(OFF, "plus", { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 3,
      pathsSource: "MENU", result: true }, 3)).not.toHaveProperty("endGameAttackers");
    // A publish that is told nothing keeps it.
    expect(sourceRowsWithEndGameChoice([], [{ ...debateShapePolicyRow(OFF, "the owner's setting") }], null)).toEqual([]);
  });

  it("the price shown before Start follows the version: the end game's calls only under this release's", () => {
    const settingsClass = { planTier: "premium", depth: 1, shape: { plan: "pro", depthMode: "adaptive", scrutiny: "standard", answerLength: "standard",
      paths: 3 } } as unknown as Parameters<typeof expectedQuestionOf>[0]["settingsClass"];
    const question = expectedQuestionOf({ access: { ownerRef: "o", legacyAskerId: null }, settingsClass,
      expected: { origin: "START", web: null, pathsSource: "MENU", digLevel: 1, result: true } }, 3)!;
    const panel = ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "zai-org/GLM-5.3-Flash"];
    const kinds = (policy: DebateShapePolicy) => (expectedPlanOf({ question, shapePolicy: policy, enginePolicy: ENGINE, panelModels: panel }) ?? [])
      .filter((call) => call.endGame === true).map((call) => call.kind);
    expect(kinds(OLD_VERSION)).toEqual([]);
    expect(kinds(NEW_VERSION)).toEqual(["COMPOSER:SYNTHESIZER", "POST_COMPOSE_R9:EVALUATOR", "ENDGAME:ATTACK", "PATH_OUTCOME:WRITER"]);
    // Final review E2: the owner's off switch prices as a version before this release.
    expect(kinds({ ...NEW_VERSION, endGame: false })).toEqual([]);
  });

  it("a dig's update is priced by the debate it digs into, never by the switch: with an end game there it plans the whole answer again, also once the switch is off; the switch takes away one line, the send-back", () => {
    const panel = ["claude-haiku-5-5", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "zai-org/GLM-5.3-Flash"];
    const OFF: DebateShapePolicy = { ...NEW_VERSION, endGame: false };
    const sendBack = { kind: "PATH_REWRITE:WRITER", calls: 1, models: [], endGame: true, possible: true };
    // On Free the update's own repair is only possible too, and it stays when the switch is off.
    const repair = { kind: "ANSWER_UPDATE:ANSWER", calls: 1, models: [], endGame: true, possible: true };
    for (const [plan, stays] of [["pro", []], ["free", [repair]]] as const) {
      const settingsClass = { planTier: plan === "free" ? "free" : "premium", depth: 1, shape: { plan, depthMode: "adaptive", scrutiny: "standard",
        answerLength: "standard", paths: 2 } } as unknown as Parameters<typeof expectedQuestionOf>[0]["settingsClass"];
      const planOf = (policy: DebateShapePolicy, rootResult: boolean) => expectedPlanOf({ shapePolicy: policy, enginePolicy: ENGINE, panelModels: panel,
        question: expectedQuestionOf({ access: { ownerRef: "o", legacyAskerId: null }, settingsClass,
          expected: { origin: "DIG", web: null, pathsSource: "DIG_PICKS", digLevel: 1, ...(rootResult ? { rootResult: true } : {}) } }, 2)! })!;
      expect(planOf(NEW_VERSION, true).filter((call) => call.possible === true), plan).toEqual([...stays, sendBack]);
      expect(planOf(OFF, true).filter((call) => call.possible === true), plan).toEqual(stays);
      expect(planOf(OFF, true), plan).toEqual(planOf(NEW_VERSION, true).filter((call) => call.kind !== sendBack.kind || call.possible !== true));
      expect(planOf(OFF, true).some((call) => call.endGame === true), plan).toBe(true);
      expect(planOf(NEW_VERSION, false), plan).toEqual(planOf(OFF, false));
      expect(planOf(NEW_VERSION, false).some((call) => call.endGame === true), plan).toBe(false);
    }
  });

  it("a readmission keeps the side the debate started on, whatever the version it is planned with writes", async () => {
    const stored: StoredAsk = Object.freeze({
      runId: "00000000-0000-4000-8000-000000000001", releaseKey: TEST_RELEASE_KEY, registerVersion: 1, questionLine: ASK.question_line,
      askContract: Object.freeze({ decision_scope: "personal", steering_presets: Object.freeze([]), steering_annotations: Object.freeze([]),
        critic_unavailable_cap: Object.freeze({ applied: false }) }),
      askerId: "legacy-result-version", sessionId: "00000000-0000-4000-8000-000000000002", callerScope: "ASKER",
      asOf: new Date("2026-12-21T09:00:00.000Z"), askerRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:result-version",
      compositionBudgetTier: "low", planTier: "free", depthParams: Object.freeze({ depth: 1 }), argumentLanguageTag: "en",
      argumentLanguageName: "English", contentEncrypted: false
    }) as StoredAsk;
    const startOf = async (policy: DebateShapePolicy, startedAttackers?: number | null) => {
      const seen: unknown[] = [];
      const plan = await planReadmission({ stored, planId: null, settings: { debateShapePolicy: policy, lengthGuidancePolicy: LENGTH_POLICY },
        startWidths: () => Object.freeze({ options: Object.freeze([3]), default: 3 }), readPurposeLines: async () => THING,
        ...(startedAttackers === undefined ? {} : { startedAttackers }),
        evaluate: async (_ask, _plan, start) => {
          seen.push(start);
          return Object.freeze({ risk: Object.freeze({ effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:result-version" }),
            envelopeBasis: Object.freeze({}), discoveredPanel: Object.freeze([]), criticUnavailableCap: Object.freeze({ applied: false }) }) as never;
        } });
      expect(plan.kind).toBe("READMIT");
      return seen[0];
    };
    const OFF: DebateShapePolicy = { ...NEW_VERSION, endGame: false };
    for (const policy of [OLD_VERSION, NEW_VERSION, OFF]) {
      for (const count of [0, 2]) {
        expect(await startOf(policy, count)).toEqual({ paths: 3, pathsSource: "RUN_BUILT", result: true, keptAttackers: count });
      }
      expect(await startOf(policy, null)).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
      expect(await startOf(policy)).toEqual({ paths: 3, pathsSource: "RUN_BUILT" });
    }
  });
});
