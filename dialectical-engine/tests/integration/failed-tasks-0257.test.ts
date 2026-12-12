// tests/integration/failed-tasks-0257.test.ts
// Migration 0257 on real PostgreSQL: the Team page's list of debates and digs that stopped on our side, the team's Reopen (one press is
// one try, through 0168's own re-open, audited; a press that waits for room and its sweep), the person's "email me when it has finished"
// tick and its mail sweep, one support email per failure, and failure rows kept 12 months. Work items and failures are written by the
// code that writes them in the product (packages/battery's park and FAILED write on the runner's login), the person's Continue by 0168's
// own function, the team's doors on the API's login, the sweeps on its system login, the tick inside the person's own request. The last
// part replays a path debate that fails on our side, is re-opened by the team while the fault is still there (it fails at once, with no
// automatic retry), then again once it is fixed: it finishes, the tick's mail goes once, and no call answered before is bought again.
// Data is made up.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { encrypt, generateDek, hashToken } from "@debateai/crypto";
import {
  PostgresFailedTasksStaffRepository, PostgresFinishedMailSweepRepository, PostgresFinishedMailWishRepository, PostgresRunFailureMailRepository,
  PostgresWaitingReopenRepository, configureContentEncryption, contentCipherFor, createPool, migrate, type Pool
} from "@debateai/db";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS, WorkItemRepository } from "@debateai/battery";
import { packetWithPageTexts } from "@debateai/providers";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { declareHatchetWalkingSkeletonTask } from "@debateai/runner";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { previewDebateHarness } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { FinishedMailReconciler, RUN_STOP_CODES_NOT_OURS, drainRunFailureMail, drainWaitingReopens, failedTasksPageOf, reopenAllCandidates,
  reopenAllWithCode, reopenFailedTask } from "../../apps/api/src/failed-tasks.js";
import { MemoryTemplatedMailSender } from "../../apps/api/src/mail-channel.js";
import { stopIsOurs } from "../../apps/api/src/run-continue.js";

/** The passage record's swap, forced to refuse at a debate's first arguing call (root 0's, call site JUDGE): today's fault. */
const forced = vi.hoisted(() => ({ runId: null as string | null }));
vi.mock(import("../../apps/runner/src/passage-record.js"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    passageRecordedRequest: (request: Parameters<typeof original.passageRecordedRequest>[0]) => {
      if (forced.runId !== null && request.runId === forced.runId && seatBaseCallSiteKey(request.callSiteKey) === "JUDGE") {
        const ref = "web-extract-text:00000000-0000-4000-8000-0000000000aa";
        packetWithPageTexts({ messages: [{ role: "system", content: ref }] }, new Map([[ref, "text"]]));
      }
      return original.passageRecordedRequest(request);
    }
  };
});

const FUNCTIONS = ["core.guard_team_reopen()", "core.guard_run_failure_mail()", "core.failed_run_facts_internal(uuid)",
  "core.failed_tasks_list_internal(integer)", "core.failed_run_blocked_internal(jsonb)",
  "core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)",
  "staff.read_failed_tasks(jsonb,text,integer,boolean)", "staff.read_failed_run_reopen(jsonb,text,uuid,boolean)",
  "staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)",
  "core.read_waiting_reopens(integer)", "core.take_waiting_reopen(uuid,integer,text,text,bigint)", "core.drop_waiting_reopen(uuid,integer)",
  "identity.wish_finished_mail(uuid,uuid,text,boolean)", "identity.read_finished_mail_wish(uuid,uuid)", "identity.claim_finished_mails(integer)",
  "identity.read_finished_mail(uuid,uuid)", "identity.complete_finished_mail(uuid,uuid,text)", "identity.read_data_export_finished_mail_wishes(uuid,uuid)",
  "core.claim_run_failure_mails(integer,text[])", "core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)",
  "core.retire_run_failures(integer)", "core.run_stop_is_ours(text,text[])", "core.reject_run_failure_change()"] as const;
const GRANTED: Readonly<Record<string, string>> = {
  "staff.read_failed_tasks(jsonb,text,integer,boolean)": "debateai_billing_runtime",
  "staff.read_failed_run_reopen(jsonb,text,uuid,boolean)": "debateai_billing_runtime",
  "staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)": "debateai_billing_runtime",
  "identity.wish_finished_mail(uuid,uuid,text,boolean)": "debateai_billing_runtime",
  "identity.read_finished_mail_wish(uuid,uuid)": "debateai_billing_runtime",
  "core.read_waiting_reopens(integer)": "debateai_rls_all_accounts",
  "core.take_waiting_reopen(uuid,integer,text,text,bigint)": "debateai_rls_all_accounts",
  "core.drop_waiting_reopen(uuid,integer)": "debateai_rls_all_accounts",
  "identity.claim_finished_mails(integer)": "debateai_rls_all_accounts",
  "identity.read_finished_mail(uuid,uuid)": "debateai_rls_all_accounts",
  "identity.complete_finished_mail(uuid,uuid,text)": "debateai_rls_all_accounts",
  "core.claim_run_failure_mails(integer,text[])": "debateai_rls_all_accounts",
  "core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)": "debateai_rls_all_accounts",
  "core.retire_run_failures(integer)": "debateai_rls_all_accounts",
  "identity.read_data_export_finished_mail_wishes(uuid,uuid)": "debateai_data_export_worker"
};
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
const NOT_OURS = RUN_STOP_CODES_NOT_OURS;
const WORKER = "runner:failed-tasks";
const REASON = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let ownerToken: string;
/** The runner's login, the API's login (the team's doors), its system login (the sweeps), the person's request. */
let runner: Pool;
let api: Pool;
let system: Pool;
let personal: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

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

