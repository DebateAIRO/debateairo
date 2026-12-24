// CONTINUE REALLY FINISHES A DEBATE THAT STOPPED BECAUSE ONE COMPANY WAS LEFT (ONE_COMPANY_LEFT_LATER). A path debate of several
// companies loses its copy partway; the next copy and the automatic retry find one company only, so it stops as a failure of ours
// (tests/integration/one-company-pickup.test.ts pins that stop); then the companies are back and the person presses Continue. On real
// PostgreSQL, with the REAL runner composed as main.ts composes it on the preview, scripted gates and a hosted runner's money guard:
//  1. the first question, left with one member, and with two models of one company: Continue finishes it as the path debate it is (every
//     path its answer, the main answer served, its work item DONE), what it saved before the stop replayed: no call already answered is
//     bought again, no charge is made twice, no charge made before the stop changed;
//  2. a dig of a finished debate: the same dig goes on, no second one started, and it rewrites the path it was dug from;
//  3. the companies still away when Continue is pressed: it stops again, still continuable, and the next Continue finishes it;
//  4. a debate paused at the month wall and continued, and one without paths: the same stop, and Continue finishes it;
//  5. the companies back by the automatic retry: it finishes by itself, nobody pressing anything;
//  6. a long outage: two Continues that meet it use up the person's Continues, and nothing is asked or charged by any of them;
//  7. a debate that asked for a thing, stopped while that thing was being checked: Continue finishes the thing itself, from the writing
//     already paid, never an ordinary answer in its place;
//  8. such a debate stopped that way until the person's last Continue: the stops counted as its tries, so when that thing cannot be written
//     then, its first try, the debate ends with an ordinary answer.
// CI's integration job runs this file on every change (tests/ci-integration-auth.txt). Every question and figure is made up.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WORK_ITEM_RETRY, WorkItemRepository } from "@debateai/battery";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import {
  PostgresDigModelRepository, PostgresDigModelRunnerRepository, PostgresDigPicksRepository, PostgresInvestigationRepository,
  PostgresPathResultsRepository, PostgresStartPathsStore, createPool, migrate, type Pool, type StoredStartPathSet
} from "@debateai/db";
import type { PurposeLines } from "@debateai/contract";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { ServeRepository } from "@debateai/serve";
import { continuePausedRun } from "../../apps/api/src/month-pause.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { admittedPathsRun, composedPathsRunner, runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import {
  DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, MIMO, PANEL_REFS, QWEN, TARGETS, previewDebateHarness, type AdmittedRun, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { GONE, dispatchedOnce, dispatchedUntilEnded, lapse, lostAfterSomeCalls, markOf, pressedContinue, savedWork } from "../support/stopped-debate-harness.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's login inside the person's own request, as main.ts's Continue store reads. */
let personal: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
const world = { harness, pool: () => database.pool, personal: () => personal };
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  const token = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), token);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  await personal?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const CODE = "ONE_COMPANY_LEFT_LATER";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
const ONLY_DEEPSEEK = Object.freeze({ [GLM]: GONE, [MIMO]: GONE, [QWEN]: GONE, [HAIKU]: GONE });
const rows = async (sql: string, id: string) => (await database.pool.query(sql, [id])).rows;

/** One token, one micro: every answered request reports 100 tokens in and 50 out, so one charged call costs 150. */
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
const ONE_CALL = 150;
/** A hosted runner's money, as main.ts composes it; the story and what runs in its place go through a stand-in seam that charges nobody. */
function hostedMoney(): PreviewRunnerMoney {
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool),
    policy: { perRunCeilingMicros: 50_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER }, inFlight: createRunInFlight() });
  const storySeam: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
  return {
    buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall }),
    buildStoryCostEnvelopeSeam: () => () => storySeam,
    buildDigStepsCostEnvelopeSeam: () => () => storySeam,
    providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE]))
  };
}

