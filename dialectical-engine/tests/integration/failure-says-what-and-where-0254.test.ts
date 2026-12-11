// tests/integration/failure-says-what-and-where-0254.test.ts
// Migration 0254 on real PostgreSQL: each failure of a run's work says what and where, and a prompt our own check refused is kept
// sealed with the debate. Rows are written by the code that writes them in the product: a failure's row by packages/battery's park
// and FAILED write on the runner's login, a setup failure's by the API on its production logins (the FAILED on the request login,
// its row on the system login), a refused prompt by the runner's own keeper (sealed under the debate's key), the sweep's
// wipe on the same login, and the deletion by the person's Delete (0248's entry point, then 0247's and 0123's prepare). The last part
// replays the failure that started this: a path debate whose first arguing call's passage record is forced to refuse (the real bug is
// fixed, so the check is stubbed to throw from the real sent form), run through the Hatchet task's own catch twice. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hashToken } from "@debateai/crypto";
import {
  REFUSED_PROMPT_CARRIER, RUN_FAILURE_INSERT, configureContentEncryption, contentCipherFor, createPool, decryptLeasedContentForRun, migrate,
  prepareLeasedContentEncryptionForRun, runFailureValues, type Pool
} from "@debateai/db";
import { WorkItemRepository } from "@debateai/battery";
import { ReleaseNotServedError, ReleaseRoutedDispatcher, createReleaseNotServedAlert, recordSetupFailureRow } from "@debateai/api";
import { withMailLocale } from "../../packages/db/src/mail-locale.js";
import { packetWithPageTexts, type PromptPacket } from "@debateai/providers";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { declareHatchetWalkingSkeletonTask } from "@debateai/runner";
import { keepRefusedPrompt } from "../../apps/runner/src/refused-prompt.js";
import { sweepPassages } from "../../apps/runner/src/passage-sweep.js";
import { postgresRunnerPreviewTeamGateStore } from "../../apps/runner/src/runner-preview-team-gate.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { previewDebateHarness } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";

/** The passage record's swap, forced to refuse at a debate's first arguing call (root 0's, call site JUDGE). */
const forced = vi.hoisted(() => ({ runId: null as string | null }));
vi.mock(import("../../apps/runner/src/passage-record.js"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    passageRecordedRequest: (request: Parameters<typeof original.passageRecordedRequest>[0]) => {
      if (forced.runId !== null && request.runId === forced.runId && seatBaseCallSiteKey(request.callSiteKey) === "JUDGE") {
        // The real check, handed a reference it cannot place: it throws PROVIDER_PAGE_TEXT_UNPLACED from sent-form.ts.
        const ref = "web-extract-text:00000000-0000-4000-8000-0000000000aa";
        packetWithPageTexts({ messages: [{ role: "system", content: ref }] }, new Map([[ref, "text"]]));
      }
      return original.passageRecordedRequest(request);
    }
  };
});

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
/** The runner's login, its content cipher the harness's. */
let runner: Pool;
const stubClosers: (() => Promise<void>)[] = [];
// The runner, its gateways and its story writer on the production runner login (the content cipher the pool carries).
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

const WORKER = "runner:failure-rows";
const failures = async (runId: string) => (await database.pool.query<{ failure_no: number; outcome: string; code: string; step: string | null;
  path_ref: string | null; call_site_key: string | null; place: string; refused_prompt_id: string | null; work_item_id: string }>(
  `SELECT failure_no, outcome, code, step, path_ref, call_site_key, place, refused_prompt_id::text, work_item_id::text
   FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no`, [runId])).rows;
const refusedPrompts = async (runId: string) => (await database.pool.query<{ prompt_id: string; refusal_no: number; code: string; call_site_key: string;
  content: unknown; kept: boolean }>(
  `SELECT prompt_id::text, refusal_no, code, call_site_key, content_ciphertext AS content, content_ciphertext IS NOT NULL AS kept
   FROM identity.refused_prompt WHERE run_id=$1 ORDER BY refusal_no`, [runId])).rows;