/** A work item of the run, CLAIMED by this file's worker, written past every trigger as the database's own fixtures write one; its id. */
async function claimedItem(runId: string): Promise<string> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    const id = (await seed.query<{ work_item_id: string }>(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,claimed_by,
        claim_deadline,created_at_seq)
      VALUES ($1,'Q1','[]'::jsonb,$2,'CLAIMED',$3,$4,ledger.allocate_sequence()) RETURNING work_item_id::text`,
    [runId, `failed-tasks:${randomUUID()}`, WORKER, new Date(Date.now() + 60_000)])).rows[0]!.work_item_id;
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
/** A debate failed on our side: its first failure parked for its retry, the retry FAILED; then `continues` Continues by its person, each failing again. */
async function failedDebate(label: string, continues = 2): Promise<Readonly<{ runId: string; workItemId: string }>> {
  const runId = await createEncryptedStoryRun(database.pool, owner, `failed tasks ${label} ${randomUUID()}`);
  const workItemId = await claimedItem(runId);
  expect(await work().parkForRetry({ runId, workItemId, failure: failure() })).toBe("PARKED");
  expect(await work().recordTerminalFailure({ runId, workItemId, reason: REASON, failure: failure() })).toBe(true);
  for (let pressed = 0; pressed < continues; pressed += 1) {
    expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, runId]))
      .rows[0]!.outcome).toBe("RECORDED");
    await taken(workItemId);
    expect(await work().recordTerminalFailure({ runId, workItemId, reason: REASON, failure: failure() })).toBe(true);
  }
  return { runId, workItemId };
}
async function press(actor: Actor, runId: string, extra: Partial<Readonly<{ seen: string; wait: boolean; offered: boolean; operationId: string }>> = {}) {
  const operationId = extra.operationId ?? randomUUID();
  await authorizeStaffAlertFixture(database.pool, operationId);
  const alert = { schema: "staff-alert-v1", event: "GRANT", operationId,
    envelope: { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" } };
  const pressed = await new PostgresFailedTasksStaffRepository(api).reopen({ context: actor.context as never, tokenHash: hash(actor.sessionId), runId,
    seenReason: extra.seen ?? REASON, operationId, alert, offered: extra.offered ?? true, wait: extra.wait ?? false,
    roomExpectedAt: extra.wait === true ? new Date("2027-01-01T00:00:00Z") : null, destination: null });
  return { operationId, pressed };
}
const audited = async (operationId: string) => (await database.pool.query<{ actor: string; ticket: string; event: string }>(
  "SELECT actor_staff_id::text AS actor, ticket_ref AS ticket, event_type AS event FROM staff.audit_event WHERE operation_id=$1", [operationId])).rows;
const item = async (workItemId: string) => (await database.pool.query<{ state: string; claimed_by: string | null; terminal_reason: string | null; reopens: number }>(
  `SELECT item.state, item.claimed_by, item.terminal_reason, (SELECT count(*)::int FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = item.work_item_id) AS reopens
   FROM core.work_item AS item WHERE item.work_item_id=$1`, [workItemId])).rows[0]!;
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
/** The person's Delete of one debate, as the API's route asks it: a fresh confirmation, then 0248's checked prepare. */
async function deleteDebate(runId: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
      target_account_id,issued_at,expires_at,consumed_at) VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`,
  [randomUUID(), hashToken("step-up-grant", raw), owner.sessionId, owner.userId, runId]);
  return (await database.pool.query<{ outcome: string }>("SELECT outcome FROM erasure_dig_rule.prepare_private_run_erasure_checked($1,$2,$3,$4,$5)",
    [runId, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", raw)])).rows[0]!.outcome;
}

/** Every queued support email sent, the day's twenty put back after each pass, so a test counts only its own. */
async function drainMail(): Promise<void> {
  const mail = new PostgresRunFailureMailRepository(system);
  for (;;) {
    await database.pool.query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    const claimed = await mail.claim(50, NOT_OURS);
    if (claimed.length === 0) break;
    for (const claim of claimed) await mail.complete(claim, "SENT");
  }
  await database.pool.query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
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
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), ownerToken);
  ownerStaff = await staffActor(true);
  member = await staffActor(false);
  gifted = await staffActor(false);
  // The Owner's gift of "may read AI work" (0235), as its own door writes it.
  await database.pool.query(`INSERT INTO staff.ai_work_reader (staff_id, granted_by_staff_id, granted_designation_id, granted_operation_id)
    VALUES ($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [gifted.staffId, ownerStaff.staffId, randomUUID()]);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); forced.runId = null; });
afterAll(async () => {
  for (const pool of [runner, api, system, personal]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0257: who may call what", () => {
  it("no login reads the three tables; each function is callable by its one role; the staff doors are the staff owner's", async () => {
    for (const table of ["core.team_reopen", "identity.finished_mail_wish", "core.run_failure_mail"]) {
      for (const role of [...ROLES, "debateai_staff_security_owner"]) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS ok",
          [role, table])).rows[0]!.ok, `${role} ${table}`).toBe(false);
      }
    }
    for (const signature of FUNCTIONS) {
      for (const role of ROLES) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok,
          `${role} ${signature}`).toBe(GRANTED[signature] === role);
      }
    }
    expect((await database.pool.query<{ owner: string }>(`SELECT DISTINCT pg_get_userbyid(proowner) AS owner FROM pg_proc
      WHERE oid = ANY (ARRAY['staff.read_failed_tasks(jsonb,text,integer,boolean)','staff.read_failed_run_reopen(jsonb,text,uuid,boolean)',
        'staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)']::regprocedure[])`)).rows)
      .toEqual([{ owner: "debateai_staff_security_owner" }]);
    // 0254's reader is still nobody's: the list reads the failure rows through 0257's own reader, owned by the rows' owner.
    expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege('debateai_staff_security_owner','core.read_run_failures(integer,integer)','EXECUTE') AS ok"))
      .rows[0]!.ok).toBe(false);
  });
});

describe("0257: the list and Reopen", () => {
  it("a debate whose two Continues failed is listed with its failures; a gifted member's Reopen re-opens the same work item as a Continue does, audited as themselves", async () => {
    const debate = await failedDebate("listed");
    const listed = (await new PostgresFailedTasksStaffRepository(api).readList(gifted.context as never, hash(gifted.sessionId), 1, true))
      .items.find((entry) => entry.run_id === debate.runId)!;
    expect(listed).toMatchObject({ dig: false, debate_run_id: debate.runId, state: "FAILED", terminal_reason: REASON, failed_continues: 2,
      team_presses: 0, finished_mail: false, account: "ACTIVE", erased: false, content_live: true });
    expect(listed).not.toHaveProperty("owner_ref");
    expect(listed.failures.map((row) => [row.failure_no, row.outcome, row.code, row.step, row.mail_state])).toEqual([
      [4, "FAILED", "PROVIDER_PAGE_TEXT_UNPLACED", "ARGUING", null], [3, "FAILED", "PROVIDER_PAGE_TEXT_UNPLACED", "ARGUING", null],
      [2, "FAILED", "PROVIDER_PAGE_TEXT_UNPLACED", "ARGUING", null], [1, "PARKED", "PROVIDER_PAGE_TEXT_UNPLACED", "ARGUING", null]]);
    expect(Date.parse(listed.texts_kept_until!) - Date.parse(listed.failed_at!)).toBe(30 * 86_400_000);

    // A member without the gift, and the gifted one while the reading is not offered: refused by the database, nothing done.
    await expect(press(member, debate.runId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(press(gifted, debate.runId, { offered: false })).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    // A press judged on a reason that is not the debate's: nothing done, nothing audited.
    const stale = await press(gifted, debate.runId, { seen: "RUNNER_EXECUTION_FAILED:SOMETHING_ELSE" });
    expect(stale.pressed).toEqual({ outcome: "CHANGED", press_no: null, reopen_no: null, why: null });
    expect(await audited(stale.operationId)).toEqual([]);

    const done = await press(gifted, debate.runId);
    expect(done.pressed).toEqual({ outcome: "REOPENED", press_no: 1, reopen_no: 3, why: null });
    expect(await audited(done.operationId)).toEqual([{ actor: gifted.staffId, ticket: `failed-run-reopen:${debate.runId}`, event: "GRANT" }]);
    expect(await item(debate.workItemId)).toEqual({ state: "CLAIMED", claimed_by: "continue", terminal_reason: null, reopens: 3 });
    // The same operation again does nothing twice; another press while it runs answers RUNNING.
    expect((await press(gifted, debate.runId, { operationId: done.operationId })).pressed.outcome).toBe("ALREADY");
    expect((await press(ownerStaff, debate.runId)).pressed.outcome).toBe("RUNNING");

    // One press is one try: the re-opened item fails again, its one automatic retry was used before, so it goes straight back to FAILED.
    await taken(debate.workItemId);
    expect(await work().parkForRetry({ runId: debate.runId, workItemId: debate.workItemId, failure: failure() })).toBe("RETRIED");
    expect(await work().recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: REASON, failure: failure() })).toBe(true);
    const again = (await new PostgresFailedTasksStaffRepository(api).readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 1, false))
      .items.find((entry) => entry.run_id === debate.runId)!;
    expect(again).toMatchObject({ state: "FAILED", failed_continues: 3, team_presses: 1 });
    expect(again.reopens).toMatchObject([{ press_no: 1, state: "REOPENED", staff_id: gifted.staffId, reopen_no: 3 }]);
  }, 120_000);

  it("five team presses per work item, then USED_UP; the person's own Continue is still refused by the API's rule, untouched here", async () => {
    const debate = await failedDebate("used-up");
    for (let pressed = 1; pressed <= 5; pressed += 1) {
      expect((await press(ownerStaff, debate.runId)).pressed).toMatchObject({ outcome: "REOPENED", press_no: pressed });
      await taken(debate.workItemId);
      expect(await work().recordTerminalFailure({ runId: debate.runId, workItemId: debate.workItemId, reason: REASON, failure: failure() })).toBe(true);
    }
    const sixth = await press(ownerStaff, debate.runId);
    expect(sixth.pressed.outcome).toBe("USED_UP");
    expect(await audited(sixth.operationId)).toEqual([]);
    expect((await database.pool.query<{ facts: { failed_continues: number } }>("SELECT core.read_run_continue($1,$2) AS facts", [owner.ownerRef, debate.runId]))
      .rows[0]!.facts.failed_continues).toBe(7);
  }, 120_000);

  it("a debate deleted, a debate never queued: refused, nothing written", async () => {
    const deleted = await failedDebate("deleted", 0);
    expect(await deleteDebate(deleted.runId)).toBe("PREPARED");
    const gone = await press(ownerStaff, deleted.runId);
    expect(gone.pressed).toMatchObject({ outcome: "NOT_CONTINUABLE", why: "GONE" });
    expect(await audited(gone.operationId)).toEqual([]);

    // A debate that was never queued (a setup that did not finish): 0168's re-open refuses it, and so does the press.
    const setup = await createEncryptedStoryRun(database.pool, owner, `failed tasks setup ${randomUUID()}`);
    expect(await work().recordSetupFailure({ runId: setup, batteryRowId: "Q1", commandKey: `failed-tasks-setup:${randomUUID()}`,
      reason: "RUN_SETUP_FAILED:WORK_QUEUE" })).toMatch(/^[0-9a-f-]{36}$/u);
    expect((await press(ownerStaff, setup, { seen: "RUN_SETUP_FAILED:WORK_QUEUE" })).pressed).toMatchObject({ outcome: "NOT_CONTINUABLE", why: "NOT_CONTINUABLE" });
  }, 120_000);

  it("the person's month has no room: the press waits, audited; the sweep re-opens it once room is found; a waiting press of a deleted debate is dropped", async () => {
    const debate = await failedDebate("waiting");
    const waiting = await press(gifted, debate.runId, { wait: true });
    expect(waiting.pressed).toEqual({ outcome: "WAITING", press_no: 1, reopen_no: null, why: null });
    expect(await audited(waiting.operationId)).toHaveLength(1);
    expect(await item(debate.workItemId)).toMatchObject({ state: "FAILED", reopens: 2 });
    // While it waits, another press does nothing.
    expect((await press(ownerStaff, debate.runId)).pressed.outcome).toBe("RUNNING");
    const sweep = new PostgresWaitingReopenRepository(system);
    const listed = (await sweep.readWaiting(10)).find((entry) => entry.run_id === debate.runId)!;
    expect(listed).toMatchObject({ press_no: 1, facts: { owner_ref: owner.ownerRef, terminal_reason: REASON, state: "FAILED" } });
    expect(await sweep.take(debate.runId, 1, "RUNNER_EXECUTION_FAILED:OTHER", null)).toEqual({ outcome: "WAITING", why: null });
    expect(await sweep.take(debate.runId, 1, REASON, null)).toEqual({ outcome: "REOPENED", why: null });
    expect(await item(debate.workItemId)).toMatchObject({ state: "CLAIMED", claimed_by: "continue", reopens: 3 });
    expect(await sweep.take(debate.runId, 1, REASON, null)).toEqual({ outcome: "NOT_WAITING", why: null });

    const deleted = await failedDebate("waiting-deleted");
    expect((await press(ownerStaff, deleted.runId, { wait: true })).pressed.outcome).toBe("WAITING");
    expect(await deleteDebate(deleted.runId)).toBe("PREPARED");
    expect((await sweep.readWaiting(50)).map((entry) => entry.run_id)).not.toContain(deleted.runId);
    expect((await database.pool.query<{ state: string; dropped_reason: string }>("SELECT state, dropped_reason FROM core.team_reopen WHERE run_id=$1",
      [deleted.runId])).rows).toEqual([{ state: "DROPPED", dropped_reason: "GONE" }]);

    // The API's own rule says its stop is not ours any more: dropped.
    const notOurs = await failedDebate("waiting-not-ours");
    expect((await press(ownerStaff, notOurs.runId, { wait: true })).pressed.outcome).toBe("WAITING");
    expect(await sweep.drop(notOurs.runId, 1)).toBe("DROPPED");
    expect(await sweep.drop(notOurs.runId, 1)).toBe("NOT_WAITING");
  }, 120_000);
});

describe("0257: Reopen waits for the person's own two Continues", () => {
  it("while the person may still press Continue, the list offers no Reopen, \"Reopen all\" leaves it out, and the API and the database door both refuse it, writing nothing", async () => {
    const code = "CAN_STILL_CONTINUE";
    const reason = `RUNNER_EXECUTION_FAILED:${code}`;
    for (const continues of [0, 1]) {
      const runId = await createEncryptedStoryRun(database.pool, owner, `failed tasks can continue ${randomUUID()}`);
      const workItemId = await claimedItem(runId);
      expect(await work().parkForRetry({ runId, workItemId, failure: failure(code) })).toBe("PARKED");
      expect(await work().recordTerminalFailure({ runId, workItemId, reason, failure: failure(code) })).toBe(true);
      for (let pressed = 0; pressed < continues; pressed += 1) {
        expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, runId]))
          .rows[0]!.outcome).toBe("RECORDED");
        await taken(workItemId);
        expect(await work().recordTerminalFailure({ runId, workItemId, reason, failure: failure(code) })).toBe(true);
      }
      const repository = new PostgresFailedTasksStaffRepository(api);
      const page = failedTasksPageOf(await repository.readList(ownerStaff.context as never, hash(ownerStaff.sessionId), 30, false));
      expect(page.items.find((entry) => entry.run_id === runId)).toMatchObject({ state: "CAN_CONTINUE", may_reopen: false, failed_continues: continues });
      expect(reopenAllCandidates(page, code)).not.toContain(runId);
      // The API's press: refused before any alert or room is asked.
      let alerted = false;
      expect(await reopenFailedTask({ context: ownerStaff.context as never, tokenHash: hash(ownerStaff.sessionId), runId, operationId: randomUUID(),
        offered: false, now: new Date(), alert: async () => { alerted = true; return {}; } }, { repository }))
        .toEqual({ outcome: "CAN_CONTINUE", why: null, room_expected_at: null });
      expect(alerted).toBe(false);
      // The database door called directly, with a good alert: refused by the door itself, nothing re-opened, nothing audited.
      const direct = await press(ownerStaff, runId, { seen: reason });
      expect(direct.pressed).toEqual({ outcome: "CAN_CONTINUE", press_no: null, reopen_no: null, why: null });
      expect(await audited(direct.operationId)).toEqual([]);
      expect(await item(workItemId)).toMatchObject({ state: "FAILED", reopens: continues });
      expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM core.team_reopen WHERE run_id=$1", [runId])).rows[0]!.n).toBe(0);
    }
  }, 180_000);
});

describe("0257: a waiting press is never stuck behind others", () => {
  it("21 presses waiting for room, none of whose people has room: in two passes the sweep has looked at every one, the newest included", async () => {
    const runs: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      const debate = await failedDebate(`rotation-${String(index)}`);
      expect((await press(ownerStaff, debate.runId, { wait: true })).pressed.outcome).toBe("WAITING");
      runs.push(debate.runId);
    }
    const repository = new PostgresWaitingReopenRepository(system);
    const seen = new Set<string>();
    const watched = {
      readWaiting: async (limit: number) => { const rows = await repository.readWaiting(limit); for (const row of rows) seen.add(row.run_id); return rows; },
      take: repository.take.bind(repository), drop: repository.drop.bind(repository)
    };
    const noRoom = { personHasRoom: async () => false, personRoomBackAt: async () => null, siteDayHasRoom: async () => true };
    for (let pass = 0; pass < 2; pass += 1) expect(await drainWaitingReopens({ repository: watched, room: noRoom })).toBe(0);
    expect(runs.filter((run) => !seen.has(run))).toEqual([]);
    // Once its person has room, the newest is re-opened like the rest, within the passes it takes to reach it.
    const withRoom = { ...noRoom, personHasRoom: async () => true };
    let reopened = 0;
    for (let pass = 0; pass < 3 && reopened < 21; pass += 1) reopened += await drainWaitingReopens({ repository: watched, room: withRoom });
    expect((await database.pool.query<{ state: string }>("SELECT state FROM core.team_reopen WHERE run_id=$1", [runs[20]])).rows)
      .toEqual([{ state: "REOPENED" }]);
  }, 300_000);
});

describe("0257: \"Reopen all\" pressed by two members at once", () => {
  it("starts at most 20 together; the press that finds 20 started in the last minute starts nothing more", async () => {
    // Earlier presses of this file are moved out of the last minute, so the count is this test's own.
    await asSuperuser("UPDATE core.team_reopen SET pressed_at = pressed_at - interval '2 minutes'", []);
    const codes = ["BULK_ONE", "BULK_TWO"];
    const made: Record<string, string[]> = { BULK_ONE: [], BULK_TWO: [] };
    for (const code of codes) {
      for (let index = 0; index < 12; index += 1) {
        const reason = `RUNNER_EXECUTION_FAILED:${code}`;
        const runId = await createEncryptedStoryRun(database.pool, owner, `failed tasks bulk ${randomUUID()}`);
        const workItemId = await claimedItem(runId);
        expect(await work().parkForRetry({ runId, workItemId, failure: failure(code) })).toBe("PARKED");
        expect(await work().recordTerminalFailure({ runId, workItemId, reason, failure: failure(code) })).toBe(true);
        for (let pressed = 0; pressed < 2; pressed += 1) {
          expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, runId]))
            .rows[0]!.outcome).toBe("RECORDED");
          await taken(workItemId);
          expect(await work().recordTerminalFailure({ runId, workItemId, reason, failure: failure(code) })).toBe(true);
        }
        made[code]!.push(runId);
      }
    }
    const repository = new PostgresFailedTasksStaffRepository(api);
    const bulk = (code: string, actor: Actor) => reopenAllWithCode({ context: actor.context as never, tokenHash: hash(actor.sessionId), code, offered: true,
      now: new Date(), alert: async (_runId: string, operationId: string) => {
        await authorizeStaffAlertFixture(database.pool, operationId);
        return { schema: "staff-alert-v1", event: "GRANT", operationId,
          envelope: { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" } };
      } }, { repository });
    const [one, two] = await Promise.all([bulk("BULK_ONE", ownerStaff), bulk("BULK_TWO", gifted)]);
    const all = [...one, ...two];
    expect(all.filter((result) => result.outcome === "STARTED")).toHaveLength(20);
    expect(all.some((result) => result.outcome === "BULK_FULL")).toBe(true);
    expect((await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM core.team_reopen WHERE state = 'REOPENED'
      AND pressed_at > clock_timestamp() - interval '1 minute'`)).rows[0]!.n).toBe(20);
  }, 300_000);
});

