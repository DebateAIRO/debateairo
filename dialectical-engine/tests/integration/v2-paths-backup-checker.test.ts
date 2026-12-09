// tests/integration/v2-paths-backup-checker.test.ts. The backup checker, end to end: the REAL runner composed as main.ts composes it
// on the preview (the path rewrite switched on), scripted gates, a migrated embedded PostgreSQL, one encrypted owner. GLM checks every
// answer so far, the main answer, the story and a dig's rewrite; here its vendor answers every one of those checks with an error, so its
// call cannot be completed. Each check then goes to one model of a third company (neither Haiku's, which wrote, nor GLM's), at the first
// check's call site with ":BACKUP", and nothing is stored that was not checked. Integration suites are skipped by the CI gate: run this
// file by hand, alone. Every name, question and page is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PostgresDigModelRunnerRepository, PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathResultsRepository,
  PostgresStartPathsStore, migrate, type Pool, type StoredPathViewpoint, type StoredStartPathSet
} from "@debateai/db";
import { mapPromptContractHash } from "@debateai/map";
import { engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, resolveLengthGuidance } from "@debateai/register";
import { StoryRepository } from "@debateai/story";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { scriptedShapeAnswers } from "../support/debate-shape-harness.js";
import { FIVE_MAKER_REFS, GLM, HAIKU, OWNER_CALL_CONCURRENCY, previewDebateHarness } from "../support/preview-debate-harness.js";
import { PATHS_SETTINGS, pathsShapeOf, storedPathsOf } from "../support/paths-run-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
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
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); vi.restoreAllMocks(); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

const own = (): StoryEncryptedOwner => owner!;
const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
type Called = Readonly<{ key: string; actor: string; outcome: string }>;
const calledOf = async (runId: string): Promise<readonly Called[]> => (await q(database.pool, `SELECT call_site_key, actor_ref, outcome
  FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence`, runId))
  .map((row) => Object.freeze({ key: String(row.call_site_key), actor: String(row.actor_ref), outcome: String(row.outcome) }));

/** GLM's ref on this panel (its writer ref) and Haiku's: the two companies a backup checker may never be. */
const GLM_REF = /fixture-a|glm/iu;
const HAIKU_REF = /haiku/iu;
const isThirdCompany = (actor: string): boolean => !GLM_REF.test(actor) && !HAIKU_REF.test(actor);

/** GLM's vendor answers each check named in `kinds` with an error: its call cannot be completed. */
const glmChecksFail = (kinds: readonly string[]) => (request: GateRequest): GateOverride | null =>
  request.model === GLM && kinds.includes(request.kind) ? { vendorStatus: 500 } : null;

/** The dig's picks, made up: the first two combined into its path b1, the third its path b2. */
const PICKS = Object.freeze(["Do winter crossings fall by half?", "Do the night ferries run empty?", "Would a second pier cut the queues?"]);
function digSet(runId: string): StoredStartPathSet {
  const pick = (pickNo: number): StoredPathViewpoint => Object.freeze({ viewpointId: null, pickNo, title: null, question: PICKS[pickNo - 1]!, own: false });
  return Object.freeze({ runId, source: "DIG_PICKS", width: 2, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: Object.freeze([
    Object.freeze({ pathId: "b1", pathNo: 1, author: "AI_COMBINED", title: "T1", question: "Q1?", viewpoints: Object.freeze([pick(1), pick(2)]),
      ownWords: Object.freeze([]) }),
    Object.freeze({ pathId: "b2", pathNo: 2, author: "AI_SUGGESTION", title: "T2", question: PICKS[2]!, viewpoints: Object.freeze([pick(3)]),
      ownWords: Object.freeze([]) })
  ]) });
}

