// tests/integration/failed-task-door-and-team-alarms-0257.test.ts
// Migration 0257 on real PostgreSQL, with the real content cipher. A debate that failed on our side holds a prompt and a reply of one
// call, a page's text with a quote, and a prompt our own check stopped, each sealed under the debate's own key by the code (or the
// cipher) that seals it in the product. The door lists them by ids and kinds without writing anything, then opens one item at a time:
// the checks, the opening's row, the staff audit row, then the sealed value, which opens under the debate's key to what was stored; the
// confirmation asks again. Refused, with nothing written: a member the Owner did not allow, the server's setting off, the person's
// "Help us improve" off (at the opening and at the confirmation), a task running again, finished, failed 30 days ago, with no failure
// row, or whose stop reason changed, an item of another debate, a closed account and an erased debate. The team alarms: the writer lists
// up to 200 of one name a day and counts the rest, refuses facts that are not codes, a member's list leaves money out, rows never change
// and go after 90 days, and the runner's own alarms reach the table through the sink. The step applies a second time. Data are made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PostgresFailedTaskDoorRepository, PostgresTeamAlarmsStaffRepository, createPool, createTeamAlarmRowWriter, crossAccount, decryptContentForRun,
  decryptLeasedContentForRun, encryptAttestedContentForRun, insertCallPrompt, prepareLeasedContentEncryptionForRun, retireTeamAlarms, teamAlarmFactsBytes,
  withRunContentLease, type Pool
} from "@debateai/db";
import { registerFailedTaskDoorRoutes, type FailedTaskSealedValue } from "../../apps/api/src/staff/failed-task-door.js";
import { RUN_STOP_CODES_NOT_OURS } from "../../apps/api/src/failed-tasks.js";
import { LedgerRepository } from "@debateai/ledger";
import { TypedDomainError, setTeamAlarmSink } from "@debateai/kernel";
import type { CryptoEnvelope } from "@debateai/crypto";
import { alarmOwnErrorSkip } from "../../apps/runner/src/own-error-skip.js";
import { callWaiverAlarm } from "../../apps/runner/src/run-replay.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";

let fixture: ContentRunFixture;
let api: Pool;
let runner: Pool;
const db = (): Pool => fixture.database.pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const envelope = () => ({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });
const PROMPT = "The message a person's question became, sent to the AI";
const REPLY = "A reply only a model wrote, refused by its check";
const DETAIL = "The check's own words on the reply";
const PAGE = "The whole text of a page the readers read";
const QUOTE = "A quote the readers kept from the page";
const STOPPED = Object.freeze({ form: "BUILT", messages: [{ role: "user", content: "A message our own check stopped" }] });
const OURS = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const TABLES = ["identity.failed_task_opening", "core.team_alarm", "core.team_alarm_day"];
const DOORS = ["staff.list_failed_task_content(jsonb,text,uuid,boolean)", "staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[])",
  "staff.confirm_failed_task(jsonb,text,uuid,boolean,text[])", "staff.read_team_alarms(jsonb,text,integer,boolean)"];
const WRITERS = ["core.record_team_alarm(text,uuid,jsonb,text)", "core.retire_team_alarms(integer)"];
const INNER = ["core.team_alarm_keep()", "core.guard_team_alarm()", "identity.failed_task_state_internal(uuid)", "identity.failed_task_items_internal(uuid)",
  "identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])", "identity.failed_task_sealed_internal(uuid,uuid)",
  "identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])", "core.team_alarm_list_internal(integer,boolean)"];

type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let owner: Actor;
/** A team member the Owner never allowed to read AI work. */
let member: Actor;
/** A team member the Owner allowed to read AI work. */
let reader: Actor;

/** A staff member as the staff ceremony leaves one, with its privilege session; the Owner holds TEAM_GRANT and the owner designation. */
async function staffActor(designated: boolean): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = db();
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
  return { userId, sessionId, staffId, privilegeId, context };
}

/** Rows written with their triggers off, as the runner's definers would have written them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await db().connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** A value sealed under the debate's own key, as the runner seals it. */
const seal = (runId: string, carrier: string, key: string, value: unknown) =>
  withRunContentLease(db(), [runId], async () => (await encryptAttestedContentForRun(db(), runId, carrier as never, key, value))!.envelope);
/** A sealed value opened under the debate's own key, as the API opens it. */
const opens = <T,>(runId: string, carrier: string, key: string, sealed: CryptoEnvelope) =>
  withRunContentLease(db(), [runId], () => decryptContentForRun<T>(db(), runId, carrier as never, key, sealed, null as never));

