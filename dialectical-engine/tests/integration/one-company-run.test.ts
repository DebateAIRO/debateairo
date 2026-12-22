// A path debate admitted on the AIs of one company (its receipt's `one_company` member) runs as a path debate with that company's
// AIs in every seat. On real PostgreSQL, with the REAL runner composed as main.ts composes it on the preview and scripted gates, for
// one encrypted owner (tests/support/paths-run-harness.ts):
//  1. one model: every path argued (roots and legs by the one model), no grader, no review, no investigation asked of anyone; each
//     path's answer so far and the main answer written and checked by the same model; no word "Sure", the label never "Clear
//     answer", at the run's own readers; the story told from the paths by the same seats;
//  2. two models of one company: the answers' writer and checker are two different models of it;
//  3. the off-panel register roles: a sealed role whose probe fails ends a debate of several companies at the claim (as before), and
//     is neither probed nor required for a one-company debate;
//  4. a resumed pass and a continued pass read the same receipt and keep the same seats and rules.
// The harness mints the receipt with the door's own register call; the door itself is walked by one-company-ask and (for a debate that
// hands over a thing) one-company-result-door. Integration suites are skipped by the CI gate: run this file by hand, alone. Every
// question is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis } from "@debateai/budget";
import { debateResultText, type PurposeLines } from "@debateai/contract";
import { DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION } from "@debateai/register";
import { PostgresPathResultsRepository, migrate, type Pool } from "@debateai/db";
import { ServeRepository } from "@debateai/serve";
import { StoryRepository } from "@debateai/story";
import { postgresPublicDigCheckedReads } from "../../apps/runner/src/public-dig-sources.js";
import { runReceiptRefusesStructureRepair } from "../../apps/runner/src/structure-repair-choice.js";
import { postgresTrustWordReads, trustWordsOf } from "../../apps/runner/src/trust-words.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, QWEN, previewDebateHarness } from "../support/preview-debate-harness.js";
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
const STRONG = new Set(["SURE", "SURE_FOR_CASE"]);