describe("0257: the person's tick", () => {
  it("ticked inside their own request on a failed debate; read back; unticked; another account's connection may not; deleting the debate takes it", async () => {
    const debate = await failedDebate("tick");
    const wishes = new PostgresFinishedMailWishRepository(personal);
    expect(await wishes.wish({ ownerRef: owner.ownerRef, runId: debate.runId, mailLocale: "ro", on: true })).toBe("ON");
    expect(await wishes.read(owner.ownerRef, debate.runId)).toBe(true);
    expect(await wishes.wish({ ownerRef: owner.ownerRef, runId: debate.runId, mailLocale: "ro", on: false })).toBe("OFF");
    expect(await wishes.read(owner.ownerRef, debate.runId)).toBe(false);
    expect(await wishes.wish({ ownerRef: owner.ownerRef, runId: debate.runId, mailLocale: "xx", on: true })).toBe("ON");
    expect((await database.pool.query("SELECT mail_locale, dig FROM identity.finished_mail_wish WHERE run_id=$1", [debate.runId])).rows)
      .toEqual([{ mail_locale: "en", dig: false }]);
    // Outside the person's own request the database refuses.
    await expect(api.query("SELECT identity.wish_finished_mail($1,$2,'en',true)", [owner.ownerRef, debate.runId])).rejects.toMatchObject({ code: "42501" });
    expect(await deleteDebate(debate.runId)).toBe("PREPARED");
    expect((await database.pool.query("SELECT 1 FROM identity.finished_mail_wish WHERE run_id=$1", [debate.runId])).rows).toEqual([]);
  }, 120_000);

  it("the mail waits while the debate stays failed, is claimed once its newest work item is DONE, and is sent once", async () => {
    const debate = await failedDebate("tick-mail");
    expect(await new PostgresFinishedMailWishRepository(personal).wish({ ownerRef: owner.ownerRef, runId: debate.runId, mailLocale: "de", on: true })).toBe("ON");
    const sweep = new PostgresFinishedMailSweepRepository(system);
    expect((await sweep.claim(100)).length).toBe(0);
    await database.pool.query("UPDATE core.work_item SET state='DONE', terminal_reason=NULL WHERE work_item_id=$1", [debate.workItemId]);
    const [claim] = await sweep.claim(100);
    expect(claim).toBeDefined();
    expect(await sweep.read(claim!)).toMatchObject({ ownerRef: owner.ownerRef, runId: debate.runId, debateRunId: debate.runId, dig: false, mailLocale: "de" });
    expect(await sweep.complete(claim!, "SENT")).toBe("SENT");
    expect(await sweep.claim(100)).toEqual([]);
    // The request login may not run the sweep.
    await expect(api.query("SELECT * FROM identity.claim_finished_mails(1)")).rejects.toMatchObject({ code: "42501" });
  }, 120_000);
});

