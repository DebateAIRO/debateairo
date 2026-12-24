// The one-company door (dev) and the result debate (intent first) joined, end to end on a real database with stand-in AIs: a signed-in
// person's ask through PostgresAskApplication.submit as the preview composes it (its roster, its money gates' reading, the register's own
// receipt minting, the start step on, a settings version with the end game), then the admitted run argued by the real runner to its
// answer. On the free line-up and on the paid one:
//  1. one company reachable, the ask wants a thing: it starts with the person's sign; its receipt parses, with no grader and
//     the plan's attackers (end game, stage 1, Task 5: that company's own AIs); the money needed is read and only that company's gate is asked for room;
//  2. its answer is written, checked, attacked (on the paid line-up, once: the company has one AI here) and repaired by that company's AI alone;
//  3. one company, the ask wants a judgement: dev's own receipt and debate, with nothing of a result;
//  4. several companies, the ask wants a thing: the plan's attackers, never from the writer's company.
// CI's integration job runs this file on every change (tests/ci-integration-auth.txt). Every question is made up.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PostgresAskApplication, type Dispatcher, type RunCreationSettings } from "@debateai/api";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis } from "@debateai/budget";
import type { AskRequest, PurposeLines, Session } from "@debateai/contract";
import { PostgresPathResultsRepository, PostgresStartPathsStore, migrate, readRoleRotationCounts } from "@debateai/db";
import type { PreviewGateRemaining } from "@debateai/providers";
import {
  DEBATE_SHAPE_V2_FORMULA_VERSION, DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, END_GAME_ATTACKERS_START, computeStructuralCeilingBasis,
  debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, withEndGamePolicy
} from "@debateai/register";
import type { PreviewBudgetGateSettings } from "../../apps/api/src/preview-budget-estimate.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import {
  CEILING_TERMS, DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, PREVIEW, SEALED_CHECKER_REF, SEALED_WRITER_REF, configured, previewDebateHarness,
  type AdmittedRun
} from "../support/preview-debate-harness.js";
import { runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import type { GateOverride, GateRecord, GateRequest } from "../support/preview-gate-stubs.js";
import { testReleaseKey } from "../support/releaseKey.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { createTestAskAdmissionPoolFacades, startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

/** The one model that answers when one company is reachable (it is on both line-ups). */
const DS_REF = SEALED_CHECKER_REF;
const THING: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
  result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
const JUDGEMENT: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A judgement" }] }) as PurposeLines;

type Tier = "free" | "premium";
/** Each line-up's attackers on the receipt, for several companies or for one (premium 3, Free none). */
const ATTACKERS: Readonly<Record<Tier, number>> = Object.freeze({ free: END_GAME_ATTACKERS_START.free, premium: END_GAME_ATTACKERS_START.premium });
const LINE_UP: Readonly<Record<Tier, readonly string[]>> = Object.freeze({ free: [SEALED_WRITER_REF, DS_REF], premium: FIVE_MAKER_REFS });
const modelOf = (ref: string): string => harness.panelMember(ref, "2026-12-22T00:00:00.000Z").model_id;

/** The gates' "what is left today", with only `enabled` switched on: an estimate that needs any other model refuses the ask. */
function budgetGate(enabled: readonly string[], reads: string[]): PreviewBudgetGateSettings {
  const room = (gate: string, models: readonly string[]) => async (): Promise<PreviewGateRemaining> => {
    reads.push(gate);
    return Object.freeze({ state: "active", windowOpen: true, remainingNanoUsd: 900_000_000_000n, remainingCalls: 900_000, maxConcurrentCalls: 10,
      largestReservationNanoUsd: 214_016_000n, enabledModels: models });
  };
  return Object.freeze({
    remaining: { deepinfra: room("deepinfra", enabled.filter((model) => model !== HAIKU)), anthropic: room("anthropic", enabled.filter((model) => model === HAIKU)) },
    roleModels: { answerWriter: GLM, answerChecker: DEEPSEEK, storyteller: GLM, storyChecker: DEEPSEEK },
    roleProviderRefs: [SEALED_WRITER_REF, SEALED_CHECKER_REF], storyRounds: 2,
    callOutputTokens: { debate: 8192, storyteller: 12_000, storytellerRetry: 24_000, storyChecker: 8192 },
    askProbeModelIds: [], maxCooldownHoldsPerRun: 2, readUnfinishedRuns: async () => [],
    termsForVersion: async () => { throw new Error("test: no unfinished debate is read"); }
  }) as PreviewBudgetGateSettings;
}

/** One ask through the door with `refs` answering the probes: the admitted run, its stored receipt and which gates were read for room. */
async function askThroughTheDoor(tier: Tier, refs: readonly string[], lines: PurposeLines, sign: boolean): Promise<Readonly<{
  debate: AdmittedRun; receipt: Readonly<Record<string, unknown>>; reads: readonly string[] }>> {
  const reads: string[] = [];
  const settings: RunCreationSettings = {
    previewProviderTestConfig: PREVIEW, previewAsksOpen: true, previewBudgetGate: budgetGate(refs.map(modelOf), reads),
    strangerSampleRate: 1, registerVersion: 1, releaseKey: testReleaseKey(1), batteryVersion: "s00", settlementWatchHandle: "one-company-result-door",
    resolveDiscoveredPanel: async () => refs.map((ref) => harness.panelMember(ref, "2026-12-22T00:00:00.000Z")),
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web, oneCompany }) =>
      computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned,
        ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }),
        engine, ...(web === null ? {} : { web }), ...(oneCompany === true ? { oneCompany } : {}) }),
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({
      effectiveRiskTier, tierSource: tierSource as "ASKER" | "MACHINE_DEFAULT" | "DEPLOYMENT_POLICY", tierProvenanceRef }),
    debateShapePolicy: withEndGamePolicy({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() }),
    lengthGuidancePolicy: lengthGuidancePolicyStartValues(), engineVersionPolicy: engineVersionPolicyStartValues(),
    roleRotation: { readCounts: () => readRoleRotationCounts(database.pool) },
    startPaths: new PostgresStartPathsStore(database.pool), purposeLines: postgresPurposeLines(database.pool)
  };
  const dispatched: { runId: string; workItemId: string }[] = [];
  const dispatcher: Dispatcher = { dispatch: async ({ runId, workItemId }) => { dispatched.push({ runId, workItemId }); } };
  const door = new PostgresAskApplication(database.pool, dispatcher, settings, undefined, database.pool,
    createTestAskAdmissionPoolFacades(database.pool));
  const question = `preview-result-door-${randomUUID().replace(/[a-f]/gu, (hex) => String(hex.charCodeAt(0) - 87))}`;
  const askerId = `owner:${owner!.ownerRef}`;
  const accepted = await door.submit({
    question_line: question, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:result-door",
    composition_budget_tier: "high", plan_tier: tier, decision_scope: "result door test", as_of: "2026-12-22T00:00:00.000Z",
    depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
    steering_presets: [], steering_annotations: [], purpose_lines: lines, ...(sign ? { one_company_notice: true } : {})
  } as unknown as AskRequest, { asker_id: askerId, session_id: owner!.sessionId, caller_scope: "ASKER", ownership_provenance: "server_session",
    provisional_identity_model: false } as unknown as Session, { kind: "server", userId: owner!.userId, ownerRef: owner!.ownerRef });
  expect(accepted).toMatchObject({ status: "QUEUED" });
  expect(dispatched.map((one) => one.runId)).toEqual([accepted.run_ref]);
  const receipt = (await database.pool.query<{ basis: Readonly<Record<string, unknown>> }>("SELECT envelope_basis AS basis FROM core.run WHERE run_id=$1",
    [accepted.run_ref])).rows[0]!.basis;
  // `rotated` is read by no helper used here (the runner reads the pin the door stored).
  return { debate: { ...dispatched[0]!, askerId, question, rotated: undefined as never }, receipt, reads };
}