/** One path debate on the five companies, the path rewrite switched on; a dig first joins its parent's investigation and keeps its picks. */
async function runOnFive(label: string, options: Readonly<{ count: number; set: (runId: string) => StoredStartPathSet;
  dig?: Readonly<{ parentRunId: string; positionRef: string }>; before?: (request: GateRequest) => GateOverride | null }>) {
  const source = options.dig === undefined ? "MENU" : "DIG_PICKS";
  const shape = pathsShapeOf("plus", options.count, source, FIVE_MAKER_REFS.length);
  const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "plus", answerLength: PATHS_SETTINGS.answerLength });
  const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: FIVE_MAKER_REFS.length, mapOpening: false });
  const debate = await harness.admittedRun(label, { panelRefs: FIVE_MAKER_REFS, depth: 1, shapeV2: shape, settings: PATHS_SETTINGS, length, engine,
    owner: own() });
  expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(options.set(debate.runId))).toBe("RECORDED");
  if (options.dig !== undefined) {
    const place = `path:${options.dig.positionRef}`;
    expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: own().ownerRef, parentRunId: options.dig.parentRunId,
      childRunId: debate.runId, places: [place], mode: "quick" })).toMatchObject({ outcome: "JOINED", digLevel: 1 });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: own().ownerRef, runId: debate.runId,
      parentRunId: options.dig.parentRunId, positionRef: options.dig.positionRef,
      picks: PICKS.map((text, at) => ({ kind: "NEEDS_MORE_WEB" as const, suggestionId: `sg-${String(at + 1)}`, place, author: "AI_SUGGESTION" as const, text }))
    })).toBe("RECORDED");
  }
  const scripted = scriptedShapeAnswers(debate.question);
  const gates = await harness.startGates({}, { unbilled: [] }, (request, chat) => options.before?.(request) ?? scripted(request, chat));
  const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
    debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() }, pathRewrite: true });
  const result = await harness.completedRun(composed, debate, gates);
  return { debate, gates, result, called: await calledOf(debate.runId) };
}

describe("a path debate whose checker cannot be reached", () => {
  it("every answer so far, the main answer and the story are checked by a third company at their own :BACKUP sites, and none is FAILED", async () => {
    const run = await runOnFive("paths-backup-checker", { count: 3, set: (runId) => storedPathsOf(runId, 3),
      before: glmChecksFail(["PATH_OUTCOME_CHECKER", "REPORT_ANSWER_CHECK", "STORY_PATHS_CHECK"]) });
    const runId = run.debate.runId;
    // GLM was asked every check first, and could not answer one.
    const glmChecks = run.gates.requests.filter((request) => request.model === GLM
      && ["PATH_OUTCOME_CHECKER", "REPORT_ANSWER_CHECK", "STORY_PATHS_CHECK"].includes(request.kind));
    expect(glmChecks.length).toBeGreaterThan(0);
    expect(glmChecks.filter((request) => request.answer === "OK")).toEqual([]);

    // Each path's answer so far: GLM's site failed, the backup's answered, by a company that neither wrote nor failed the check.
    const outcomes = await new PostgresPathResultsRepository(database.pool).readPathOutcomes(runId);
    expect([...outcomes.keys()]).toEqual(["b1", "b2", "b3"]);
    for (const [pathId, outcome] of outcomes) {
      expect([pathId, outcome.state]).toEqual([pathId, expect.stringMatching(/^READY/u)]);
      const pathNo = pathId.slice(1);
      const first = run.called.filter((call) => call.key === `PATH_OUTCOME:CHECKER:${pathNo}:1`);
      expect(first.length).toBeGreaterThan(0);
      for (const call of first) expect([call.actor, call.outcome]).toEqual([expect.stringMatching(GLM_REF), expect.not.stringMatching(/^OK$/u)]);
      const backups = run.called.filter((call) => call.key.startsWith(`PATH_OUTCOME:CHECKER:${pathNo}:`) && call.key.endsWith(":BACKUP") && call.outcome === "OK");
      expect(backups.length).toBeGreaterThan(0);
      for (const call of backups) expect(isThirdCompany(call.actor)).toBe(true);
      // The rounds after the first go straight to the backup: GLM is never asked twice in one path's rounds.
      expect(run.called.filter((call) => call.key === `PATH_OUTCOME:CHECKER:${pathNo}:2`)).toEqual([]);
    }

    // The main answer: written by Haiku, checked by the backup at POST_COMPOSE_R9:EVALUATOR:1:BACKUP, and served as the main answer.
    const mainChecks = run.called.filter((call) => call.key.startsWith("POST_COMPOSE_R9:EVALUATOR:") && call.outcome === "OK");
    expect(mainChecks.map((call) => call.key)).toContain("POST_COMPOSE_R9:EVALUATOR:1:BACKUP");
    for (const call of mainChecks) expect(isThirdCompany(call.actor)).toBe(true);
    expect(run.called.filter((call) => call.key.startsWith("COMPOSER:") && call.outcome === "OK").map((call) => call.actor))
      .toEqual([expect.stringMatching(HAIKU_REF)]);
    expect(run.gates.requests.filter((request) => request.kind === "REPORT_ANSWER_CHECK" && request.answer === "OK")
      .every((request) => request.model !== GLM && request.model !== HAIKU)).toBe(true);

    // The story: checked by the backup at STORY:CHECKER:1:BACKUP, and its row names that model as its checker.
    const storyChecks = run.called.filter((call) => call.key === "STORY:CHECKER:1:BACKUP" && call.outcome === "OK");
    expect(storyChecks).toHaveLength(1);
    expect(isThirdCompany(storyChecks[0]!.actor)).toBe(true);
    const story = await new StoryRepository(database.pool).readForAnswer({ answerId: run.result.answerId, answerVersion: null,
      ownership: { ownerRef: own().ownerRef } });
    expect(story).toMatchObject({ outcome: "READY", checkerLineage: { provider_ref: storyChecks[0]!.actor } });

    // Every backup call has its own attempts at its own key: none was refused for a spent allowance.
    expect(run.called.filter((call) => call.key.endsWith(":BACKUP") && call.outcome !== "OK")).toEqual([]);
  }, 1_800_000);
});

