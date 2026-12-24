// tests/integration/failed-run-end-0261.test.ts
// Migration 0261 on real PostgreSQL: the team's "End: cannot be continued" of a debate or dig whose person's two Continues failed
// (audited, one reason from a fixed list, a waiting press dropped), End being final for the person's Continue, the team's Reopen and the
// waiting sweep alike, what the person's month reads before and after an End (a debate of this month and one of an earlier month, its
// charges before Start included, nothing taken over twice), the person's read (ended; a closing account), the one email to a person who
// ticked, the ends by themselves (the fifth failed Reopen, twelve months), and an end going with its debate. Work items and failures are
// written by the code that writes them in the product (packages/battery's park and FAILED write on the runner's login), the team's door on
// the API's login, the sweeps on its system login, the person's reads inside the person's own request. Data is made up.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encrypt, generateDek, hashToken } from "@debateai/crypto";
import {
  PostgresDigModelRepository, PostgresFailedTasksStaffRepository, PostgresFinishedMailSweepRepository, PostgresFinishedMailWishRepository,
  PostgresRunFailureMailRepository, PostgresWaitingReopenRepository, configureContentEncryption, contentCipherFor, createPool, migrate, type Pool
} from "@debateai/db";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresModelSpendStore, linkBeforeStartCalls, preStartSpendRef, readRunQuotaUsed, recordPreStartCharge } from "@debateai/budget";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { FAILED_RUN_ENDED_BY_ITSELF, FinishedMailReconciler, RUN_STOP_CODES_NOT_OURS, endFailedTask, endWaitingRuns, failedTasksPageOf,
  reopenFailedTask } from "../../apps/api/src/failed-tasks.js";
import { MemoryTemplatedMailSender } from "../../apps/api/src/mail-channel.js";
import { readFailedRunMark, type FailedRunContinuePort } from "../../apps/api/src/run-continue.js";
import { waiveRedoneCalls } from "../../apps/runner/src/run-replay.js";

const FUNCTIONS = ["core.guard_run_end()", "core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)",
  "staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)", "core.end_waiting_runs(integer,text[])",
  "identity.claim_ended_mails(integer)", "core.read_failed_run_end(uuid,uuid)", "identity.read_data_export_run_ends(uuid,uuid)"] as const;
const GRANTED: Readonly<Record<string, string>> = {
  "staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)": "debateai_billing_runtime",
  "core.read_failed_run_end(uuid,uuid)": "debateai_billing_runtime",
  "core.end_waiting_runs(integer,text[])": "debateai_rls_all_accounts",
  "identity.claim_ended_mails(integer)": "debateai_rls_all_accounts",
  "identity.read_data_export_run_ends(uuid,uuid)": "debateai_data_export_worker"
};
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
const NOT_OURS = RUN_STOP_CODES_NOT_OURS;
const WORKER = "runner:failed-run-end";
const REASON = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let runner: Pool;
let api: Pool;
let system: Pool;
let personal: Pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; context: Record<string, unknown> }>;
let ownerStaff: Actor;
let member: Actor;
let gifted: Actor;

/** A staff member as the staff ceremony leaves one, with its privilege session (0235's own fixture); the Owner holds TEAM_GRANT and the designation. */
async function staffActor(designated: boolean): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = database.pool;
  await q.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), userId]);
  await q.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await q.query("INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())", [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId,
    designated ? ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"] : ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE"]]);
  if (designated) {
    await q.query("UPDATE staff.owner_designation SET active=false WHERE active");
    await q.query("INSERT INTO staff.owner_designation(staff_id) VALUES($1)", [staffId]);
  }
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context as Record<string, unknown>;
  return { userId, sessionId, staffId, context };
}

