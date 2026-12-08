// tests/integration/ai-work-reading-0235.test.ts
// Migration 0235 on real PostgreSQL, with the real content cipher: a person's "Help us improve", on with no row, and the team's
// opening of one AI reply. The reply is sealed by the ledger's own writer under the debate's key; the door checks who may read and
// what allows the opening, writes the opening's row and the staff audit row, and only then hands back the sealed reply and its facts,
// which open under the debate's key; the confirmation asks again. A run that is not public now opens only while its person's setting
// is on (no row included), and is refused while it is off or when it was turned off and on again while the opening ran: a paid-plan
// debate, and a Free debate with no ask row, no outcome yet, a refused or a failed one, or one taken down or held, and a dig not
// allowed onto a page. A published Free debate on its page, a dig allowed onto it, and a report call of a page public now open
// whatever the setting. Refused: no staff authority, a member the Owner did not allow (in the database), the server's setting off,
// an unknown reply, a closed account, an erased debate. The Owner gives and takes back "may read AI work" with a key proof, bound to
// the Owner's current designation. A member reads the AI problems only while the server offers the reading, and with no charge.
// The step applies a second time. Deleting the account takes its rows. Words and amounts are made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAiWorkReadRepository, PostgresImproveSettingRepository, createPool, decryptContentForRun, withRunContentLease, type Pool } from "@debateai/db";
import { LedgerRepository } from "@debateai/ledger";
import type { AuditContextHasher, CryptoEnvelope } from "@debateai/crypto";
import { canonicalAiWorkReaderBinding } from "../../apps/api/src/staff/ai-work-read.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";