/** A work item of the run, written past every trigger as the database's own fixtures write one; its id. */
async function workItem(runId: string, state: "CLAIMED" | "READY"): Promise<string> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    const id = (await seed.query<{ work_item_id: string }>(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,claimed_by,
        claim_deadline,created_at_seq)
      VALUES ($1,'Q1','[]'::jsonb,$2,$3,$4,$5,ledger.allocate_sequence()) RETURNING work_item_id::text`,
    [runId, `failure-rows:${randomUUID()}`, state, state === "CLAIMED" ? WORKER : null, state === "CLAIMED" ? new Date(Date.now() + 60_000) : null]))
      .rows[0]!.work_item_id;
    await seed.query("COMMIT");
    return id;
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
const facts = (code: string, extra: Partial<Readonly<{ step: string | null; pathRef: string | null; callSiteKey: string | null;
  place: readonly string[]; refusedPromptId: string | null }>> = {}) => ({ code, step: null, pathRef: null, callSiteKey: null, place: [],
  refusedPromptId: null, ...extra });
const packet = (words: string): PromptPacket => Object.freeze({ messages: Object.freeze([
  Object.freeze({ role: "system" as const, content: "instructions" }), Object.freeze({ role: "user" as const, content: words })]) });
/** The person's Delete of one debate, as the API's route asks it: a fresh confirmation, then 0248's checked prepare. */
async function deleteDebate(runId: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
      target_account_id,issued_at,expires_at,consumed_at) VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`,
  [randomUUID(), hashToken("step-up-grant", raw), owner.sessionId, owner.userId, runId]);
  return (await database.pool.query<{ outcome: string }>("SELECT outcome FROM erasure_dig_rule.prepare_private_run_erasure_checked($1,$2,$3,$4,$5)",
    [runId, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", raw)])).rows[0]!.outcome;
}
/** A record only the definers write, put in place by the harness's superuser with triggers off for this one row. */
async function asSuperuser(sql: string, values: unknown[]): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(sql, values);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
/** One refused prompt's sealed value, opened under its debate's own key. */
async function opened(runId: string, promptId: string, envelope: unknown): Promise<unknown> {
  const leased = await prepareLeasedContentEncryptionForRun(database.pool, runId);
  try {
    return decryptLeasedContentForRun<unknown>(leased, REFUSED_PROMPT_CARRIER, promptId, envelope as never, null);
  } finally {
    await leased.close();
  }
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Replay-safe: the step applied a second time changes nothing.
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); forced.runId = null; });
afterAll(async () => {
  await runner?.end();
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0254: a failure's row", () => {
  it("the park writes the first failure's row on its own transaction; the FAILED write the second, with the real code; rows never change", async () => {
    const runId = await createEncryptedStoryRun(database.pool, owner, `failure rows ${randomUUID()}`);
    const item = await workItem(runId, "CLAIMED");
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
    const first = facts("PROVIDER_PAGE_TEXT_UNPLACED", { step: "ARGUING", pathRef: "b1", callSiteKey: "JUDGE",
      place: ["packages/providers/src/sent-form.ts:46 unplaced", "apps/runner/src/index.ts:15480 Object.call"] });
    expect(await work.parkForRetry({ runId, workItemId: item, delaySeconds: 1, failure: first })).toBe("PARKED");
    expect(await failures(runId)).toEqual([{ failure_no: 1, outcome: "PARKED", code: "PROVIDER_PAGE_TEXT_UNPLACED", step: "ARGUING", path_ref: "b1",
      call_site_key: "JUDGE", place: first.place.join("\n"), refused_prompt_id: null, work_item_id: item }]);
    // Retried before: the park writes nothing, its row included; the FAILED write then writes the second row.
    expect(await work.parkForRetry({ runId, workItemId: item, delaySeconds: 1, failure: first })).toBe("RETRIED");
    expect(await failures(runId)).toHaveLength(1);
    expect(await work.recordTerminalFailure({ runId, workItemId: item, reason: "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED",
      failure: first })).toBe(true);
    expect((await failures(runId)).map((row) => [row.failure_no, row.outcome, row.code])).toEqual([[1, "PARKED", "PROVIDER_PAGE_TEXT_UNPLACED"],
      [2, "FAILED", "PROVIDER_PAGE_TEXT_UNPLACED"]]);
    // Neither took (the item is no longer this copy's to record): the row alone, NOT_RECORDED.
    await work.recordUnsettledFailure({ runId, workItemId: item, failure: facts("UNEXPECTED_ERROR") });
    expect((await failures(runId)).map((row) => row.outcome)).toEqual(["PARKED", "FAILED", "NOT_RECORDED"]);
    // Appended, never changed: no UPDATE, no DELETE, no TRUNCATE, not even by the database's owner.
    await expect(database.pool.query("UPDATE core.run_failure SET code='X' WHERE run_id=$1", [runId])).rejects.toMatchObject({ code: "55000" });
    await expect(database.pool.query("DELETE FROM core.run_failure WHERE run_id=$1", [runId])).rejects.toMatchObject({ code: "55000" });
    // No login reads or writes the table itself; a work item of another run is refused.
    await expect(runner.query("SELECT * FROM core.run_failure")).rejects.toMatchObject({ code: "42501" });
    await expect(runner.query("SELECT core.record_run_failure($1,$2,'FAILED','X',NULL,NULL,NULL,'',NULL)", [randomUUID(), item]))
      .rejects.toMatchObject({ code: "22023" });
  }, 120_000);

  it("a row the database refuses never undoes the park: it is rolled back alone, and its state is told", async () => {
    const runId = await createEncryptedStoryRun(database.pool, owner, `failure rows refused ${randomUUID()}`);
    const item = await workItem(runId, "CLAIMED");
    const told: string[] = [];
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
    expect(await work.parkForRetry({ runId, workItemId: item, delaySeconds: 1,
      failure: { ...facts("PROVIDER_CALL_FAILED", { step: "not a step" }), notWritten: (state) => { told.push(state); } } })).toBe("PARKED");
    expect(told).toEqual(["23514"]);
    expect(await failures(runId)).toEqual([]);
    expect((await database.pool.query<{ retries: string }>("SELECT count(*)::text AS retries FROM core.work_item_retry WHERE work_item_id=$1", [item]))
      .rows[0]!.retries).toBe("1");
  }, 120_000);
});