/*
 * A path's answer so far whose writer stays refused, across copies of the run: Haiku's every write of it is refused, so a backup writer
 * of a third company writes it. Each AI's attempts at the writer's call site are counted across copies by the runner's own counter (the
 * ledger's rows), so a copy lost partway leaves the next copy what is left of Haiku's allowance, and a copy that finds it spent goes to
 * the backup as the lost copy's refusals did. A backup's answer an earlier copy got comes back from the record, and Haiku's refused
 * write is not bought again.
 */
describe("a path's answer so far whose writer stays refused, across copies of the run", () => {
  const WRITER_SITE = "PATH_OUTCOME:WRITER:1:1";
  const haikuWritesRefused = (request: GateRequest): GateOverride | null =>
    request.kind === "PATH_OUTCOME_WRITER" && request.model === HAIKU ? { content: "not an answer so far" } : null;
  /** A write the gates saw from a model of neither final seat (neither Haiku nor GLM). */
  const neitherSeat = (write: string): boolean => ![HAIKU, GLM].some((model) => write.endsWith(` ${model}`));

  /**
   * One path debate on the five companies, one path, run in `copies` copies: copy n runs until `loseAt(request)` says so (that
   * request is still answered, as `answer` says when it names it; the keep-alive refuses the copy's next call, as a lost claim does),
   * its claim lapses and the next copy claims the run; the last copy runs to its end. Every write and check of the path's answer so
   * far the gates saw, by copy and model.
   */
  async function runInCopies(label: string, copies: number, loseAt: (request: GateRequest) => boolean,
    answer: (request: GateRequest, copy: number) => GateOverride | null = () => null) {
    const shape = pathsShapeOf("plus", 1, "MENU", FIVE_MAKER_REFS.length);
    const length = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "plus", answerLength: PATHS_SETTINGS.answerLength });
    const engine = engineSettingsOf(engineVersionPolicyStartValues(), { makers: FIVE_MAKER_REFS.length, mapOpening: false });
    const debate = await harness.admittedRun(label, { panelRefs: FIVE_MAKER_REFS, depth: 1, shapeV2: shape, settings: PATHS_SETTINGS, length, engine,
      owner: own() });
    expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(storedPathsOf(debate.runId, 1))).toBe("RECORDED");
    const scripted = scriptedShapeAnswers(debate.question);
    let copy = 1;
    let abort = new AbortController();
    const writes: string[] = [];
    const checks: string[] = [];
    const gates = await harness.startGates({}, { unbilled: [] }, (request, chat) => {
      if (request.kind === "PATH_OUTCOME_WRITER") writes.push(`copy ${String(copy)} ${request.model}`);
      if (request.kind === "PATH_OUTCOME_CHECKER") checks.push(`copy ${String(copy)} ${request.model}`);
      const answered = answer(request, copy);
      if (copy < copies && !abort.signal.aborted && loseAt(request)) abort.abort();
      return answered ?? haikuWritesRefused(request) ?? scripted(request, chat);
    });
    const runner = () => harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() } });
    for (; copy < copies; copy += 1) {
      const lost = await runner();
      await expect(lost.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
        .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
      await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
        [debate.workItemId]);
      abort = new AbortController();
    }
    const result = await harness.completedRun(await runner(), debate, gates);
    const outcome = (await new PostgresPathResultsRepository(database.pool).readPathOutcomes(debate.runId)).get("b1");
    const writerCalls = (await calledOf(debate.runId)).filter((call) => call.key === WRITER_SITE);
    return { result, writes, checks, outcome, writerCalls };
  }

  it("Haiku's allowance spent over two lost copies: the third copy is refused it by the counter, and the backup writes the path's answer", async () => {
    let haikuWrites = 0;
    // Copy 1 is lost at Haiku's second write (its own call's second send), copy 2 at its third, the last its allowance holds.
    const run = await runInCopies("paths-outcome-backup-writer-spent", 3,
      (request) => request.kind === "PATH_OUTCOME_WRITER" && request.model === HAIKU && (haikuWrites += 1) >= 2);
    expect(run.result.kind).toBe("COMPLETED");
    const lastCopy = run.writes.filter((write) => write.startsWith("copy 3 "));
    // Copy 3 sends Haiku nothing: the counter refuses it its spent allowance, and that refusal hands the write to the backup.
    expect(run.writes.filter((write) => write.endsWith(` ${HAIKU}`))).toEqual([`copy 1 ${HAIKU}`, `copy 1 ${HAIKU}`, `copy 2 ${HAIKU}`]);
    expect(lastCopy).toHaveLength(1);
    expect(neitherSeat(lastCopy[0]!)).toBe(true);
    expect(run.writerCalls.filter((call) => HAIKU_REF.test(call.actor)).map((call) => call.outcome)).not.toContain("OK");
    const answered = run.writerCalls.filter((call) => call.outcome === "OK");
    expect(answered).toHaveLength(1);
    expect(isThirdCompany(answered[0]!.actor)).toBe(true);
    expect(run.outcome?.state).toMatch(/^READY/u);
  }, 2_700_000);

  it("lost after the backup answered: the next copy sends Haiku nothing, the backup's answer comes back from the record, and GLM checks it", async () => {
    // Copy 1's check is not one GLM's form allows, its own second send neither, and the copy is lost at it before any other AI checks:
    // the path's answer is not stored, so copy 2 writes it again.
    const run = await runInCopies("paths-outcome-backup-writer-answered", 2, (request) => request.kind === "PATH_OUTCOME_CHECKER",
      (request, copy) => (copy === 1 && request.kind === "PATH_OUTCOME_CHECKER" ? { content: "not a verdict" } : null));
    expect(run.result.kind).toBe("COMPLETED");
    // Copy 1: Haiku's two refused tries, then the backup, whose answer was recorded before the copy was lost at GLM's check.
    expect(run.writes).toHaveLength(3);
    expect(run.writes.slice(0, 2)).toEqual([`copy 1 ${HAIKU}`, `copy 1 ${HAIKU}`]);
    expect(run.writes[2]).toMatch(/^copy 1 /u);
    expect(neitherSeat(run.writes[2]!)).toBe(true);
    // Copy 2 checked the path's answer again (it was not stored), and wrote nothing anew: one answer at the writer's site, the backup's.
    expect(run.checks).toEqual([`copy 1 ${GLM}`, `copy 1 ${GLM}`, `copy 2 ${GLM}`]);
    const answered = run.writerCalls.filter((call) => call.outcome === "OK");
    expect(answered).toHaveLength(1);
    expect(isThirdCompany(answered[0]!.actor)).toBe(true);
    expect(run.writerCalls).toHaveLength(3);
    expect(run.outcome?.state).toMatch(/^READY/u);
  }, 1_800_000);
});