const reply = (body: unknown): GateOverride => ({ content: JSON.stringify(body) });
/** The answer's first check names a gap, so the one repair is asked for. */
function endGameScript(): (request: GateRequest) => GateOverride | null {
  let checks = 0;
  return (request) => {
    if (request.kind !== "END_GAME_CHECK") return null;
    checks += 1;
    return checks === 1 ? reply({ gaps: [{ gap: "The answer never says how hot the oven should be.", entry: null, line: "L1", change: "Give the oven's heat." }] }) : null;
  };
}
const run = (tier: Tier, debate: AdmittedRun, before?: PathsDebateOptions["before"]) => runPathsDebate(harness, database.pool, {
  label: "result-door", owner: owner!, plan: tier, paths: tier === "free" ? 3 : 5, source: "RUN_BUILT", debate, releaseKey: testReleaseKey(1),
  // GLM answers as every other model does (the free line-up is GLM and DeepSeek).
  gateDebate: { unbilled: [] }, ...(before === undefined ? {} : { before })
});
/** The answer's calls in key order: the writer's, the checks' and the attackers' (none of the RESULT: keys of the first build). */
const answerKeys = (calls: Awaited<ReturnType<typeof runPathsDebate>>["calls"]) =>
  calls.filter((call) => /^(COMPOSER|POST_COMPOSE_R9|ENDGAME|RESULT):/u.test(call.call_site_key)).map((call) => `${call.call_site_key} ${call.outcome}`).sort();