let fixture: ContentRunFixture;
let api: Pool;
let person: Pool;
let runner: Pool;
const db = (): Pool => fixture.database.pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const audit = { hashSourceIp: async () => "ab".repeat(32), hashUserAgent: async () => "cd".repeat(32) } as unknown as AuditContextHasher;
const source = { ip: "198.51.100.35", userAgent: "ai-work-reading-test", requestId: randomUUID(), countryCode: "RO", mailLocale: "en" } as const;
const REPLY = "A reply only a model wrote, refused by its check";
const DETAIL = "The check's own words, quoting the reply: only a model wrote";
const envelope = () => ({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const PERSON_FUNCTIONS = ["identity.read_improve_setting(jsonb)", "identity.turn_off_improve_setting(jsonb,jsonb)", "identity.turn_on_improve_setting(jsonb,jsonb)"];
const DOORS = ["staff.read_ai_problems_v2(jsonb,text,integer,boolean)", "staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)", "staff.confirm_ai_work(jsonb,text,uuid,boolean)",
  "staff.read_ai_work_readers(jsonb,text)", "staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)"];
const INTERNAL = ["identity.ai_work_public_run_internal(uuid)", "identity.ai_work_basis_internal(uuid,uuid)", "identity.improve_setting_state_internal(uuid)", "identity.ai_work_open_internal(uuid,uuid,uuid,boolean)",
  "identity.ai_work_sealed_internal(uuid,uuid,uuid)", "identity.ai_work_confirm_internal(uuid,uuid,boolean)", "staff.ai_work_access_internal(jsonb,text)",
  "staff.ai_work_reader_body(jsonb)"];
const TABLES = ["identity.improve_setting", "identity.ai_work_opening", "staff.ai_work_reader"];

type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let owner: Actor;
/** A team member the Owner never allowed to read AI work. */
let member: Actor;
/** A team member the Owner allows during the test. */
let reader: Actor;
/** The person: the fixture's one account, with a session whose token hash the test knows. */
let personSession: Readonly<{ userId: string; sessionId: string; tokenHash: string }>;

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

/** One model call of `runId`: its reply sealed by the ledger's own writer under the debate's key, and its ledger row ending `outcome`. */
async function send(runId: string, outcome: "OK" | "FAILED" | "TIMED_OUT" | "REFUSED", parse: "PARSED" | "SCHEMA_FAILED" = "SCHEMA_FAILED",
  key = "INVESTIGATION_REPORT:ANSWER_CHECK:1"): Promise<string> {
  const artifactId = randomUUID(), attemptId = randomUUID();
  await new LedgerRepository(db()).appendRawArtifact({ artifactId, attemptId, runId, providerRef: "preview:glm-test", provider: "openai-compatible-http",
    model: "model-x", maker: "Maker X", modelVersion: "v1", rawText: REPLY, metadata: { finish_reason: "stop", token_ceiling: 8192 }, parseStatus: parse,
    parseError: parse === "SCHEMA_FAILED" ? DETAIL : null, inputHash: "1".repeat(64), contractHash: "2".repeat(64), contentHash: "3".repeat(64) });
  await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
      input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
    VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$5,'report-1','UNASSIGNED',$3,'preview:glm-test','input','contract',$4,now(),now())`,
    [runId, attemptId, outcome, artifactId, key]]]);
  return artifactId;
}
/** The plan a run was asked on, as the API stores it at the start. */
const asked = (runId: string, plan: "free" | "premium" | null) => seeded([["UPDATE core.run SET plan_tier=$2 WHERE run_id=$1", [runId, plan]]]);
/** 0137's record of a Free ask and how its publish ended: null for one still waiting. */
const freeAsk = (runId: string, outcome: "PUBLISHED" | "REFUSED" | null, publicationRef: string | null = null) =>
  seeded([[`INSERT INTO identity.free_public_ask(run_id,owner_ref,outcome,publication_ref,decided_at) VALUES($1,$2,$3::text,$4,CASE WHEN $3::text IS NULL THEN NULL ELSE now() END)`,
    [runId, fixture.ownerRef, outcome, publicationRef]]]);
/** A visibility event of a run, as 0039's publish and unpublish write one: PUBLISHED puts it on its page, PRIVATE takes it down. */
const visibility = (runId: string, publicationRef: string, state: "PUBLISHED" | "PRIVATE") =>
  seeded([[`INSERT INTO core.run_visibility_event(run_id,publication_ref,state,actor_audit_token,warning_version,occurred_at,at_seq)
    VALUES($1,$2,$3::text,gen_random_uuid(),CASE WHEN $3::text='PUBLISHED' THEN 'PUBLIC_INDEXED_V1' ELSE 'COPIES_MAY_PERSIST_V1' END,now(),
      (SELECT COALESCE(max(at_seq),0)+1 FROM core.run_visibility_event))`, [runId, publicationRef, state]]]);
/** A Free debate published by 0137's Free publish and on its page now. */
async function published(runId: string): Promise<string> {
  const publicationRef = randomUUID();
  await freeAsk(runId, "PUBLISHED", publicationRef);
  await visibility(runId, publicationRef, "PUBLISHED");
  return publicationRef;
}
/** A review's hide (0150) or its putting back. */
let reviewRevision = 0;
const review = (publicationRef: string, action: "HIDE" | "REPUBLISH") => seeded([[`INSERT INTO identity.public_review_event
    (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256) VALUES($1,$2,$3,$4,$5,$6)`,
  [publicationRef, ++reviewRevision, action, randomUUID(), randomUUID(), "e".repeat(64)]]]);
/** A dig's contribution to a public page and the check's outcome: null for one not settled yet. */
const contribution = (dig: string, root: string, outcome: "ALLOWED" | "REFUSED" | "UNAVAILABLE" | null) => seeded([[`INSERT INTO identity.public_contribution
    (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,outcome,checked_at) VALUES($1,$2,$3,$4,$4,$5::text,CASE WHEN $5::text IS NULL THEN NULL ELSE now() END)
  ON CONFLICT (dig_run_id) DO UPDATE SET outcome=EXCLUDED.outcome,checked_at=EXCLUDED.checked_at`, [dig, fixture.ownerRef, randomUUID(), root, outcome]]]);

const setting = () => new PostgresImproveSettingRepository(person, audit);
const doors = () => new PostgresAiWorkReadRepository(api);
/** One opening through the door, with the team tools open for its operation. */
async function open(actor: Actor, artifactId: string, offered = true) {
  const operationId = randomUUID();
  await authorizeStaffAlertFixture(db(), operationId);
  const alert = { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: envelope() };
  const opened = await doors().open({ context: actor.context as never, tokenHash: hash(actor.sessionId), artifactId, operationId, alert, offered });
  return { operationId, opened };
}
const confirm = (actor: Actor, operationId: string, offered = true) => doors().confirm({ context: actor.context as never, tokenHash: hash(actor.sessionId), operationId, offered });
const problems = (actor: Actor, offered = true) => api.query("SELECT staff.read_ai_problems_v2($1::jsonb,$2,7,$3) AS problems", [actor.context, hash(actor.sessionId), offered]);
const openings = async (artifactId: string) => (await db().query("SELECT operation_id::text, user_id::text, run_id::text, staff_id::text, basis FROM identity.ai_work_opening WHERE raw_artifact_id=$1 ORDER BY opened_at", [artifactId])).rows;
const audits = async (artifactId: string) => (await db().query("SELECT operation_id::text, event_type, actor_staff_id::text, subject_staff_id::text, reason_code, ticket_ref FROM staff.audit_event WHERE ticket_ref=$1 ORDER BY recorded_at", [`ai-work-read:${artifactId}`])).rows;
const settingRow = async (userId: string) => (await db().query("SELECT enabled, on_at, off_at FROM identity.improve_setting WHERE user_id=$1", [userId])).rows[0] ?? null;
const auditEvents = async (userId: string, eventType: string) => (await db().query(
  `SELECT count(*)::int AS n FROM identity.audit_event WHERE actor_key_ref=(SELECT audit_token::text FROM identity."user" WHERE user_id=$1) AND event_type=$2`, [userId, eventType])).rows[0].n as number;
const opens = (sealed: CryptoEnvelope, runId: string, artifactId: string) =>
  withRunContentLease(db(), [runId], () => decryptContentForRun<{ rawText: string; parseErrorDetail: string | null }>(db(), runId, "ledger.raw_artifact", artifactId, sealed, null as never));

/** The Owner's gift or taking back, with a proof stored as the key ceremony stores one, bound by the API's own binding. */
async function changeReader(actor: Actor, intent: "AI_WORK_READER_GIVE" | "AI_WORK_READER_TAKE_BACK", target: string, proofFor = intent) {
  const operationId = randomUUID();
  const binding = canonicalAiWorkReaderBinding({ action: proofFor, target_staff_id: target, operation_id: operationId });
  const proofId = randomUUID(), c = actor.context as { securityEpoch: number; grantRevision: number; accountSecurityEpoch: number };
  await db().query(`INSERT INTO staff.action_proof(proof_id,staff_id,user_id,ordinary_session_id,privilege_session_id,security_epoch,account_security_epoch,grant_revision,binding,credential_id,verified_at,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'fixture-key',now(),now()+interval '5 minutes')`,
    [proofId, actor.staffId, actor.userId, actor.sessionId, actor.privilegeId, c.securityEpoch, c.accountSecurityEpoch, c.grantRevision, binding]);
  await authorizeStaffAlertFixture(db(), operationId);
  return doors().change({ actor: actor.context as never, proof: { proofId, binding } as never, intent, targetStaffId: target, operationId,
    alertIntent: { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: envelope() } as never });
}

let paidRun: string;
let refused: string;
let healthy: string;
let freeRun: string;
let freeReply: string;
let freePage: string;

beforeAll(async () => {
  fixture = await startContentRunFixture("ai-work-reading");
  const login = async (name: string, roles: string) => {
    await db().query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
    const url = new URL(fixture.database.connectionString); url.username = name; url.password = `${name}-fixture-only`;
    return createPool(url.toString());
  };
  person = await login("ai_work_reading_person", "debateai_authorization_runtime");
  api = await login("ai_work_reading_api", "debateai_runtime,debateai_billing_runtime");
  runner = await login("ai_work_reading_runner", "debateai_runtime");
  owner = await staffActor(true);
  member = await staffActor(false);
  reader = await staffActor(false);
  const tokenHash = hash();
  await db().query("UPDATE identity.session SET token_hash=$1 WHERE session_id=$2", [tokenHash, fixture.authSessionId]);
  personSession = { userId: fixture.userId, sessionId: fixture.authSessionId, tokenHash };
  paidRun = await fixture.createEncryptedRun("A question only a person wrote");
  await asked(paidRun, "premium");
  refused = await send(paidRun, "FAILED");
  healthy = await send(paidRun, "OK", "PARSED");
  freeRun = await fixture.createEncryptedRun("A question asked on Free");
  await asked(freeRun, "free");
  freeReply = await send(freeRun, "REFUSED");
  freePage = await published(freeRun);
}, 300_000);

afterAll(async () => {
  await Promise.all([person?.end(), api?.end(), runner?.end()]);
  await fixture?.stop();
});

describe("0235: who may reach the tables and the functions", () => {
  it("no login reads or writes a table; the person's three are the authorization login's, the five doors the billing role's, the rest nobody's", async () => {
    const may = async (role: string, signature: string) => (await db().query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0].ok as boolean;
    for (const pool of [person, api, runner]) {
      for (const table of TABLES) await expect(pool.query(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toMatchObject({ code: "42501" });
    }
    for (const role of ROLES) {
      for (const signature of PERSON_FUNCTIONS) expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_authorization_runtime");
      for (const signature of DOORS) expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_billing_runtime");
      for (const signature of INTERNAL) expect(await may(role, signature), `${role} ${signature}`).toBe(false);
    }
    // The request logins cannot reach the internal functions, so a sealed reply comes out of the doors only.
    await expect(api.query("SELECT identity.ai_work_sealed_internal($1,$2,$3)", [randomUUID(), randomUUID(), refused])).rejects.toMatchObject({ code: "42501" });
  });

  it("guards the tables: no TRUNCATE, an opening's row is never changed, a gift is never deleted, an opening holds ids, a code and a time", async () => {
    for (const table of TABLES) await expect(db().query(`TRUNCATE ${table}`)).rejects.toThrow();
    await expect(db().query("UPDATE identity.ai_work_opening SET basis='FREE'")).rejects.toThrow();
    await expect(db().query("DELETE FROM staff.ai_work_reader")).rejects.toThrow();
    await expect(db().query("INSERT INTO identity.ai_work_opening(operation_id,user_id,run_id,raw_artifact_id,staff_id,basis) VALUES($1,$2,$3,$4,$5,'OWNER_SAID_SO')",
      [randomUUID(), fixture.userId, paidRun, refused, owner.staffId])).rejects.toMatchObject({ code: "23514" });
    expect((await db().query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='identity' AND table_name='ai_work_opening' ORDER BY ordinal_position`)).rows)
      .toEqual([{ column_name: "operation_id", data_type: "uuid" }, { column_name: "user_id", data_type: "uuid" }, { column_name: "run_id", data_type: "uuid" },
        { column_name: "raw_artifact_id", data_type: "uuid" }, { column_name: "staff_id", data_type: "uuid" }, { column_name: "basis", data_type: "text" },
        { column_name: "opened_at", data_type: "timestamp with time zone" }]);
    // A row of the setting is off since a time, or back on since a later time.
    await expect(db().query("INSERT INTO identity.improve_setting(user_id,enabled,off_at) VALUES($1,true,now())", [member.userId])).rejects.toMatchObject({ code: "23514" });
  });
});