describe("0254: a refused prompt is kept sealed with the debate", () => {
  it("the first five keep the prompt, the sixth is counted with its code and key only; the debate's deletion takes them all", async () => {
    const runId = await createEncryptedStoryRun(database.pool, owner, `refused prompts ${randomUUID()}`);
    const ids: (string | null)[] = [];
    for (let at = 1; at <= 6; at += 1) {
      ids.push(await keepRefusedPrompt(runner, { runId, callSiteKey: `WEB:read1:${String(at)}:0`, code: "PROVIDER_PAGE_TEXT_UNPLACED",
        refused: packet(`Sursa spune "Romania are 19 milioane de locuitori ${String(at)}`), built: null }));
    }
    const rows = await refusedPrompts(runId);
    // Each keep answers its row's own id.
    expect(ids).toEqual(rows.map((row) => row.prompt_id));
    expect(rows.map((row) => [row.refusal_no, row.kept, row.code, row.call_site_key])).toEqual([1, 2, 3, 4, 5, 6].map((at) =>
      [at, at <= 5, "PROVIDER_PAGE_TEXT_UNPLACED", `WEB:read1:${String(at)}:0`]));
    // Sealed: the words are nowhere in plain text, and the run's key opens the prompt as it was.
    expect(JSON.stringify(rows)).not.toContain("Romania");
    expect(await opened(runId, rows[0]!.prompt_id, rows[0]!.content)).toEqual({ form: "BUILT",
      messages: packet(`Sursa spune "Romania are 19 milioane de locuitori 1`).messages });
    // No login reads the table itself.
    await expect(runner.query("SELECT * FROM identity.refused_prompt")).rejects.toMatchObject({ code: "42501" });
    // No work item yet, so something may still run: the sweep keeps them.
    await sweepPassages(runner, () => undefined);
    expect(await refusedPrompts(runId)).toHaveLength(6);
    // The person's Delete: the run's attestation secret goes when the debate is marked, and every refused prompt with it.
    expect(await deleteDebate(runId)).toBe("PREPARED");
    expect(await refusedPrompts(runId)).toEqual([]);
    // A deleted debate keeps nothing: a later prompt is not stored.
    expect(await keepRefusedPrompt(runner, { runId, callSiteKey: "JUDGE", code: "PROVIDER_SENT_FORM_INVALID", refused: packet("later"), built: null }))
      .toBeNull();
  }, 120_000);

  it("numbers are given one at a time under the run's lock, however many refusals come at once; past 200 nothing is kept", async () => {
    const runId = await createEncryptedStoryRun(database.pool, owner, `refused prompts at once ${randomUUID()}`);
    const at = await Promise.all(Array.from({ length: 8 }, (_, index) => keepRefusedPrompt(runner, { runId, callSiteKey: `JUDGE:root:${String(index)}`,
      code: "PROVIDER_SENT_FORM_INVALID", refused: packet(`at once ${String(index)}`), built: null })));
    const rows = await refusedPrompts(runId);
    expect(rows.map((row) => row.refusal_no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(at).size).toBe(8);
    // At most five keep the prompt, whichever arrived first; the rest are counted.
    expect(rows.filter((row) => row.kept).length).toBe(5);
    expect(rows.slice(5).every((row) => !row.kept)).toBe(true);
    // The store fills to 200 counted rows; the 201st writes nothing and answers nothing.
    for (let next = 9; next <= 200; next += 1) {
      await keepRefusedPrompt(runner, { runId, callSiteKey: "JUDGE", code: "PROVIDER_SENT_FORM_INVALID", refused: packet("again"), built: null });
    }
    expect(await refusedPrompts(runId)).toHaveLength(200);
    expect(await keepRefusedPrompt(runner, { runId, callSiteKey: "JUDGE", code: "PROVIDER_SENT_FORM_INVALID", refused: packet("full"), built: null }))
      .toBeNull();
    expect(await refusedPrompts(runId)).toHaveLength(200);
    expect((await runner.query<{ room: string }>("SELECT identity.read_refused_prompt_room($1) AS room", [runId])).rows[0]!.room).toBe("FULL");
  }, 180_000);

  it("the passage sweep takes a debate's refused prompts once nothing runs on it and a failure's 30 days are over, as it takes its page texts", async () => {
    const runId = await createEncryptedStoryRun(database.pool, owner, `refused prompts swept ${randomUUID()}`);
    const item = await workItem(runId, "CLAIMED");
    const swept = await keepRefusedPrompt(runner, { runId, callSiteKey: "JUDGE", code: "PROMPT_FRAME_MATERIAL_MALFORMED", refused: packet("swept"),
      built: packet("as built") });
    // A failure's row names it by its id.
    await new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER }).recordUnsettledFailure({ runId, workItemId: item,
      failure: facts("PROMPT_FRAME_MATERIAL_MALFORMED", { refusedPromptId: swept }) });
    const [row] = await refusedPrompts(runId);
    expect(await opened(runId, row!.prompt_id, row!.content)).toEqual({ form: "RECORDED", messages: packet("swept").messages,
      built: packet("as built").messages });
    // An envelope bound to another row, or not attested, is refused by 0132's content check.
    await expect(runner.query("SELECT identity.record_refused_prompt($1,$2,'X','JUDGE',$3::jsonb,$4)",
      [runId, randomUUID(), JSON.stringify(row!.content), randomBytes(32)])).rejects.toMatchObject({ code: "22023" });
    await sweepPassages(runner, () => undefined);
    expect(await refusedPrompts(runId)).toHaveLength(1);
    await new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER }).recordTerminalFailure({ runId, workItemId: item,
      reason: "RUNNER_EXECUTION_FAILED:PROMPT_FRAME_MATERIAL_MALFORMED" });
    // Failed now: 0253 keeps a failed debate's texts for 30 days from its failure, and its refused prompts with them.
    await sweepPassages(runner, () => undefined);
    expect(await refusedPrompts(runId)).toHaveLength(1);
    await expect(runner.query("SELECT identity.wipe_refused_prompts($1) AS rows", [runId])).resolves.toMatchObject({ rows: [{ rows: 0 }] });
    // The guard holds them by the same rule: not even the database's owner deletes them while the hold lasts.
    await expect(database.pool.query("DELETE FROM identity.refused_prompt WHERE run_id=$1", [runId])).rejects.toMatchObject({ code: "55000" });
    // Its failure 31 days ago: the hold is over, and the sweep takes them.
    await asSuperuser("UPDATE core.work_item SET failed_at = clock_timestamp() - interval '31 days' WHERE work_item_id = $1", [item]);
    await sweepPassages(runner, () => undefined);
    expect(await refusedPrompts(runId)).toEqual([]);
    // Numbers start again after the sweep; the failure's row still names the prompt it had, never the new one.
    const later = await keepRefusedPrompt(runner, { runId, callSiteKey: "JUDGE", code: "PROVIDER_SENT_FORM_INVALID", refused: packet("later"),
      built: null });
    expect((await refusedPrompts(runId)).map((row) => [row.refusal_no, row.prompt_id])).toEqual([[1, later]]);
    expect(later).not.toBe(swept);
    expect((await failures(runId)).map((row) => row.refused_prompt_id)).toEqual([swept]);
  }, 120_000);
});