describe("0257: one support email per failure", () => {
  it("the first failure (parked for its retry) and the FAILED one are each queued once; a set-aside, a stop not ours and a failure older than 7 days are not; newest first, at most 20 claims a UTC day, spaced retries, never after 7 days", async () => {
    const mail = new PostgresRunFailureMailRepository(system);
    await drainMail();

    const debate = await failedDebate("mail", 0);
    const setAside = await createEncryptedStoryRun(database.pool, owner, `failed tasks set aside ${randomUUID()}`);
    expect(await work().setAsideWorkItem({ runId: setAside, workItemId: await claimedItem(setAside), reason: "BACKSTOP", readyOnly: false })).toBe(true);
    const notOurs = await createEncryptedStoryRun(database.pool, owner, `failed tasks not ours ${randomUUID()}`);
    const notOursItem = await claimedItem(notOurs);
    expect(await work().recordTerminalFailure({ runId: notOurs, workItemId: notOursItem, reason: "INTERNAL_FUNDING_UNAVAILABLE",
      failure: failure("INTERNAL_FUNDING_UNAVAILABLE") })).toBe(true);
    const old = await failedDebate("old", 0);
    await asSuperuser("UPDATE core.run_failure SET failed_at = clock_timestamp() - interval '8 days' WHERE run_id=$1", [old.runId]);

    const claimed = await mail.claim(50, NOT_OURS);
    expect(claimed.map((claim) => [claim.run_id, claim.failure_no, claim.outcome]).filter(([run]) => run === debate.runId)
      .sort((left, right) => Number(left[1]) - Number(right[1])))
      .toEqual([[debate.runId, 1, "PARKED"], [debate.runId, 2, "FAILED"]]);
    expect(claimed.map((claim) => claim.run_id)).not.toContain(old.runId);
    expect(claimed[0]!.facts).not.toHaveProperty("owner_ref");
    const states = async (runId: string) => (await database.pool.query<{ state: string; skipped_reason: string | null }>(
      "SELECT state, skipped_reason FROM core.run_failure_mail WHERE run_id=$1 ORDER BY failure_no", [runId])).rows;
    expect(await states(setAside)).toEqual([{ state: "SKIPPED", skipped_reason: "SET_ASIDE" }]);
    expect(await states(notOurs)).toEqual([{ state: "SKIPPED", skipped_reason: "NOT_OURS" }]);
    expect(await states(old.runId)).toEqual([]);
    for (const claim of claimed) expect(await mail.complete(claim, "SENT")).toBe("RECORDED");
    expect(await states(debate.runId)).toEqual([{ state: "SENT", skipped_reason: null }, { state: "SENT", skipped_reason: null }]);

    // Twenty claims a UTC day across all mails, the newest failure first, so a new code never waits behind an old burst; the rest wait.
    const bursts: string[] = [];
    for (let count = 0; count < 12; count += 1) bursts.push((await failedDebate(`burst-${String(count)}`, 0)).runId);
    const burst = await mail.claim(50, NOT_OURS);
    expect(burst.length).toBe(20 - claimed.length);
    expect(burst.map((claim) => claim.run_id)).toContain(bursts.at(-1));
    expect(burst.map((claim) => claim.run_id)).not.toContain(bursts[0]);
    // A send that failed waits 2 minutes before its second try (then 4, 8 …: 0198's spacing), so a short mail outage loses nothing.
    for (const claim of burst) await mail.complete(claim, "NOT_SENT");
    const spaced = (await database.pool.query<{ tries: number; wait: number }>(`SELECT tries, extract(epoch FROM next_try_at - clock_timestamp())::int AS wait
      FROM core.run_failure_mail WHERE run_id=$1 AND failure_no=2`, [bursts.at(-1)])).rows[0]!;
    expect(spaced.tries).toBe(1);
    expect(spaced.wait).toBeGreaterThan(100);
    expect(spaced.wait).toBeLessThanOrEqual(120);
    expect(await mail.claim(50, NOT_OURS)).toEqual([]);
    // The next UTC day: the ones the cap held back go, the ones that just failed wait for their second try.
    await database.pool.query("UPDATE core.run_failure_mail SET claim_day = claim_day - 1 WHERE claim_day IS NOT NULL");
    const heldBack = await mail.claim(50, NOT_OURS);
    expect(heldBack.map((claim) => claim.run_id).sort()).toEqual([bursts[0], bursts[0], bursts[1], bursts[1], bursts[2], bursts[2]].sort());
    for (const claim of heldBack) await mail.complete(claim, "NOT_SENT");
    await database.pool.query("UPDATE core.run_failure_mail SET next_try_at = clock_timestamp() WHERE state = 'QUEUED'");
    const next = await mail.claim(50, NOT_OURS);
    expect(next.length).toBeGreaterThan(0);
    for (const claim of next) await mail.complete(claim, "NOT_SENT");
    // An email still waiting 7 days after it was queued is never sent.
    await asSuperuser("UPDATE core.run_failure_mail SET queued_at = queued_at - interval '8 days', next_try_at = clock_timestamp() WHERE run_id=$1",
      [bursts[0]]);
    await database.pool.query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    expect((await mail.claim(50, NOT_OURS)).map((claim) => claim.run_id)).not.toContain(bursts[0]);
    expect(await states(bursts[0]!)).toEqual([{ state: "SKIPPED", skipped_reason: "TOO_OLD" }, { state: "SKIPPED", skipped_reason: "TOO_OLD" }]);
  }, 180_000);
});