describe("0235: the person's \"Help us improve\"", () => {
  it("is on with no row and shown to a person with a debate not public; not shown to one without any, who can still turn it off", async () => {
    expect(await settingRow(fixture.userId)).toBeNull();
    expect(await setting().read(personSession)).toEqual({ state: "on", offSince: null, shown: true });
    // A new buyer with no debate yet: the database does not show it (the Settings page does, from the plan), and off works.
    const buyer = await staffActor(false);
    const own = { userId: buyer.userId, sessionId: buyer.sessionId, tokenHash: hash(buyer.sessionId) };
    expect(await setting().read(own)).toEqual({ state: "on", offSince: null, shown: false });
    expect(await setting().turnOff(own, source)).toMatchObject({ state: "off", shown: true });
    expect(await settingRow(buyer.userId)).toMatchObject({ enabled: false });
  });

  it("refuses another account's id or a stale token; off always, on only while offered; each change in the person's own audit trail", async () => {
    await expect(setting().read({ ...personSession, userId: owner.userId })).rejects.toThrow("CONSUMER_SECURITY_INVALID");
    await expect(setting().turnOff({ ...personSession, userId: owner.userId }, source)).rejects.toThrow("CONSUMER_SECURITY_INVALID");
    await expect(setting().turnOff({ ...personSession, tokenHash: hash() }, source)).rejects.toThrow("CONSUMER_SECURITY_INVALID");
    expect(await settingRow(owner.userId)).toBeNull();
    // On with no row changes nothing and writes nothing.
    expect(await setting().turnOn(personSession, true, source)).toEqual({ state: "on", offSince: null, shown: true });
    expect(await settingRow(fixture.userId)).toBeNull();
    expect(await auditEvents(fixture.userId, "identity.improve_setting.ON")).toBe(0);
    const off = await setting().turnOff(personSession, source);
    expect(off.state).toBe("off");
    expect(Date.now() - Date.parse(off.offSince!)).toBeLessThan(60_000);
    expect(await auditEvents(fixture.userId, "identity.improve_setting.OFF")).toBe(1);
    // Off again writes nothing more.
    expect((await setting().turnOff(personSession, source)).offSince).toBe(off.offSince);
    expect(await auditEvents(fixture.userId, "identity.improve_setting.OFF")).toBe(1);
    // Back on only while the server offers the reading.
    await expect(setting().turnOn(personSession, false, source)).rejects.toThrow("IMPROVE_SETTING_NOT_OFFERED");
    expect(await settingRow(fixture.userId)).toMatchObject({ enabled: false });
    expect(await setting().turnOn(personSession, true, source)).toEqual({ state: "on", offSince: null, shown: true });
    expect(await auditEvents(fixture.userId, "identity.improve_setting.ON")).toBe(1);
    expect(await settingRow(fixture.userId)).toMatchObject({ enabled: true });
  });
});