/** A record only the definers write, put in place by the harness's superuser with triggers off for this one statement. */
async function asSuperuser(sql: string, values: unknown[]): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(sql, values);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
/** A work item of the run, CLAIMED by this file's worker, written past every trigger as the database's own fixtures write one; its id. */
async function claimedItem(runId: string): Promise<string> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    const id = (await seed.query<{ work_item_id: string }>(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,claimed_by,
        claim_deadline,created_at_seq)
      VALUES ($1,'Q1','[]'::jsonb,$2,'CLAIMED',$3,$4,ledger.allocate_sequence()) RETURNING work_item_id::text`,
    [runId, `failed-run-end:${randomUUID()}`, WORKER, new Date(Date.now() + 60_000)])).rows[0]!.work_item_id;
    await seed.query("COMMIT");
    return id;
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
const work = () => new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
const failure = (code = "PROVIDER_PAGE_TEXT_UNPLACED") => ({ code, step: "ARGUING", pathRef: "b1", callSiteKey: "JUDGE",
  place: ["packages/providers/src/sent-form.ts:10 unplaced"], refusedPromptId: null });
/** The runner taking a re-opened item again, as its lapsed re-send does. */
const taken = (workItemId: string) => database.pool.query("UPDATE core.work_item SET claimed_by=$2, claim_deadline=clock_timestamp()+interval '1 minute' WHERE work_item_id=$1",
  [workItemId, WORKER]);
/** A debate failed on our side (`reason`): its first failure parked for its retry, the retry FAILED; then `continues` Continues by its person, each failing again. */
async function failedDebate(label: string, continues = 2, reason = REASON): Promise<Readonly<{ runId: string; workItemId: string }>> {
  const runId = await createEncryptedStoryRun(database.pool, owner, `failed run end ${label} ${randomUUID()}`);
  const workItemId = await claimedItem(runId);
  const code = reason.replace(/^RUNNER_EXECUTION_FAILED:/u, "");
  expect(await work().parkForRetry({ runId, workItemId, failure: failure(code) })).toBe("PARKED");
  expect(await work().recordTerminalFailure({ runId, workItemId, reason, failure: failure(code) })).toBe(true);
  for (let pressed = 0; pressed < continues; pressed += 1) {
    expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, runId]))
      .rows[0]!.outcome).toBe("RECORDED");
    await taken(workItemId);
    expect(await work().recordTerminalFailure({ runId, workItemId, reason, failure: failure(code) })).toBe(true);
  }
  return { runId, workItemId };
}
const alertFor = async (operationId: string) => {
  await authorizeStaffAlertFixture(database.pool, operationId);
  return { schema: "staff-alert-v1", event: "GRANT", operationId,
    envelope: { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" } };
};
/** One press of End through the team's door, as the API sends it. */
async function end(actor: Actor, runId: string, extra: Partial<Readonly<{ seen: string; reason: string; offered: boolean; operationId: string }>> = {}) {
  const operationId = extra.operationId ?? randomUUID();
  const ended = await new PostgresFailedTasksStaffRepository(api).end({ context: actor.context as never, tokenHash: hash(actor.sessionId), runId,
    seenReason: extra.seen ?? REASON, notOurs: NOT_OURS, reason: extra.reason ?? "NO_FIX", operationId, alert: await alertFor(operationId),
    offered: extra.offered ?? true });
  return { operationId, ended };
}
/** One press of Reopen through the team's door, as the API sends it. */
async function reopen(actor: Actor, runId: string, wait = false) {
  const operationId = randomUUID();
  return (await new PostgresFailedTasksStaffRepository(api).reopen({ context: actor.context as never, tokenHash: hash(actor.sessionId), runId,
    seenReason: REASON, operationId, alert: await alertFor(operationId), offered: true, wait, roomExpectedAt: null, destination: null })).outcome;
}
const audited = async (operationId: string) => (await database.pool.query<{ actor: string; ticket: string; event: string; reason: string }>(
  "SELECT actor_staff_id::text AS actor, ticket_ref AS ticket, event_type AS event, reason_code AS reason FROM staff.audit_event WHERE operation_id=$1",
  [operationId])).rows;
const endRow = async (runId: string) => (await database.pool.query<{ ended_by: string; staff_id: string | null; reason: string;
  work_item_id: string }>("SELECT ended_by, staff_id::text, reason, work_item_id::text FROM core.run_end WHERE run_id=$1", [runId])).rows;
const item = async (workItemId: string) => (await database.pool.query<{ state: string; reopens: number }>(
  `SELECT item.state, (SELECT count(*)::int FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = item.work_item_id) AS reopens
   FROM core.work_item AS item WHERE item.work_item_id=$1`, [workItemId])).rows[0]!;
/** The person's Delete of one debate, as the API's route asks it: a fresh confirmation, then 0248's checked prepare. */
async function deleteDebate(runId: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
      target_account_id,issued_at,expires_at,consumed_at) VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`,
  [randomUUID(), hashToken("step-up-grant", raw), owner.sessionId, owner.userId, runId]);
  return (await database.pool.query<{ outcome: string }>("SELECT outcome FROM erasure_dig_rule.prepare_private_run_erasure_checked($1,$2,$3,$4,$5)",
    [runId, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", raw)])).rows[0]!.outcome;
}
/** The API's port over the person's own reads, inside the person's own request. */
const personStore = (): FailedRunContinuePort => {
  const repository = new PostgresDigModelRepository(personal);
  return {
    readContinue: (ownerRef, runId) => repository.readRunContinue(ownerRef, runId),
    // The fixture debates' hand-written receipts carry no engine member; tests/integration/door-engine-row.test.ts reads it for real.
    readGradedOlderWay: async () => false,
    readEnd: (ownerRef, runId) => repository.readRunEnd(ownerRef, runId),
    reopen: (ownerRef, runId, destination) => repository.continueFailedRun(ownerRef, runId, destination?.releaseKey ?? null, destination?.registerVersion ?? null)
  };
};
const mark = (runId: string) => readFailedRunMark({ ownerRef: owner.ownerRef, runId }, { store: personStore() });

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Replay-safe: the step applied a second time changes nothing.
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  const ownerToken = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), ownerToken);
  ownerStaff = await staffActor(true);
  member = await staffActor(false);
  gifted = await staffActor(false);
  // The Owner's gift of "may read AI work" (0235), as its own door writes it.
  await database.pool.query(`INSERT INTO staff.ai_work_reader (staff_id, granted_by_staff_id, granted_designation_id, granted_operation_id)
    VALUES ($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [gifted.staffId, ownerStaff.staffId, randomUUID()]);
}, 600_000);
afterAll(async () => {
  for (const pool of [runner, api, system, personal]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0261: who may call what", () => {
  it("no login reads the ends; each new function is callable by its one role; the door is the staff owner's; the restated ones keep their grants", async () => {
    for (const role of [...ROLES, "debateai_staff_security_owner"]) {
      for (const table of ["core.run_end", "ledger.run_end_waiver"]) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS ok",
          [role, table])).rows[0]!.ok, `${role} ${table}`).toBe(false);
      }
    }
    // The give-back is insert-only, as 0123's waiver.
    await expect(database.pool.query("DELETE FROM ledger.run_end_waiver")).rejects.toBeDefined();
    for (const signature of FUNCTIONS) {
      for (const role of ROLES) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok,
          `${role} ${signature}`).toBe(GRANTED[signature] === role);
      }
    }
    expect((await database.pool.query<{ owner: string }>(
      "SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = 'staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)'::regprocedure")).rows)
      .toEqual([{ owner: "debateai_staff_security_owner" }]);
    // The person's Continue and the team's press keep the one role each had.
    for (const role of ROLES) {
      expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,'core.continue_failed_run(uuid,uuid,text,bigint)','EXECUTE') AS ok", [role]))
        .rows[0]!.ok, role).toBe(role === "debateai_billing_runtime");
      expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,'core.run_pre_start_kept(uuid)','EXECUTE') AS ok", [role]))
        .rows[0]!.ok, role).toBe(false);
    }
    await expect(api.query("SELECT core.end_waiting_runs(1,'{}'::text[])")).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT * FROM identity.claim_ended_mails(1)")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("0261: the team's End", () => {
  it("a gifted member ends a debate whose two Continues failed, audited as themselves; the list shows who, when and why, with no Reopen; a second press does nothing", async () => {
    const debate = await failedDebate("ended");
    // A member without the gift, and the gifted one while the reading is not offered: refused by the database, nothing done.
    await expect(end(member, debate.runId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(end(gifted, debate.runId, { offered: false })).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    // A reason that is not the team's, or free text: refused before anything is read.
    await expect(end(gifted, debate.runId, { reason: "FIFTH_REOPEN_FAILED" })).rejects.toThrow("FAILED_RUN_END_INVALID");
    await expect(end(gifted, debate.runId, { reason: "because" })).rejects.toThrow("FAILED_RUN_END_INVALID");
    // Judged on a reason that is not the debate's: nothing done, nothing audited.
    const stale = await end(gifted, debate.runId, { seen: "RUNNER_EXECUTION_FAILED:SOMETHING_ELSE" });
    expect(stale.ended).toEqual({ outcome: "CHANGED", why: null });
    expect(await audited(stale.operationId)).toEqual([]);
    expect(await endRow(debate.runId)).toEqual([]);

    const done = await end(gifted, debate.runId, { reason: "RECORD_BROKEN" });
    expect(done.ended).toEqual({ outcome: "ENDED", why: null });
    expect(await audited(done.operationId)).toEqual([{ actor: gifted.staffId, ticket: `failed-run-end:${debate.runId}`, event: "GRANT", reason: "SECURITY_RESPONSE" }]);
    expect(await endRow(debate.runId)).toEqual([{ ended_by: "TEAM", staff_id: gifted.staffId, reason: "RECORD_BROKEN",
      work_item_id: debate.workItemId }]);
    expect((await end(gifted, debate.runId, { operationId: done.operationId })).ended.outcome).toBe("ALREADY");
    const again = await end(ownerStaff, debate.runId);
    expect(again.ended.outcome).toBe("ALREADY_ENDED");
    expect(await audited(again.operationId)).toEqual([]);

    // The list: ENDED, with its end, no Reopen and no End; it no longer counts as waiting whatever the days.
    const page = failedTasksPageOf(await new PostgresFailedTasksStaffRepository(api).readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 1, false));
    const listed = page.items.find((entry) => entry.run_id === debate.runId)!;
    expect(listed).toMatchObject({ state: "ENDED", may_reopen: false, may_end: false,
      end: { ended_by: "TEAM", staff_id: gifted.staffId, reason: "RECORD_BROKEN" } });
    await asSuperuser("UPDATE core.run_failure SET failed_at = clock_timestamp() - interval '3 days' WHERE run_id=$1", [debate.runId]);
    const today = await new PostgresFailedTasksStaffRepository(api).readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 1, false);
    expect(today.items.map((entry) => entry.run_id)).not.toContain(debate.runId);
  }, 120_000);

  it("End is final: the person's Continue, the team's Reopen (one, waiting for room, or through the API) and the waiting sweep all refuse it, in the database", async () => {
    const debate = await failedDebate("final");
    expect((await end(ownerStaff, debate.runId)).ended.outcome).toBe("ENDED");
    expect(await item(debate.workItemId)).toEqual({ state: "FAILED", reopens: 2 });
    // The person's Continue, asked of the database as the route asks it.
    expect(await new PostgresDigModelRepository(api).continueFailedRun(owner.ownerRef, debate.runId, null, null)).toBe("NOT_CONTINUABLE");
    // The team's Reopen, now and as a press that would wait for room: ENDED first, nothing written.
    expect(await reopen(ownerStaff, debate.runId)).toBe("ENDED");
    expect(await reopen(ownerStaff, debate.runId, true)).toBe("ENDED");
    expect((await database.pool.query("SELECT 1 FROM core.team_reopen WHERE run_id=$1", [debate.runId])).rows).toEqual([]);
    // The API's own press says so before it asks the database.
    const operationId = randomUUID();
    expect(await reopenFailedTask({ context: ownerStaff.context as never, tokenHash: hash(ownerStaff.sessionId), runId: debate.runId, operationId,
      offered: false, now: new Date(), alert: () => alertFor(operationId) }, { repository: new PostgresFailedTasksStaffRepository(api) }))
      .toMatchObject({ outcome: "ENDED" });
    // A press that waited for room before the End is dropped by it, and the sweep has nothing to re-open.
    const waiting = await failedDebate("final-waiting");
    expect(await reopen(gifted, waiting.runId, true)).toBe("WAITING");
    expect((await end(gifted, waiting.runId)).ended.outcome).toBe("ENDED");
    expect((await database.pool.query("SELECT state, dropped_reason FROM core.team_reopen WHERE run_id=$1", [waiting.runId])).rows)
      .toEqual([{ state: "DROPPED", dropped_reason: "NOT_CONTINUABLE" }]);
    expect((await new PostgresWaitingReopenRepository(system).readWaiting(50)).map((entry) => entry.run_id)).not.toContain(waiting.runId);
    // Nothing anyone pressed changed the work item.
    expect(await item(debate.workItemId)).toEqual({ state: "FAILED", reopens: 2 });
    expect(await item(waiting.workItemId)).toEqual({ state: "FAILED", reopens: 2 });
    // The end itself is never changed; only the debate's deletion takes it.
    await expect(database.pool.query("UPDATE core.run_end SET reason='NO_FIX' WHERE run_id=$1", [debate.runId])).rejects.toThrow("RUN_END_FINAL");
    await expect(database.pool.query("DELETE FROM core.run_end WHERE run_id=$1", [debate.runId])).rejects.toThrow("RUN_END_FINAL");
    expect(await deleteDebate(debate.runId)).toBe("PREPARED");
    expect(await endRow(debate.runId)).toEqual([]);
  }, 120_000);

  it("refuses what its page never promised to go on, and what still runs or may still be continued by its person; nothing written", async () => {
    const canContinue = await failedDebate("can-continue", 1);
    const refused = await end(ownerStaff, canContinue.runId);
    expect(refused.ended).toEqual({ outcome: "CAN_CONTINUE", why: null });
    expect(await audited(refused.operationId)).toEqual([]);
    const notOurs = await failedDebate("not-ours", 2, "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED");
    expect((await end(ownerStaff, notOurs.runId, { seen: "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED" })).ended)
      .toEqual({ outcome: "NOT_CONTINUABLE", why: "NOT_OURS" });
    const running = await failedDebate("running");
    expect(await reopen(ownerStaff, running.runId)).toBe("REOPENED");
    expect((await end(ownerStaff, running.runId)).ended.outcome).toBe("RUNNING");
    const gone = await failedDebate("gone");
    expect(await deleteDebate(gone.runId)).toBe("PREPARED");
    expect((await end(ownerStaff, gone.runId)).ended).toMatchObject({ outcome: "NOT_CONTINUABLE", why: "GONE" });
    for (const runId of [canContinue.runId, notOurs.runId, running.runId, gone.runId]) expect(await endRow(runId)).toEqual([]);
    // The API's press says the same before it asks for the alert.
    let asked = 0;
    expect(await endFailedTask({ context: ownerStaff.context as never, tokenHash: hash(ownerStaff.sessionId), runId: canContinue.runId,
      operationId: randomUUID(), offered: false, reason: "NO_FIX", alert: async () => { asked += 1; return null; } },
    { repository: new PostgresFailedTasksStaffRepository(api) })).toEqual({ outcome: "CAN_CONTINUE", why: null });
    expect(asked).toBe(0);
  }, 120_000);
});

describe("0261: the person's month before and after End", () => {
  const monthStart = (shift: number) => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + shift, 1)); };
  /** A charge of the run as the runner writes it: a call with its attempt id, or (attempt null) a web search, written with none. */
  const spend = async (runId: string, micros: number, options: Readonly<{ source?: string; attempt?: string | null; at?: Date }> = {}): Promise<string | null> => {
    const attemptId = options.attempt === undefined ? randomUUID() : options.attempt;
    const source = options.source ?? "RUN";
    const columns = "spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id";
    if (options.at === undefined) {
      await database.pool.query(`INSERT INTO ledger.model_spend (${columns})
        VALUES (gen_random_uuid(),$4,$5,$1,'fake-provider',(clock_timestamp() AT TIME ZONE 'UTC')::date,$2,1,1,$3)`,
      [runId, micros, attemptId, source, source === "RUN" ? "BODY" : null]);
    } else {
      await asSuperuser(`INSERT INTO ledger.model_spend (${columns},recorded_at)
        VALUES (gen_random_uuid(),$4,$5,$1,'fake-provider',($6::timestamptz AT TIME ZONE 'UTC')::date,$2,1,1,$3,$6)`,
      [runId, micros, attemptId, source, source === "RUN" ? "BODY" : null, options.at]);
    }
    return attemptId;
  };
  const scope = (runId: string, admittedAt: Date) => database.pool.query(`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,plan_id,entitlement_event_id)
    VALUES ($1,$2,$3,'SUBSCRIPTION','PLUS',gen_random_uuid())`, [runId, owner.ownerRef, admittedAt]);
  const store = () => new PostgresModelSpendStore(runner);
  const window = (shift: number) => [monthStart(shift), monthStart(shift + 1)] as const;
  /** Every reader of the person's month, quota line and month wall, for one window, and the run's own quota line. */
  async function readers(runId: string, shift = 0) {
    const [from, to] = window(shift);
    const charges = await store().readOwnerChargesMicros(owner.ownerRef, from, to);
    return {
      month: await store().readOwnerSpentMicros(owner.ownerRef, from, to),
      ranges: (await store().readOwnerSpentInRangesMicros(owner.ownerRef, [{ from, to }]))[0],
      runCharges: charges.filter((charge) => charge.runId === runId).reduce((sum, charge) => sum + charge.chargeMicros, 0),
      withdrawal: (await store().readWithdrawalSpend(owner.ownerRef, from, to)).spentMicros,
      preStart: Number((await database.pool.query<{ total: string }>("SELECT identity.read_pre_start_spent($1,$2,$3)::text AS total", [owner.ownerRef, from, to]))
        .rows[0]!.total),
      quota: await readRunQuotaUsed(runner, { ownerRef: owner.ownerRef, runId })
    };
  }
  const day = () => new PostgresModelSpendStore(database.pool).readDaySpentMicros(new Date().toISOString().slice(0, 10));
  async function keptPathList(runId: string, micros: number): Promise<void> {
    const tryRef = createHash("sha256").update(`try:${randomUUID()}`).digest("hex");
    await recordPreStartCharge(runner, { spendId: randomUUID(), ownerRef: owner.ownerRef, grant: null, kind: "LIST",
      providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargedOn: new Date().toISOString().slice(0, 10), chargeMicros: micros,
      inputTokens: 700, outputTokens: 90, tryRef });
    expect(await linkBeforeStartCalls(runner, { ownerRef: owner.ownerRef, tryRef, runId })).toBe(1);
    await asSuperuser(`INSERT INTO core.start_path_set (run_id,source,width,path_count,chosen_by,carry_on_to_report,content_ciphertext,content_attestation)
      VALUES ($1,'MENU',3,3,'PERSON',false,'{}'::jsonb,'\\x00'::bytea)`, [runId]);
  }

  it("this month: a call with an id, a web search with none, a redone call and the kept path list all come out of every reader at End, once; Delete gives nothing back", async () => {
    const debate = await failedDebate("month-now");
    await scope(debate.runId, new Date(Date.now() - 60_000));
    await spend(debate.runId, 7);
    // A web search, as the runner writes it: a RUN charge with no attempt id (apps/runner/src/web-step.ts).
    await spend(debate.runId, 3, { attempt: null });
    // A call the runner bought again because of our failure was the site's already (0165's call waiver).
    const redone = await spend(debate.runId, 5);
    expect(await waiveRedoneCalls(runner, debate.runId, [redone!])).toBe(1);
    // A call that never counted in the person's month (an unanswered try), and one with no charge.
    await spend(debate.runId, 2, { source: "RUN_UNANSWERED" });
    await spend(debate.runId, 0);
    await keptPathList(debate.runId, 4);
    const before = await readers(debate.runId);
    const dayBefore = await day();
    expect(before.quota).toBe("SOME");
    expect(before.runCharges).toBe(10);

    expect((await end(ownerStaff, debate.runId, { reason: "MODEL_GONE" })).ended).toEqual({ outcome: "ENDED", why: null });
    const after = await readers(debate.runId);
    // 7 + 3 + 4 out of the month; the redone call (already the site's) and the unanswered try (never counted) change nothing.
    expect(after).toEqual({ month: before.month - 14, ranges: before.ranges! - 14, runCharges: 0, withdrawal: before.withdrawal - 14,
      preStart: before.preStart - 4, quota: "NONE" });
    expect(await day()).toBe(dayBefore);
    // Given back through 0123's waiver of the run (RUN_ENDED) and the give-back row, never through new call waivers.
    expect((await database.pool.query("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", [debate.runId])).rows).toEqual([{ reason: "RUN_ENDED" }]);
    expect((await database.pool.query("SELECT count(*)::int AS n FROM ledger.run_end_waiver WHERE run_id=$1", [debate.runId])).rows).toEqual([{ n: 1 }]);
    expect((await database.pool.query("SELECT count(*)::int AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1", [debate.runId])).rows).toEqual([{ n: 1 }]);

    // The person deletes it from its page: the month stays where End left it; the end goes with the debate, the give-back does not.
    expect(await deleteDebate(debate.runId)).toBe("PREPARED");
    const deleted = await readers(debate.runId);
    expect({ month: deleted.month, ranges: deleted.ranges, withdrawal: deleted.withdrawal, preStart: deleted.preStart })
      .toEqual({ month: after.month, ranges: after.ranges, withdrawal: after.withdrawal, preStart: after.preStart });
    expect(await endRow(debate.runId)).toEqual([]);
    expect((await database.pool.query("SELECT count(*)::int AS n FROM ledger.run_end_waiver WHERE run_id=$1", [debate.runId])).rows).toEqual([{ n: 1 }]);
    // The team's list reads it as gone (its texts or the debate are gone), with no end and nothing to press; the export (it reads
    // core.run_end) has no end for it.
    const listed = failedTasksPageOf(await new PostgresFailedTasksStaffRepository(api).readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 1, false))
      .items.find((entry) => entry.run_id === debate.runId)!;
    expect(listed).toMatchObject({ why: "GONE", end: null, may_reopen: false, may_end: false });
    expect(["DELETED", "NOT_CONTINUABLE"]).toContain(listed.state);
  }, 120_000);

  it("an earlier month: its charges, the search with no id among them, come out of that month only; this month reads as before", async () => {
    const debate = await failedDebate("month-earlier");
    const earlier = new Date(monthStart(0).getTime() - 5 * 86_400_000);
    await scope(debate.runId, new Date(earlier.getTime() - 3_600_000));
    await spend(debate.runId, 11, { at: earlier });
    await spend(debate.runId, 6, { attempt: null, at: earlier });
    const [now, past] = [await readers(debate.runId), await readers(debate.runId, -1)];
    expect(past.quota).toBe("SOME");
    expect((await end(gifted, debate.runId, { reason: "SETTINGS_GONE" })).ended).toEqual({ outcome: "ENDED", why: null });
    expect((await readers(debate.runId, -1)).month).toBe(past.month - 17);
    expect((await readers(debate.runId)).month).toBe(now.month);
    expect((await readers(debate.runId)).quota).toBe("NONE");
  }, 120_000);

  it("a call that never counted in the person's month (an unanswered try) stays out of it: End changes nothing there", async () => {
    const debate = await failedDebate("month-unanswered");
    await scope(debate.runId, new Date(Date.now() - 60_000));
    await spend(debate.runId, 5, { source: "RUN_UNANSWERED" });
    const before = await readers(debate.runId);
    expect((await end(ownerStaff, debate.runId)).ended).toEqual({ outcome: "ENDED", why: null });
    expect((await readers(debate.runId)).month).toBe(before.month);
  }, 120_000);

  it("a team-funded debate: its call with an id and its search with none come out of the member's grant and the team's pot", async () => {
    const debate = await failedDebate("month-funded");
    const [grant, event] = [randomUUID(), randomUUID()];
    // Written past the register's foreign key, as the database's own fixtures write a grant (tests/integration/run-continue.test.ts).
    await asSuperuser(`INSERT INTO billing.internal_grant (grant_id,owner_ref,configured_event_id,revision,amount_micros,day_micros,week_micros,starts_at,expires_at,funding_approval_ref,policy_register_version)
      VALUES ($1,$2,$3,1,1000000,1000000,1000000,now()-interval '1 day',now()+interval '1 day','fixture',1)`, [grant, owner.ownerRef, event]);
    await asSuperuser(`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,internal_grant_id,internal_grant_event_id)
      VALUES ($1,$2,now(),'INTERNAL',$3,$4)`, [debate.runId, owner.ownerRef, grant, event]);
    await spend(debate.runId, 40);
    await spend(debate.runId, 2, { attempt: null });
    const [from, to] = window(0);
    const granted = async () => Number((await database.pool.query<{ total: string }>("SELECT billing.read_internal_grant_spent($1,$2,$3,$4,$5,false)::text AS total",
      [owner.ownerRef, grant, event, from, to])).rows[0]!.total);
    const grantTotal = async () => Number((await database.pool.query<{ total: string }>("SELECT billing.read_internal_grant_spent($1,$2,$3,$4,$5,true)::text AS total",
      [owner.ownerRef, grant, event, from, to])).rows[0]!.total);
    const team = async () => Number((await database.pool.query<{ total: string }>("SELECT staff.read_team_internal_spent($1,$2)::text AS total", [from, to])).rows[0]!.total);
    const funded = () => store().readOwnerSpentMicros(owner.ownerRef, from, to, { kind: "INTERNAL", grantId: grant, grantEventId: event } as never);
    const [grantBefore, totalBefore, teamBefore, fundedBefore] = [await granted(), await grantTotal(), await team(), await funded()];
    expect([grantBefore, totalBefore]).toEqual([42, 42]);
    expect(await readRunQuotaUsed(runner, { ownerRef: owner.ownerRef, runId: debate.runId })).toBe("SOME");
    expect((await end(ownerStaff, debate.runId)).ended).toEqual({ outcome: "ENDED", why: null });
    expect([await granted(), await grantTotal(), await team(), await funded()]).toEqual([0, 0, teamBefore - 42, fundedBefore - 42]);
    expect(await readRunQuotaUsed(runner, { ownerRef: owner.ownerRef, runId: debate.runId })).toBe("NONE");
  }, 120_000);

  it("a debate an upload set aside and continued, then ended: everything it spent comes out, after the Continue too", async () => {
    const debate = await failedDebate("month-set-aside");
    await scope(debate.runId, new Date(Date.now() - 60_000));
    await spend(debate.runId, 9);
    // As 0168 leaves a set-aside debate that was continued: its waiver (the first reason stays) and its Continue, then charges after it.
    await asSuperuser("INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES ($1,'BACKSTOP')", [debate.runId]);
    await asSuperuser("INSERT INTO ledger.set_aside_continue (work_item_id, reopen_no, run_id, continued_at) VALUES ($1, 1, $2, clock_timestamp())",
      [debate.workItemId, debate.runId]);
    await spend(debate.runId, 8);
    await spend(debate.runId, 1, { attempt: null });
    const before = await readers(debate.runId);
    expect(before.runCharges).toBe(9);
    expect((await end(ownerStaff, debate.runId)).ended).toEqual({ outcome: "ENDED", why: null });
    expect((await readers(debate.runId)).month).toBe(before.month - 9);
    expect((await database.pool.query("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", [debate.runId])).rows).toEqual([{ reason: "BACKSTOP" }]);
  }, 120_000);
});

describe("0261: the person's read and email", () => {
  it("the person reads ENDED (no Continue, no tick) inside their own request; another account's connection reads nothing", async () => {
    const debate = await failedDebate("read");
    expect(await mark(debate.runId)).toBe("KEEPS_FAILING");
    expect(await new PostgresDigModelRepository(personal).readRunEnd(owner.ownerRef, debate.runId)).toEqual({ ended: false, account_closing: false });
    expect((await end(ownerStaff, debate.runId)).ended.outcome).toBe("ENDED");
    expect(await mark(debate.runId)).toBe("ENDED");
    expect(await new PostgresDigModelRepository(personal).readRunEnd(owner.ownerRef, debate.runId)).toEqual({ ended: true, account_closing: false });
    // Outside the person's own request, or for another owner: nothing.
    expect(await new PostgresDigModelRepository(api).readRunEnd(owner.ownerRef, debate.runId)).toBeNull();
    expect(await new PostgresDigModelRepository(personal).readRunEnd(randomUUID(), debate.runId)).toBeNull();
  }, 120_000);

  it("a person who ticked gets one email that it cannot be continued, never two; a deleted debate's tick goes with it", async () => {
    const APP = "https://dezbatere.ro";
    const ADDRESS = "person@dezbatere.ro";
    const dek = generateDek();
    await database.pool.query(`UPDATE identity."user" SET email_ciphertext=$2::jsonb WHERE owner_ref=$1`, [owner.ownerRef,
      JSON.stringify(encrypt(dek, Buffer.from(ADDRESS), ["identity", "user.email_ciphertext", owner.userId, "run:none", owner.userId, `user-dek:${owner.userId}`, "1"]))]);
    const [ticked, deleted] = [await failedDebate("tick"), await failedDebate("tick-deleted")];
    const wishes = new PostgresFinishedMailWishRepository(personal);
    for (const debate of [ticked, deleted]) expect(await wishes.wish({ ownerRef: owner.ownerRef, runId: debate.runId, mailLocale: "ro", on: true })).toBe("ON");
    const sweep = new PostgresFinishedMailSweepRepository(system);
    expect(await sweep.claimEnded(100)).toEqual([]);
    for (const debate of [ticked, deleted]) expect((await end(ownerStaff, debate.runId)).ended.outcome).toBe("ENDED");
    expect(await deleteDebate(deleted.runId)).toBe("PREPARED");
    // The finished email's claim never takes it: it never finishes.
    expect((await sweep.claim(100)).length).toBe(0);
    const person = new MemoryTemplatedMailSender();
    const reconciler = new FinishedMailReconciler({ repository: sweep, users: { load: async () => Buffer.from(dek) }, channel: person, appUrl: APP,
      log: () => undefined }, "ENDED");
    expect(await reconciler.reconcile(100)).toBe(1);
    expect(person.messages.map((message) => message.mail)).toEqual([expect.objectContaining({ to: ADDRESS, templateId: "RUN_ENDED", locale: "ro",
      params: { debateUrl: `${APP}/debates/${ticked.runId}`, dig: "false" } })]);
    expect((await database.pool.query("SELECT outcome FROM identity.finished_mail_wish WHERE run_id=$1", [ticked.runId])).rows).toEqual([{ outcome: "SENT" }]);
    expect((await database.pool.query("SELECT 1 FROM identity.finished_mail_wish WHERE run_id=$1", [deleted.runId])).rows).toEqual([]);
    expect(await reconciler.reconcile(100)).toBe(0);
    expect(person.messages).toHaveLength(1);
  }, 120_000);

  it("a person whose account is closing never reads that it continues by itself (the plain failed page), and the team cannot end it", async () => {
    const debate = await failedDebate("closing");
    expect(await mark(debate.runId)).toBe("KEEPS_FAILING");
    const erasure = (await database.pool.query<{ erasure_id: string }>(`INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at,
        schedule_session_id) VALUES($1,now()-interval '2 days',now()-interval '1 day',$2) RETURNING erasure_id`, [owner.userId, owner.sessionId])).rows[0]!.erasure_id;
    try {
      expect(await new PostgresDigModelRepository(personal).readRunEnd(owner.ownerRef, debate.runId)).toEqual({ ended: false, account_closing: true });
      expect(await mark(debate.runId)).toBeNull();
      expect((await end(ownerStaff, debate.runId)).ended).toMatchObject({ outcome: "NOT_CONTINUABLE", why: "ACCOUNT" });
    } finally {
      await asSuperuser("DELETE FROM identity.account_erasure_request WHERE erasure_id=$1", [erasure]);
    }
    expect(await mark(debate.runId)).toBe("KEEPS_FAILING");
  }, 120_000);
});

describe("0261: a debate that failed before failure rows were written", () => {
  /** A waiting debate as one that failed before 0254 and 0253 stands: no failure row, no time of failure on its work item. */
  async function oldFailedDebate(label: string): Promise<Readonly<{ runId: string; workItemId: string }>> {
    const debate = await failedDebate(label);
    await asSuperuser("DELETE FROM core.run_failure_mail WHERE run_id=$1", [debate.runId]);
    await asSuperuser("DELETE FROM core.run_failure WHERE run_id=$1", [debate.runId]);
    await asSuperuser("UPDATE core.work_item SET failed_at=NULL WHERE work_item_id=$1", [debate.workItemId]);
    return debate;
  }
  const listedOf = async (runId: string) => failedTasksPageOf(await new PostgresFailedTasksStaffRepository(api).readList(ownerStaff.context as never,
    hash(ownerStaff.sessionId), 1, false)).items.find((entry) => entry.run_id === runId);

  it("is listed whatever the days, with no failures and its stored code, and may be reopened like any other", async () => {
    const debate = await oldFailedDebate("old-reopen");
    expect(await listedOf(debate.runId)).toMatchObject({ state: "WAITING_FOR_REOPEN", failures: [], failed_before_records: true,
      stored_code: "PROVIDER_PAGE_TEXT_UNPLACED", may_reopen: true, may_end: true, failed_continues: 2, end: null });
    expect(await mark(debate.runId)).toBe("KEEPS_FAILING");
    expect(await reopen(ownerStaff, debate.runId)).toBe("REOPENED");
    expect(await item(debate.workItemId)).toEqual({ state: "CLAIMED", reopens: 3 });
    // It fails again: from now on it has failure rows, and is listed as any other.
    await taken(debate.workItemId);
    expect(await work().recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: REASON, failure: failure() })).toBe(true);
    const again = (await listedOf(debate.runId))!;
    expect(again).toMatchObject({ state: "FAILED_AGAIN_AFTER_REOPEN", may_reopen: true });
    expect(again.failed_before_records).toBeUndefined();
    expect(again.failures).toHaveLength(1);
  }, 120_000);

  it("may be ended like any other; the year never ends it by itself, since it has no failure row to retire", async () => {
    const [ended, waiting] = [await oldFailedDebate("old-end"), await oldFailedDebate("old-waiting")];
    expect((await end(gifted, ended.runId)).ended).toEqual({ outcome: "ENDED", why: null });
    expect(await mark(ended.runId)).toBe("ENDED");
    expect(await listedOf(ended.runId)).toBeUndefined();
    expect((await new PostgresWaitingReopenRepository(system).endWaiting(100, NOT_OURS)).map((one) => one.run_id)).not.toContain(waiting.runId);
    expect(await endRow(waiting.runId)).toEqual([]);
  }, 120_000);
});

describe("0261: the wait ends by itself", () => {
  it("when the fifth team Reopen failed: ended exactly as a press would, with no member, and a team alarm; four are not enough", async () => {
    const [fifth, fourth] = [await failedDebate("fifth"), await failedDebate("fourth")];
    for (const [debate, presses] of [[fifth, 5], [fourth, 4]] as const) {
      for (let pressed = 1; pressed <= presses; pressed += 1) {
        expect(await reopen(ownerStaff, debate.runId)).toBe("REOPENED");
        await taken(debate.workItemId);
        expect(await work().recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: REASON, failure: failure() })).toBe(true);
      }
    }
    expect(await endWaitingRuns({ repository: new PostgresWaitingReopenRepository(system), log: () => undefined })).toBeGreaterThanOrEqual(1);
    expect(await endRow(fifth.runId)).toEqual([{ ended_by: "FIFTH_REOPEN", staff_id: null, reason: "FIFTH_REOPEN_FAILED",
      work_item_id: fifth.workItemId }]);
    expect(await endRow(fourth.runId)).toEqual([]);
    // Its team alarm row was written by the database in the same transaction as the end, so it cannot be lost.
    expect((await database.pool.query("SELECT alarm, source, facts FROM core.team_alarm WHERE run_id=$1", [fifth.runId])).rows).toEqual([
      { alarm: FAILED_RUN_ENDED_BY_ITSELF, source: "API", facts: { runId: fifth.runId, endedBy: "FIFTH_REOPEN", reason: "FIFTH_REOPEN_FAILED" } }]);
    expect(await mark(fifth.runId)).toBe("ENDED");
    // Nothing is ended twice, and the request login may not run the sweep.
    expect((await new PostgresWaitingReopenRepository(system).endWaiting(100, NOT_OURS)).map((one) => one.run_id)).not.toContain(fifth.runId);
    await expect(api.query("SELECT core.end_waiting_runs(1,$1::text[])", [[...NOT_OURS]])).rejects.toMatchObject({ code: "42501" });
  }, 180_000);

  it("when its failure records are 12 months old while it still waits: ended before the retire takes them, and its page still says so after", async () => {
    const [waited, notOurs, young] = [await failedDebate("year"), await failedDebate("year-not-ours", 2, "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED"),
      await failedDebate("year-young")];
    for (const debate of [waited, notOurs]) {
      await asSuperuser("UPDATE core.work_item SET failed_at = clock_timestamp() - interval '13 months' WHERE work_item_id=$1", [debate.workItemId]);
      await asSuperuser("UPDATE core.run_failure SET failed_at = clock_timestamp() - interval '13 months' WHERE run_id=$1", [debate.runId]);
    }
    const ended = await new PostgresWaitingReopenRepository(system).endWaiting(100, NOT_OURS);
    expect(ended).toContainEqual({ run_id: waited.runId, ended_by: "YEAR", reason: "WAITED_A_YEAR" });
    expect(ended.map((one) => one.run_id)).not.toContain(notOurs.runId);
    expect(ended.map((one) => one.run_id)).not.toContain(young.runId);
    expect(await endRow(waited.runId)).toMatchObject([{ ended_by: "YEAR", staff_id: null, reason: "WAITED_A_YEAR" }]);
    expect(await new PostgresRunFailureMailRepository(system).retire(1000)).toBeGreaterThanOrEqual(1);
    expect((await database.pool.query("SELECT 1 FROM core.run_failure WHERE run_id=$1", [waited.runId])).rows).toEqual([]);
    expect(await endRow(waited.runId)).toHaveLength(1);
    expect(await mark(waited.runId)).toBe("ENDED");
  }, 180_000);
});