describe("0254: today's failure, replayed", () => {
  it("a path debate whose first arguing call's passage record refuses: parked with its row, then FAILED with the real code, the step, the call and the place; the prompt kept sealed, in no call record", async () => {
    const options: PathsDebateOptions = { label: "failure-replay", owner, web: { webPlan: "PLUS", planSearch: true } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    forced.runId = debate.runId;
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
    const dispatchOnce = async (): Promise<unknown> => {
      const { composed } = await composedPathsRunner(harness, debate, options);
      let fn: ((dispatch: unknown) => Promise<unknown>) | null = null;
      declareHatchetWalkingSkeletonTask({
        client: { task: (definition: { fn: (dispatch: unknown) => Promise<unknown> }) => { fn = definition.fn; return definition as never; } } as never,
        runner: composed.runner, failures: work, workflowName: "runner:failure-replay", engineRetries: 0
      });
      return fn!({ runId: debate.runId, workItemId: debate.workItemId }).then((ok) => ({ ok }), (error: { code?: string }) => ({ error: error.code }));
    };

    // The first failure: parked for its one retry, and its row says what and where.
    expect(await dispatchOnce()).toEqual({ ok: { kind: "RETRY_PARKED" } });
    const [parked] = await failures(debate.runId);
    expect(parked).toMatchObject({ failure_no: 1, outcome: "PARKED", code: "PROVIDER_PAGE_TEXT_UNPLACED", step: "ARGUING", path_ref: "b1" });
    expect(parked!.refused_prompt_id).toBe((await refusedPrompts(debate.runId))[0]!.prompt_id);
    expect(seatBaseCallSiteKey(parked!.call_site_key!)).toBe("JUDGE");
    expect(parked!.place.split("\n")[0]).toMatch(/^packages\/providers\/src\/sent-form\.ts:\d+ unplaced$/u);

    // The retry meets the same refusal: FAILED, with the real code, and a second row.
    await database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id=$1", [debate.workItemId]);
    expect(await dispatchOnce()).toEqual({ error: "PROVIDER_PAGE_TEXT_UNPLACED" });
    const rows = await failures(debate.runId);
    expect(rows.map((row) => [row.failure_no, row.outcome, row.code, row.step, row.path_ref])).toEqual([
      [1, "PARKED", "PROVIDER_PAGE_TEXT_UNPLACED", "ARGUING", "b1"], [2, "FAILED", "PROVIDER_PAGE_TEXT_UNPLACED", "ARGUING", "b1"]]);
    expect(rows[1]!.place.split("\n")[0]).toMatch(/^packages\/providers\/src\/sent-form\.ts:\d+ unplaced$/u);
    expect((await database.pool.query<{ terminal_reason: string }>("SELECT terminal_reason FROM core.work_item WHERE work_item_id=$1",
      [debate.workItemId])).rows[0]!.terminal_reason).toBe("RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED");

    // The refused prompt, as it was built, sealed under the debate's key; never a call record.
    const kept = await refusedPrompts(debate.runId);
    expect(kept.length).toBeGreaterThanOrEqual(1);
    expect(kept[0]).toMatchObject({ refusal_no: 1, code: "PROVIDER_PAGE_TEXT_UNPLACED", kept: true });
    const prompt = await opened(debate.runId, kept[0]!.prompt_id, kept[0]!.content) as { form: string; messages: PromptPacket["messages"] };
    expect(prompt.form).toBe("BUILT");
    expect(prompt.messages.length).toBeGreaterThan(0);
    expect((await database.pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM ledger.ledger_entry WHERE run_id=$1
      AND split_part(call_site_key, ':seat:', 1) = 'JUDGE'`, [debate.runId])).rows[0]!.n).toBe("0");
    expect((await database.pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM ledger.call_prompt AS prompt WHERE prompt.run_id=$1
      AND NOT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.attempt_id = prompt.attempt_id
        AND split_part(entry.call_site_key, ':seat:', 1) <> 'JUDGE')`, [debate.runId])).rows[0]!.n).toBe("0");
  }, 600_000);
});

