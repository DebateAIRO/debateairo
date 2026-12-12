// tests/integration/failed-run-end-0261.test.ts
// Migration 0261 on real PostgreSQL: the team's "End: cannot be continued" of a debate or dig whose person's two Continues failed
// (audited, one reason from a fixed list, a waiting press dropped), End being final for the person's Continue, the team's Reopen and the
// waiting sweep alike, what the person's month reads before and after an End (a debate of this month and one of an earlier month, its
// charges before Start included, nothing taken over twice), the person's read (ended; a closing account), the one email to a person who
// ticked, the ends by themselves (the fifth failed Reopen, twelve months), and an end going with its debate. Work items and failures are
// written by the code that writes them in the product (packages/battery's park and FAILED write on the runner's login), the team's door on
// the API's login, the sweeps on its system login, the person's reads inside the person's own request. Data is made up.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { encrypt, generateDek, hashToken } from "@debateai/crypto";
import { setTeamAlarmSink, type TeamAlarmFact } from "@debateai/kernel";
import {
  PostgresDigModelRepository, PostgresFailedTasksStaffRepository, PostgresFinishedMailSweepRepository, PostgresFinishedMailWishRepository,
  PostgresRunFailureMailRepository, PostgresWaitingReopenRepository, configureContentEncryption, contentCipherFor, createPool, migrate, type Pool
} from "@debateai/db";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresModelSpendStore, linkPreStartTry, preStartSpendRef, readRunQuotaUsed, recordPreStartCharge } from "@debateai/budget";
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
const alarms: Readonly<Record<string, TeamAlarmFact>>[] = [];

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
const endRow = async (runId: string) => (await database.pool.query<{ ended_by: string; staff_id: string | null; reason: string; waived_calls: number;
  work_item_id: string }>("SELECT ended_by, staff_id::text, reason, waived_calls, work_item_id::text FROM core.run_end WHERE run_id=$1", [runId])).rows;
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
  setTeamAlarmSink((line) => { alarms.push(line); });
}, 600_000);
afterEach(() => { alarms.splice(0); });
afterAll(async () => {
  setTeamAlarmSink(null);
  for (const pool of [runner, api, system, personal]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0261: who may call what", () => {
  it("no login reads the ends; each new function is callable by its one role; the door is the staff owner's; the restated ones keep their grants", async () => {
    for (const role of [...ROLES, "debateai_staff_security_owner"]) {
      expect((await database.pool.query<{ ok: boolean }>("SELECT has_table_privilege($1,'core.run_end','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS ok",
        [role])).rows[0]!.ok, role).toBe(false);
    }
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
    expect(stale.ended).toEqual({ outcome: "CHANGED", why: null, waived_calls: null });
    expect(await audited(stale.operationId)).toEqual([]);
    expect(await endRow(debate.runId)).toEqual([]);

    const done = await end(gifted, debate.runId, { reason: "RECORD_BROKEN" });
    expect(done.ended).toEqual({ outcome: "ENDED", why: null, waived_calls: 0 });
    expect(await audited(done.operationId)).toEqual([{ actor: gifted.staffId, ticket: `failed-run-end:${debate.runId}`, event: "GRANT", reason: "SECURITY_RESPONSE" }]);
    expect(await endRow(debate.runId)).toEqual([{ ended_by: "TEAM", staff_id: gifted.staffId, reason: "RECORD_BROKEN", waived_calls: 0,
      work_item_id: debate.workItemId }]);
    expect((await end(gifted, debate.runId, { operationId: done.operationId })).ended.outcome).toBe("ALREADY");
    const again = await end(ownerStaff, debate.runId);
    expect(again.ended.outcome).toBe("ALREADY_ENDED");
    expect(await audited(again.operationId)).toEqual([]);

    // The list: ENDED, with its end, no Reopen and no End; it no longer counts as waiting whatever the days.
    const page = failedTasksPageOf(await new PostgresFailedTasksStaffRepository(api).readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 1, false));
    const listed = page.items.find((entry) => entry.run_id === debate.runId)!;
    expect(listed).toMatchObject({ state: "ENDED", may_reopen: false, may_end: false,
      end: { ended_by: "TEAM", staff_id: gifted.staffId, reason: "RECORD_BROKEN", waived_calls: 0 } });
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
    expect(refused.ended).toEqual({ outcome: "CAN_CONTINUE", why: null, waived_calls: null });
    expect(await audited(refused.operationId)).toEqual([]);
    const notOurs = await failedDebate("not-ours", 2, "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED");
    expect((await end(ownerStaff, notOurs.runId, { seen: "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED" })).ended)
      .toEqual({ outcome: "NOT_CONTINUABLE", why: "NOT_OURS", waived_calls: null });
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
    { repository: new PostgresFailedTasksStaffRepository(api) })).toEqual({ outcome: "CAN_CONTINUE", why: null, waived_calls: null });
    expect(asked).toBe(0);
  }, 120_000);
});