type Task = Readonly<{ runId: string; workItemId: string; attemptId: string; replyId: string; pageId: string; extractId: string; promptId: string; codeOnlyId: string }>;
/** A debate that failed on our side: one call (its prompt and its reply), one page with one quote, a kept and a counted refused prompt. */
async function failedTask(reason = OURS): Promise<Task> {
  const runId = await fixture.createEncryptedRun("A question only a person wrote");
  const workItemId = randomUUID(), attemptId = randomUUID(), replyId = randomUUID(), searchId = randomUUID(), pageId = randomUUID();
  const extractId = randomUUID(), promptId = randomUUID(), codeOnlyId = randomUUID();
  await insertCallPrompt(db(), { runId, attemptId, promptText: PROMPT, promptFingerprint: "a".repeat(64) });
  await new LedgerRepository(db()).appendRawArtifact({ artifactId: replyId, attemptId, runId, providerRef: "preview:glm-test", provider: "openai-compatible-http",
    model: "model-x", maker: "Maker X", modelVersion: "v1", rawText: REPLY, metadata: { finish_reason: "stop" }, parseStatus: "SCHEMA_FAILED",
    parseError: DETAIL, inputHash: "1".repeat(64), contractHash: "2".repeat(64), contentHash: "3".repeat(64) });
  const any = JSON.stringify(await seal(runId, "identity.web_search", searchId, { words: "made up" }));
  await seeded([
    [`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL','JUDGE:${randomUUID()}','report-1','UNASSIGNED','FAILED','preview:glm-test','input','contract',$3,now(),now())`,
      [runId, attemptId, replyId]],
    [`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,outcome,charge_micros,result_count,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,'b1','for','english','en','none','FOUND',1,1,$4::jsonb,'\\x00')`, [searchId, runId, fixture.ownerRef, any]],
    [`INSERT INTO identity.web_page (page_id,run_id,owner_ref,search_id,rank,read_depth,text_kept,text_chars,text_digest,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,$4,1,'whole',true,$5,$6,$7::jsonb,'\\x00')`, [pageId, runId, fixture.ownerRef, searchId, PAGE.length, Buffer.alloc(32, 3), any]],
    [`INSERT INTO identity.web_page_text (page_id,run_id,owner_ref,content_ciphertext,content_attestation) VALUES ($1,$2,$3,$4::jsonb,'\\x00')`,
      [pageId, runId, fixture.ownerRef, JSON.stringify(await seal(runId, "identity.web_page_text", pageId, PAGE))]],
    [`INSERT INTO identity.web_extract (extract_id,run_id,owner_ref,page_id,path_ref,label,found_by,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,$4,'b1','S1-1','{1}',$5::jsonb,'\\x00')`,
      [extractId, runId, fixture.ownerRef, pageId, JSON.stringify(await seal(runId, "identity.web_extract", extractId, { quote: QUOTE }))]],
    [`INSERT INTO identity.refused_prompt (prompt_id,run_id,refusal_no,owner_ref,code,call_site_key,content_ciphertext,content_attestation)
      VALUES ($1,$2,1,$3,'PROVIDER_PAGE_TEXT_UNPLACED','JUDGE',$4::jsonb,'\\x00')`,
      [promptId, runId, fixture.ownerRef, JSON.stringify(await seal(runId, "identity.refused_prompt", promptId, STOPPED))]],
    [`INSERT INTO identity.refused_prompt (prompt_id,run_id,refusal_no,owner_ref,code,call_site_key) VALUES ($1,$2,2,$3,'PROVIDER_PAGE_TEXT_UNPLACED','JUDGE')`,
      [codeOnlyId, runId, fixture.ownerRef]],
    [`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,terminal_reason,failed_at,created_at_seq)
      VALUES ($1,$2,'Q1','[]'::jsonb,$3,'FAILED',$4,now(),ledger.allocate_sequence())`, [workItemId, runId, `door:${randomUUID()}`, reason]]
  ]);
  await runner.query("SELECT core.record_run_failure($1,$2,'FAILED',$3,'ARGUING','b1','JUDGE','apps/runner/src/index.ts:1 call',$4)",
    [runId, workItemId, reason.replace(/^RUNNER_EXECUTION_FAILED:/u, ""), promptId]);
  return { runId, workItemId, attemptId, replyId, pageId, extractId, promptId, codeOnlyId };
}

const doors = () => new PostgresFailedTaskDoorRepository(api);
const list = (actor: Actor, runId: string, offered = true) => doors().list({ context: actor.context as never, tokenHash: hash(actor.sessionId), runId, offered });
/** One opening through the door, with the team tools open for its operation. */
async function open(actor: Actor, task: Task, kind: "PROMPT" | "REPLY" | "PAGE" | "REFUSED_PROMPT", itemId: string, offered = true, reason = OURS,
  notOurs: readonly string[] = RUN_STOP_CODES_NOT_OURS) {
  const operationId = randomUUID();
  await authorizeStaffAlertFixture(db(), operationId);
  const alert = { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: envelope() };
  const opened = await doors().open({ context: actor.context as never, tokenHash: hash(actor.sessionId), runId: task.runId, kind, itemId, reason, operationId,
    alert, offered, notOurs });
  return { operationId, opened };
}
const confirm = (actor: Actor, operationId: string, offered = true, notOurs: readonly string[] = RUN_STOP_CODES_NOT_OURS) =>
  doors().confirm({ context: actor.context as never, tokenHash: hash(actor.sessionId), operationId, offered, notOurs });