/** The plain-text part of a message exactly as the mail program would receive it. */
function mailText(raw: string): string {
  const part = /Content-Type: text\/plain; charset=UTF-8\r?\nContent-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+/=\r\n]+?)\r?\n--alt-/u.exec(raw);
  expect(part).not.toBeNull();
  return Buffer.from(part![1]!.replace(/\r?\n/gu, ""), "base64").toString("utf8");
}

describe("0257: the emails as sent, from the database's own rows", () => {
  it("each support email claimed from the database goes through the real drain and the mail program's composer, every line true when it is written; the person's finished email too", async () => {
    const APP = "https://dezbatere.ro";
    const ADDRESS = "person@dezbatere.ro";
    await drainMail();
    // A first failure, on its own automatic retry.
    const retrying = await createEncryptedStoryRun(database.pool, owner, `failed tasks mail retrying ${randomUUID()}`);
    const retryingItem = await claimedItem(retrying);
    expect(await work().parkForRetry({ runId: retrying, workItemId: retryingItem, failure: failure() })).toBe("PARKED");
    // Failed with its texts kept; finished since (its person ticked the email while it was failed); running again after its person's
    // Continue; deleted since.
    const failed = await failedDebate("mail-failed", 0);
    const finished = await failedDebate("mail-finished", 0);
    expect(await new PostgresFinishedMailWishRepository(personal).wish({ ownerRef: owner.ownerRef, runId: finished.runId, mailLocale: "en", on: true }))
      .toBe("ON");
    await database.pool.query("UPDATE core.work_item SET state='DONE', terminal_reason=NULL WHERE work_item_id=$1", [finished.workItemId]);
    const running = await failedDebate("mail-running", 0);
    expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, running.runId]))
      .rows[0]!.outcome).toBe("RECORDED");
    const deleted = await failedDebate("mail-deleted", 0);
    expect(await deleteDebate(deleted.runId)).toBe("PREPARED");

    const support = new MemoryTemplatedMailSender();
    await database.pool.query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    await drainRunFailureMail({ repository: new PostgresRunFailureMailRepository(system), mail: support, publicAppUrl: APP, to: "support@dezbatere.ro" });
    const sentFor = (runId: string) => support.messages.filter((message) => message.mail.params.runId === runId)
      .map((message) => ({ failureNo: message.mail.params.failureNo, text: mailText(message.raw), to: message.mail.to }))
      .sort((left, right) => Number(left.failureNo) - Number(right.failureNo));
    const marked = async (runId: string) => (await database.pool.query<{ state: string }>(
      "SELECT state FROM core.run_failure_mail WHERE run_id=$1 ORDER BY failure_no", [runId])).rows.map((row) => row.state);

    const retried = sentFor(retrying);
    expect(retried.map((mail) => mail.failureNo)).toEqual(["1"]);
    expect(retried[0]!.to).toBe("support@dezbatere.ro");
    expect(retried[0]!.text).toContain("A debate stopped on our side.\n");
    expect(retried[0]!.text).toContain("It is being tried again by itself.");
    expect(retried[0]!.text).toContain(`Debate: ${retrying}. Work item: ${retryingItem}. Failure 1. Code: PROVIDER_PAGE_TEXT_UNPLACED. Step: ARGUING.`);
    expect(retried[0]!.text).not.toMatch(/Continue|kept until|marked failed/u);

    // The texts' day, read from the database's own work item, reaches the email as a date.
    const keptDay = (await database.pool.query<{ day: string }>(`SELECT to_char((failed_at + identity.failed_debate_passage_hold()) AT TIME ZONE 'UTC',
      'FMDD FMMonth YYYY') AS day FROM core.work_item WHERE work_item_id=$1`, [failed.workItemId])).rows[0]!.day;
    const failedMails = sentFor(failed.runId);
    expect(failedMails.map((mail) => mail.failureNo)).toEqual(["1", "2"]);
    for (const mail of failedMails) {
      expect(mail.text).toContain("A debate stopped on our side and is marked failed.");
      expect(mail.text).toContain("Its person can still press Continue (0 of 2 used).");
      expect(mail.text).toContain(`Its texts are kept until ${keptDay}.`);
      expect(mail.text).toContain(`Debate: ${failed.runId}. Work item: ${failed.workItemId}. Failure ${mail.failureNo}.`);
    }

    for (const [debate, line] of [[finished, "It has since finished."], [running, "It is running again."], [deleted, "It has since been deleted."]] as const) {
      const mails = sentFor(debate.runId);
      expect(mails.map((mail) => mail.failureNo), line).toEqual(["1", "2"]);
      for (const mail of mails) {
        expect(mail.text).toContain(`A debate stopped on our side.\n\n${line}\n`);
        expect(mail.text).not.toMatch(/Continue|kept until|marked failed|tried again/u);
        expect(mail.text).toContain(`Debate: ${debate.runId}. Work item: ${debate.workItemId}. Failure ${mail.failureNo}.`);
      }
    }
    for (const runId of [retrying, failed.runId, finished.runId, running.runId, deleted.runId]) {
      expect((await marked(runId)).every((state) => state === "SENT"), runId).toBe(true);
    }

    // The person's email once the debate has finished: to the account's own sign-in address, sealed under a key of the test's own.
    const dek = generateDek();
    await database.pool.query(`UPDATE identity."user" SET email_ciphertext=$2::jsonb WHERE owner_ref=$1`, [owner.ownerRef,
      JSON.stringify(encrypt(dek, Buffer.from(ADDRESS), ["identity", "user.email_ciphertext", owner.userId, "run:none", owner.userId, `user-dek:${owner.userId}`, "1"]))]);
    const person = new MemoryTemplatedMailSender();
    await new FinishedMailReconciler({ repository: new PostgresFinishedMailSweepRepository(system), users: { load: async () => Buffer.from(dek) },
      channel: person, appUrl: APP, log: () => undefined }).reconcile(100);
    const finishedMails = person.messages.filter((message) => message.mail.params.debateUrl === `${APP}/debates/${finished.runId}`);
    expect(finishedMails).toHaveLength(1);
    expect(finishedMails[0]!.mail).toMatchObject({ to: ADDRESS, templateId: "RUN_FINISHED", locale: "en" });
    expect(mailText(finishedMails[0]!.raw)).toContain(`${APP}/debates/${finished.runId}`);
    expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM identity.finished_mail_wish WHERE run_id=$1", [finished.runId])).rows)
      .toEqual([{ outcome: "SENT" }]);
  }, 300_000);
});