describe("0254: every writer of FAILED writes the failure's row", () => {
  it("a set-aside, the backstop, a step's tries used up, a setup that did not finish and the team gate: each row names the reason written", async () => {
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
    const run = () => createEncryptedStoryRun(database.pool, owner, `failure rows writers ${randomUUID()}`);
    const onlyRow = async (runId: string) => (await failures(runId)).map((row) => ({ outcome: row.outcome, code: row.code, step: row.step,
      call: row.call_site_key, place: row.place }));
    const reason = (code: string) => [{ outcome: "FAILED", code, step: null, call: null, place: "" }];

    const setAside = await run();
    expect(await work.setAsideWorkItem({ runId: setAside, workItemId: await workItem(setAside, "READY"), reason: "SETTINGS_VERSION_UNSUPPORTED",
      readyOnly: true })).toBe(true);
    expect(await onlyRow(setAside)).toEqual(reason("RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED"));

    const backstop = await run();
    await workItem(backstop, "READY");
    const setAsideAll = await work.setAsideOpenWork({ reason: "BACKSTOP", limit: 100 });
    expect(setAsideAll.map((item) => item.runId)).toContain(backstop);
    expect(await onlyRow(backstop)).toEqual(reason("RUN_SET_ASIDE:BACKSTOP"));

    const exhausted = await run();
    expect(await work.failFromExhaustedAttempt({ workItemId: await workItem(exhausted, "CLAIMED"), attemptId: randomUUID(), artifactRef: null }))
      .toBe(true);
    expect(await onlyRow(exhausted)).toEqual(reason("CALL_BUDGET_EXHAUSTED"));

    // A setup failure: the FAILED write answers the job it closed and leaves the row to its caller, after it commits (the API's,
    // on its system login: the next describe runs it on the production logins).
    const setup = await run();
    const closed = await work.recordSetupFailure({ runId: setup, batteryRowId: "Q1", commandKey: `failure-rows-setup:${randomUUID()}`,
      reason: "RUN_SETUP_FAILED:WORK_QUEUE" });
    expect(closed).toMatch(/^[0-9a-f-]{36}$/u);
    expect(await onlyRow(setup)).toEqual([]);
    await recordSetupFailureRow(runner, { runId: setup, workItemId: closed!, reason: "RUN_SETUP_FAILED:WORK_QUEUE" });
    expect(await onlyRow(setup)).toEqual(reason("RUN_SETUP_FAILED:WORK_QUEUE"));

    const gated = await run();
    expect(await postgresRunnerPreviewTeamGateStore(runner, "legacy").work.failClaimable({ runId: gated, workItemId: await workItem(gated, "READY"),
      reason: "RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY" })).toBe(true);
    expect(await onlyRow(gated)).toEqual(reason("RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY"));
  }, 120_000);
});