const openings = async (runId: string) => (await db().query("SELECT kind, item_id::text, staff_id::text FROM identity.failed_task_opening WHERE run_id=$1 ORDER BY opened_at", [runId])).rows;
const audits = async (prefix: string) => (await db().query(
  "SELECT event_type, actor_staff_id::text, reason_code, ticket_ref FROM staff.audit_event WHERE ticket_ref LIKE $1 ORDER BY recorded_at", [`${prefix}%`])).rows;
const turnOff = () => db().query(`INSERT INTO identity.improve_setting(user_id,enabled,off_at,changed_at) VALUES($1,false,clock_timestamp(),clock_timestamp())
  ON CONFLICT(user_id) DO UPDATE SET enabled=false,off_at=clock_timestamp(),changed_at=clock_timestamp()`, [fixture.userId]);
const turnOn = () => db().query("UPDATE identity.improve_setting SET enabled=true,on_at=clock_timestamp(),changed_at=clock_timestamp() WHERE user_id=$1", [fixture.userId]);

let task: Task;

beforeAll(async () => {
  fixture = await startContentRunFixture("failed-task-door");
  const login = async (name: string, roles: string) => {
    await db().query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
    const url = new URL(fixture.database.connectionString); url.username = name; url.password = `${name}-fixture-only`;
    return createPool(url.toString());
  };
  api = await login("failed_task_door_api", "debateai_runtime,debateai_billing_runtime");
  runner = await login("failed_task_door_runner", "debateai_runtime,debateai_rls_all_accounts");
  owner = await staffActor(true);
  member = await staffActor(false);
  reader = await staffActor(false);
  const designation = (await db().query("SELECT designation_id FROM staff.owner_designation WHERE active")).rows[0].designation_id as string;
  await db().query("INSERT INTO staff.ai_work_reader(staff_id,granted_by_staff_id,granted_designation_id,granted_operation_id) VALUES($1,$2,$3,$4)",
    [reader.staffId, owner.staffId, designation, randomUUID()]);
  task = await failedTask();
}, 300_000);

afterAll(async () => {
  setTeamAlarmSink(null);
  await Promise.all([api?.end(), runner?.end()]);
  await fixture?.stop();
});