describe("0257: which stops are ours, for the email", () => {
  it("the database's restatement agrees with the API's own rule, stopIsOurs, on every reason", async () => {
    const reasons: (string | null)[] = [null, "", " ", "PROVIDER_PAGE_TEXT_UNPLACED", "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED",
      "UNRECOGNIZED_DOMAIN_ERROR", "RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR", "RUN_SET_ASIDE:BACKSTOP", "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:BACKSTOP",
      "RUN_SETUP_FAILED:WORK_QUEUE", "RUN_SETUP_FAILED:RELEASE_NOT_SERVED", "RUNNER_EXECUTION_FAILED:RUN_SETUP_FAILED:WORK_QUEUE",
      ...[...RUN_STOPS_NOT_OURS, ...RUN_PATH_SET_REFUSALS].flatMap((code) => [code, `RUNNER_EXECUTION_FAILED:${code}`, `${code}:EXTRA`])];
    const database_ = (await database.pool.query<{ reason: string | null; ours: boolean }>(
      "SELECT reason, core.run_stop_is_ours(reason, $2::text[]) AS ours FROM unnest($1::text[]) WITH ORDINALITY AS listed(reason, at) ORDER BY at",
      [reasons, [...RUN_STOP_CODES_NOT_OURS]])).rows;
    expect(database_.map((row) => row.ours)).toEqual(reasons.map((reason) => stopIsOurs(reason)));
    // A setup that did not finish is not ours by the one rule, so it is never mailed; a path list refused for good neither.
    expect(stopIsOurs("RUN_SETUP_FAILED:WORK_QUEUE")).toBe(false);
    expect(stopIsOurs("PATHS_SET_MISSING")).toBe(false);
  });
});

