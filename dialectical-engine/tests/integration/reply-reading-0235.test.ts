// tests/integration/reply-reading-0235.test.ts
// Migration 0235 on real PostgreSQL, with the real content cipher: a person's "Help us fix problems" switch, off unless they turn it
// on, and the Owner's opening of one problem reply of their debate. The reply is sealed by the ledger's own writer under the debate's
// key; the Owner's door checks, writes the person's record and the staff audit row, and only then hands back the sealed reply, which
// opens under the debate's key; the confirmation asks again. Refusals: no staff authority, a staff member who is not the Owner, the
// person's switch off, the server's setting off, a healthy send, an unknown reply, a closed account, an erased debate. A switch-off
// waits for an opening that passed its checks, and is honoured at the confirmation. A report on a public debate runs its calls on
// someone else's run, so its replies are never opened. The reason is a code of a fixed list. The step applies a second time.
// Deleting the account takes its rows. Words and amounts are made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresReplyReadRepository, PostgresReplyReadingRepository, createPool, decryptContentForRun, withRunContentLease, type Pool } from "@debateai/db";
import { LedgerRepository } from "@debateai/ledger";
import type { AuditContextHasher, CryptoEnvelope } from "@debateai/crypto";
import { readFile } from "node:fs/promises";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";

let fixture: ContentRunFixture;
let api: Pool;
let person: Pool;
let runner: Pool;
const db = (): Pool => fixture.database.pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const audit = { hashSourceIp: async () => "ab".repeat(32), hashUserAgent: async () => "cd".repeat(32) } as unknown as AuditContextHasher;
const source = { ip: "198.51.100.35", userAgent: "reply-reading-test", requestId: randomUUID(), countryCode: "RO", mailLocale: "en" } as const;
const REPLY = "A reply only a model wrote, refused by its check";
const DETAIL = "The check's own words, quoting the reply: only a model wrote";
const REASON = "REFUSAL_UNCLEAR";
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];

type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let owner: Actor;
let delegate: Actor;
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

