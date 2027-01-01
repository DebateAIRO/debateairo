// A debate that names an AI whose company the public Provider Register does not list (here Qwen, which its provider passes on to a company it
// does not name), with the guarded call as the server has it. On real PostgreSQL, with the REAL runner over scripted gates:
//  1. the debate goes on with its other AIs to its answer, and that AI's gate never sees a call or a check;
//  2. a debate that began while that AI could be asked keeps what it had said and ends without asking it again;
//  3. too few other companies at the first pickup: a stop of ours, no AI asked, the whole quota given back, never put in line to wait for it;
//  4. too few at a later pickup, or none at all: it can never be finished, so it is set aside with its whole quota given back, everything it
//     saved kept, and no Continue;
//  5. another company that is only away: a failure of ours with Continue, which finishes the debate without the AI that may not be asked;
//  6. another company that a mistake in the server's list keeps out: the same Continue, never set aside, since correcting the list cures it.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readRunQuotaUsed } from "@debateai/budget";
import { RunWaitRepository, createPool, migrate, type Pool } from "@debateai/db";
import type { PreviewGateState } from "@debateai/providers";
import { ROLE_ROTATION_RULE, type RotatedRoles } from "@debateai/scorecard";
import { createBackInLine } from "../../apps/runner/src/back-in-line.js";
import { DEEPSEEK, MIMO, QWEN, previewDebateHarness, rotationPick } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { GONE, dispatchedUntilEnded, lostAfterSomeCalls, pressedContinue, savedWork } from "../support/stopped-debate-harness.js";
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

const DS = "preview:deepseek-v4-1-flash-1017";
const MIMO_REF = "preview:mimo-v2-6-pro";
const QWEN_REF = "preview:qwen-3-8-flash";
/** Answer roles as an earlier settings version gave them: it opens the debate, writes the answer and tells the story. */
const ITS_ROLES: RotatedRoles = Object.freeze({ rule: ROLE_ROTATION_RULE, opener: rotationPick(QWEN_REF), answerWriter: rotationPick(QWEN_REF), answerChecker: rotationPick(DS),
  storyteller: rotationPick(QWEN_REF), storyChecker: rotationPick(MIMO_REF), eligibleModelIds: Object.freeze([QWEN, DEEPSEEK, MIMO]) });