const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-one-company-${label}`, oneCompany: true, ...extra });

/** What the run wrote that only another company's check would write: grades, reviews, investigations. */
async function checksOf(runId: string) {
  const [reviews, investigations] = await Promise.all([
    q(database.pool, "SELECT count(*)::int AS n FROM ledger.node_review WHERE run_id = $1", runId),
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
  // Every call went to the company's own members; none was a grade, a review or an investigation.
  expect(new Set(run.calls.map((call) => call.actor_ref))).toEqual(new Set(members));
  const kinds = new Set(run.gates.requests.filter((request) => request.kind !== "PROBE").map((request) => request.kind));
  for (const kind of ["PANEL", "REVIEW", "INVESTIGATE", "VERDICT_JUDGE"] as const) expect(kinds.has(kind), kind).toBe(false);
  expect(run.calls.filter((call) => /^(PANEL:|JUDGE:review:)/u.test(call.call_site_key))).toEqual([]);
  expect(await checksOf(runId)).toEqual({ reviews: 0, investigations: 0 });
  // Every path argued: its root and its legs.
  const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId);
  expect([...outcomes.keys()]).toEqual(["b1", "b2", "b3"]);
  expect(run.calls.filter((call) => call.outcome === "OK" && /^JUDGE/u.test(call.call_site_key)).length).toBeGreaterThan(3);
  // No word is ever "Sure": every path's sealed word, every point's word as the report reads it.
  for (const outcome of outcomes.values()) expect(STRONG.has(String(outcome.trust)), String(outcome.trust)).toBe(false);
  const points = (await q(database.pool, "SELECT node_id::text AS id FROM core.node WHERE run_id=$1", runId)).map((row) => String(row.id));
  expect(points.length).toBeGreaterThan(3);
  for (const word of (await trustWordsOf(database.pool, runId, false, points)).values()) expect(STRONG.has(word), word).toBe(false);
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
  it("one model: every path argued, nothing graded, reviewed or looked up, the answers written and checked by it, never Sure", async () => {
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

describe("a one-company debate claimed again reads the same receipt", () => {
  it("a resumed pass and a continued pass keep the same seats and rules, and buy nothing twice", async () => {
    const opts = options("again", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    // The first copy is lost (its time limit) once the main answer is first asked, after every path's answer so far: a resumed pass.
    const abort = new AbortController();
    const first = await composedPathsRunner(harness, debate, { ...opts, before: (request) => {
      if (request.kind === "REPORT_ANSWER") abort.abort();
      return null;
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

/*
 * Intent first × one company (integration step 4, 21 Dec): the result's work stays within the company. The result is built by the
 * company's writer and, when the answer's check names it, repaired by the same writer (RESULT:REPAIR:2); no RESULT:TEST seat is ever
 * planned or asked; the answer, its check and the story are told of the result and asked of the company's own models. A one-company
 * receipt keeps its plan's attackers, 0 to 3 (end game, stage 1, Task 5); one that holds more (no door writes that) is refused by the
 * receipt's own reader before any call.
 */
describe("a one-company debate that asked for a thing: its result is built and repaired within the company, never tested", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
    result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
  const BUILT = Object.freeze([{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g"] }]);
  const REPAIRED = Object.freeze([{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g"] }, { heading: "Bake", lines: ["Bake at 170 °C for 50 minutes."] }]);
  const CHANGED = "The recipe now says how hot the oven is and for how long.";
  const PROBLEM = "The recipe never says how hot the oven should be, so the person cannot bake it as it stands.";
  const reply = (body: unknown): GateOverride => ({ content: JSON.stringify(body) });
  const resultRequests = (requests: readonly GateRecord[]) => requests.filter((request) => request.kind.startsWith("RESULT_"));
  const resultCalls = (runId: string) => q(database.pool, `SELECT call_site_key, actor_ref, outcome FROM ledger.ledger_entry WHERE run_id=$1
    AND action_kind='MODEL_CALL' AND call_site_key LIKE 'RESULT:%' ORDER BY sequence`, runId);

  it("two models of one company: built and repaired by its writer, no tester, the answer, check and story told of it by the company", async () => {
    let checks = 0;
    const run = await runPathsDebate(harness, database.pool, options("result", { panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK,
      endGameAttackers: 0, purposeLines: RESULT_LINES,
      before: (request) => {
        if (request.kind === "RESULT_BUILD") return reply({ parts: BUILT, not_argued: [], still_argued: [], rests_on: [] });
        if (request.kind === "RESULT_REPAIR") return reply({ parts: REPAIRED, not_argued: [], still_argued: [], rests_on: [], testing_changed: CHANGED });
        if (request.kind !== "REPORT_ANSWER_CHECK") return null;
        checks += 1;
        return checks === 1 ? reply({ satisfied: false, problem: PROBLEM, part: "result" }) : null;
      } }));
    const runId = run.debate.runId;
    // The receipt: the result's formula, one company, no grader and, here, no attacker.
    const stored = (await q(database.pool, "SELECT envelope_basis FROM core.run WHERE run_id=$1", runId))[0]!.envelope_basis as
      Readonly<Record<string, unknown>> & { shape: Readonly<Record<string, unknown>> };
    expect(stored.formula_version).toBe(DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION);
    const basis = parseCostEnvelopeBasis(stored);
    expect([basis.wire[ONE_COMPANY_RECEIPT_MEMBER], basis.shapeV2?.graders, basis.shapeV2?.endGameAttackers]).toEqual([true, 0, 0]);
    // Every one-company rule of the debate holds (every call on the company's two models, no grade, review or look-up, never Sure).
    await expectOneCompanyDebate(run, [DS, DS_OLDER]);
    // The result's calls: the build and the check's repair, both by the main answer's writer; no tester was asked or recorded.
    const writer = run.gates.requests.find((request) => request.kind === "REPORT_ANSWER")!.model;
    expect(resultRequests(run.gates.requests).map((request) => [request.kind, request.model, request.answer]))
      .toEqual([["RESULT_BUILD", writer, "OK"], ["RESULT_REPAIR", writer, "OK"]]);
    const ledger = await resultCalls(runId);
    expect(ledger.map((row) => `${String(row.call_site_key)} ${String(row.outcome)}`)).toEqual(["RESULT:BUILD OK", "RESULT:REPAIR:2 OK"]);
    expect(new Set(ledger.map((row) => String(row.actor_ref))).size).toBe(1);
    expect([DS, DS_OLDER]).toContain(String(ledger[0]!.actor_ref));
    expect(run.calls.filter((call) => call.call_site_key.startsWith("RESULT:TEST"))).toEqual([]);
    // The repaired result is stored, and the answer, its check and the story were told of a result (the company's own models).
    const result = await new PostgresPathResultsRepository(database.pool).readPathResult(runId);
    expect([result!.parts, result!.testing_changed]).toEqual([REPAIRED, CHANGED]);
    const told = run.gates.requests.filter((request) => ["REPORT_ANSWER", "REPORT_ANSWER_CHECK", "STORY_PATHS"].includes(request.kind))
      .map((request) => [request.kind, materialOf(request).fields.some((entry) => entry.name === "result")]);
    expect(told.length).toBeGreaterThanOrEqual(3);
    expect(told.every(([, has]) => has === true)).toBe(true);
    expect(materialOf(run.gates.requests.filter((request) => request.kind === "STORY_PATHS").at(-1)!).fields
      .find((entry) => entry.name === "result")!.content).toBe(debateResultText(result!));
  }, 900_000);

  it("a one-company receipt with more than 3 attackers is refused before any call: no result is built or stored", async () => {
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
