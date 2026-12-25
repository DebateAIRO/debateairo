// A path debate admitted on the AIs of one company (its receipt's `one_company` member) runs as a path debate with that company's
// AIs in every seat. On real PostgreSQL, with the REAL runner composed as main.ts composes it on the preview and scripted gates, for
// one encrypted owner (tests/support/paths-run-harness.ts):
//  1. one model: every path argued (roots and legs by the one model), each point reviewed once by the company (who reviews what is
//     tests/integration/one-company-reviews.test.ts), no grader and no investigation asked of anyone; each path's answer so far and the main answer written and checked by the same model; no word "Sure", the label never "Clear
//     answer", at the run's own readers; the story told from the paths by the same seats;
//  2. two models of one company: the answers' writer and checker are two different models of it;
//  3. the off-panel register roles: a sealed role whose probe fails ends a debate of several companies at the claim (as before), and
//     is neither probed nor required for a one-company debate;
//  4. a resumed pass and a continued pass read the same receipt and keep the same seats and rules;
//  5. its points checked (by the same company, by another one, by nobody) beside a path that fell: the stored words, the FOUND marks and
//     the label, and how sure the calls that write and check the main answer and the story are told they may sound: never "Sure"; the
//     same for the calls that write, check, attack and repair the thing a person asked for.
// The harness mints the receipt with the door's own register call; the door itself is walked by one-company-ask and (for a debate that
// hands over a thing) one-company-result-door. CI's integration job runs this file on every change (tests/ci-integration-auth.txt). Every
// question is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CostEnvelopeGuard, ONE_COMPANY_RECEIPT_MEMBER, PostgresModelSpendStore, parseCostEnvelopeBasis } from "@debateai/budget";
import type { PurposeLines } from "@debateai/contract";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION } from "@debateai/register";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresDigModelRepository, PostgresPathResultsRepository, migrate, type Pool } from "@debateai/db";
import { runnerTerminalFailureReason } from "@debateai/runner";
import { ServeRepository } from "@debateai/serve";
import { StoryRepository, endGameText } from "@debateai/story";
import { postgresPublicDigCheckedReads } from "../../apps/runner/src/public-dig-sources.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { runReceiptRefusesStructureRepair } from "../../apps/runner/src/structure-repair-choice.js";
import { postgresTrustWordReads, trustWordsOf } from "../../apps/runner/src/trust-words.js";
import { pointChecks } from "../support/one-company-checks.js";
import { gateStateFor, ownCompanyChecksOf } from "../support/other-company-gates.js";
import { laterStepContent, settlesOfLines } from "../support/gate-later-steps.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, QWEN, TARGETS, previewDebateHarness, type PreviewRunnerMoney } from "../support/preview-debate-harness.js";
import {
  admittedPathsRun, composedPathsRunner, materialOf, refusedPathsRun, runPathsDebate, type PathsDebateOptions
} from "../support/paths-run-harness.js";
import type { GateOverride, GateRecord } from "../support/preview-gate-stubs.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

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

/** DeepSeek's two models: one company, two models. */
const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
/** Another company's member, for a debate of several companies. */
const MIMO_REF = "preview:mimo-v2-6-pro";
/** The gates serve DeepSeek's older model too (the stubs' default serves the five reviewed ones). */
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
/** An AI of another company. */
const MIMO_AI = Object.freeze({ providerRef: "preview:mimo-v2-6-pro", maker: "Xiaomi", model: MIMO });
const STRONG = new Set(["SURE", "SURE_FOR_CASE"]);

/** One token, one micro, for every AI: each answered call of a debate is charged. */
function chargedMoney(): PreviewRunnerMoney {
  const price = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool),
    policy: { perRunCeilingMicros: 50_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER }, inFlight: createRunInFlight() });
  const free: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
  return { buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => guard.providerSeam({ runId, price, requireReportedUsage: true, phase, sharedWall }),
    buildStoryCostEnvelopeSeam: () => () => free, buildDigStepsCostEnvelopeSeam: () => () => free,
    providerPrices: new Map(TARGETS.map((target) => [target.providerRef, price])) };
}