describe("0261: the person's month before and after End", () => {
  const monthStart = (shift: number) => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + shift, 1)); };
  const spend = async (runId: string, micros: number, recordedAt: Date | null = null): Promise<string> => {
    const attemptId = randomUUID();
    if (recordedAt === null) {
      await database.pool.query(`INSERT INTO ledger.model_spend (spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
        VALUES (gen_random_uuid(),'RUN','BODY',$1,'fake-provider',(clock_timestamp() AT TIME ZONE 'UTC')::date,$2,1,1,$3)`, [runId, micros, attemptId]);
    } else {
      await asSuperuser(`INSERT INTO ledger.model_spend (spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id,recorded_at)
        VALUES (gen_random_uuid(),'RUN','BODY',$1,'fake-provider',($4::timestamptz AT TIME ZONE 'UTC')::date,$2,1,1,$3,$4)`, [runId, micros, attemptId, recordedAt]);
    }
    return attemptId;
  };
  const scope = (runId: string, admittedAt: Date) => database.pool.query(`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,plan_id,entitlement_event_id)
    VALUES ($1,$2,$3,'SUBSCRIPTION','PLUS',gen_random_uuid())`, [runId, owner.ownerRef, admittedAt]);
  const month = (shift: number) => new PostgresModelSpendStore(runner).readOwnerSpentMicros(owner.ownerRef, monthStart(shift), monthStart(shift + 1));
  const day = () => new PostgresModelSpendStore(database.pool).readDaySpentMicros(new Date().toISOString().slice(0, 10));
  const quota = (runId: string) => readRunQuotaUsed(runner, { ownerRef: owner.ownerRef, runId });
  const waivedOf = async (attempts: readonly string[]) => (await database.pool.query<{ attempt_id: string }>(
    "SELECT attempt_id::text FROM ledger.model_spend_call_waiver WHERE attempt_id = ANY($1::uuid[]) ORDER BY attempt_id", [attempts])).rows.map((row) => row.attempt_id);

  it("a debate of this month: every charged call and its kept path list come out of the month at End, once; the site's day keeps them", async () => {
    const debate = await failedDebate("month-now");
    await scope(debate.runId, new Date(Date.now() - 60_000));
    const [first, redone, free] = [await spend(debate.runId, 7), await spend(debate.runId, 5), await spend(debate.runId, 0)];
    // A call the runner bought again because of our failure was the site's already (0165's call waiver, the runner's writer).
    expect(await waiveRedoneCalls(runner, debate.runId, [redone])).toBe(1);
    // The path list the person picked from, kept by the debate (0159's MENU set), and its charge before Start.
    const tryRef = createHash("sha256").update(`try:${randomUUID()}`).digest("hex");
    await recordPreStartCharge(runner, { spendId: randomUUID(), ownerRef: owner.ownerRef, grant: null, kind: "LIST",
      providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargedOn: new Date().toISOString().slice(0, 10), chargeMicros: 4,
      inputTokens: 700, outputTokens: 90, tryRef });
    expect(await linkPreStartTry(runner, { ownerRef: owner.ownerRef, tryRef, runId: debate.runId })).toBe(1);
    await asSuperuser(`INSERT INTO core.start_path_set (run_id,source,width,path_count,chosen_by,carry_on_to_report,content_ciphertext,content_attestation)
      VALUES ($1,'MENU',3,3,'PERSON',false,'{}'::jsonb,'\\x00'::bytea)`, [debate.runId]);
    const [before, earlierBefore, dayBefore] = [await month(0), await month(-1), await day()];
    expect(await quota(debate.runId)).toBe("SOME");

    const done = await end(ownerStaff, debate.runId, { reason: "MODEL_GONE" });
    // Only the one charged call not taken over before: the free one has no charge, the redone one is not taken twice.
    expect(done.ended).toEqual({ outcome: "ENDED", why: null, waived_calls: 1 });
    expect(await waivedOf([first, redone, free])).toEqual([first, redone].sort());
    expect(await month(0)).toBe(before - 7 - 4);
    expect(await month(-1)).toBe(earlierBefore);
    expect(await day()).toBe(dayBefore);
    expect(await quota(debate.runId)).toBe("NONE");
  }, 120_000);

  it("a debate of an earlier month: its charges come out of that month only; this month reads as before", async () => {
    const debate = await failedDebate("month-earlier");
    const earlier = new Date(monthStart(0).getTime() - 5 * 86_400_000);
    await scope(debate.runId, new Date(earlier.getTime() - 3_600_000));
    const old = await spend(debate.runId, 11, earlier);
    const [now, earlierBefore] = [await month(0), await month(-1)];
    expect(await quota(debate.runId)).toBe("SOME");
    expect((await end(gifted, debate.runId, { reason: "SETTINGS_GONE" })).ended).toEqual({ outcome: "ENDED", why: null, waived_calls: 1 });
    expect(await waivedOf([old])).toEqual([old]);
    expect(await month(-1)).toBe(earlierBefore - 11);
    expect(await month(0)).toBe(now);
    expect(await quota(debate.runId)).toBe("NONE");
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
    expect(await endWaitingRuns({ repository: new PostgresWaitingReopenRepository(system) })).toBeGreaterThanOrEqual(1);
    expect(await endRow(fifth.runId)).toEqual([{ ended_by: "FIFTH_REOPEN", staff_id: null, reason: "FIFTH_REOPEN_FAILED", waived_calls: 0,
      work_item_id: fifth.workItemId }]);
    expect(await endRow(fourth.runId)).toEqual([]);
    expect(alarms).toContainEqual(expect.objectContaining({ alarm: FAILED_RUN_ENDED_BY_ITSELF, runId: fifth.runId, endedBy: "FIFTH_REOPEN",
      reason: "FIFTH_REOPEN_FAILED", waivedCalls: 0 }));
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
    expect(ended).toContainEqual({ run_id: waited.runId, ended_by: "YEAR", reason: "WAITED_A_YEAR", waived_calls: 0 });
    expect(ended.map((one) => one.run_id)).not.toContain(notOurs.runId);
    expect(ended.map((one) => one.run_id)).not.toContain(young.runId);
    expect(await endRow(waited.runId)).toMatchObject([{ ended_by: "YEAR", staff_id: null, reason: "WAITED_A_YEAR" }]);
    expect(await new PostgresRunFailureMailRepository(system).retire(1000)).toBeGreaterThanOrEqual(1);
    expect((await database.pool.query("SELECT 1 FROM core.run_failure WHERE run_id=$1", [waited.runId])).rows).toEqual([]);
    expect(await endRow(waited.runId)).toHaveLength(1);
    expect(await mark(waited.runId)).toBe("ENDED");
  }, 180_000);
});