describe("0254: a setup failure the API records inside a request gets its row on the API's system login", () => {
  const WRITER = "core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid)";
  const REASON = "RUN_SETUP_FAILED:RELEASE_NOT_SERVED";

  it("on the production logins: FAILED and its row; the request login may not write a row; without the writer's grant FAILED still commits and one line says why", async () => {
    // The API's pools as main.ts builds them: the request login (api-runtime, no cross-account marker) with its system twin as target.
    const production = await logins.production();
    const system = createPool(production.url("api-system"), { max: 2 });
    const request = createPool(production.url("api-runtime"), { max: 2, crossAccount: system });
    const token = await seedLiveSession(database.pool, owner.userId);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // The real dispatcher, wired as main.ts wires it; only the job system and the release read are stand-ins (a retired release).
    const dispatcher = new ReleaseRoutedDispatcher({
      client: { runNoWait: async () => { throw new Error("test: a release that no longer serves the run is never sent to"); } },
      workflowName: "dialectical-run", hosted: true,
      lookup: { lookup: async () => ({ releaseKey: "legacy", anyCurrent: true,
        state: { state: "RETIRED", frontPairStopped: false, retireRequested: false, stillDraining: false } }) },
      work: new WorkItemRepository(request),
      failureRow: (failure) => recordSetupFailureRow(request, failure),
      waive: async () => undefined,
      alert: createReleaseNotServedAlert({ write: () => undefined })
    });
    // Inside the asker's own request, as a submit sends its run.
    const send = (runId: string) => inAccountRequest(token, () => dispatcher.dispatch({ runId, workItemId: randomUUID() }))
      .then(() => null, (error: unknown) => error);
    const job = async (runId: string) => (await database.pool.query<{ work_item_id: string; state: string; terminal_reason: string }>(
      "SELECT work_item_id::text, state, terminal_reason FROM core.work_item WHERE command_key=$1", [`S00:${runId}:Q1`])).rows;
    const lines = () => logged.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    try {
      const served = await createEncryptedStoryRun(database.pool, owner, `setup failure row ${randomUUID()}`);
      expect(await send(served)).toBeInstanceOf(ReleaseNotServedError);
      const [closed] = await job(served);
      expect(closed).toMatchObject({ state: "FAILED", terminal_reason: REASON });
      expect((await failures(served)).map((row) => [row.work_item_id, row.outcome, row.code, row.step, row.place]))
        .toEqual([[closed!.work_item_id, "FAILED", REASON, null, ""]]);
      expect(lines().map((line) => line["event"])).toEqual(["api.dispatch.release_not_served"]);
      // Why the system login: the request login, inside the same request, may not run the writer.
      await expect(inAccountRequest(token, () => request.query(RUN_FAILURE_INSERT,
        runFailureValues(served, closed!.work_item_id, "FAILED", facts(REASON))))).rejects.toMatchObject({ code: "42501" });
      expect(await failures(served)).toHaveLength(1);

      // The writer's grant taken away: the FAILED commits all the same, no row, and one line names the refusal by code and ids.
      logged.mockClear();
      await database.pool.query(`REVOKE EXECUTE ON FUNCTION ${WRITER} FROM debateai_rls_all_accounts`);
      const refused = await createEncryptedStoryRun(database.pool, owner, `setup failure row refused ${randomUUID()}`);
      try {
        expect(await send(refused)).toMatchObject({ code: "RELEASE_NOT_SERVED", closed: true });
      } finally {
        await database.pool.query(`GRANT EXECUTE ON FUNCTION ${WRITER} TO debateai_rls_all_accounts`);
      }
      const [failed] = await job(refused);
      expect(failed).toMatchObject({ state: "FAILED", terminal_reason: REASON });
      expect(await failures(refused)).toEqual([]);
      expect(lines()).toEqual([
        { event: "api.run.setup_failure_row_unwritten", runId: refused, workItemId: failed!.work_item_id, reason: REASON, sqlstate: "42501" },
        { event: "api.dispatch.release_not_served", runId: refused, releaseKey: "legacy", state: "RETIRED", closed: true }
      ]);
    } finally {
      logged.mockRestore();
      await request.end();
      await system.end();
    }
  }, 600_000);
});