const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-one-company-${label}`, oneCompany: true, ...extra });

/** The reviews of the points in force (a copy taken up again sets the earlier copy's points aside, their reviews with them), and the investigations. */
async function checksOf(runId: string) {
  const [reviews, investigations] = await Promise.all([
    q(database.pool, `SELECT count(*)::int AS n FROM ledger.node_review AS review
      JOIN core.node AS node ON node.node_id = review.node_id WHERE review.run_id = $1 AND node.generation_status <> 'stale'`, runId),
    q(database.pool, "SELECT count(*)::int AS n FROM ledger.point_investigation WHERE run_id = $1", runId).catch(() => [{ n: 0 }])
  ]);
  return { reviews: Number(reviews[0]!.n), investigations: Number(investigations[0]!.n) };
}

/** The one-company rules a finished run must show, whoever sits in its seats. */
async function expectOneCompanyDebate(run: Awaited<ReturnType<typeof runPathsDebate>>, members: readonly string[]) {
  const runId = run.debate.runId;
  // The receipt says one company and has no grader.
  const basis = parseCostEnvelopeBasis((await q(database.pool, "SELECT envelope_basis FROM core.run WHERE run_id=$1", runId))[0]!.envelope_basis);
  expect([basis.wire[ONE_COMPANY_RECEIPT_MEMBER], basis.shapeV2?.graders]).toEqual([true, 0]);
  // Every call went to the company's own members; none was a grade or an investigation.
  expect(new Set(run.calls.map((call) => call.actor_ref))).toEqual(new Set(members));
  const kinds = new Set(run.gates.requests.filter((request) => request.kind !== "PROBE").map((request) => request.kind));
  for (const kind of ["PANEL", "INVESTIGATE", "VERDICT_JUDGE"] as const) expect(kinds.has(kind), kind).toBe(false);
  expect(run.calls.filter((call) => /^PANEL:/u.test(call.call_site_key))).toEqual([]);
  // Each point in force has its one review.
  const inForce = Number((await q(database.pool, "SELECT count(*)::int AS n FROM core.node WHERE run_id=$1 AND generation_status <> 'stale'", runId))[0]!.n);
  expect(await checksOf(runId)).toEqual({ reviews: inForce, investigations: 0 });
  // Every path argued: its root and its legs.
  const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId);
  expect([...outcomes.keys()]).toEqual(["b1", "b2", "b3"]);
  expect(run.calls.filter((call) => call.outcome === "OK" && /^JUDGE/u.test(call.call_site_key)).length).toBeGreaterThan(3);
  // No word is ever "Sure": every path's sealed word, every point's word as the report reads it.
  for (const outcome of outcomes.values()) expect(STRONG.has(String(outcome.trust)), String(outcome.trust)).toBe(false);
  const points = (await q(database.pool, "SELECT node_id::text AS id FROM core.node WHERE run_id=$1", runId)).map((row) => String(row.id));
  expect(points.length).toBeGreaterThan(3);
  const read = await trustWordsOf(database.pool, runId, false, points);
  for (const word of read.words.values()) expect(STRONG.has(word), word).toBe(false);
  // Only the company checked each point: a point is still argued, or carries the grey mark of a check that agreed.
  expect([...read.words.values()].filter((word) => word !== "STILL_ARGUED")).toEqual([]);
  expect(read.words.size + read.sameCompanyAgreed.size).toBe(points.length);
  const found = await q(database.pool, "SELECT trust FROM core.path_point_mark WHERE run_id=$1 AND mark='FOUND'", runId);
  for (const mark of found) expect(STRONG.has(String(mark.trust))).toBe(false);
  // The label is never "Clear answer".
  const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: owner!.ownerRef, legacyAskerId: null });
  expect(answer!.composed_text.length).toBeGreaterThan(0);
  expect(answer!.verdict_state).not.toBe("SUPPORTED");
  // Its record says one company and no other company's check, never that the debate was not argued deeper (a path debate is).
  const marks = answer!.condition_mark_records.filter((record) => record.mark === "SINGLE-LINEAGE" || record.mark === "CRITIQUE-UNAVAILABLE");
  expect(marks.map((record) => record.mark).sort()).toEqual(["CRITIQUE-UNAVAILABLE", "SINGLE-LINEAGE"]);
  for (const record of marks) expect(record.reason).toMatch(/MONO_MAKER_RUN$/u);
  // The story is told from the paths, by the answer's own seats.
  const story = await new StoryRepository(database.pool).readForAnswer({ answerId: run.result.answerId, answerVersion: null,
    ownership: { ownerRef: owner!.ownerRef } });
  expect(story?.outcome).not.toBe("FAILED");
  const told = (story?.body as { short?: { paths?: { position_ref: string }[] } } | null | undefined)?.short?.paths;
  expect(told?.map((path) => path.position_ref)).toEqual(["b1", "b2", "b3"]);
  return { outcomes, answer: answer!, story: story! };
}

/** Who answered each final call (OK only): the answers so far's and the main answer's writers and checkers. */
function finalSeats(calls: Awaited<ReturnType<typeof runPathsDebate>>["calls"]) {
  const ok = calls.filter((call) => call.outcome === "OK");
  return {
    writers: new Set(ok.filter((call) => /^(PATH_OUTCOME:WRITER|COMPOSER):/u.test(call.call_site_key)).map((call) => call.actor_ref)),
    checkers: new Set(ok.filter((call) => /^(PATH_OUTCOME:CHECKER|POST_COMPOSE_R9):/u.test(call.call_site_key)).map((call) => call.actor_ref)),
    story: new Set(ok.filter((call) => call.call_site_key.startsWith("STORY:")).map((call) => call.actor_ref))
  };
}

describe("a one-company path debate runs with that company's AIs in every seat", () => {
  it("one model: every path argued, nothing graded or looked up, the answers written and checked by it, never Sure", async () => {
    const run = await runPathsDebate(harness, database.pool, options("one-model", { panelRefs: [DS] }));
    const { outcomes } = await expectOneCompanyDebate(run, [DS]);
    expect([...outcomes.values()].map((outcome) => outcome.state)).toEqual(["READY", "READY", "READY"]);
    // The answers so far and the main answer: written and checked by the one model; the story too.
    expect(finalSeats(run.calls)).toEqual({ writers: new Set([DS]), checkers: new Set([DS]), story: new Set([DS]) });
    // No probe and no call of the register's own roles (GLM, Haiku): a one-company debate holds none.
    expect(run.gates.requests.filter((request) => request.model === GLM || request.model === HAIKU)).toEqual([]);
    // The runner's own reads of the stored receipt, on its pool, find the member: the report's words, a public dig's checked marks, and
    // the structure repair's refusal (no copy into form by the fixed repair model, which is no AI of the company).
    expect(await postgresTrustWordReads(database.pool).oneCompany(run.debate.runId)).toBe(true);
    expect(await postgresPublicDigCheckedReads(database.pool).oneCompany(run.debate.runId)).toBe(true);
    expect(await runReceiptRefusesStructureRepair(database.pool)(run.debate.runId)).toBe(true);
  }, 900_000);

  it("two models of one company: the writer and the checker are its two different models", async () => {
    const run = await runPathsDebate(harness, database.pool, options("two-models", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK }));
    await expectOneCompanyDebate(run, [DS, DS_OLDER]);
    const seats = finalSeats(run.calls);
    expect(seats.writers.size).toBe(1);
    expect(seats.checkers.size).toBe(1);
    expect([...seats.writers][0]).not.toBe([...seats.checkers][0]);
    expect(new Set([...seats.writers, ...seats.checkers])).toEqual(new Set([DS, DS_OLDER]));
    // No grader of the company was even planned: every point rests on its author's own grade (no panel record).
    const graded = await q(database.pool, "SELECT count(*)::int AS n, count(*) FILTER (WHERE disagreement ? 'panel')::int AS paneled FROM ledger.reduced_judgement WHERE run_id=$1",
      run.debate.runId);
    expect(graded[0]!.n).toBeGreaterThan(0);
    expect(graded[0]!.paneled).toBe(0);
  }, 900_000);
});

describe("the register's off-panel roles", () => {
  it("a sealed role whose probe fails ends a debate of several companies at the claim, as before; a one-company debate never probes it", async () => {
    // GLM is the sealed answer writer, off both panels; its probe fails. A debate of several companies whose admission did not rotate
    // its answer roles needs it.
    const several = await refusedPathsRun(harness, database.pool, { label: "off-panel-several", owner: owner!, panelRefs: [DS, MIMO_REF], noRotation: true,
      probeScripts: { [GLM]: ["UNBILLED", "UNBILLED", "UNBILLED"] } });
    expect(several.code).toBe("SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM");
    expect(several.terminalReason).toBe("SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:SYNTHESIZER");
    expect(several.calls).toEqual([]);
    // A receipt of several companies: the same reads say so.
    expect(await postgresTrustWordReads(database.pool).oneCompany(several.runId)).toBe(false);
    expect(await postgresPublicDigCheckedReads(database.pool).oneCompany(several.runId)).toBe(false);
    const one = await runPathsDebate(harness, database.pool, options("off-panel-one", { panelRefs: [DS],
      probeScripts: { [GLM]: ["UNBILLED", "UNBILLED", "UNBILLED"] } }));
    expect(one.result.kind).toBe("COMPLETED");
    expect(one.gates.requests.filter((request) => request.model === GLM)).toEqual([]);
  }, 900_000);
});

/** The first copy is lost (its time limit) once the main answer is first asked, after every path's answer so far; the work item is free for the next copy. */
async function lostAtTheMainAnswer(debate: Awaited<ReturnType<typeof admittedPathsRun>>["debate"], opts: PathsDebateOptions): Promise<void> {
  const abort = new AbortController();
  const first = await composedPathsRunner(harness, debate, { ...opts, before: (request, chat) => {
    if (request.kind === "REPORT_ANSWER") abort.abort();
    return opts.before?.(request, chat) ?? null;
  } });
  const ended = await first.composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
    .then((result) => result, (error: unknown) => error);
  expect(ended, "the first copy was lost").toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
  for (const until = Date.now() + 30_000; !first.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
    if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  await new Promise((resolve) => { setTimeout(resolve, 1_000); });
  await database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1",
    [debate.workItemId]);
}

describe("a one-company debate claimed again reads the same receipt", () => {
  it("a resumed pass and a continued pass keep the same seats and rules, and buy nothing twice", async () => {
    const opts = options("again", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAtTheMainAnswer(debate, opts);
    const firstSeats = finalSeats(await harness.modelCalls(debate.runId));
    expect(firstSeats.writers.size).toBe(1);
    // The second copy takes the work item again and finishes, as a continued debate's copy does.
    const second = await composedPathsRunner(harness, debate, opts);
    const result = await harness.completedRun(second.composed, debate, second.gates);
    const calls = await harness.modelCalls(debate.runId);
    await expectOneCompanyDebate({ debate, gates: second.gates, shape: undefined as never, result, calls, prompts: [], queries: [],
      holdRecords: [] }, [DS, DS_OLDER]);
    // The same seats on both copies (no second writer or checker), and no path's answer so far asked again.
    const seats = finalSeats(calls);
    expect([seats.writers, seats.checkers.size]).toEqual([firstSeats.writers, 1]);
    expect(second.gates.requests.filter((request) => request.kind === "PATH_OUTCOME_WRITER")).toEqual([]);
  }, 900_000);
});

/** The lines of a person who asked for a thing. */
const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
  result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;

/*
 * The end game × one company: the answer the person asked for is made within the company. Its writer writes and repairs it, another of its
 * models checks it, and on a paid plan its other models attack it, each once; the writer's own does only when it is alone, or when none of their
 * attacks came back, on a fresh call. So
 * a company of fewer models than the plan's attackers has fewer attackers, and that is no error. A one-company receipt keeps its plan's
 * attackers, 0 to 3; one that holds more (no door writes that) is refused by the receipt's own reader before any call.
 */
describe("a one-company debate that asked for a thing: its answer is written, checked, attacked and repaired within the company", () => {
  const GAP = "The answer never says how hot the oven should be.";
  const reply = (body: unknown): GateOverride => ({ content: JSON.stringify(body) });
  const endGameRequests = (requests: readonly GateRecord[]) => requests.filter((request) => request.kind.startsWith("END_GAME_"));

  it("two models of one company, three attackers on the receipt: only the model that did not write it attacks, the writer repairs once, the checker reads again, the story is told of it", async () => {
    let checks = 0;
    const run = await runPathsDebate(harness, database.pool, options("result", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK,
      endGameAttackers: 3, purposeLines: RESULT_LINES,
      before: (request) => {
        if (request.kind !== "END_GAME_CHECK") return null;
        checks += 1;
        return checks === 1 ? reply({ gaps: [{ gap: GAP, entry: null, line: "L1", change: "Give the oven's heat." }] }) : null;
      } }));
    const runId = run.debate.runId;
    // The receipt: the end game's formula, one company, no grader, the plan's attackers.
    const stored = (await q(database.pool, "SELECT envelope_basis FROM core.run WHERE run_id=$1", runId))[0]!.envelope_basis as
      Readonly<Record<string, unknown>> & { shape: Readonly<Record<string, unknown>> };
    expect(stored.formula_version).toBe(DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION);
    const basis = parseCostEnvelopeBasis(stored);
    expect([basis.wire[ONE_COMPANY_RECEIPT_MEMBER], basis.shapeV2?.graders, basis.shapeV2?.endGameAttackers]).toEqual([true, 0, 3]);
    // Every one-company rule of the debate holds (every call on the company's two models, no grade, review or look-up, never Sure).
    await expectOneCompanyDebate(run, [DS, DS_OLDER]);
    const calls = run.calls.filter((call) => /^(COMPOSER|POST_COMPOSE_R9|ENDGAME|RESULT):/u.test(call.call_site_key));
    expect(calls.map((call) => `${call.call_site_key} ${call.outcome}`).sort()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1 OK", "COMPOSER:SYNTHESIZER:RETRY:2 OK",
      "ENDGAME:ATTACK:1 OK", "POST_COMPOSE_R9:EVALUATOR:1 OK", "POST_COMPOSE_R9:EVALUATOR:2 OK"]);
    const by = (key: string) => calls.find((call) => call.call_site_key === key)!.actor_ref;
    const [writer, checker] = [by("COMPOSER:SYNTHESIZER:INITIAL:1"), by("POST_COMPOSE_R9:EVALUATOR:1")];
    expect(new Set([writer, checker])).toEqual(new Set([DS, DS_OLDER]));
    expect([by("COMPOSER:SYNTHESIZER:RETRY:2"), by("POST_COMPOSE_R9:EVALUATOR:2"), by("ENDGAME:ATTACK:1")]).toEqual([writer, checker, checker]);
    // The answer is stored, and the story was told of it by the company's own models.
    const endGame = await new PostgresPathResultsRepository(database.pool).readEndGame(runId, "first");
    expect(endGame).not.toBeNull();
    const told = run.gates.requests.filter((request) => request.kind === "STORY_PATHS").map((request) => materialOf(request).fields
      .find((entry) => entry.name === "answer_asked_for")?.content);
    expect(told.length).toBeGreaterThan(0);
    expect(new Set(told)).toEqual(new Set([endGameText(endGame!)]));
    expect(endGameRequests(run.gates.requests)).toHaveLength(5);
  }, 900_000);

  it("one model, three attackers on the receipt: one attack, the writer's own model on a fresh call", async () => {
    const run = await runPathsDebate(harness, database.pool, options("result-one-model", { panelRefs: [DS], endGameAttackers: 3, purposeLines: RESULT_LINES }));
    expect(run.calls.filter((call) => call.call_site_key.startsWith("ENDGAME:")).map((call) => [call.call_site_key, call.actor_ref, call.outcome]))
      .toEqual([["ENDGAME:ATTACK:1", DS, "OK"]]);
    expect(await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first")).not.toBeNull();
  }, 900_000);

  const attacksOf = (run: Awaited<ReturnType<typeof runPathsDebate>>) => run.calls.filter((call) => call.call_site_key.startsWith("ENDGAME:"))
    // They leave side by side: which row is written first says nothing.
    .map((call) => [call.call_site_key, call.actor_ref, call.outcome]).sort(([one], [other]) => String(one).localeCompare(String(other)));
  const writerOf = (run: Awaited<ReturnType<typeof runPathsDebate>>) => run.calls.find((call) => call.outcome === "OK" && call.call_site_key.startsWith("COMPOSER:SYNTHESIZER:"))!.actor_ref;
  const neverSure = async (run: Awaited<ReturnType<typeof runPathsDebate>>): Promise<void> => {
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: owner!.ownerRef, legacyAskerId: null });
    expect(answer!.composed_text.length).toBeGreaterThan(0);
    expect(answer!.verdict_state).not.toBe("SUPPORTED");
    expect(STRONG.has(String(answer!.branches?.main_trust))).toBe(false);
  };
  const TWO_MODELS = { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK, endGameAttackers: 3, purposeLines: RESULT_LINES };

  it.each([[1, { panelRefs: [DS], endGameAttackers: 3, purposeLines: RESULT_LINES }], [2, TWO_MODELS]] as const)(
    "another company can be asked, %i model(s) in the debate: its AI checks and attacks first, in one of the places the price counts; the writer's own model attacks nothing", async (models, extra) => {
      const run = await runPathsDebate(harness, database.pool, options(`result-other-${String(models)}`, { ...extra, otherCheckers: () => [MIMO_AI] }));
      const writer = writerOf(run);
      expect(attacksOf(run)).toEqual([["ENDGAME:ATTACK:1", MIMO_AI.providerRef, "OK"],
        ["ENDGAME:ATTACK:2", writer === DS ? DS_OLDER : DS, "OK"]].slice(0, models));
      expect(run.calls.filter((call) => call.call_site_key.startsWith("POST_COMPOSE_R9:")).map((call) => call.actor_ref)).toContain(MIMO_AI.providerRef);
      await neverSure(run);
    }, 900_000);

  it("a backup writer wrote it: neither its model nor the writer that failed attacks, only the other company's AI", async () => {
    let planned: string | null = null;
    const run = await runPathsDebate(harness, database.pool, options("result-backup-writer", { ...TWO_MODELS, otherCheckers: () => [MIMO_AI],
      // The company's gate counts one undelivered call: only a check of a model's own words is still sent there.
      ownChecks: ownCompanyChecksOf(async (gate) => gateStateFor(gate, { unsent: planned === null ? 0 : 1 })),
      before: (request) => {
        if (request.kind !== "END_GAME_WRITE") return null;
        planned ??= request.model;
        return request.model === planned ? { content: "not an answer" } : null;
      } }));
    expect(attacksOf(run)).toEqual([["ENDGAME:ATTACK:1", MIMO_AI.providerRef, "OK"]]);
    await neverSure(run);
  }, 900_000);

  it.each([[1, 1], [4, 0]])("its gate counts %i undelivered call(s) when the attacks start: the other model is not sent there, the writer's own as the last resort %i time(s), and the answer is served", async (unsent, sent) => {
    let counted = 0;
    const run = await runPathsDebate(harness, database.pool, options(`result-gate-at-${String(unsent)}`, { ...TWO_MODELS,
      ownChecks: ownCompanyChecksOf(async (gate) => gateStateFor(gate, { unsent: counted })),
      before: (request) => { if (request.kind === "END_GAME_CHECK") counted = unsent; return null; } }));
    expect(attacksOf(run)).toEqual([["ENDGAME:ATTACK:2", writerOf(run), "OK"]].slice(0, sent));
    const endGame = await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first");
    expect(endGame).not.toBeNull();
    // The other model had read and checked the answer before, so it was checked with or without an attack.
    expect(endGame!.unchecked).toBeUndefined();
    await neverSure(run);
  }, 900_000);

  it("the gate lets neither model through from the writing on: no check and no attack is sent, and the stored answer says it is unchecked", async () => {
    let counted = 0;
    const run = await runPathsDebate(harness, database.pool, options("result-gate-shut-to-checks", { ...TWO_MODELS,
      ownChecks: ownCompanyChecksOf(async (gate) => gateStateFor(gate, { unsent: counted })),
      before: (request) => { if (request.kind === "END_GAME_WRITE") counted = 4; return null; } }));
    expect(attacksOf(run)).toEqual([]);
    expect(run.gates.requests.filter((request) => request.kind === "END_GAME_CHECK")).toEqual([]);
    expect((await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first"))!.unchecked).toBe(true);
    await neverSure(run);
  }, 900_000);

  it("the other model cannot check: the writer's own model does, so the answer is checked, never sure, and charged for no more checks than the price counts", async () => {
    for (const [name, failure] of [["refused", { gateRefuses: "PROVIDER_NOT_REACHED" }], ["unusable", { content: "not an answer" }]] as const) {
      let writer: string | null = null;
      const run = await runPathsDebate(harness, database.pool, options(`result-writer-checks-${name}`, { ...TWO_MODELS, money: chargedMoney(),
        before: (request) => {
          if (request.kind === "END_GAME_WRITE") writer ??= request.model;
          return request.kind === "END_GAME_CHECK" && request.model !== writer ? failure as GateOverride : null;
        } }));
      const checks = run.calls.filter((call) => call.call_site_key.startsWith("POST_COMPOSE_R9:"));
      const answered = checks.filter((call) => call.outcome === "OK");
      expect(answered.length, name).toBeGreaterThan(0);
      expect(new Set(answered.map((call) => call.actor_ref)), name).toEqual(new Set([writerOf(run)]));
      expect((await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first"))!.unchecked, name).toBeUndefined();
      const [charged] = await q(database.pool, `SELECT count(*)::int AS calls FROM ledger.model_spend AS spend
        JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
        WHERE spend.run_id=$1 AND entry.call_site_key ~ '^(COMPOSER|POST_COMPOSE_R9):'`, run.debate.runId) as readonly { calls: number }[];
      // The price before Start holds the answer's writes and checks at the receipt's own number of sites; its attackers are priced apart.
      const [receipt] = await q(database.pool, `SELECT (envelope_basis->'serve_leg'->>'synthesis_loop_sites')::int AS sites FROM core.run WHERE run_id=$1`,
        run.debate.runId) as readonly { sites: number }[];
      expect(charged!.calls, name).toBeGreaterThan(0);
      expect(charged!.calls, name).toBeLessThanOrEqual(receipt!.sites);
      await neverSure(run);
    }
  }, 900_000);

  it("the other model's attack fails: the writer's own takes the next seat, and the person is charged for no more attacks than ran, nor than the price counts", async () => {
    for (const [name, failure, paidSeats] of [["refused", { gateRefuses: "PROVIDER_NOT_REACHED" }, ["ENDGAME:ATTACK:2"]],
      ["unusable", { content: "not an answer" }, ["ENDGAME:ATTACK:1", "ENDGAME:ATTACK:2"]]] as const) {
      let writer: string | null = null;
      const run = await runPathsDebate(harness, database.pool, options(`result-last-resort-${name}`, { ...TWO_MODELS, money: chargedMoney(),
        before: (request) => {
          if (request.kind === "END_GAME_WRITE") writer ??= request.model;
          return request.kind === "END_GAME_ATTACK" && request.model !== writer ? failure as GateOverride : null;
        } }));
      const attacks = attacksOf(run);
      expect(attacks.filter(([, , outcome]) => outcome === "OK"), name).toEqual([["ENDGAME:ATTACK:2", writerOf(run), "OK"]]);
      expect(attacks.filter(([key]) => key === "ENDGAME:ATTACK:1").every(([, actor, outcome]) => actor !== writerOf(run) && outcome !== "OK"), name).toBe(true);
      const charged = await q(database.pool, `SELECT entry.call_site_key AS key, count(*)::int AS calls FROM ledger.model_spend AS spend
        JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
        WHERE spend.run_id=$1 AND entry.call_site_key LIKE 'ENDGAME:%' GROUP BY 1 ORDER BY 1`, run.debate.runId) as readonly { key: string; calls: number }[];
      // The price counts an attack for each of the company's two models.
      expect(charged.map(({ key }) => key), name).toEqual(paidSeats);
      const answeredAt = (key: string) => run.gates.requests.filter((request) => request.kind === "END_GAME_ATTACK" && (request.model === writer) === (key === "ENDGAME:ATTACK:2")).length;
      for (const { key, calls } of charged) expect(calls, `${name} ${key}`).toBeLessThanOrEqual(answeredAt(key));
      await neverSure(run);
    }
  }, 900_000);

  it("the new kind of answer switched off (a receipt without it): none of its calls is made, the ordinary answer is written, checked by the other company, and never sure", async () => {
    const { endGameAttackers: _off, ...off } = TWO_MODELS;
    const run = await runPathsDebate(harness, database.pool, options("result-off", { ...off, otherCheckers: () => [MIMO_AI] }));
    expect(attacksOf(run)).toEqual([]);
    expect(endGameRequests(run.gates.requests)).toEqual([]);
    expect(run.gates.requests.filter((request) => request.kind === "REPORT_ANSWER").length).toBeGreaterThan(0);
    expect(run.calls.filter((call) => call.call_site_key.startsWith("POST_COMPOSE_R9:")).map((call) => call.actor_ref)).toEqual([MIMO_AI.providerRef]);
    expect(await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first")).toBeNull();
    await neverSure(run);
  }, 900_000);

  it("its writer fails, the automatic retry too: nothing served; carried on, the third turn's keys answer and nothing answered is bought again", async () => {
    let down = true;
    const all = options("result-carried-on", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK, endGameAttackers: 3, purposeLines: RESULT_LINES,
      before: (request) => (down && request.kind === "END_GAME_WRITE" ? { content: "not an answer" } : null) });
    const { debate } = await admittedPathsRun(harness, database.pool, all);
    const work = new WorkItemRepository(database.pool, { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
    const fails = async (): Promise<unknown> => {
      const copy = await composedPathsRunner(harness, debate, all);
      const error: unknown = await copy.composed.runner.executeWorkItem(debate.workItemId).then((result): unknown => result, (thrown: unknown) => thrown);
      expect(error).toMatchObject({ code: "END_GAME_WRITE_FAILED" });
      return error;
    };
    await fails();
    expect(await work.parkForRetry({ runId: debate.runId, workItemId: debate.workItemId, delaySeconds: 1 })).toBe("PARKED");
    await database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1", [debate.workItemId]);
    const again = await fails();
    expect(await work.recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: runnerTerminalFailureReason(again) })).toBe(true);
    const store = new PostgresPathResultsRepository(database.pool);
    expect(await store.readEndGame(debate.runId, "first")).toBeNull();

    expect(await new PostgresDigModelRepository(database.pool).continueFailedRun(owner!.ownerRef, debate.runId, null, null)).toBe("RECORDED");
    down = false;
    const next = await composedPathsRunner(harness, debate, all);
    await harness.completedRun(next.composed, debate, next.gates);
    const calls = await harness.modelCalls(debate.runId);
    const ok = calls.filter((call) => call.outcome === "OK");
    // The writer's own keys in the first two turns: its company has no third model to write in its place.
    expect([...new Set(calls.filter((call) => call.call_site_key.startsWith("COMPOSER:")).map((call) => call.call_site_key))].slice(0, 3))
      .toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:5", "COMPOSER:SYNTHESIZER:RETRY:9"]);
    expect(ok.filter((call) => /^(?:COMPOSER|POST_COMPOSE_R9|ENDGAME):/u.test(call.call_site_key)).map((call) => call.call_site_key).sort())
      .toEqual(expect.arrayContaining(["COMPOSER:SYNTHESIZER:RETRY:9", "ENDGAME:ATTACK:7", "POST_COMPOSE_R9:EVALUATOR:9"]));
    expect(new Set(calls.map((call) => call.actor_ref))).toEqual(new Set([DS, DS_OLDER]));
    const answered = ok.map((call) => `${call.call_site_key}|${call.actor_ref}`);
    expect(answered.filter((call, at) => answered.indexOf(call) !== at)).toEqual([]);
    expect(await store.readEndGame(debate.runId, "first")).not.toBeNull();
  }, 900_000);

  it("a one-company receipt with more than 3 attackers is refused before any call: no answer is written or stored", async () => {
    // Nothing mints this (the policy's own counts stop at 3, and the register's check refuses one): the minted receipt is rewritten by
    // hand to hold 4 attackers, with the serve leg, its sites and the answer's reserve that 4 would make.
    const opts = options("result-attackers", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK, endGameAttackers: 0, purposeLines: RESULT_LINES });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query(`UPDATE core.run SET envelope_basis = envelope_basis
        || jsonb_build_object('shape', envelope_basis->'shape' || '{"end_game_attackers":4}'::jsonb)
        || jsonb_build_object('serve_leg', envelope_basis->'serve_leg' || '{"attack_sites":4}'::jsonb)
        || jsonb_build_object('call_sites', envelope_basis->'call_sites'
          || jsonb_build_object('serve', (envelope_basis->'call_sites'->>'serve')::int + 4))
        || jsonb_build_object('serve_reserve_attempts', (envelope_basis->>'serve_reserve_attempts')::int
          + 4 * (envelope_basis->'per_site_attempts'->>'organ')::int) WHERE run_id = $1`, [debate.runId]);
      await client.query("COMMIT");
    } finally { client.release(); }
    const refused = await refusedPathsRun(harness, database.pool, { ...opts, debate });
    const stored = (await q(database.pool, "SELECT envelope_basis FROM core.run WHERE run_id=$1", refused.runId))[0]!.envelope_basis;
    expect(() => parseCostEnvelopeBasis(stored)).toThrow(expect.objectContaining({ code: "RUN_COST_ENVELOPE_UNRESOLVED" }));
    // The runner's reader refuses it as this release cannot read it: set aside before any probe or call, no quota used.
    expect([refused.code, refused.state, refused.terminalReason]).toEqual(["SETTINGS_VERSION_UNSUPPORTED", "FAILED",
      "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED"]);
    expect(refused.gates.requests).toEqual([]);
    expect(refused.calls).toEqual([]);
    expect(await q(database.pool, "SELECT run_id FROM core.path_result_part WHERE run_id=$1 AND part LIKE 'endgame:%'", refused.runId)).toEqual([]);
  }, 900_000);
});

/** What each call that writes or checks the main answer or the story was told of how sure it may sound. */
function toldOf(run: Pick<Awaited<ReturnType<typeof runPathsDebate>>, "gates">) {
  type Told = { trust?: string | null };
  const read = (kinds: readonly string[]) => run.gates.requests.filter((request) => kinds.includes(request.kind)).map((request) => {
    const fields = materialOf(request).fields;
    return { kind: String(request.kind), text: JSON.stringify(fields), field: (name: string) => JSON.parse(fields.find((entry) => entry.name === name)!.content) as unknown };
  });
  return {
    answer: read(["REPORT_ANSWER", "REPORT_ANSWER_CHECK", "END_GAME_WRITE", "END_GAME_CHECK", "END_GAME_ATTACK", "END_GAME_REPAIR"]).map((call) => ({ kind: call.kind, text: call.text,
      points: (call.field("first_debate") as { paths: { points?: Told[] }[] }).paths.map((path) => (path.points ?? []).map((point) => point.trust ?? null)) })),
    story: read(["STORY_PATHS", "STORY_PATHS_CHECK"]).map((call) => ({ kind: call.kind, text: call.text, main: (call.field("main_answer") as Told).trust,
      paths: (call.field("paths") as Told[]).map((path) => path.trust) }))
  };
}

describe("a one-company debate whose points were checked, beside a path that fell", () => {
  /** The second path's answer so far says it fell; every other call is the script's. */
  const secondFell: NonNullable<PathsDebateOptions["before"]> = (request, chat) => {
    if (request.kind !== "PATH_OUTCOME_WRITER") return null;
    const path = JSON.parse(materialOf(request).fields.find((entry) => entry.name === "path")!.content) as { title: string };
    return path.title !== "T2" ? null : { content: JSON.stringify({ ...JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chat, "en")) as object,
      line: "The pier did not pay for itself.", summary: "The costs were higher than the fares.",
      fate: "FELL", what_changed: [{ text: "The arguing added the running costs.", rests_on: ["P1"] }], view: null,
      // In a debate that asked for a thing the answer so far also says what the path settles for it.
      ...(materialOf(request).contractId === "path.outcome.end-game.v1" ? settlesOfLines(["No pier in the plan."]) : {}) }) };
  };

  it.each([
    // Who checked, the paths' stored words, the FOUND marks' words, the served answer's word, its label, what a checked point, and the
    // story's paths and answer, may say at most.
    { by: "the writer's own company", who: "OWN" as const, found: [], main: null, label: "CONTESTED", point: "STILL_ARGUED",
      told: ["STILL_ARGUED", "DIDNT_HOLD", "STILL_ARGUED"], toldMain: "STILL_ARGUED" },
    { by: "another company", who: "ANOTHER" as const, found: ["SURE_FOR_CASE"], main: null, label: "CONTESTED", point: "STILL_ARGUED",
      told: ["STILL_ARGUED", "DIDNT_HOLD", "STILL_ARGUED"], toldMain: "STILL_ARGUED" },
    { by: "nobody", who: "NOBODY" as const, found: [], main: "DIDNT_HOLD", label: "UNSUPPORTED", point: null, told: [null, "DIDNT_HOLD", null], toldMain: "DIDNT_HOLD" }
  ])("checked by $by", async ({ by, who, found, main, label, point, told, toldMain }) => {
    const checks = pointChecks(who);
    const run = await runPathsDebate(harness, database.pool, options(`checked-by-${by.replace(/[^a-z]/gu, "-")}`, { panelRefs: [DS],
      before: (request, chat) => checks.before(request, chat) ?? secondFell(request, chat), otherCheckers: checks.otherCheckers }));
    const runId = run.debate.runId;
    const reviews = Number((await q(database.pool, "SELECT count(*)::int AS n FROM ledger.node_review WHERE run_id = $1", runId))[0]!.n);
    expect(reviews > 3).toBe(who !== "NOBODY");
    // The stored words: withheld on a path whose points were agreed with, whoever agreed.
    const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId);
    expect([...outcomes.values()].map((outcome) => outcome.trust)).toEqual([null, "DIDNT_HOLD", null]);
    // A point the same company agreed with is no finding with a word; one another company agreed with is.
    const marks = await q(database.pool, "SELECT trust FROM core.path_point_mark WHERE run_id=$1 AND mark='FOUND'", runId);
    expect([...new Set(marks.map((mark) => String(mark.trust)))]).toEqual(found);
    // The answer: a fallen path beside one whose word is withheld is no "Didn't hold"; with nothing checked, the fallen path's word stands.
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: owner!.ownerRef, legacyAskerId: null });
    expect([answer!.branches?.main_trust, answer!.verdict_state]).toEqual([main, label]);
    // The writers and the checkers: never told they may sound sure, and never left without a limit where a point was checked.
    const calls = toldOf(run);
    expect(new Set(calls.answer.map((call) => call.kind))).toEqual(new Set(["REPORT_ANSWER", "REPORT_ANSWER_CHECK"]));
    expect(new Set(calls.story.map((call) => call.kind))).toEqual(new Set(["STORY_PATHS", "STORY_PATHS_CHECK"]));
    for (const call of calls.answer) {
      expect(call.points.flat().length).toBeGreaterThan(2);
      expect(new Set(call.points.flat())).toEqual(new Set([point]));
    }
    for (const call of calls.story) expect([call.main, call.paths]).toEqual([toldMain, told]);
    for (const call of [...calls.answer, ...calls.story]) expect(call.text).not.toMatch(/SURE|SAME_COMPANY_AGREED/u);
  }, 900_000);

  // The copy that takes the debate on saves its points under ids of its own, while a path's stored answer names the first copy's.
  it("taken on by another copy: the story is told the same limits as when one copy tells it", async () => {
    const checks = pointChecks("OWN");
    const opts = options("checked-and-taken-on", { panelRefs: [DS],
      before: (request, chat) => checks.before(request, chat) ?? secondFell(request, chat), otherCheckers: checks.otherCheckers });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAtTheMainAnswer(debate, opts);
    const second = await composedPathsRunner(harness, debate, opts);
    expect((await harness.completedRun(second.composed, debate, second.gates)).kind).toBe("COMPLETED");
    // What the paths rest on was stored by the first copy, whose points are set aside now.
    const outcomes = [...(await new PostgresPathResultsRepository(database.pool).readPathOutcomes(debate.runId)).values()];
    const inForce = new Set((await q(database.pool, "SELECT node_id::text AS id FROM core.node WHERE run_id=$1 AND generation_status <> 'stale'", debate.runId)).map((row) => String(row.id)));
    expect(outcomes.flatMap((outcome) => outcome.rests_on).length).toBeGreaterThan(0);
    expect(outcomes.flatMap((outcome) => outcome.rests_on).filter((id) => inForce.has(id))).toEqual([]);
    expect(outcomes.map((outcome) => outcome.trust)).toEqual([null, "DIDNT_HOLD", null]);
    const calls = toldOf(second);
    expect(new Set(calls.story.map((call) => call.kind))).toEqual(new Set(["STORY_PATHS", "STORY_PATHS_CHECK"]));
    for (const call of calls.story) expect([call.main, call.paths]).toEqual(["STILL_ARGUED", ["STILL_ARGUED", "DIDNT_HOLD", "STILL_ARGUED"]]);
  }, 900_000);

  // The end game stands in the main answer's place, so its calls read the main answer's limit; its answer is the debate's all the same.
  it.each([
    { by: "the writer's own company", who: "OWN" as const },
    { by: "another company", who: "ANOTHER" as const }
  ])("a debate that asked for a thing, checked by $by: the calls that write, check, attack and repair the answer are never told they may sound sure", async ({ by, who }) => {
    const pointsChecked = pointChecks(who);
    // The first check names one gap, so the answer is repaired and checked again.
    let checks = 0;
    const oneGap: typeof secondFell = (request, chat) => request.kind !== "END_GAME_CHECK" || (checks += 1) > 1 ? secondFell(request, chat)
      : { content: JSON.stringify({ gaps: [{ gap: "The answer never says how hot the oven should be.", entry: null, line: "L1", change: "Give the oven's heat." }] }) };
    const run = await runPathsDebate(harness, database.pool, options(`result-checked-by-${by.replace(/[^a-z]/gu, "-")}`, { panelRefs: [DS],
      before: (request, chat) => pointsChecked.before(request, chat) ?? oneGap(request, chat), otherCheckers: pointsChecked.otherCheckers, endGameAttackers: 3, purposeLines: RESULT_LINES }));
    const runId = run.debate.runId;
    expect(await new PostgresPathResultsRepository(database.pool).readEndGame(runId, "first")).not.toBeNull();
    const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId);
    expect([...outcomes.values()].map((outcome) => outcome.trust)).toEqual([null, "DIDNT_HOLD", null]);
    const answer = await new ServeRepository(database.pool).readAnswerProjection(run.result.answerId, { ownerRef: owner!.ownerRef, legacyAskerId: null });
    expect([answer!.branches?.main_trust, answer!.verdict_state]).toEqual([null, "CONTESTED"]);
    const calls = toldOf(run);
    expect(new Set(calls.answer.map((call) => call.kind))).toEqual(new Set(["END_GAME_WRITE", "END_GAME_CHECK", "END_GAME_ATTACK", "END_GAME_REPAIR"]));
    for (const call of calls.answer) expect([call.kind, ...new Set(call.points.flat())]).toEqual([call.kind, "STILL_ARGUED"]);
    expect(calls.story.length).toBeGreaterThan(0);
    for (const call of calls.story) expect([call.main, call.paths]).toEqual(["STILL_ARGUED", ["STILL_ARGUED", "DIDNT_HOLD", "STILL_ARGUED"]]);
    for (const call of [...calls.answer, ...calls.story]) expect(call.text).not.toMatch(/SURE|SAME_COMPANY_AGREED/u);
  }, 900_000);
});