describe("0257: twelve months", () => {
  it("the retire sweep deletes failure rows older than 12 months and their emails; 0254's guard still refuses a younger row", async () => {
    const debate = await failedDebate("retire", 0);
    const mail = new PostgresRunFailureMailRepository(system);
    await drainMail();
    await asSuperuser("UPDATE core.run_failure SET failed_at = clock_timestamp() - interval '13 months' WHERE run_id=$1 AND failure_no=1", [debate.runId]);
    expect(await mail.retire(1000)).toBeGreaterThanOrEqual(1);
    expect((await database.pool.query<{ failure_no: number }>("SELECT failure_no FROM core.run_failure WHERE run_id=$1", [debate.runId])).rows)
      .toEqual([{ failure_no: 2 }]);
    expect((await database.pool.query<{ failure_no: number }>("SELECT failure_no FROM core.run_failure_mail WHERE run_id=$1", [debate.runId])).rows)
      .toEqual([{ failure_no: 2 }]);
    expect((await database.pool.query<{ enabled: string }>("SELECT tgenabled AS enabled FROM pg_trigger WHERE tgrelid='core.run_failure'::regclass AND tgname='reject_change'"))
      .rows).toEqual([{ enabled: "O" }]);
    await expect(database.pool.query("DELETE FROM core.run_failure WHERE run_id=$1", [debate.runId])).rejects.toThrow("RUN_FAILURE_APPEND_ONLY");
    // The sweeps are the cross-account marker's: the runner's login holds it too and may run them, as 0242's and 0198's; the request
    // login may not.
    await expect(runner.query("SELECT core.retire_run_failures(1)")).resolves.toBeDefined();
    await expect(api.query("SELECT core.retire_run_failures(1)")).rejects.toMatchObject({ code: "42501" });
  }, 120_000);
});