const reading = () => new PostgresReplyReadingRepository(person, audit);
const doors = () => new PostgresReplyReadRepository(api);
/** One opening through the Owner's door, with the team tools open for its operation. */
async function open(actor: Actor, artifactId: string, offered = true, reason = REASON) {
  const operationId = randomUUID();
  await authorizeStaffAlertFixture(db(), operationId);
  const alert = { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" } };
  const opened = await doors().open({ context: actor.context as never, tokenHash: hash(actor.sessionId), artifactId, reason, operationId, alert, offered });
  return { operationId, opened };
}
const confirm = (actor: Actor, operationId: string, offered = true) => doors().confirm({ context: actor.context as never, tokenHash: hash(actor.sessionId), operationId, offered });
const records = async (artifactId: string) => (await db().query("SELECT operation_id::text, user_id::text, run_id::text, staff_id::text, reason_code FROM identity.reply_read WHERE raw_artifact_id=$1", [artifactId])).rows;
const audits = async (artifactId: string) => (await db().query("SELECT operation_id::text, event_type, actor_staff_id::text, reason_code, ticket_ref FROM staff.audit_event WHERE ticket_ref=$1", [`reply-read:${artifactId}`])).rows;
const consentRow = async (userId: string) => (await db().query("SELECT enabled, on_at, off_at FROM identity.reply_read_consent WHERE user_id=$1", [userId])).rows[0] ?? null;
const auditEvents = async (userId: string, eventType: string) => (await db().query(
  `SELECT count(*)::int AS n FROM identity.audit_event WHERE actor_key_ref=(SELECT audit_token::text FROM identity."user" WHERE user_id=$1) AND event_type=$2`, [userId, eventType])).rows[0].n as number;
const opens = (sealed: CryptoEnvelope, runId: string, artifactId: string) =>
  withRunContentLease(db(), [runId], () => decryptContentForRun<{ rawText: string; parseErrorDetail: string | null }>(db(), runId, "ledger.raw_artifact", artifactId, sealed, null as never));

let runId: string;
let refused: string;
let healthy: string;

beforeAll(async () => {
  fixture = await startContentRunFixture("reply-reading");
  const login = async (name: string, roles: string) => {
    await db().query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
    const url = new URL(fixture.database.connectionString); url.username = name; url.password = `${name}-fixture-only`;
    return createPool(url.toString());
  };
  person = await login("reply_reading_person", "debateai_authorization_runtime");
  api = await login("reply_reading_api", "debateai_runtime,debateai_billing_runtime");
  runner = await login("reply_reading_runner", "debateai_runtime");
  owner = await staffActor(true);
  delegate = await staffActor(false);
  const tokenHash = hash();
  await db().query("UPDATE identity.session SET token_hash=$1 WHERE session_id=$2", [tokenHash, fixture.authSessionId]);
  personSession = { userId: fixture.userId, sessionId: fixture.authSessionId, tokenHash };
  runId = await fixture.createEncryptedRun("A question only a person wrote");
  refused = await send(runId, "FAILED");
  healthy = await send(runId, "OK", "PARSED");
}, 300_000);

afterAll(async () => {
  await Promise.all([person?.end(), api?.end(), runner?.end()]);
  await fixture?.stop();
});

describe("0235: who may reach the tables and the functions", () => {
  it("no login reads or writes a table; the person's three are the authorization login's, the Owner's two doors the billing role's", async () => {
    const may = async (role: string, signature: string) => (await db().query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0].ok as boolean;
    for (const pool of [person, api, runner]) {
      for (const table of ["identity.reply_read_consent", "identity.reply_read"]) await expect(pool.query(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toMatchObject({ code: "42501" });
    }
    for (const role of ROLES) {
      for (const signature of ["identity.read_reply_reading(jsonb)", "identity.switch_on_reply_reading(jsonb,jsonb)", "identity.switch_off_reply_reading(jsonb,jsonb)"]) {
        expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_authorization_runtime");
      }
      for (const signature of ["staff.open_reply_read(jsonb,text,uuid,text,uuid,jsonb,boolean)", "staff.confirm_reply_read(jsonb,text,uuid,boolean)"]) {
        expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_billing_runtime");
      }
      for (const signature of ["identity.reply_reading_state_internal(uuid)", "identity.reply_read_open_internal(uuid,uuid,text,uuid,boolean)",
        "identity.reply_read_sealed_internal(uuid,uuid,uuid)", "identity.reply_read_confirm_internal(uuid,uuid,boolean)"]) {
        expect(await may(role, signature), `${role} ${signature}`).toBe(false);
      }
    }
    // The request logins cannot reach the internal functions, so the sealed reply comes out of the doors only.
    await expect(api.query("SELECT identity.reply_read_sealed_internal($1,$2,$3)", [randomUUID(), randomUUID(), refused])).rejects.toMatchObject({ code: "42501" });
  });

  it("guards the tables: no TRUNCATE, an opening's record is never changed, a reason is a code of the fixed list and never text", async () => {
    for (const table of ["identity.reply_read_consent", "identity.reply_read"]) await expect(db().query(`TRUNCATE ${table}`)).rejects.toThrow();
    await expect(db().query("UPDATE identity.reply_read SET reason_code='OTHER'")).rejects.toThrow();
    const row = (reason: string) => db().query("INSERT INTO identity.reply_read(operation_id,user_id,run_id,raw_artifact_id,staff_id,reason_code) VALUES($1,$2,$3,$4,$5,$6)",
      [randomUUID(), fixture.userId, runId, refused, owner.staffId, reason]);
    for (const reason of ["The report check keeps refusing GLM", "cut_off", "", " OTHER"]) await expect(row(reason), reason).rejects.toMatchObject({ code: "23514" });
    // No column can hold free text: the record's columns are ids, a code and a time.
    expect((await db().query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='identity' AND table_name='reply_read' ORDER BY ordinal_position`)).rows)
      .toEqual([{ column_name: "operation_id", data_type: "uuid" }, { column_name: "user_id", data_type: "uuid" }, { column_name: "run_id", data_type: "uuid" },
        { column_name: "raw_artifact_id", data_type: "uuid" }, { column_name: "staff_id", data_type: "uuid" }, { column_name: "reason_code", data_type: "text" },
        { column_name: "read_at", data_type: "timestamp with time zone" }]);
    // A row of the consent table is either on since a time, or off since a time.
    await expect(db().query("INSERT INTO identity.reply_read_consent(user_id,enabled) VALUES($1,true)", [owner.userId])).rejects.toMatchObject({ code: "23514" });
  });
});

describe("0235: the person's own switch", () => {
  it("is off with no row; on only while offered and only for the session's own account; off always; each change in the person's own audit trail", async () => {
    expect(await reading().read(personSession)).toEqual({ state: "off", onSince: null, reads: 0, lastReadAt: null });
    expect(await consentRow(fixture.userId)).toBeNull();
    // The server does not offer it: refused, nothing written.
    await expect(reading().switchOn(personSession, false, source)).rejects.toThrow("REPLY_READING_NOT_OFFERED");
    expect(await consentRow(fixture.userId)).toBeNull();
    // Another account's id with this session's token: refused.
    await expect(reading().switchOn({ ...personSession, userId: owner.userId }, true, source)).rejects.toThrow("CONSUMER_SECURITY_INVALID");
    await expect(reading().read({ ...personSession, userId: owner.userId })).rejects.toThrow("CONSUMER_SECURITY_INVALID");
    await expect(reading().switchOn({ ...personSession, tokenHash: hash() }, true, source)).rejects.toThrow("CONSUMER_SECURITY_INVALID");
    expect(await consentRow(owner.userId)).toBeNull();
    const on = await reading().switchOn(personSession, true, source);
    expect(on.state).toBe("on");
    expect(Date.now() - Date.parse(on.onSince!)).toBeLessThan(60_000);
    expect(await auditEvents(fixture.userId, "identity.reply_reading.ON")).toBe(1);
    // On again changes nothing and writes no second event.
    expect((await reading().switchOn(personSession, true, source)).onSince).toBe(on.onSince);
    expect(await auditEvents(fixture.userId, "identity.reply_reading.ON")).toBe(1);
    expect(await reading().switchOff(personSession, source)).toMatchObject({ state: "off", onSince: null });
    expect(await auditEvents(fixture.userId, "identity.reply_reading.OFF")).toBe(1);
    expect(await consentRow(fixture.userId)).toMatchObject({ enabled: false });
    // Off with nothing on writes nothing more.
    await reading().switchOff(personSession, source);
    expect(await auditEvents(fixture.userId, "identity.reply_reading.OFF")).toBe(1);
  });
});

describe("0235: the Owner's opening", () => {
  it("refuses without staff authority, and refuses a staff member who is not the Owner, before anything is read", async () => {
    await expect(open({ ...owner, context: { ...owner.context, staffId: randomUUID() } }, refused)).rejects.toThrow();
    await expect(open(delegate, refused)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(confirm(delegate, randomUUID())).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(await records(refused)).toEqual([]);
    expect(await audits(refused)).toEqual([]);
  });

  it("refuses while the person's switch is off and opens nothing: no record, no audit row, nothing sealed handed back", async () => {
    expect((await consentRow(fixture.userId))?.enabled ?? false).toBe(false);
    const { opened } = await open(owner, refused);
    expect(opened).toEqual({ outcome: "NOT_ALLOWED" });
    expect(await records(refused)).toEqual([]);
    expect(await audits(refused)).toEqual([]);
  });

  it("refuses while the server does not offer the switch, a healthy send, an unknown reply, a closed account and an erased debate", async () => {
    await reading().switchOn(personSession, true, source);
    expect((await open(owner, refused, false)).opened).toEqual({ outcome: "NOT_OFFERED" });
    expect((await open(owner, healthy)).opened).toEqual({ outcome: "NOT_A_PROBLEM" });
    expect((await open(owner, randomUUID())).opened).toEqual({ outcome: "NOT_A_PROBLEM" });
    const erasure = randomUUID();
    await db().query("INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at) VALUES($1,$2,now(),now()+interval '30 days')", [erasure, fixture.userId]);
    expect((await open(owner, refused)).opened).toEqual({ outcome: "ACCOUNT_CLOSED" });
    await db().query("UPDATE identity.account_erasure_request SET cancelled_at=now() WHERE erasure_id=$1", [erasure]);
    const erasedRun = await fixture.createEncryptedRun("Another question only a person wrote");
    const erasedReply = await send(erasedRun, "TIMED_OUT");
    await fixture.eraseRunContent(erasedRun);
    expect((await open(owner, erasedReply)).opened).toEqual({ outcome: "DEBATE_GONE" });
    for (const artifact of [refused, healthy, erasedReply]) {
      expect(await records(artifact)).toEqual([]);
      expect(await audits(artifact)).toEqual([]);
    }
    for (const reason of ["no", "The report check keeps refusing GLM", "cut_off"]) {
      await expect(open(owner, refused, true, reason), reason).rejects.toMatchObject({ code: "22023", message: "REPLY_READ_INPUT_INVALID" });
    }
  });

  it("with the switch on: the record and the audit row are written, then the sealed reply opens under the debate's key, and the confirmation says yes", async () => {
    expect((await reading().read(personSession)).state).toBe("on");
    const { operationId, opened } = await open(owner, refused);
    expect(opened).toMatchObject({ outcome: "OPEN", runId, plain: null, parseStatus: "SCHEMA_FAILED" });
    if (opened.outcome !== "OPEN") throw new Error("NOT_OPENED");
    // Written down before the sealed reply came back: both rows are there, committed, with the reason and the reference.
    expect(await records(refused)).toEqual([{ operation_id: operationId, user_id: fixture.userId, run_id: runId, staff_id: owner.staffId, reason_code: REASON }]);
    expect(await audits(refused)).toEqual([{ operation_id: operationId, event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE",
      ticket_ref: `reply-read:${refused}` }]);
    expect(await opens(opened.sealed!, runId, refused)).toEqual({ rawText: REPLY, parseErrorDetail: DETAIL });
    expect(await confirm(owner, operationId)).toBe("OPEN");
    // Another staff member cannot confirm the Owner's opening.
    expect(await confirm(owner, randomUUID())).toBe("ACCOUNT_CLOSED");
    // The person sees how many times and when, nothing else.
    const seen = await reading().read(personSession);
    expect(seen).toMatchObject({ state: "on", reads: 1 });
    expect(Date.parse(seen.lastReadAt!)).toBeGreaterThan(Date.now() - 60_000);
    // Nothing a model wrote is in the record or the audit row.
    const stored = JSON.stringify([await records(refused), await audits(refused),
      (await db().query("SELECT * FROM staff.audit_event WHERE operation_id=$1", [operationId])).rows]);
    for (const words of [REPLY, DETAIL]) expect(stored).not.toContain(words);
  });

  it("honours a switch-off made while an opening runs: the switch-off waits for the checks' transaction, and the confirmation then says no", async () => {
    // An opening that passed its checks holds the person's switch row until its transaction ends.
    const held = await db().connect();
    const operationId = randomUUID();
    let switchedOff = false;
    try {
      await held.query("BEGIN");
      expect((await held.query("SELECT identity.reply_read_open_internal($1,$2,$3,$4,true) AS opened", [owner.staffId, refused, REASON, operationId])).rows[0].opened)
        .toMatchObject({ outcome: "OPEN" });
      const off = reading().switchOff(personSession, source).then((state) => { switchedOff = true; return state; });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(switchedOff).toBe(false);
      await held.query("COMMIT");
      expect((await off).state).toBe("off");
    } finally { held.release(); }
    expect(await confirm(owner, operationId)).toBe("NOT_ALLOWED");
    // On again after the opening began does not make that opening allowed.
    await reading().switchOn(personSession, true, source);
    expect(await confirm(owner, operationId)).toBe("NOT_ALLOWED");
    // And the server's setting is asked again too.
    const { operationId: later } = await open(owner, refused);
    expect(await confirm(owner, later, false)).toBe("NOT_OFFERED");
    expect(await confirm(owner, later)).toBe("OPEN");
  });

  it("never opens a reply of a report on a public debate, whose calls run on someone else's run, its backup's and its repair's included", async () => {
    expect((await consentRow(fixture.userId))?.enabled).toBe(true);
    for (const key of ["PUBLIC_REPORT:ANSWER_CHECK:1", "PUBLIC_REPORT:STORY:2", "PUBLIC_REPORT:ANSWER_CHECK:1:BACKUP", "REPAIR:STRUCTURE:PUBLIC_REPORT:ANSWER:1"]) {
      const carried = await send(runId, "FAILED", "SCHEMA_FAILED", key);
      expect((await open(owner, carried)).opened, key).toEqual({ outcome: "NOT_THEIRS" });
      expect(await records(carried), key).toEqual([]);
      expect(await audits(carried), key).toEqual([]);
    }
    // A private report's own check on the owner's own run stays openable.
    const own = await send(runId, "FAILED", "SCHEMA_FAILED", "INVESTIGATION_REPORT:STORY_CHECK:1");
    expect((await open(owner, own)).opened).toMatchObject({ outcome: "OPEN" });
  });

  it("hands a sealed reply only to an opening recorded in its own transaction", async () => {
    await expect(db().query("SELECT identity.reply_read_sealed_internal($1,$2,$3)", [randomUUID(), owner.staffId, refused])).rejects.toThrow("REPLY_READ_NOT_RECORDED");
    const [first] = await records(refused);
    await expect(db().query("SELECT identity.reply_read_sealed_internal($1,$2,$3)", [first!.operation_id, randomUUID(), refused])).rejects.toThrow("REPLY_READ_NOT_RECORDED");
  });
});

describe("0235: applied again", () => {
  it("applies a second time over itself and keeps its rows, its trigger and its guards", async () => {
    const before = (await db().query("SELECT count(*)::int AS n FROM identity.reply_read")).rows[0].n as number;
    const sql = await readFile(new URL("../../migrations/0235_reply_reading.sql", import.meta.url), "utf8");
    await db().query(sql);
    expect((await db().query("SELECT count(*)::int AS n FROM identity.reply_read")).rows[0].n).toBe(before);
    expect((await db().query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='identity.reply_read'::regclass AND tgname IN ('reply_read_immutable','reject_truncate') AND NOT tgisinternal")).rows[0].n).toBe(2);
    await expect(db().query("UPDATE identity.reply_read SET reason_code='OTHER'")).rejects.toThrow();
  });
});

describe("0235: an account's deletion", () => {
  it("takes the switch and the records of the account's debates with it, and nothing refuses the delete", async () => {
    const leaving = await staffActor(false);
    await db().query("INSERT INTO identity.reply_read_consent(user_id,enabled,on_at,changed_at) VALUES($1,true,now(),now())", [leaving.userId]);
    await db().query("INSERT INTO identity.reply_read(operation_id,user_id,run_id,raw_artifact_id,staff_id,reason_code) VALUES($1,$2,$3,$4,$5,$6)",
      [randomUUID(), leaving.userId, randomUUID(), randomUUID(), owner.staffId, REASON]);
    await db().query("DELETE FROM staff.privilege_session WHERE user_id=$1", [leaving.userId]);
    await db().query("DELETE FROM staff.subject WHERE user_id=$1", [leaving.userId]);
    await db().query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect(await consentRow(leaving.userId)).toBeNull();
    expect((await db().query("SELECT count(*)::int AS n FROM identity.reply_read WHERE user_id=$1", [leaving.userId])).rows[0].n).toBe(0);
  });
});