const storedEndGame = (runId: string) => new PostgresPathResultsRepository(database.pool).readEndGame(runId, "first");
const asked = (requests: readonly GateRecord[], kind: string) => requests.filter((request) => request.kind === kind).map((request) => request.model);

describe.each(["free", "premium"] as const)("the door and a debate that hands over a thing, on the %s line-up", (tier) => {
  it("one company, a thing: refused only without the sign; with it, it starts, its receipt has the plan's attackers, its answer is written and repaired by that company alone", async () => {
    await expect(askThroughTheDoor(tier, [DS_REF], THING, false)).rejects.toMatchObject({ code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    const { debate, receipt, reads } = await askThroughTheDoor(tier, [DS_REF], THING, true);
    // The price was read before Start, from this company's gate; with every other model switched off, it needs none of them.
    expect(reads).toContain("deepinfra");
    expect(receipt).toMatchObject({ formula_version: DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, panel_size: 1, [ONE_COMPANY_RECEIPT_MEMBER]: true,
      no_structure_repair: true, shape: { graders: 0, close_call_extra_graders: 0, end_game_attackers: ATTACKERS[tier] },
      serve_leg: { attack_sites: ATTACKERS[tier] } });
    expect(parseCostEnvelopeBasis(receipt).shapeV2).toMatchObject({ graders: 0, endGameAttackers: ATTACKERS[tier] });
    const done = await run(tier, debate, endGameScript());
    expect(new Set(done.calls.map((call) => call.actor_ref))).toEqual(new Set([DS_REF]));
    // One AI in the company: on the paid line-up it attacks once, on a fresh call; Free has no attacker and no second reading.
    expect(answerKeys(done.calls)).toEqual(tier === "free"
      ? ["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "COMPOSER:SYNTHESIZER:RETRY:2 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK"]
      : ["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "COMPOSER:SYNTHESIZER:RETRY:2 OK", "ENDGAME:ATTACK:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK", "POST_COMPOSE_R9:EVALUATOR:2 OK"]);
    expect((await storedEndGame(debate.runId))!.checking_changed).not.toBeNull();
  }, 900_000);

  it("one company, a judgement: dev's receipt and debate, with nothing of a result", async () => {
    const { debate, receipt } = await askThroughTheDoor(tier, [DS_REF], JUDGEMENT, true);
    expect(receipt).toMatchObject({ formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION, panel_size: 1, [ONE_COMPANY_RECEIPT_MEMBER]: true,
      no_structure_repair: true, shape: { graders: 0, close_call_extra_graders: 0 } });
    expect(receipt.shape).not.toHaveProperty("end_game_attackers");
    expect(receipt.serve_leg).not.toHaveProperty("attack_sites");
    const done = await run(tier, debate, endGameScript());
    expect(new Set(done.calls.map((call) => call.actor_ref))).toEqual(new Set([DS_REF]));
    expect(answerKeys(done.calls)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK"]);
    expect(done.gates.requests.filter((request) => request.kind.startsWith("END_GAME_"))).toEqual([]);
    expect(await storedEndGame(debate.runId)).toBeNull();
  }, 900_000);

  it("several companies, a thing: the plan's attackers, none of them the writer's company", async () => {
    // The person's sign changes nothing when several companies answered.
    const { debate, receipt } = await askThroughTheDoor(tier, LINE_UP[tier], THING, true);
    expect(receipt).toMatchObject({ formula_version: DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, panel_size: LINE_UP[tier].length,
      shape: { end_game_attackers: ATTACKERS[tier] }, serve_leg: { attack_sites: ATTACKERS[tier] } });
    expect(receipt).not.toHaveProperty(ONE_COMPANY_RECEIPT_MEMBER);
    const done = await run(tier, debate, endGameScript());
    const [writer, ...more] = asked(done.gates.requests, "END_GAME_WRITE");
    expect(more).toEqual([]);
    const attackers = asked(done.gates.requests, "END_GAME_ATTACK");
    expect(attackers).toHaveLength(ATTACKERS[tier]);
    expect(new Set(attackers).size).toBe(ATTACKERS[tier]);
    // Each model of the line-up is its own company's only one.
    const makers = LINE_UP[tier].map((ref) => configured(ref).maker);
    expect(new Set(makers).size).toBe(makers.length);
    expect(attackers).not.toContain(writer);
    // Free: write, check, repair. Paid, three attackers: seven calls.
    expect(done.gates.requests.filter((request) => request.kind.startsWith("END_GAME_"))).toHaveLength(tier === "free" ? 3 : 7);
  }, 900_000);
});