describe("0257: today's failure, reopened by the team", () => {
  it("a path debate reopened while the fault is still there fails at once (no second automatic retry); reopened once fixed, it finishes, buys no call answered before, and its person's tick is mailed once", async () => {
    const options: PathsDebateOptions = { label: "failed-tasks-reopen", owner, web: { webPlan: "PLUS", planSearch: true } };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    forced.runId = debate.runId;
    const replay = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
    const dispatchOnce = async (): Promise<unknown> => {
      const { composed } = await composedPathsRunner(harness, debate, options);
      let fn: ((dispatch: unknown) => Promise<unknown>) | null = null;
      declareHatchetWalkingSkeletonTask({
        client: { task: (definition: { fn: (dispatch: unknown) => Promise<unknown> }) => { fn = definition.fn; return definition as never; } } as never,
        runner: composed.runner, failures: replay, workflowName: "runner:failed-tasks-reopen", engineRetries: 0
      });
      return fn!({ runId: debate.runId, workItemId: debate.workItemId }).then((ok) => ({ ok }), (error: { code?: string }) => ({ error: error.code }));
    };
    const lapse = () => database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id=$1",
      [debate.workItemId]);
    /** Each call site's sends on this debate (one ledger.call_prompt row per call attempt sent), as `call site → count`. */
    const sends = async () => new Map((await database.pool.query<{ key: string; n: number }>(`SELECT entry.call_site_key AS key, count(*)::int AS n
      FROM ledger.call_prompt AS prompt JOIN ledger.ledger_entry AS entry ON entry.attempt_id = prompt.attempt_id AND entry.run_id = prompt.run_id
      WHERE prompt.run_id = $1 GROUP BY entry.call_site_key`, [debate.runId])).rows.map((row) => [row.key, row.n] as const));
    /** The call sites whose call was answered (a MODEL_CALL entry that ended OK). */
    const answered = async () => new Set((await database.pool.query<{ key: string }>(`SELECT DISTINCT entry.call_site_key AS key FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = $1 AND entry.action_kind = 'MODEL_CALL' AND entry.outcome = 'OK'`, [debate.runId])).rows.map((row) => row.key));

    // The failure: parked for its one retry, then FAILED.
    expect(await dispatchOnce()).toEqual({ ok: { kind: "RETRY_PARKED" } });
    await lapse();
    expect(await dispatchOnce()).toEqual({ error: "PROVIDER_PAGE_TEXT_UNPLACED" });
    const sentBefore = await sends();
    const answeredBefore = await answered();
    expect(answeredBefore.size).toBeGreaterThan(0);

    // While its person may still press Continue, the team may not reopen it.
    expect((await press(ownerStaff, debate.runId)).pressed.outcome).toBe("CAN_CONTINUE");
    // The person's two Continues, each failing again on the same fault.
    for (let pressed = 0; pressed < 2; pressed += 1) {
      expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, debate.runId]))
        .rows[0]!.outcome).toBe("RECORDED");
      await lapse();
      expect(await dispatchOnce()).toEqual({ error: "PROVIDER_PAGE_TEXT_UNPLACED" });
    }

    // Reopened while the fault is still there: one press is one try. The re-opened item fails again and goes straight back to FAILED.
    expect((await press(ownerStaff, debate.runId)).pressed.outcome).toBe("REOPENED");
    await lapse();
    expect(await dispatchOnce()).toEqual({ error: "PROVIDER_PAGE_TEXT_UNPLACED" });
    expect(await item(debate.workItemId)).toMatchObject({ state: "FAILED", reopens: 3 });
    expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", [debate.runId]))
      .rows.map((row) => row.outcome)).toEqual(["PARKED", "FAILED", "FAILED", "FAILED", "FAILED"]);

    // Its person asks for an email; the fix is in; the team reopens it again, and it goes on from where it stopped.
    expect(await new PostgresFinishedMailWishRepository(personal).wish({ ownerRef: owner.ownerRef, runId: debate.runId, mailLocale: "en", on: true }))
      .toBe("ON");
    forced.runId = null;
    expect((await press(ownerStaff, debate.runId)).pressed.outcome).toBe("REOPENED");
    await lapse();
    expect(await dispatchOnce()).toMatchObject({ ok: expect.anything() });
    expect(await item(debate.workItemId)).toMatchObject({ state: "DONE" });

    // No call answered before the reopens was sent again: each such call site keeps its count of sends, and only calls that never
    // ran (the refused one's step on) were sent.
    const sentAfter = await sends();
    for (const key of answeredBefore) expect(sentAfter.get(key), key).toBe(sentBefore.get(key));
    expect([...sentAfter.keys()].some((key) => !answeredBefore.has(key))).toBe(true);

    // The tick's mail is claimed once the debate is DONE, and sent once.
    const sweep = new PostgresFinishedMailSweepRepository(system);
    const mine = [];
    for (const claim of await sweep.claim(100)) {
      const wish = await sweep.read(claim);
      if (wish?.runId === debate.runId) mine.push(claim);
      await sweep.complete(claim, wish?.runId === debate.runId ? "SENT" : "RETRY");
    }
    expect(mine).toHaveLength(1);
    expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM identity.finished_mail_wish WHERE run_id=$1", [debate.runId])).rows)
      .toEqual([{ outcome: "SENT" }]);
  }, 900_000);
});