describe("a dig whose rewrite checker cannot be reached", () => {
  it("the parent's path is rewritten, checked by a third company at PATH_REWRITE:CHECKER:1:BACKUP on the dig's run", async () => {
    const parent = await runOnFive("paths-backup-checker-parent", { count: 3, set: (runId) => storedPathsOf(runId, 3) });
    const parentId = parent.debate.runId;
    const dig = await runOnFive("paths-backup-checker-dig", { count: 2, set: digSet, dig: { parentRunId: parentId, positionRef: "b2" },
      before: glmChecksFail(["PATH_REWRITE_CHECKER"]) });
    const digId = dig.debate.runId;
    const first = dig.called.filter((call) => call.key === "PATH_REWRITE:CHECKER:1");
    expect(first.length).toBeGreaterThan(0);
    for (const call of first) expect([call.actor, call.outcome]).toEqual([expect.stringMatching(GLM_REF), expect.not.stringMatching(/^OK$/u)]);
    const backups = dig.called.filter((call) => call.key === "PATH_REWRITE:CHECKER:1:BACKUP");
    expect(backups.map((call) => call.outcome)).toEqual(["OK"]);
    expect(isThirdCompany(backups[0]!.actor)).toBe(true);
    const rewrites = await new PostgresDigModelRunnerRepository(database.pool).readPathRewrites(parentId);
    const entry = rewrites?.paths.find((candidate) => candidate.run_id.toLowerCase() === digId.toLowerCase());
    expect(entry).toMatchObject({ position_ref: "b2", state: "READY" });
    const row = await q(database.pool, `SELECT checker_lineage FROM identity.path_rewrite WHERE run_id=$1`, digId);
    expect(row).toEqual([{ checker_lineage: expect.objectContaining({ provider_ref: backups[0]!.actor }) }]);
  }, 1_800_000);
});