describe("0235: the opening", () => {
  it("refuses without staff authority, and refuses a member the Owner did not allow inside the database, before anything is read", async () => {
    await expect(open({ ...owner, context: { ...owner.context, staffId: randomUUID() } }, refused)).rejects.toThrow();
    await expect(open(member, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(confirm(member, randomUUID())).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(problems(member)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(doors().readReaders(member.context as never, hash(member.sessionId))).rejects.toThrow();
    expect(await openings(refused)).toEqual([]);
    expect(await audits(refused)).toEqual([]);
  });

  it("a paid-plan debate with the setting on: the opening's row and the audit row first, then the sealed reply and its facts, and the confirmation", async () => {
    expect((await setting().read(personSession)).state).toBe("on");
    const { operationId, opened } = await open(owner, refused);
    expect(opened).toMatchObject({ outcome: "OPEN", basis: "PAID", runId: paidRun, plain: null });
    if (opened.outcome !== "OPEN") throw new Error("NOT_OPENED");
    expect(opened.facts).toMatchObject({ parseStatus: "SCHEMA_FAILED", finishReason: "stop", limit: 8192, site: "INVESTIGATION_REPORT:ANSWER_CHECK:1",
      model: "preview:glm-test", outcome: "FAILED" });
    expect(await openings(refused)).toEqual([{ operation_id: operationId, user_id: fixture.userId, run_id: paidRun, staff_id: owner.staffId, basis: "PAID" }]);
    expect(await audits(refused)).toEqual([{ operation_id: operationId, event_type: "GRANT", actor_staff_id: owner.staffId, subject_staff_id: owner.staffId,
      reason_code: "SECURITY_RESPONSE", ticket_ref: `ai-work-read:${refused}` }]);
    expect(await opens(opened.sealed!, paidRun, refused)).toEqual({ rawText: REPLY, parseErrorDetail: DETAIL });
    expect(await confirm(owner, operationId)).toBe("OPEN");
    // Nobody else's opening is confirmed by it.
    expect(await confirm(owner, randomUUID())).toBe("ACCOUNT_CLOSED");
    // Nothing a model wrote is in the opening's row or the audit row.
    const stored = JSON.stringify([await openings(refused), (await db().query("SELECT * FROM staff.audit_event WHERE operation_id=$1", [operationId])).rows]);
    for (const words of [REPLY, DETAIL]) expect(stored).not.toContain(words);
  });

  it("opens a healthy reply too", async () => {
    const { operationId, opened } = await open(owner, healthy);
    expect(opened).toMatchObject({ outcome: "OPEN", basis: "PAID", facts: { parseStatus: "PARSED", outcome: "OK" } });
    expect(await confirm(owner, operationId)).toBe("OPEN");
  });

  it("with the setting off: a paid-plan debate is refused and nothing written; a published Free debate on its page and its report calls open", async () => {
    await setting().turnOff(personSession, source);
    const before = await audits(refused);
    expect((await open(owner, refused)).opened).toEqual({ outcome: "TURNED_OFF" });
    expect(await audits(refused)).toEqual(before);
    const free = await open(owner, freeReply);
    expect(free.opened).toMatchObject({ outcome: "OPEN", basis: "FREE", runId: freeRun });
    expect(await confirm(owner, free.operationId)).toBe("OPEN");
    for (const key of ["PUBLIC_REPORT:ANSWER_CHECK:1", "PUBLIC_REPORT:ANSWER_CHECK:1:BACKUP", "REPAIR:STRUCTURE:PUBLIC_REPORT:ANSWER:1"]) {
      const carried = await send(freeRun, "FAILED", "SCHEMA_FAILED", key);
      const report = await open(owner, carried);
      expect(report.opened, key).toMatchObject({ outcome: "OPEN", basis: "PUBLIC_REPORT" });
      expect(await confirm(owner, report.operationId), key).toBe("OPEN");
      // A report call on a run whose page is not public is the run's person's to allow.
      const unpublished = await send(paidRun, "FAILED", "SCHEMA_FAILED", key);
      expect((await open(owner, unpublished)).opened, key).toEqual({ outcome: "TURNED_OFF" });
    }
    await setting().turnOn(personSession, true, source);
  });

  it("a Free debate that is not public obeys the switch: no ask row, an ask still waiting, a refused one, a failed one", async () => {
    const cases: Array<readonly [string, (runId: string) => Promise<void>]> = [
      ["no ask row (asked before the Free publish)", async () => {}],
      ["an ask still waiting", async (runId) => { await freeAsk(runId, null); }],
      ["refused by the check", async (runId) => { await freeAsk(runId, "REFUSED"); }],
      ["failed", async (runId) => {
        await freeAsk(runId, null);
        await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
          VALUES ($1,$2,'row','[]'::jsonb,$3,'FAILED','RUNNER_EXECUTION_FAILED:PROVIDER',ledger.allocate_sequence())`, [randomUUID(), runId, randomUUID()]]]);
      }]
    ];
    for (const [name, make] of cases) {
      const run = await fixture.createEncryptedRun(`A Free question: ${name}`);
      await asked(run, "free");
      await make(run);
      const reply = await send(run, "FAILED");
      await setting().turnOff(personSession, source);
      expect((await open(owner, reply)).opened, name).toEqual({ outcome: "TURNED_OFF" });
      await setting().turnOn(personSession, true, source);
      expect((await open(owner, reply)).opened, name).toMatchObject({ outcome: "OPEN", basis: "PAID" });
    }
  });

  it("a published Free debate taken down or held by a review is no longer public: the switch decides, at the opening and at the confirmation", async () => {
    const run = await fixture.createEncryptedRun("A Free question published, then taken down");
    await asked(run, "free");
    const page = await published(run);
    const reply = await send(run, "FAILED");
    const report = await send(run, "FAILED", "SCHEMA_FAILED", "PUBLIC_REPORT:STORY:1");
    await setting().turnOff(personSession, source);
    expect((await open(owner, reply)).opened).toMatchObject({ outcome: "OPEN", basis: "FREE" });
    // Held by a review: neither the debate nor its report call is public.
    const early = await open(owner, reply);
    await review(page, "HIDE");
    expect((await open(owner, reply)).opened).toEqual({ outcome: "TURNED_OFF" });
    expect((await open(owner, report)).opened).toEqual({ outcome: "TURNED_OFF" });
    expect(await confirm(owner, early.operationId)).toBe("TURNED_OFF");
    await review(page, "REPUBLISH");
    expect((await open(owner, report)).opened).toMatchObject({ outcome: "OPEN", basis: "PUBLIC_REPORT" });
    // Taken down (0190's takedown and the owner's unpublish write a PRIVATE event).
    const before = await open(owner, report);
    await visibility(run, page, "PRIVATE");
    expect((await open(owner, reply)).opened).toEqual({ outcome: "TURNED_OFF" });
    expect((await open(owner, report)).opened).toEqual({ outcome: "TURNED_OFF" });
    expect(await confirm(owner, before.operationId)).toBe("TURNED_OFF");
    await setting().turnOn(personSession, true, source);
    expect((await open(owner, reply)).opened).toMatchObject({ outcome: "OPEN", basis: "PAID" });
  });

  it("a dig on a published Free debate opens only when the check allowed it onto the page; otherwise its own person's switch decides", async () => {
    const dig = await fixture.createEncryptedRun("A dig into a public Free debate");
    await asked(dig, "free");
    const reply = await send(dig, "FAILED");
    await setting().turnOff(personSession, source);
    // No contribution row: a private dig, not on any page.
    expect((await open(owner, reply)).opened).toEqual({ outcome: "TURNED_OFF" });
    for (const outcome of [null, "UNAVAILABLE", "REFUSED"] as const) {
      await contribution(dig, freeRun, outcome);
      expect((await open(owner, reply)).opened, String(outcome)).toEqual({ outcome: "TURNED_OFF" });
    }
    await contribution(dig, freeRun, "ALLOWED");
    const allowed = await open(owner, reply);
    expect(allowed.opened).toMatchObject({ outcome: "OPEN", basis: "FREE" });
    // The check's outcome changing to unavailable meanwhile (0190 sets it when a page is deleted) is honoured at the confirmation.
    await contribution(dig, freeRun, "UNAVAILABLE");
    expect(await confirm(owner, allowed.operationId)).toBe("TURNED_OFF");
    await setting().turnOn(personSession, true, source);
    expect((await open(owner, reply)).opened).toMatchObject({ outcome: "OPEN", basis: "PAID" });
  });

  it("shows the switch to a person with a run that is not public, and not to one whose only debate is public", async () => {
    const fan = await staffActor(false);
    const own = { userId: fan.userId, sessionId: fan.sessionId, tokenHash: hash(fan.sessionId) };
    const fanOwner = (await db().query('SELECT owner_ref::text AS owner_ref FROM identity."user" WHERE user_id=$1', [fan.userId])).rows[0].owner_ref as string;
    // For this test only, the published Free debate is named as the fan's one run too.
    await seeded([["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES($1,$2,(SELECT COALESCE(max(at_seq),0)+1 FROM core.run_ownership_event))", [freeRun, fanOwner]]]);
    try {
      expect((await setting().read(own)).shown).toBe(false);
      await visibility(freeRun, freePage, "PRIVATE");
      expect((await setting().read(own)).shown).toBe(true);
      await visibility(freeRun, freePage, "PUBLISHED");
      expect((await setting().read(own)).shown).toBe(false);
    } finally {
      await seeded([["DELETE FROM core.run_ownership_event WHERE run_id=$1 AND owner_ref=$2", [freeRun, fanOwner]]]);
    }
  });

  it("treats a run whose plan is not stored as paid", async () => {
    const unknown = await fixture.createEncryptedRun("A question from before plans were stored");
    await asked(unknown, null);
    const reply = await send(unknown, "TIMED_OUT");
    await setting().turnOff(personSession, source);
    expect((await open(owner, reply)).opened).toEqual({ outcome: "TURNED_OFF" });
    await setting().turnOn(personSession, true, source);
    expect((await open(owner, reply)).opened).toMatchObject({ outcome: "OPEN", basis: "PAID" });
  });

  it("opens with no setting row at all: a published Free debate, and a paid-plan one (on by default)", async () => {
    await db().query("DELETE FROM identity.improve_setting WHERE user_id=$1", [fixture.userId]);
    expect(await settingRow(fixture.userId)).toBeNull();
    expect((await open(owner, freeReply)).opened).toMatchObject({ outcome: "OPEN", basis: "FREE" });
    expect((await open(owner, refused)).opened).toMatchObject({ outcome: "OPEN", basis: "PAID" });
  });

  it("refuses while the server does not offer it, an unknown reply, a closed account and an erased debate, and writes nothing", async () => {
    expect((await open(owner, refused, false)).opened).toEqual({ outcome: "NOT_OFFERED" });
    expect((await open(owner, randomUUID())).opened).toEqual({ outcome: "NOT_AI_WORK" });
    const erasure = randomUUID();
    await db().query("INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at) VALUES($1,$2,now(),now()+interval '30 days')", [erasure, fixture.userId]);
    expect((await open(owner, refused)).opened).toEqual({ outcome: "ACCOUNT_CLOSED" });
    expect((await open(owner, freeReply)).opened).toEqual({ outcome: "ACCOUNT_CLOSED" });
    await db().query("UPDATE identity.account_erasure_request SET cancelled_at=now() WHERE erasure_id=$1", [erasure]);
    const erasedRun = await fixture.createEncryptedRun("Another question only a person wrote");
    const erasedReply = await send(erasedRun, "TIMED_OUT");
    await fixture.eraseRunContent(erasedRun);
    expect((await open(owner, erasedReply)).opened).toEqual({ outcome: "DEBATE_GONE" });
    expect(await openings(erasedReply)).toEqual([]);
    expect(await audits(erasedReply)).toEqual([]);
  });

  it("honours an off, and an off then on, made while an opening runs: the change waits for the checks' transaction, and the confirmation says no", async () => {
    for (const thenOn of [false, true]) {
      expect((await setting().read(personSession)).state).toBe("on");
      const held = await db().connect();
      const operationId = randomUUID();
      let changed = false;
      try {
        await held.query("BEGIN");
        expect((await held.query("SELECT identity.ai_work_open_internal($1,$2,$3,true) AS opened", [owner.staffId, refused, operationId])).rows[0].opened)
          .toMatchObject({ outcome: "OPEN", basis: "PAID" });
        const off = setting().turnOff(personSession, source).then((state) => { changed = true; return state; });
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(changed).toBe(false);
        await held.query("COMMIT");
        expect((await off).state).toBe("off");
      } finally { held.release(); }
      if (thenOn) await setting().turnOn(personSession, true, source);
      expect(await confirm(owner, operationId), `then on: ${String(thenOn)}`).toBe("TURNED_OFF");
      if (!thenOn) await setting().turnOn(personSession, true, source);
    }
    // And the server's setting is asked again too.
    const { operationId: later } = await open(owner, refused);
    expect(await confirm(owner, later, false)).toBe("NOT_OFFERED");
    expect(await confirm(owner, later)).toBe("OPEN");
  });

  it("hands a sealed reply only to an opening written in its own transaction, by the same staff member", async () => {
    await expect(db().query("SELECT identity.ai_work_sealed_internal($1,$2,$3)", [randomUUID(), owner.staffId, refused])).rejects.toThrow("AI_WORK_NOT_RECORDED");
    const [first] = await openings(refused);
    await expect(db().query("SELECT identity.ai_work_sealed_internal($1,$2,$3)", [first!.operation_id, randomUUID(), refused])).rejects.toThrow("AI_WORK_NOT_RECORDED");
  });
});

/** Makes `actor` the Owner, as an Owner's recovery does: a new designation row, the old one made inactive; its context read again. */
async function designate(actor: Actor): Promise<Actor> {
  await db().query("UPDATE staff.owner_designation SET active=false WHERE active");
  await db().query("INSERT INTO staff.owner_designation(staff_id) VALUES($1)", [actor.staffId]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [actor.userId, actor.sessionId, hash(actor.privilegeId)])).rows[0].context as Record<string, unknown>;
  return { ...actor, context };
}
const charges = (answer: Record<string, unknown>) => [...(answer.lines as Array<Record<string, unknown>>), ...(answer.latest as Array<Record<string, unknown>>)]
  .filter((row) => "charge_micros" in row).length;

describe("0235: who may read AI work", () => {
  it("the Owner's list names every active member but the Owner; the Owner gives it with the key, and the member then reads", async () => {
    const before = await doors().readReaders(owner.context as never, hash(owner.sessionId));
    expect(before.map((row) => row.staffId)).toEqual(expect.arrayContaining([member.staffId, reader.staffId]));
    expect(before.map((row) => row.staffId)).not.toContain(owner.staffId);
    expect(before.every((row) => row.since === null && /^staff-[0-9a-f]{32}$/u.test(row.pseudonym))).toBe(true);
    // A proof made for another change opens nothing; a member cannot give; the Owner cannot be given it.
    await expect(changeReader(owner, "AI_WORK_READER_GIVE", reader.staffId, "AI_WORK_READER_TAKE_BACK")).rejects.toThrow("STAFF_PROOF_INVALID");
    await expect(changeReader(member, "AI_WORK_READER_GIVE", reader.staffId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(changeReader(owner, "AI_WORK_READER_GIVE", owner.staffId)).rejects.toThrow("STAFF_TARGET_INVALID");
    await expect(changeReader(owner, "AI_WORK_READER_TAKE_BACK", reader.staffId)).rejects.toThrow("AI_WORK_READER_NOT_GIVEN");
    await expect(open(reader, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    const receipt = await changeReader(owner, "AI_WORK_READER_GIVE", reader.staffId);
    expect(receipt.outcome).toBe("COMPLETED");
    expect((await db().query("SELECT event_type, reason_code, ticket_ref, subject_staff_id::text FROM staff.audit_event WHERE operation_id=$1", [receipt.operationId])).rows)
      .toEqual([{ event_type: "GRANT", reason_code: "GRANT_CHANGE", ticket_ref: "ai-work-reader:give", subject_staff_id: reader.staffId }]);
    await expect(changeReader(owner, "AI_WORK_READER_GIVE", reader.staffId)).rejects.toThrow("AI_WORK_READER_ALREADY");
    expect((await doors().readReaders(owner.context as never, hash(owner.sessionId))).find((row) => row.staffId === reader.staffId)?.since).not.toBeNull();
    const { operationId, opened } = await open(reader, refused);
    expect(opened).toMatchObject({ outcome: "OPEN", basis: "PAID" });
    expect(await confirm(reader, operationId)).toBe("OPEN");
    expect((await audits(refused)).at(-1)).toMatchObject({ operation_id: operationId, actor_staff_id: reader.staffId });
    // The Owner's list stays the Owner's.
    await expect(doors().readReaders(reader.context as never, hash(reader.sessionId))).rejects.toThrow();
  });

  it("the AI problems: the Owner always and with every charge; a member only while the server offers the reading, and with no charge", async () => {
    const owners = (await problems(owner, false)).rows[0].problems as Record<string, unknown>;
    expect(owners.money).toBe(true);
    expect(charges(owners)).toBe((owners.lines as unknown[]).length + (owners.latest as unknown[]).length);
    expect((owners.latest as unknown[]).length).toBeGreaterThan(0);
    await expect(problems(reader, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    const readers = (await problems(reader, true)).rows[0].problems as Record<string, unknown>;
    expect(readers.money).toBe(false);
    expect(charges(readers)).toBe(0);
    expect((readers.latest as unknown[]).length).toBe((owners.latest as unknown[]).length);
    expect(JSON.stringify(readers)).not.toContain("charge_micros");
  });

  it("taking it back stops the member at once, an opening under way included", async () => {
    const { operationId } = await open(reader, refused);
    const back = await changeReader(owner, "AI_WORK_READER_TAKE_BACK", reader.staffId);
    expect((await db().query("SELECT ticket_ref FROM staff.audit_event WHERE operation_id=$1", [back.operationId])).rows).toEqual([{ ticket_ref: "ai-work-reader:take-back" }]);
    await expect(confirm(reader, operationId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(open(reader, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(problems(reader)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
  });

  it("a gift counts only under the designation it was given in: A gives to M, B becomes Owner, then A again; the Owner of the day takes back any gift", async () => {
    let a = owner;
    await changeReader(a, "AI_WORK_READER_GIVE", reader.staffId);
    expect((await open(reader, refused)).opened).toMatchObject({ outcome: "OPEN" });
    const b = await staffActor(true);
    await expect(open(reader, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    a = await designate(a);
    // A is Owner again under a new designation: A's old gift does not come back.
    await expect(open(reader, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect((await doors().readReaders(a.context as never, hash(a.sessionId))).find((row) => row.staffId === reader.staffId)?.since).toBeNull();
    await changeReader(a, "AI_WORK_READER_GIVE", reader.staffId);
    expect((await open(reader, refused)).opened).toMatchObject({ outcome: "OPEN" });
    // B is Owner again: B can take back A's gift, which counts for nothing under B; nothing is left to take back after.
    const b2 = await designate(b);
    await expect(open(reader, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect((await changeReader(b2, "AI_WORK_READER_TAKE_BACK", reader.staffId)).outcome).toBe("COMPLETED");
    await expect(changeReader(b2, "AI_WORK_READER_TAKE_BACK", reader.staffId)).rejects.toThrow("AI_WORK_READER_NOT_GIVEN");
    expect((await db().query("SELECT count(*)::int AS n FROM staff.ai_work_reader WHERE staff_id=$1 AND revoked_at IS NULL", [reader.staffId])).rows[0].n).toBe(0);
    // B gives; then A again: B's gift is set aside by A's own, which A may give at once.
    await changeReader(b2, "AI_WORK_READER_GIVE", reader.staffId);
    expect((await open(reader, refused)).opened).toMatchObject({ outcome: "OPEN" });
    a = await designate(a);
    await expect(open(reader, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await changeReader(a, "AI_WORK_READER_GIVE", reader.staffId);
    expect((await open(reader, refused)).opened).toMatchObject({ outcome: "OPEN" });
    // A disabled member may not read, whatever the gift.
    await seeded([["UPDATE staff.subject SET state='DISABLED',capabilities='{}' WHERE staff_id=$1", [reader.staffId]]]);
    await expect(open(reader, refused)).rejects.toThrow();
  });
});

describe("0235: applied again", () => {
  it("applies a second time over itself and keeps its rows, its triggers and its guards", async () => {
    const count = async () => (await db().query("SELECT (SELECT count(*) FROM identity.ai_work_opening)::int AS openings, (SELECT count(*) FROM staff.ai_work_reader)::int AS readers, (SELECT count(*) FROM identity.improve_setting)::int AS settings")).rows[0];
    const before = await count();
    const sql = await readFile(new URL("../../migrations/0235_ai_work_reading.sql", import.meta.url), "utf8");
    await db().query(sql);
    expect(await count()).toEqual(before);
    expect((await db().query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='identity.ai_work_opening'::regclass AND tgname IN ('ai_work_opening_immutable','reject_truncate') AND NOT tgisinternal")).rows[0].n).toBe(2);
    await expect(db().query("UPDATE identity.ai_work_opening SET basis='FREE'")).rejects.toThrow();
    await expect(db().query("DELETE FROM staff.ai_work_reader")).rejects.toThrow();
  });
});

describe("0235: an account's deletion", () => {
  it("takes the setting and the openings of the account's debates with it, and nothing refuses the delete", async () => {
    const leaving = await staffActor(false);
    await db().query("INSERT INTO identity.improve_setting(user_id,enabled,off_at,changed_at) VALUES($1,false,now(),now())", [leaving.userId]);
    await db().query("INSERT INTO identity.ai_work_opening(operation_id,user_id,run_id,raw_artifact_id,staff_id,basis) VALUES($1,$2,$3,$4,$5,'PAID')",
      [randomUUID(), leaving.userId, randomUUID(), randomUUID(), owner.staffId]);
    await db().query("DELETE FROM staff.privilege_session WHERE user_id=$1", [leaving.userId]);
    await db().query("DELETE FROM staff.subject WHERE user_id=$1", [leaving.userId]);
    await db().query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect(await settingRow(leaving.userId)).toBeNull();
    expect((await db().query("SELECT count(*)::int AS n FROM identity.ai_work_opening WHERE user_id=$1", [leaving.userId])).rows[0].n).toBe(0);
  });
});