describe("0254: a dig's deletion and the account's closure take refused prompts", () => {
  it("deleting a debate takes the refused prompts of its digs", async () => {
    const debate = await createEncryptedStoryRun(database.pool, owner, `refused prompts debate ${randomUUID()}`);
    const dig = await createEncryptedStoryRun(database.pool, owner, `refused prompts dig ${randomUUID()}`, undefined, { digRun: true });
    await asSuperuser("INSERT INTO identity.dig_link (child_run_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, '{}', 'quick')",
      [dig, owner.ownerRef, debate]);
    expect(await keepRefusedPrompt(runner, { runId: dig, callSiteKey: "JUDGE", code: "PROVIDER_PAGE_TEXT_UNPLACED", refused: packet("dig"), built: null }))
      .not.toBeNull();
    expect(await refusedPrompts(dig)).toHaveLength(1);
    expect(await deleteDebate(debate)).toBe("PREPARED");
    expect(await refusedPrompts(dig)).toEqual([]);
  }, 120_000);

  // Last in the file: a fresh account of its own, closed (the first owner has deletions still pending, which a closing waits for).
  it("closing the account takes the refused prompts of every debate of it", async () => {
    // Its own pools: a pool carries one content cipher, and this account's keys are its own.
    const own = createPool(database.connectionString);
    const ownRunner = createPool(logins.url("RUNNER_DATABASE_URL"));
    const closing = await provisionStoryEncryptedOwner(own);
    configureContentEncryption(ownRunner, contentCipherFor(own)!);
    try {
      const runId = await createEncryptedStoryRun(own, closing, `refused prompts closing ${randomUUID()}`);
      expect(await keepRefusedPrompt(ownRunner, { runId, callSiteKey: "JUDGE", code: "PROVIDER_SENT_FORM_INVALID", refused: packet("closing"),
        built: null })).not.toBeNull();
      expect(await refusedPrompts(runId)).toHaveLength(1);
      const erasureId = randomUUID();
      await database.pool.query(`INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at)
        VALUES ($1,$2,clock_timestamp()-interval '2 seconds',clock_timestamp()-interval '1 second')`, [erasureId, closing.userId]);
      const prepared = await withMailLocale(database.pool, "en", (client) => client.query<{ outcome: string }>(
        "SELECT identity.prepare_account_erasure($1,$2::uuid[],'{}','{}') AS outcome", [erasureId, [runId]]));
      expect(prepared.rows[0]!.outcome).toBe("PREPARED");
      expect(await refusedPrompts(runId)).toEqual([]);
    } finally {
      await Promise.all([own.end(), ownRunner.end()]);
      await releaseStoryEncryptedOwner(closing);
    }
  }, 120_000);
});