describe("0257: who may reach the tables and the functions", () => {
  it("no login reads or writes a table; the four doors are the billing role's, the alarms' writer and retirement the marker's, the rest nobody's", async () => {
    const may = async (role: string, signature: string) => (await db().query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0].ok as boolean;
    for (const role of ROLES) {
      for (const table of TABLES) {
        expect((await db().query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS ok", [role, table])).rows[0].ok, `${role} ${table}`).toBe(false);
      }
      for (const door of DOORS) expect(await may(role, door), `${role} ${door}`).toBe(role === "debateai_billing_runtime");
      for (const writer of WRITERS) expect(await may(role, writer), `${role} ${writer}`).toBe(role === "debateai_rls_all_accounts");
      for (const inner of INNER) expect(await may(role, inner), `${role} ${inner}`).toBe(false);
    }
    await expect(api.query("SELECT * FROM identity.failed_task_opening")).rejects.toThrow(/permission denied/u);
    await expect(runner.query("SELECT * FROM core.team_alarm")).rejects.toThrow(/permission denied/u);
  });
});

describe("0257: the door to a failed task's content", () => {
  it("lists what the task holds by ids and kinds, writes nothing, and holds no word of it", async () => {
    const before = (await audits("failed-task-read:")).length;
    const holdings = await list(owner, task.runId);
    expect(holdings).toMatchObject({ runId: task.runId, state: "OPEN", offered: true, workItemId: task.workItemId, terminalReason: OURS, failures: 1, callsTotal: 1 });
    expect(holdings.calls).toEqual([expect.objectContaining({ attemptId: task.attemptId, prompt: true, replyRef: task.replyId, model: "preview:glm-test",
      outcome: "FAILED", site: "JUDGE:#" })]);
    expect(holdings.pages).toEqual([expect.objectContaining({ pageId: task.pageId, chars: PAGE.length, quotes: 1 })]);
    expect(holdings.refusedPrompts.map((refused) => [refused.promptId, refused.kept])).toEqual([[task.promptId, true], [task.codeOnlyId, false]]);
    expect(new Date(holdings.holdsUntil!).getTime() - new Date(holdings.failedAt!).getTime()).toBe(30 * 24 * 3600 * 1000);
    const words = JSON.stringify(holdings);
    for (const text of [PROMPT, REPLY, DETAIL, PAGE, QUOTE, "A message our own check stopped"]) expect(words).not.toContain(text);
    expect((await audits("failed-task-read:")).length).toBe(before);
    expect(await openings(task.runId)).toEqual([]);
    // The reader may list it while the reading is offered; the Owner whatever the setting; a member never.
    expect((await list(reader, task.runId)).state).toBe("OPEN");
    expect((await list(owner, task.runId, false)).offered).toBe(false);
    await expect(list(reader, task.runId, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(list(member, task.runId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
  });

  it("opens each kind of item, each opening its own audit row written before the sealed value is handed out, which opens to what was stored", async () => {
    const prompt = await open(owner, task, "PROMPT", task.attemptId);
    expect(prompt.opened).toMatchObject({ outcome: "OPEN", kind: "PROMPT", itemId: task.attemptId, plain: null, quotes: [] });
    if (prompt.opened.outcome !== "OPEN") throw new Error("not opened");
    expect((await opens<{ promptText: string }>(task.runId, "ledger.call_prompt", task.attemptId, prompt.opened.sealed!)).promptText).toBe(PROMPT);
    expect(await confirm(owner, prompt.operationId)).toBe("OPEN");

    const reply = await open(owner, task, "REPLY", task.replyId);
    if (reply.opened.outcome !== "OPEN") throw new Error("not opened");
    expect(reply.opened.facts).toMatchObject({ model: "preview:glm-test", outcome: "FAILED", parseStatus: "SCHEMA_FAILED" });
    expect(await opens(task.runId, "ledger.raw_artifact", task.replyId, reply.opened.sealed!)).toMatchObject({ rawText: REPLY, parseErrorDetail: DETAIL });

    const page = await open(owner, task, "PAGE", task.pageId);
    if (page.opened.outcome !== "OPEN") throw new Error("not opened");
    expect(await opens(task.runId, "identity.web_page_text", task.pageId, page.opened.sealed!)).toBe(PAGE);
    expect(page.opened.quotes.map((quote) => [quote.extractId, quote.label])).toEqual([[task.extractId, "S1-1"]]);
    expect(await opens(task.runId, "identity.web_extract", task.extractId, page.opened.quotes[0]!.sealed)).toEqual({ quote: QUOTE });
    expect(page.opened.facts.chars).toBe(PAGE.length);

    const stopped = await open(reader, task, "REFUSED_PROMPT", task.promptId);
    if (stopped.opened.outcome !== "OPEN") throw new Error("not opened");
    expect(await opens(task.runId, "identity.refused_prompt", task.promptId, stopped.opened.sealed!)).toEqual(STOPPED);
    expect(stopped.opened.facts).toMatchObject({ code: "PROVIDER_PAGE_TEXT_UNPLACED", site: "JUDGE" });
    expect(await confirm(reader, stopped.operationId)).toBe("OPEN");

    // One audit row per opening, by the member who opened, naming the kind and the item, and the opening's rows likewise; no word of it.
    expect(await audits("failed-task-read:")).toEqual([
      { event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE", ticket_ref: `failed-task-read:${task.runId}:prompt:${task.attemptId}` },
      { event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE", ticket_ref: `failed-task-read:${task.runId}:reply:${task.replyId}` },
      { event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE", ticket_ref: `failed-task-read:${task.runId}:page:${task.pageId}` },
      { event_type: "GRANT", actor_staff_id: reader.staffId, reason_code: "SECURITY_RESPONSE", ticket_ref: `failed-task-read:${task.runId}:refused-prompt:${task.promptId}` }]);
    expect(await openings(task.runId)).toEqual([
      { kind: "PROMPT", item_id: task.attemptId, staff_id: owner.staffId }, { kind: "REPLY", item_id: task.replyId, staff_id: owner.staffId },
      { kind: "PAGE", item_id: task.pageId, staff_id: owner.staffId }, { kind: "REFUSED_PROMPT", item_id: task.promptId, staff_id: reader.staffId }]);
    const stored = JSON.stringify((await db().query("SELECT row_to_json(audit) AS row FROM staff.audit_event AS audit WHERE ticket_ref LIKE 'failed-task-read:%'")).rows);
    for (const text of [PROMPT, REPLY, PAGE, QUOTE]) expect(stored).not.toContain(text);
    // An opening's row is never changed.
    await expect(db().query("UPDATE identity.failed_task_opening SET kind='PAGE' WHERE run_id=$1", [task.runId])).rejects.toThrow();
  });

  it("refuses a member the Owner did not allow, the server's setting off, an item that is not the task's and a stopped prompt that was not kept, writing nothing", async () => {
    const before = (await openings(task.runId)).length;
    await expect(open(member, task, "PROMPT", task.attemptId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect((await open(owner, task, "PROMPT", task.attemptId, false)).opened).toEqual({ outcome: "NOT_OFFERED" });
    expect((await open(reader, task, "PAGE", task.pageId, false)).opened).toEqual({ outcome: "NOT_OFFERED" });
    expect((await open(owner, task, "REFUSED_PROMPT", task.codeOnlyId)).opened).toEqual({ outcome: "NOT_FOUND" });
    expect((await open(owner, task, "REPLY", task.attemptId)).opened).toEqual({ outcome: "NOT_FOUND" });
    const other = await failedTask();
    expect((await open(owner, task, "PAGE", other.pageId)).opened).toEqual({ outcome: "NOT_FOUND" });
    await expect(db().query("SELECT identity.failed_task_sealed_internal($1,$2)", [randomUUID(), owner.staffId])).rejects.toThrow("FAILED_TASK_NOT_RECORDED");
    expect((await openings(task.runId)).length).toBe(before);
  });

  it("off means off: with the person's switch off nothing of what the task holds is listed, nothing opens, and an off during an opening is honoured", async () => {
    try {
      await turnOff();
      const holdings = await list(owner, task.runId);
      expect(holdings).toMatchObject({ state: "TURNED_OFF", terminalReason: OURS, callsTotal: 0, calls: [], pages: [], refusedPrompts: [] });
      expect(JSON.stringify(holdings)).not.toContain(task.attemptId);
      expect(JSON.stringify(holdings)).not.toContain(task.pageId);
      expect((await open(owner, task, "PROMPT", task.attemptId)).opened).toEqual({ outcome: "TURNED_OFF" });
      await turnOn();
      const { operationId, opened } = await open(owner, task, "PAGE", task.pageId);
      expect(opened.outcome).toBe("OPEN");
      await turnOff();
      expect(await confirm(owner, operationId)).toBe("TURNED_OFF");
      await turnOn();
      // Turned off and on again while it was being opened refuses too.
      expect(await confirm(owner, operationId)).toBe("TURNED_OFF");
      const later = await open(owner, task, "PAGE", task.pageId);
      expect(await confirm(owner, later.operationId, false)).toBe("NOT_OFFERED");
      expect(await confirm(owner, later.operationId)).toBe("OPEN");
    } finally {
      await db().query("DELETE FROM identity.improve_setting WHERE user_id=$1", [fixture.userId]);
    }
  });

  it("failed tasks only: running again, finished, failed more than 30 days ago, with no failure row, or with another stop, opens nothing", async () => {
    const other = await failedTask();
    const state = async () => (await list(owner, other.runId)).state;
    // Running again: the work item claimed, as a Continue leaves it.
    await seeded([["UPDATE core.work_item SET state='CLAIMED',claimed_by='continue',claim_deadline=now(),terminal_reason=NULL WHERE work_item_id=$1", [other.workItemId]]]);
    expect(await state()).toBe("NOT_FAILED");
    expect((await open(owner, other, "PROMPT", other.attemptId)).opened).toEqual({ outcome: "NOT_FAILED" });
    await seeded([["UPDATE core.work_item SET state='DONE',claimed_by=NULL,claim_deadline=NULL WHERE work_item_id=$1", [other.workItemId]]]);
    expect(await state()).toBe("NOT_FAILED");
    await seeded([["UPDATE core.work_item SET state='FAILED',terminal_reason=$2,failed_at=now()-interval '31 days' WHERE work_item_id=$1", [other.workItemId, OURS]]]);
    expect(await state()).toBe("NOT_FAILED");
    await seeded([["UPDATE core.work_item SET failed_at=now() WHERE work_item_id=$1", [other.workItemId]]]);
    expect(await state()).toBe("OPEN");
    // The stop the API judged is no longer the work item's.
    expect((await open(owner, other, "PROMPT", other.attemptId, true, "RUNNER_EXECUTION_FAILED:OTHER")).opened).toEqual({ outcome: "NOT_FAILED" });
    // A failure our records never saw for this work item.
    const unrecorded = await fixture.createEncryptedRun("A question with no failure row");
    await seeded([[`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,failed_at,created_at_seq)
      VALUES ($1,'Q1','[]'::jsonb,$2,'FAILED',$3,now(),ledger.allocate_sequence())`, [unrecorded, `door:${randomUUID()}`, OURS]]]);
    expect((await list(owner, unrecorded)).state).toBe("NOT_FAILED");
    expect((await list(owner, randomUUID())).state).toBe("NOT_FAILED");
    // A task that ran again after it was opened: the confirmation says no.
    const { operationId } = await open(owner, other, "PROMPT", other.attemptId);
    await seeded([["UPDATE core.work_item SET state='CLAIMED',claimed_by='continue',claim_deadline=now(),terminal_reason=NULL WHERE work_item_id=$1", [other.workItemId]]]);
    expect(await confirm(owner, operationId)).toBe("NOT_FAILED");
  });

  it("judges the stop in the database too: a reason that is not ours, handed in by the billing login, opens nothing, and the lists cannot be left out", async () => {
    // The reviewer's probe: a task stopped on a wall, its reason read from the list and handed in as it is.
    const NOT_OURS = "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED";
    expect(RUN_STOP_CODES_NOT_OURS).toContain("PERSON_ALLOWANCE_REACHED");
    const walled = await failedTask(NOT_OURS);
    expect((await list(owner, walled.runId)).terminalReason).toBe(NOT_OURS);
    const before = (await audits(`failed-task-read:${walled.runId}:`)).length;
    expect((await open(owner, walled, "PROMPT", walled.attemptId, true, NOT_OURS)).opened).toEqual({ outcome: "NOT_OURS" });
    expect((await audits(`failed-task-read:${walled.runId}:`)).length).toBe(before);
    expect(await openings(walled.runId)).toEqual([]);
    // The lists may not be left out.
    await expect(api.query("SELECT staff.open_failed_task($1::jsonb,$2,$3::uuid,'PROMPT',$4::uuid,$5,$6::uuid,$7::jsonb,true,NULL)",
      [owner.context, hash(owner.sessionId), walled.runId, walled.attemptId, NOT_OURS, randomUUID(), JSON.stringify({ schema: "staff-alert-v1" })]))
      .rejects.toThrow("FAILED_TASK_INPUT_INVALID");
    // The confirmation judges the opening's stop again with the lists it is handed.
    const ours = await failedTask();
    const opened = await open(owner, ours, "PROMPT", ours.attemptId);
    expect(opened.opened.outcome).toBe("OPEN");
    expect(await confirm(owner, opened.operationId, true, ["PROVIDER_PAGE_TEXT_UNPLACED"])).toBe("NOT_OURS");
    expect(await confirm(owner, opened.operationId)).toBe("OPEN");
  });

  it("the confirmation asks the stop again: the same work item failed again, on another stop or at another moment, after the opening shows nothing", async () => {
    const other = await failedTask();
    // A Continue, then a new failure on a wall, on the same work item (a Continue reuses it), inside the two minutes.
    const first = await open(owner, other, "PROMPT", other.attemptId);
    expect(first.opened.outcome).toBe("OPEN");
    await seeded([["UPDATE core.work_item SET state='FAILED',terminal_reason='RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED',failed_at=now() WHERE work_item_id=$1",
      [other.workItemId]]]);
    expect(await confirm(owner, first.operationId)).toBe("NOT_FAILED");
    // The same stop again, written FAILED anew: another failure, so the confirmation says no too.
    await seeded([["UPDATE core.work_item SET terminal_reason=$2,failed_at=now() WHERE work_item_id=$1", [other.workItemId, OURS]]]);
    const second = await open(owner, other, "PROMPT", other.attemptId);
    expect(second.opened.outcome).toBe("OPEN");
    await seeded([["UPDATE core.work_item SET failed_at=now() WHERE work_item_id=$1", [other.workItemId]]]);
    expect(await confirm(owner, second.operationId)).toBe("NOT_FAILED");
    // Nothing changed in between: it confirms.
    const third = await open(owner, other, "PROMPT", other.attemptId);
    expect(await confirm(owner, third.operationId)).toBe("OPEN");
  });

  it("end to end through the route on the real door and the real cipher: the plain text comes back once, with no-store, and in no log line", async () => {
    const other = await failedTask();
    const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
    const headers: Record<string, string> = {};
    // The opening as apps/api/src/main.ts composes it (openFailedTaskItem at cross-account site X43, whose text
    // tests/architecture/rls-cross-account-sites.test.ts pins), on a pool that holds the content cipher. main.ts keeps it in the
    // composition root, which starts the whole API when imported, so the same composition is built here.
    const openFailedTaskItem = ({ runId, values }: Readonly<{ runId: string; values: readonly FailedTaskSealedValue[] }>) => crossAccount("X43", () =>
      withRunContentLease(db(), [runId], async () => {
        const leased = await prepareLeasedContentEncryptionForRun(db(), runId);
        try {
          return values.map((value) => decryptLeasedContentForRun<unknown>(leased, value.carrier, value.key, value.sealed, null));
        } finally {
          await leased.close();
        }
      }));
    registerFailedTaskDoorRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
      () => ({ offered: true, repository: doors(), openSealed: openFailedTaskItem }),
      () => ({ assertCurrent: async () => undefined }) as never,
      () => ({ mutation: async (metadata: Record<string, unknown>) => {
        await authorizeStaffAlertFixture(db(), metadata.operationId as string);
        return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: envelope() };
      } }) as never,
      () => ({ context: owner.context, baseSession: { tokenHash: hash(owner.sessionId) } }) as never,
      async () => true);
    const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
    const logged: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { logged.push(args.map((arg) => typeof arg === "string" ? arg : JSON.stringify(arg)).join(" ")); }));
    let answer: unknown;
    try {
      answer = await handlers.get("POST /v1/admin/failed-task-content/:run/:kind/:item/open")!(
        { params: { run: other.runId, kind: "PAGE", item: other.pageId }, query: {}, body: {} }, reply);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(answer).toMatchObject({ kind: "PAGE", item_id: other.pageId, text: PAGE, quotes: [{ label: "S1-1", text: QUOTE }], facts: { chars: PAGE.length } });
    expect(JSON.stringify(answer).split(PAGE).length - 1).toBe(1);
    expect(headers["Cache-Control"]).toBe("no-store");
    expect(logged.filter((line) => line.includes(PAGE) || line.includes(QUOTE))).toEqual([]);
    expect(await audits(`failed-task-read:${other.runId}:page:`)).toEqual([
      { event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE", ticket_ref: `failed-task-read:${other.runId}:page:${other.pageId}` }]);
  });

  it("a closed account, an erased debate and an opening that took too long open nothing", async () => {
    const other = await failedTask();
    const erasure = randomUUID();
    await db().query("INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at) VALUES($1,$2,now(),now()+interval '30 days')", [erasure, fixture.userId]);
    expect((await list(owner, other.runId)).state).toBe("GONE");
    expect((await list(owner, other.runId)).calls).toEqual([]);
    expect((await open(owner, other, "PAGE", other.pageId)).opened).toEqual({ outcome: "GONE" });
    await db().query("UPDATE identity.account_erasure_request SET cancelled_at=now() WHERE erasure_id=$1", [erasure]);
    const { operationId } = await open(owner, other, "PAGE", other.pageId);
    await db().query("ALTER TABLE identity.failed_task_opening DISABLE TRIGGER failed_task_opening_immutable");
    await db().query("UPDATE identity.failed_task_opening SET opened_at=opened_at-interval '3 minutes' WHERE operation_id=$1", [operationId]);
    await db().query("ALTER TABLE identity.failed_task_opening ENABLE TRIGGER failed_task_opening_immutable");
    expect(await confirm(owner, operationId)).toBe("EXPIRED");
    await fixture.eraseRunContent(other.runId);
    expect((await list(owner, other.runId)).state).toBe("GONE");
    expect((await open(owner, other, "PROMPT", other.attemptId)).opened).toEqual({ outcome: "GONE" });
  });
});

describe("0257: the team alarms", () => {
  const record = (pool: Pool, alarm: string, facts: Record<string, unknown>, run: string | null = null) =>
    pool.query<{ outcome: string }>("SELECT core.record_team_alarm($1,$2::uuid,$3::jsonb,'RUNNER') AS outcome", [alarm, run, JSON.stringify(facts)]).then((result) => result.rows[0]!.outcome);
  const read = (actor: Actor, days = 1, offered = true) => new PostgresTeamAlarmsStaffRepository(api).read(actor.context as never, hash(actor.sessionId), days, offered);

  it("lists 200 of one name a UTC day and counts the rest, refuses a fact that is not a code, and keeps no word", async () => {
    const run = randomUUID();
    expect(await record(runner, "END_STEP_CEILING_REFUSED", { code: "STORY_COST_ENVELOPE_REACHED", runId: run, spentMicros: 1200, ceiling: "PAID_RESERVE" }, run)).toBe("LISTED");
    await runner.query("SELECT core.record_team_alarm('FIXTURE_BURST',NULL,'{\"issues\":1}'::jsonb,'API') FROM generate_series(1,205)");
    expect(await record(runner, "FIXTURE_BURST", { issues: 2 })).toBe("COUNTED");
    for (const facts of [{ text: "The pier opened in May." }, { quote: "a\"b" }, { ratio: 0.5 }, { kind: "OTHER" }, { "bad name": 1 }, { long: "a".repeat(201) },
      { nested: { a: 1 } }, { list: [1] }, { many: "a".repeat(200), more: "b".repeat(200), again: "c".repeat(200), still: "d".repeat(200), yet: "e".repeat(200),
        last: "f".repeat(200), over: "g".repeat(200), past: "h".repeat(200), end: "i".repeat(200), done: "j".repeat(200) }]) {
      await expect(record(runner, "X_Y", facts), JSON.stringify(facts).slice(0, 40)).rejects.toThrow("TEAM_ALARM_INVALID");
    }
    await expect(record(runner, "not a code", {})).rejects.toThrow("TEAM_ALARM_INVALID");
    // The writer measures the facts as the database does: exactly 2 KiB by its measure is kept, one byte more is refused by both.
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, at) => [`fact${String(at)}`, "x".repeat(200)]));
    const fill = 2048 - teamAlarmFactsBytes({ ...nine, last: "" });
    expect(fill).toBeGreaterThan(0);
    expect(teamAlarmFactsBytes({ ...nine, last: "y".repeat(fill) })).toBe(2048);
    expect(await record(runner, "EXACTLY_TWO_KIB", { ...nine, last: "y".repeat(fill) })).toBe("LISTED");
    await expect(record(runner, "EXACTLY_TWO_KIB", { ...nine, last: "y".repeat(fill + 1) })).rejects.toThrow("TEAM_ALARM_INVALID");
    const page = await read(owner);
    expect(page.money).toBe(true);
    expect(page.alarms.filter((alarm) => alarm.alarm === "FIXTURE_BURST").length).toBe(200);
    expect(page.counted).toContainEqual({ day: new Date().toISOString().slice(0, 10), alarm: "FIXTURE_BURST", count: 6 });
    expect(page.alarms.find((alarm) => alarm.alarm === "END_STEP_CEILING_REFUSED")).toMatchObject({ runId: run, source: "RUNNER",
      facts: { code: "STORY_COST_ENVELOPE_REACHED", runId: run, spentMicros: 1200, ceiling: "PAID_RESERVE" } });
    // A member allowed to read AI work sees no amount of money, and only while the reading is offered; a member never.
    const theirs = await read(reader);
    expect(theirs.money).toBe(false);
    expect(theirs.alarms.find((alarm) => alarm.alarm === "END_STEP_CEILING_REFUSED")!.facts).toEqual({ code: "STORY_COST_ENVELOPE_REACHED", runId: run, ceiling: "PAID_RESERVE" });
    await expect(read(reader, 1, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(read(member)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect((await read(owner, 90, false)).alarms.length).toBeGreaterThan(0);
    await expect(api.query("SELECT staff.read_team_alarms($1::jsonb,$2,91,true)", [owner.context, hash(owner.sessionId)])).rejects.toThrow("TEAM_ALARM_INPUT_INVALID");
  });

  it("rows never change and go only once they are 90 days old", async () => {
    const id = (await db().query("SELECT alarm_id FROM core.team_alarm WHERE alarm='END_STEP_CEILING_REFUSED' LIMIT 1")).rows[0].alarm_id as string;
    await expect(db().query("UPDATE core.team_alarm SET alarm='OTHER' WHERE alarm_id=$1", [id])).rejects.toThrow("TEAM_ALARM_APPEND_ONLY");
    await expect(db().query("DELETE FROM core.team_alarm WHERE alarm_id=$1", [id])).rejects.toThrow("TEAM_ALARM_APPEND_ONLY");
    await expect(db().query("TRUNCATE core.team_alarm")).rejects.toThrow();
    await seeded([["UPDATE core.team_alarm SET raised_at=now()-interval '91 days' WHERE alarm_id=$1", [id]],
      ["INSERT INTO core.team_alarm_day(day,alarm,listed,counted) VALUES ((now() AT TIME ZONE 'UTC')::date-91,'OLD_ALARM',1,3)", []]]);
    expect(await retireTeamAlarms(runner, 10)).toBe(1);
    expect((await db().query("SELECT count(*)::int AS n FROM core.team_alarm WHERE alarm_id=$1", [id])).rows[0].n).toBe(0);
    expect((await db().query("SELECT count(*)::int AS n FROM core.team_alarm_day WHERE alarm='OLD_ALARM'")).rows[0].n).toBe(0);
    expect(await retireTeamAlarms(runner, 10)).toBe(0);
    await expect(runner.query("SELECT core.retire_team_alarms(0)")).rejects.toThrow("TEAM_ALARM_RETIRE_INVALID");
  });

  it("the runner's own alarms reach the table through the sink, after their journal line, the skipped turn's and the waiver's among them", async () => {
    const writer = createTeamAlarmRowWriter({ pool: runner, source: "RUNNER" });
    setTeamAlarmSink(writer.sink);
    const run = randomUUID();
    try {
      alarmOwnErrorSkip(new TypedDomainError("PROVIDER_SENT_FORM_INVALID", "a message with a person's words"), { runId: run, step: "EXPANSION",
        callSiteKey: "EXPANSION:1", providerRef: "preview:glm-test", role: "MAKER", seatIndex: 0 });
      callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", { runId: run, subjectItemId: "item", callSiteKey: "PANEL" }, Object.assign(new Error("db down"), { code: "57P01" }), 1);
      await writer.drained();
    } finally {
      setTeamAlarmSink(null);
      writer.stop();
    }
    const rows = (await db().query("SELECT alarm, run_id::text, facts, source FROM core.team_alarm WHERE run_id=$1 ORDER BY raised_at", [run])).rows;
    expect(rows).toEqual([
      { alarm: "ONE_AI_SKIPPED_OWN_ERROR", run_id: run, source: "RUNNER", facts: expect.objectContaining({ code: expect.stringMatching(/^[A-Z][A-Z0-9_]+$/u), step: "EXPANSION", runId: run,
        callSiteKey: "EXPANSION:1", providerRef: "preview:glm-test", role: "MAKER", seatIndex: 0 }) },
      { alarm: "CALL_WAIVER_NOT_WRITTEN", run_id: run, source: "RUNNER", facts: { code: "57P01", runId: run, subjectItemId: "item", callSiteKey: "PANEL", attempts: 1 } }]);
    expect(JSON.stringify(rows)).not.toContain("person's words");
    expect(writer.dropped()).toEqual({ full: 0, tooLarge: 0, closed: 0, invalid: 0, database: 0 });
  });

  it("past 2,000 rows in a UTC day every name is counted, so a burst of many names cannot fill the table either", async () => {
    await runner.query("SELECT core.record_team_alarm('FIXTURE_MANY_'||(i % 10),NULL,'{}'::jsonb,'RUNNER') FROM generate_series(1,1900) AS i");
    const day = (await db().query("SELECT sum(listed)::int AS listed, sum(counted)::int AS counted FROM core.team_alarm_day WHERE day=(now() AT TIME ZONE 'UTC')::date")).rows[0];
    expect(day.listed).toBe(2000);
    expect(await record(runner, "ANOTHER_ALARM", { issues: 1 })).toBe("COUNTED");
    expect((await read(owner)).counted).toContainEqual({ day: new Date().toISOString().slice(0, 10), alarm: "ANOTHER_ALARM", count: 1 });
  });
});

describe("0257: replay", () => {
  it("applies a second time over itself and keeps its rows, its triggers and its guards", async () => {
    const before = (await db().query("SELECT count(*)::int AS n FROM core.team_alarm")).rows[0].n as number;
    const sql = await readFile(new URL("../../migrations/0257_failed_task_door_and_team_alarms.sql", import.meta.url), "utf8");
    await db().query(sql);
    expect((await db().query("SELECT count(*)::int AS n FROM core.team_alarm")).rows[0].n).toBe(before);
    expect((await list(owner, task.runId)).state).toBe("OPEN");
    await expect(db().query("UPDATE core.team_alarm SET alarm='OTHER'")).rejects.toThrow("TEAM_ALARM_APPEND_ONLY");
  });
});