/** Every AI call of a run the ledger holds, with whether it was charged. */
const callsOf = async (runId: string) => (await database.pool.query<{ site: string; ok: boolean; sequence: string; charged: number }>(
  `SELECT entry.subject_item_id || '|' || entry.call_site_key || '|' || entry.actor_ref AS site, entry.outcome = 'OK' AS ok, entry.sequence::text AS sequence,
          (SELECT count(*)::int FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id) AS charged
     FROM ledger.ledger_entry AS entry WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [runId])).rows;
const chargesOf = async (runId: string) => (await database.pool.query<{ spend_id: string; micros: number }>(
  "SELECT spend_id::text AS spend_id, charge_micros::int AS micros FROM ledger.model_spend WHERE run_id=$1 ORDER BY spend_id", [runId])).rows;
/** What the person pays for a debate: its charges, less the calls the site took over. */
const personPays = async (runId: string): Promise<number> => Number((await database.pool.query<{ n: string }>(
  `SELECT coalesce(sum(spend.charge_micros),0)::text AS n FROM ledger.model_spend AS spend WHERE spend.run_id=$1
      AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waived WHERE waived.attempt_id = spend.attempt_id)`, [runId])).rows[0]!.n);

/** The debate stopped with one company left: its first copy lost, the next copy and its retry both stopped, nothing of it touched. */
async function stoppedWithOneLeft(debate: AdmittedRun, opts: PathsDebateOptions, after: Parameters<typeof lostAfterSomeCalls>[3], probeScripts: PathsDebateOptions["probeScripts"]) {
  await lostAfterSomeCalls(world, debate, opts, after);
  const saved = await savedWork(world, debate.runId);
  const ended = await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: probeScripts! });
  expect(ended.answers).toEqual(["RETRY_PARKED", `FAILED ${CODE}`]);
  expect(ended).toMatchObject({ asked: 0, mark: "CONTINUABLE", served: [], waivers: [] });
  expect(await savedWork(world, debate.runId)).toEqual(saved);
  return saved;
}

/** The next copy, every company back, runs the stopped debate to its end (`finish`) and what it had saved is kept and paid once. */
async function finishedKeepingWork(debate: AdmittedRun, opts: PathsDebateOptions, paths: number | null, terminal = "SERVED",
  finish = async (): Promise<string> => {
    const { gates, composed } = await composedPathsRunner(harness, debate, opts);
    return (await harness.completedRun(composed, debate, gates)).kind;
  }): Promise<void> {
  const callsBefore = await callsOf(debate.runId);
  const chargesBefore = await chargesOf(debate.runId);
  const answeredBefore = new Set(callsBefore.filter((call) => call.ok).map((call) => call.site));
  expect(answeredBefore.size).toBeGreaterThan(0);
  expect(await finish()).toBe("COMPLETED");

  // It ended as the path debate it is: every path has its answer and its root, one main answer is served, nothing is left to continue.
  expect(await rows("SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", debate.workItemId)).toEqual([{ state: "DONE", terminal_reason: null }]);
  // `paths` null: a debate without paths, whose one main answer is all it owes.
  const pathIds = Array.from({ length: paths ?? 0 }, (_, at) => `b${String(at + 1)}`);
  const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(debate.runId);
  expect([...outcomes].map(([pathId, outcome]) => [pathId, outcome.state]).sort()).toEqual(pathIds.map((pathId) => [pathId, "READY"]));
  const roots = await new PostgresPathResultsRepository(database.pool).readPathRoots(debate.runId);
  expect(roots.filter((root) => !root.stale).map((root) => root.pathId).sort()).toEqual(pathIds);
  const served = await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", debate.runId);
  expect(served).toEqual([{ terminal }]);
  expect(await markOf(world, { ownerRef: owner!.ownerRef, runId: debate.runId })).toBeNull();
  // Its points were argued across companies again: more than one company took part in this copy.
  const last = Math.max(...callsBefore.map((call) => Number(call.sequence)));
  const callsAfter = (await callsOf(debate.runId)).filter((call) => Number(call.sequence) > last);
  expect(new Set(callsAfter.map((call) => call.site.split("|").at(-1))).size).toBeGreaterThan(1);

  // Kept and paid once: no call answered before the stop is bought again, no charge made before it changed, no answered call is charged
  // twice, and the person pays each answered call the debate's guard charges once.
  expect(callsAfter.filter((call) => answeredBefore.has(call.site)).map((call) => call.site)).toEqual([]);
  const chargesAfter = await chargesOf(debate.runId);
  for (const charge of chargesBefore) expect(chargesAfter).toContainEqual(charge);
  const all = await callsOf(debate.runId);
  const charged = all.filter((call) => call.ok && call.charged > 0);
  expect(charged.length).toBeGreaterThan(answeredBefore.size);
  expect(charged.every((call) => call.charged === 1)).toBe(true);
  expect(new Set(charged.map((call) => call.site)).size).toBe(charged.length);
  expect(await personPays(debate.runId)).toBe(charged.length * ONE_CALL);
}

const personOf = (debate: AdmittedRun) => ({ ownerRef: owner!.ownerRef, runId: debate.runId });
const reopens = async (debate: AdmittedRun) => (await rows("SELECT reopen_no FROM core.work_item_reopen WHERE work_item_id=$1 ORDER BY reopen_no",
  debate.workItemId)).map((row) => row.reopen_no);

describe("a debate stopped because one company was left: Continue finishes it once the companies are back", () => {
  for (const [name, after, extra, gone] of [
    ["one member left, stopped early", 6, { panelRefs: PANEL_REFS }, ONLY_DEEPSEEK],
    ["one member left, stopped after its reviews", "PATH_OUTCOME_WRITER", { panelRefs: PANEL_REFS, resilience: true }, ONLY_DEEPSEEK],
    ["two models of one company left, stopped after its reviews", "PATH_OUTCOME_WRITER", { panelRefs: ["preview:deepseek-v4-1-flash-1017", "preview:deepseek-v4-1-flash",
      "preview:mimo-v2-6-pro", "preview:qwen-3-8-flash"], enabledModels: WITH_OLDER_DEEPSEEK }, { [MIMO]: GONE, [QWEN]: GONE }],
    ["one member left, every path answered and the main answer being written", "REPORT_ANSWER", { panelRefs: PANEL_REFS }, ONLY_DEEPSEEK]
  ] as const) {
    it(`a first question, ${name}`, async () => {
      const label = `continue-one-left-${after === 6 ? "early" : after === "REPORT_ANSWER" ? "last" : "late"}-${String(extra.panelRefs.length)}-${String(Object.keys(extra).length)}`;
      const opts: PathsDebateOptions = { label, owner: owner!, question: `preview-${label}`, money: hostedMoney(), ...extra };
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      const saved = await stoppedWithOneLeft(debate, opts, after, gone);
      if (after !== 6) expect(saved.reviews.n).toBeGreaterThan(0);
      // The path answers an earlier copy stored are still there, and none of them is served as if the debate had ended.
      const stored = await rows("SELECT path_id FROM core.path_outcome WHERE run_id=$1", debate.runId);
      if (after === "REPORT_ANSWER") expect(stored).toHaveLength(3);
      expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
      expect(await reopens(debate)).toEqual([1]);
      await finishedKeepingWork(debate, opts, 3);
    }, 900_000);
  }

  it("the companies still away when Continue is pressed: it stops again before any AI, still continuable, and the next Continue finishes it", async () => {
    const opts: PathsDebateOptions = { label: "continue-still-away", owner: owner!, question: "preview-continue-still-away", money: hostedMoney() };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const saved = await stoppedWithOneLeft(debate, opts, 20, ONLY_DEEPSEEK);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    // Its one automatic retry is used: this stop is FAILED at once.
    const again = await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: ONLY_DEEPSEEK });
    expect(again.answers).toEqual([`FAILED ${CODE}`]);
    expect(again).toMatchObject({ asked: 0, mark: "CONTINUABLE", served: [], waivers: [] });
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    expect(await reopens(debate)).toEqual([1, 2]);
    await finishedKeepingWork(debate, opts, 3);
  }, 900_000);

  it("the companies back by the automatic retry, a few minutes later: it finishes by itself, no Continue pressed", async () => {
    const opts: PathsDebateOptions = { label: "retry-finishes", owner: owner!, question: "preview-retry-finishes", money: hostedMoney() };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, 20);
    const saved = await savedWork(world, debate.runId);
    expect(await dispatchedOnce(world, debate, { ...opts, probeScripts: ONLY_DEEPSEEK })).toEqual({ answer: "RETRY_PARKED", asked: 0 });
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    // Parked: still held for the retry's few minutes, so no copy takes it early, and it reads as running, never as failed.
    const [held] = await rows("SELECT state, extract(epoch FROM claim_deadline - clock_timestamp())::float8 AS seconds FROM core.work_item WHERE work_item_id=$1",
      debate.workItemId);
    expect(held!.state).toBe("CLAIMED");
    expect(held!.seconds).toBeGreaterThan(WORK_ITEM_RETRY.delaySeconds - 60);
    expect(held!.seconds).toBeLessThanOrEqual(WORK_ITEM_RETRY.delaySeconds);
    const items = new WorkItemRepository(database.pool);
    expect(await items.claimableWorkItemOfRun(debate.runId)).toBeNull();
    expect(await markOf(world, personOf(debate))).toBeNull();
    await lapse(world, debate.workItemId);
    expect(await items.claimableWorkItemOfRun(debate.runId)).toBe(debate.workItemId);
    await finishedKeepingWork(debate, opts, 3, "SERVED", async () => (await dispatchedOnce(world, debate, opts)).answer);
    expect(await reopens(debate)).toEqual([]);
    expect(await rows("SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", debate.runId))
      .toEqual([{ code: CODE, outcome: "PARKED" }]);
  }, 900_000);

  it("a long outage: two Continues that find one company left use up the person's Continues; a third is refused, nothing asked, nothing charged", async () => {
    const opts: PathsDebateOptions = { label: "long-outage", owner: owner!, question: "preview-long-outage", money: hostedMoney() };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const saved = await stoppedWithOneLeft(debate, opts, 20, ONLY_DEEPSEEK);
    const charges = await chargesOf(debate.runId);
    for (const mark of ["CONTINUABLE", "KEEPS_FAILING"]) {
      expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
      const again = await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: ONLY_DEEPSEEK });
      expect(again.answers).toEqual([`FAILED ${CODE}`]);
      expect(again).toMatchObject({ asked: 0, mark, served: [], waivers: [] });
    }
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "NOT_CONTINUABLE" });
    expect(await reopens(debate)).toEqual([1, 2]);
    expect(await rows("SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", debate.workItemId))
      .toEqual([{ state: "FAILED", terminal_reason: `RUNNER_EXECUTION_FAILED:${CODE}` }]);
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    expect(await chargesOf(debate.runId)).toEqual(charges);
  }, 900_000);

  it("a debate without paths (the start step switched off): the same stop, and Continue finishes it", async () => {
    const opts: PathsDebateOptions = { label: "continue-no-paths", owner: owner!, question: "preview-continue-no-paths", money: hostedMoney() };
    const debate = await harness.admittedRun("continue-no-paths", { panelRefs: PANEL_REFS, owner: owner!, depth: 1 });
    await stoppedWithOneLeft(debate, opts, 6, ONLY_DEEPSEEK);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    // The same debate never interrupted, to compare with: the answer it ends with has the same standing.
    const control = await harness.admittedRun("no-paths-control", { panelRefs: PANEL_REFS, owner: owner!, depth: 1 });
    const uninterrupted = await composedPathsRunner(harness, control, { ...opts, label: "no-paths-control", money: hostedMoney() });
    await harness.completedRun(uninterrupted.composed, control, uninterrupted.gates);
    const [served] = await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", control.runId);
    await finishedKeepingWork(debate, opts, null, served!.terminal as string);
  }, 900_000);

  it("a debate that asked for a thing, stopped while its answer was being checked: Continue finishes that answer, its writing never bought again", async () => {
    const purposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A plan I can follow",
      result: true, brief: "A one-page plan for the winter ferry, with steps and dates." }] }) as PurposeLines;
    const opts: PathsDebateOptions = { label: "continue-end-game", owner: owner!, question: "preview-continue-end-game", money: hostedMoney(),
      endGameAttackers: 2, purposeLines };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await stoppedWithOneLeft(debate, opts, "END_GAME_CHECK", ONLY_DEEPSEEK);
    // The one company left wrote, checked and attacked nothing, and no answer of any kind stands in the thing's place.
    const store = new PostgresPathResultsRepository(database.pool);
    expect(await store.readEndGame(debate.runId, "first")).toBeNull();
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    let asked: string[] = [];
    await finishedKeepingWork(debate, opts, 3, "SERVED", async () => {
      const { gates, composed } = await composedPathsRunner(harness, debate, opts);
      const { kind } = await harness.completedRun(composed, debate, gates);
      asked = gates.requests.map((request) => String(request.kind));
      return kind;
    });
    // The writing and its first check were answered before the stop and are replayed; the companies disputed points the
    // stand-in's answer does not say are open, which code finds, so it is repaired and checked once more. No ordinary main answer is asked for.
    expect(asked.filter((kind) => /^(?:END_GAME_|REPORT_ANSWER)/u.test(kind)).sort()).toEqual(["END_GAME_ATTACK", "END_GAME_ATTACK", "END_GAME_CHECK", "END_GAME_REPAIR"]);
    expect(await store.readEndGame(debate.runId, "first")).not.toBeNull();
  }, 900_000);

  it("a debate that asked for a thing, stopped with one company left until the last Continue: the stops were its tries, so a thing nobody can write then ends in the ordinary answer", async () => {
    const purposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A plan I can follow",
      result: true, brief: "A one-page plan for the winter ferry, with steps and dates." }] }) as PurposeLines;
    const opts: PathsDebateOptions = { label: "last-try-ordinary", owner: owner!, question: "preview-last-try-ordinary", money: hostedMoney(),
      endGameAttackers: 2, purposeLines };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    // Stopped before any answer was written: the copy, its automatic retry, and the first Continue, which still finds one company.
    await stoppedWithOneLeft(debate, opts, 20, ONLY_DEEPSEEK);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    expect((await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: ONLY_DEEPSEEK })).answers).toEqual([`FAILED ${CODE}`]);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    expect((await callsOf(debate.runId)).filter((call) => call.site.includes("|COMPOSER:"))).toEqual([]);

    // The last Continue, every company back: the thing is asked for the first time, and the gate refuses that writing alone.
    const told: Record<string, unknown>[] = [];
    const warn = console.warn.bind(console);
    const heard = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes('"END_GAME_LAST_TRY"')) told.push(JSON.parse(args[0]) as Record<string, unknown>);
      else warn(...args);
    });
    let asked: string[] = [];
    let answerId = "";
    try {
      await finishedKeepingWork(debate, opts, 3, "SERVED", async () => {
        const { gates, composed } = await composedPathsRunner(harness, debate, { ...opts,
          before: (request) => request.kind === "END_GAME_WRITE" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : null });
        const done = await harness.completedRun(composed, debate, gates);
        asked = gates.requests.map((request) => String(request.kind));
        answerId = done.answerId;
        return done.kind;
      });
    } finally { heard.mockRestore(); }
    expect(told).toEqual([expect.objectContaining({ runId: debate.runId, reason: "LAST_TURN", turn: 3 })]);
    expect(asked).toContain("END_GAME_WRITE");
    expect(asked.filter((kind) => kind.startsWith("REPORT_ANSWER")).sort()).toEqual(["REPORT_ANSWER", "REPORT_ANSWER_CHECK"]);
    // What the person gets: an ordinary answer (no advice line: this question was not marked as able to harm), and nothing that says the
    // thing they asked for could not be written.
    expect(await new PostgresPathResultsRepository(database.pool).readEndGame(debate.runId, "first")).toBeNull();
    const answer = (await new ServeRepository(database.pool).readAnswerProjection(answerId, { ownerRef: owner!.ownerRef, legacyAskerId: null }))!;
    expect(answer.composed_text.length).toBeGreaterThan(0);
    for (const member of ["advice_line", "end_game"]) expect(Object.hasOwn(answer, member), member).toBe(false);
  }, 900_000);

  it("a debate paused at the month wall and continued with one company left: the same stop, and Continue finishes it", async () => {
    const opts: PathsDebateOptions = { label: "continue-after-pause", owner: owner!, question: "preview-continue-after-pause", money: hostedMoney() };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, 20);
    // The month wall's pause as the runner records it, and the person's Continue in the new month.
    expect(await new PostgresDigModelRunnerRepository(database.pool).recordPause({ runId: debate.runId, reason: "MONTH_WALL",
      resumableAt: new Date(Date.now() + 3_600_000), plannedCalls: 1, plannedSearches: 0, plannedMicros: 11 })).toBe("RECORDED");
    expect(await continuePausedRun({ ...personOf(debate), now: new Date(Date.now() + 7_200_000) }, new PostgresDigModelRepository(personal),
      { monthHasRoom: async () => true })).toEqual({ kind: "CONTINUING" });
    const saved = await savedWork(world, debate.runId);
    const ended = await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: ONLY_DEEPSEEK });
    expect(ended.answers).toEqual(["RETRY_PARKED", `FAILED ${CODE}`]);
    expect(ended).toMatchObject({ asked: 0, mark: "CONTINUABLE", served: [], waivers: [] });
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    await finishedKeepingWork(debate, opts, 3);
  }, 900_000);
});

/** The dig's three picks, made up: the first two combined into its path b1, the third its path b2. */
const PICKS = Object.freeze(["Do winter crossings fall by half?", "Do the night ferries run empty?", "Would a second pier cut the queues?"]);
function digSet(runId: string): StoredStartPathSet {
  const pick = (pickNo: number) => Object.freeze({ viewpointId: null, pickNo, title: null, question: PICKS[pickNo - 1]!, own: false });
  return Object.freeze({ runId, source: "DIG_PICKS", width: 2, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: Object.freeze([
    Object.freeze({ pathId: "b1", pathNo: 1, author: "AI_COMBINED", title: "T1", question: "Q1?", viewpoints: Object.freeze([pick(1), pick(2)]), ownWords: Object.freeze([]) }),
    Object.freeze({ pathId: "b2", pathNo: 2, author: "AI_SUGGESTION", title: "T2", question: PICKS[2]!, viewpoints: Object.freeze([pick(3)]), ownWords: Object.freeze([]) })
  ]) });
}

describe("a dig stopped because one company was left: Continue finishes the same dig", () => {
  it("what it did is kept and paid once, no second dig is started, and it rewrites the path it was dug from", async () => {
    const five = { panelRefs: FIVE_MAKER_REFS, pathRewrite: true as const };
    const parent = await runPathsDebate(harness, database.pool, { label: "continue-dig-parent", owner: owner!, question: "preview-continue-dig-parent", ...five });
    const parentId = parent.debate.runId;
    const opts: PathsDebateOptions = { label: "continue-dig", owner: owner!, question: "preview-continue-dig", paths: 2, source: "DIG_PICKS", sealSet: false,
      money: hostedMoney(), ...five };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(digSet(debate.runId))).toBe("RECORDED");
    expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: owner!.ownerRef, parentRunId: parentId, childRunId: debate.runId,
      places: ["path:b2"], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: 1 });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: owner!.ownerRef, runId: debate.runId, parentRunId: parentId, positionRef: "b2",
      picks: PICKS.map((text) => ({ kind: "NEEDS_MORE_WEB" as const, suggestionId: `sg-${randomUUID()}`, place: "path:b2", author: "AI_SUGGESTION" as const, text }))
    })).toBe("RECORDED");
    const saved = await stoppedWithOneLeft(debate, opts, 40, ONLY_DEEPSEEK);
    expect(saved.points.n).toBeGreaterThan(0);
    // Stopped, it gave its parent nothing yet.
    const rewriteOf = async () => (await new PostgresDigModelRunnerRepository(database.pool).readPathRewrites(parentId))?.paths
      .find((candidate) => candidate.run_id.toLowerCase() === debate.runId.toLowerCase());
    expect((await rewriteOf())?.state).not.toBe("READY");
    const runsOfOwner = async () => (await rows("SELECT count(*)::int AS n FROM core.run_ownership_event WHERE owner_ref=$1", owner!.ownerRef))[0]!.n;
    const [runs, items] = [await runsOfOwner(), await rows("SELECT work_item_id FROM core.work_item WHERE run_id=$1", debate.runId)];

    expect(await pressedContinue(world, personOf(debate))).toEqual({ kind: "CONTINUING" });
    await finishedKeepingWork(debate, opts, 2);
    expect(await rewriteOf()).toMatchObject({ position_ref: "b2", state: "READY" });
    // The same dig, never a second one.
    expect(await runsOfOwner()).toBe(runs);
    expect(await rows("SELECT work_item_id FROM core.work_item WHERE run_id=$1", debate.runId)).toEqual(items);
    expect(await new WorkItemRepository(database.pool).claimableWorkItemOfRun(debate.runId)).toBeNull();
  }, 1_800_000);
});