const rows = async (sql: string, id: string) => (await database.pool.query(sql, [id])).rows;
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-register-list-${label}`, registerList: true, ...extra });
const ofQwen = (gates: { requests: readonly { model: string }[] }) => gates.requests.filter((request) => request.model === QWEN);
/** Qwen's calls on the debate's record, by outcome. */
const qwenCalls = (runId: string) => rows("SELECT outcome, count(*)::int AS n FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' AND actor_ref='preview:qwen-3-8-flash' GROUP BY outcome ORDER BY outcome", runId);
const waivers = (runId: string) => rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", runId);

describe("a debate that names an AI whose company may not be asked", () => {
  it("goes on with its other AIs to its answer; that AI's gate sees neither a call nor a check", async () => {
    const run = await runPathsDebate(harness, database.pool, options("goes-on", { panelRefs: [DS, MIMO_REF, QWEN_REF], pin: ITS_ROLES }));
    expect(run.result.kind).toBe("COMPLETED");
    expect(await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", run.debate.runId)).toEqual([{ terminal: "SERVED" }]);
    expect(ofQwen(run.gates)).toEqual([]);
    expect(await qwenCalls(run.debate.runId)).toEqual([]);
    expect(await waivers(run.debate.runId)).toEqual([]);
  }, 900_000);

  it("begun while it could be asked: what it said is kept, and the next copy ends the debate without asking it", async () => {
    const { registerList: _none, ...before } = options("begun", { panelRefs: [DS, MIMO_REF, QWEN_REF], pin: ITS_ROLES });
    const { debate } = await admittedPathsRun(harness, database.pool, before);
    await lostAfterSomeCalls(world, debate, before, "PATH_OUTCOME_WRITER");
    const said = await qwenCalls(debate.runId);
    expect(said.find((call) => call.outcome === "OK")?.n).toBeGreaterThan(0);
    const { gates, composed } = await composedPathsRunner(harness, debate, { ...before, registerList: true });
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(ofQwen(gates)).toEqual([]);
    expect(await qwenCalls(debate.runId)).toEqual(said);
    expect(await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", debate.runId)).toEqual([{ terminal: "SERVED" }]);
  }, 900_000);

  it("one other company at the first pickup: a stop of ours, the whole quota back, never in line to wait for it", async () => {
    const backInLine = createBackInLine({ gates: ["deepinfra"], line: new RunWaitRepository(database.pool),
      readGate: async () => ({ trials: { clearsFrom: 1 } }) as unknown as PreviewGateState });
    const opts = options("too-few", { panelRefs: [DS, QWEN_REF], noRotation: true, backInLine });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const { gates, composed } = await composedPathsRunner(harness, debate, opts);
    await expect(composed.runner.executeWorkItem(debate.workItemId)).rejects.toMatchObject({ code: "SETTINGS_VERSION_UNSUPPORTED" });
    expect(await rows("SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", debate.workItemId))
      .toEqual([{ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP" }]);
    expect(await waivers(debate.runId)).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect(await readRunQuotaUsed(database.pool, { ownerRef: owner!.ownerRef, runId: debate.runId })).toBe("NONE");
    expect(gates.requests.filter((request) => request.kind !== "PROBE")).toEqual([]);
    expect(ofQwen(gates)).toEqual([]);
  }, 900_000);

  /** What a debate that can never be finished reads like: no retry, no AI asked, the whole quota back, nothing it saved touched. */
  const NEVER_FINISHED = { answers: ["FAILED SETTINGS_VERSION_UNSUPPORTED"], asked: 0, item: { state: "FAILED", terminal_reason: "RUN_SET_ASIDE:COMPANY_NO_LONGER_ASKED" },
    failures: [{ code: "RUN_SET_ASIDE:COMPANY_NO_LONGER_ASKED", outcome: "FAILED" }], waivers: [{ reason: "OWNER_STOPPED" }], quota: "NONE", mark: null, served: [] };

  it("one other company at a later pickup: set aside once, the whole quota back, what was saved kept, no Continue", async () => {
    const { registerList: _none, ...before } = options("too-few-later", { panelRefs: [DS, QWEN_REF] });
    const { debate } = await admittedPathsRun(harness, database.pool, before);
    await lostAfterSomeCalls(world, debate, before);
    const saved = await savedWork(world, debate.runId);
    expect(saved.calls.n).toBeGreaterThan(0);
    expect(await dispatchedUntilEnded(world, debate, { ...before, registerList: true })).toMatchObject(NEVER_FINISHED);
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    expect(await pressedContinue(world, { ownerRef: owner!.ownerRef, runId: debate.runId })).toEqual({ kind: "NOT_CONTINUABLE" });
  }, 900_000);

  it("no other AI to reach at a later pickup, and too few that could come back: the same", async () => {
    const { registerList: _none, ...before } = options("none-later", { panelRefs: [DS, QWEN_REF] });
    const { debate } = await admittedPathsRun(harness, database.pool, before);
    await lostAfterSomeCalls(world, debate, before);
    expect(await dispatchedUntilEnded(world, debate, { ...before, registerList: true, probeScripts: { [DEEPSEEK]: GONE } })).toMatchObject(NEVER_FINISHED);
  }, 900_000);

  it("a debate whose settings version gives its answer to that AI: two other companies answer, and still no Continue could bring it back", async () => {
    const { registerList: _none, ...before } = options("its-role", { panelRefs: [DS, MIMO_REF], noRotation: true, sealedWriterRef: QWEN_REF });
    const { debate } = await admittedPathsRun(harness, database.pool, before);
    await lostAfterSomeCalls(world, debate, before);
    expect(await dispatchedUntilEnded(world, debate, { ...before, registerList: true })).toMatchObject(NEVER_FINISHED);
  }, 900_000);

  it("one other company answers and another is only away: a failure of ours with Continue, which finishes the debate without the unlisted one", async () => {
    const { registerList: _none, ...before } = options("one-away", { panelRefs: [DS, MIMO_REF, QWEN_REF], pin: ITS_ROLES });
    const { debate } = await admittedPathsRun(harness, database.pool, before);
    await lostAfterSomeCalls(world, debate, before);
    const saved = await savedWork(world, debate.runId);
    const now = { ...before, registerList: true as const };
    const ended = await dispatchedUntilEnded(world, debate, { ...now, probeScripts: { [MIMO]: GONE } });
    expect(ended.answers).toEqual(["RETRY_PARKED", "FAILED ONE_COMPANY_LEFT_LATER"]);
    expect(ended).toMatchObject({ asked: 0, mark: "CONTINUABLE", served: [], waivers: [] });
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    expect(await pressedContinue(world, { ownerRef: owner!.ownerRef, runId: debate.runId })).toEqual({ kind: "CONTINUING" });
    const { gates, composed } = await composedPathsRunner(harness, debate, now);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(ofQwen(gates)).toEqual([]);
    expect(await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", debate.runId)).toEqual([{ terminal: "SERVED" }]);
  }, 900_000);

  it("a listed company kept out by a mistake in the server's list is not gone for good: Continue stays, and finishes the debate once the list is right", async () => {
    const { registerList: _none, ...before } = options("list-mistake", { panelRefs: [DS, MIMO_REF, QWEN_REF], pin: ITS_ROLES });
    const { debate } = await admittedPathsRun(harness, database.pool, before);
    await lostAfterSomeCalls(world, debate, before);
    const saved = await savedWork(world, debate.runId);
    /** The model the debate was admitted with no longer matches the one at the address: written on the debate, since the gates' addresses are fixed. */
    const mismatch = async (from: string, to: string) => {
      const client = await database.pool.connect();
      try {
        await client.query("SET session_replication_role = replica");
        const changed = await client.query("UPDATE core.run SET discovered_panel = replace(discovered_panel::text, $2, $3)::jsonb WHERE run_id=$1 AND discovered_panel::text LIKE '%' || $2 || '%'",
          [debate.runId, from, to]);
        expect(changed.rowCount).toBe(1);
      } finally {
        await client.query("SET session_replication_role = DEFAULT").finally(() => client.release());
      }
    };
    await mismatch(MIMO, "XiaomiMiMo/another-model");
    const now = { ...before, registerList: true as const };
    expect(await dispatchedUntilEnded(world, debate, now)).toMatchObject({ answers: ["RETRY_PARKED", "FAILED ONE_COMPANY_LEFT_LATER"], asked: 0,
      mark: "CONTINUABLE", waivers: [], served: [] });
    expect(await savedWork(world, debate.runId)).toEqual(saved);
    await mismatch("XiaomiMiMo/another-model", MIMO);
    expect(await pressedContinue(world, { ownerRef: owner!.ownerRef, runId: debate.runId })).toEqual({ kind: "CONTINUING" });
    const { gates, composed } = await composedPathsRunner(harness, debate, now);
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
    expect(ofQwen(gates)).toEqual([]);
  }, 900_000);
});
