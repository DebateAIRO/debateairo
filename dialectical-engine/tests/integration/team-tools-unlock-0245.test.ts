import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool, migrate, PostgresToolsUnlockAlertRepository, PostgresToolsUnlockRepository, type Pool } from "@debateai/db";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0245, the key touch unlocks the team tools, on real Postgres through the logins' own grants: the API's request login (the member's
 * note and read), a runner-shaped login, the cross-account marker's login (the note's audit row, outside any request) and the
 * administrator (root's take). Time is the database's; a test moves a note in time by hand, with its guard set aside for that one
 * write. Made-up members, sessions and alert envelopes; no key is touched and no unlock is started here.
 */
let database: TestDatabase, api: Pool, runner: Pool, marker: Pool;
let notes: PostgresToolsUnlockRepository, alerts: PostgresToolsUnlockAlertRepository;
type Member = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; token: string; context: Record<string, unknown> }>;
const hash = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const envelope = () => ({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });
const REQUEST = "SELECT staff.request_tools_unlock($1::jsonb,$2) AS value";
const TAKE = "SELECT staff.take_tools_unlock_request() AS value";
const take = async () => (await database.pool.query<{ value: Record<string, unknown> }>(TAKE)).rows[0]!.value;
const noteRows = async (staffId: string) => (await database.pool.query<{ request_id: string; operation_id: string; taken: boolean; alerted: boolean }>(
  "SELECT request_id,operation_id,taken_at IS NOT NULL AS taken,alerted_at IS NOT NULL AS alerted FROM staff.tools_unlock_request WHERE staff_id=$1 ORDER BY requested_at",
  [staffId])).rows;

/** Writes by hand, with the table's triggers set aside for this one statement (a note's times are its guard's to keep otherwise). */
async function byHand(sql: string, values: readonly unknown[] = []): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("SET session_replication_role = replica");
    await client.query(sql, [...values]);
  } finally {
    await client.query("SET session_replication_role = DEFAULT");
    client.release();
  }
}
/** Every earlier test's notes two days back: none waits, none is starting, none counts today. */
const clearBoard = () => byHand(`UPDATE staff.tools_unlock_request SET requested_at=requested_at-interval '2 days',
  taken_at=taken_at-interval '2 days',alerted_at=alerted_at-interval '2 days'`);

/** An active team member (not the Owner) with a current staff session the key opened `touchedMinutesAgo` minutes ago. */
async function member(touchedMinutesAgo = 0): Promise<Member> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = database.pool;
  await q.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), userId]);
  await q.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await q.query(`INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())`, [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId, ["TEAM_READ", "AUDIT_READ"]]);
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,created_at,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()-make_interval(mins=>$7::int),now()+interval '15 minutes',now()+interval '2 hours')`,
  [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId), touchedMinutesAgo]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context;
  expect(context).not.toBeNull();
  return { userId, sessionId, staffId, privilegeId, token: hash(sessionId), context };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  const login = async (name: string, roles: string) => {
    await database.pool.query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
    const u = new URL(database.connectionString); u.username = name; u.password = `${name}-fixture-only`;
    return createPool(u.toString());
  };
  api = await login("tools_unlock_api", "debateai_runtime,debateai_billing_runtime");
  runner = await login("tools_unlock_runner", "debateai_runtime");
  marker = await login("tools_unlock_marker", "debateai_runtime,debateai_rls_all_accounts");
  notes = new PostgresToolsUnlockRepository(api);
  alerts = new PostgresToolsUnlockAlertRepository(marker);
}, 180_000);
afterAll(async () => { await Promise.all([api?.end(), runner?.end(), marker?.end()]); await database?.stop(); });
beforeEach(async () => { await clearBoard(); });

describe("who may reach the step's functions", () => {
  it("the member's two doors are the API request login's alone, the audit row's two the marker's, and root's take no login's", async () => {
    const m = await member();
    for (const pool of [runner, marker]) {
      await expect(pool.query(REQUEST, [m.context, m.token])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT staff.read_tools_unlock($1::jsonb,$2)", [m.context, m.token])).rejects.toMatchObject({ code: "42501" });
    }
    for (const pool of [api, runner]) {
      await expect(pool.query("SELECT staff.read_tools_unlock_unalerted(3)")).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT staff.record_tools_unlock_alert($1::uuid,$2::jsonb)", [randomUUID(), {}])).rejects.toMatchObject({ code: "42501" });
    }
    for (const pool of [api, runner, marker]) {
      await expect(pool.query(TAKE)).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT staff.tools_unlock_standing_internal(now())")).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT count(*) FROM staff.tools_unlock_request")).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("a member's note", () => {
  it("a fresh touch writes one note; asking again while it waits writes none; the page reads it waiting", async () => {
    const m = await member();
    expect(await notes.request(m.context as never, m.token)).toBe("REQUESTED");
    expect(await notes.request(m.context as never, m.token)).toBe("PENDING");
    // Another member's ask while it waits writes none either: one note at a time.
    const other = await member();
    expect(await notes.request(other.context as never, other.token)).toBe("PENDING");
    expect(await noteRows(m.staffId)).toHaveLength(1);
    expect(await noteRows(other.staffId)).toHaveLength(0);
    const read = await notes.read(m.context as never, m.token);
    expect(read).toMatchObject({ pending: true, startedAt: null, until: null, usedToday: 0, dayLimit: 10 });
  });

  it("a touch older than 5 minutes is refused (TOOLS_UNLOCK_TOUCH_STALE) and writes nothing", async () => {
    const stale = await member(6);
    await expect(api.query(REQUEST, [stale.context, stale.token])).rejects.toMatchObject({ code: "P0001", message: "TOOLS_UNLOCK_TOUCH_STALE" });
    expect(await noteRows(stale.staffId)).toEqual([]);
    const fresh = await member(4);
    expect(await notes.request(fresh.context as never, fresh.token)).toBe("REQUESTED");
  });

  it("a disabled member, an ended session, a wrong session token and a context the database does not hold are refused, with nothing written", async () => {
    const disabled = await member();
    await database.pool.query("UPDATE staff.subject SET state='DISABLED' WHERE staff_id=$1", [disabled.staffId]);
    const ended = await member();
    await database.pool.query("UPDATE staff.privilege_session SET revoked_at=now() WHERE privilege_session_id=$1", [ended.privilegeId]);
    const m = await member();
    for (const [context, token] of [[disabled.context, disabled.token], [ended.context, ended.token], [m.context, hash("another session")],
      [{ ...m.context, designation: "OWNER" }, m.token], [{ ...m.context, staffId: disabled.staffId }, m.token]] as const) {
      await expect(api.query(REQUEST, [context, token])).rejects.toMatchObject({ code: "42501", message: "STAFF_AUTHORITY_INVALID" });
      await expect(api.query("SELECT staff.read_tools_unlock($1::jsonb,$2)", [context, token])).rejects.toMatchObject({ code: "42501" });
    }
    for (const someone of [disabled, ended, m]) expect(await noteRows(someone.staffId)).toEqual([]);
  });
});

describe("root's take", () => {
  it("takes the waiting note once; while its hour starts nothing more is taken or written; the page reads the hour's end", async () => {
    const m = await member();
    await notes.request(m.context as never, m.token);
    const taken = await take();
    expect(taken).toMatchObject({ outcome: "TAKEN", requestId: (await noteRows(m.staffId))[0]!.request_id, usedToday: 1, dayLimit: 10 });
    expect(await take()).toEqual({ outcome: "STARTING" });
    expect(await notes.request(m.context as never, m.token)).toBe("STARTING");
    expect(await noteRows(m.staffId)).toMatchObject([{ taken: true, alerted: false }]);
    const read = await notes.read(m.context as never, m.token);
    expect(read.pending).toBe(false);
    expect(read.startedAt).toBeInstanceOf(Date);
    expect(read.until!.getTime() - read.startedAt!.getTime()).toBe(60 * 60 * 1000);
    expect(read.usedToday).toBe(1);
  });

  it("no note, or a note older than 2 minutes, is NO_REQUEST and nothing is taken", async () => {
    expect(await take()).toEqual({ outcome: "NO_REQUEST" });
    const m = await member();
    await notes.request(m.context as never, m.token);
    await byHand("UPDATE staff.tools_unlock_request SET requested_at=requested_at-interval '3 minutes' WHERE staff_id=$1", [m.staffId]);
    expect(await take()).toEqual({ outcome: "NO_REQUEST" });
    expect(await noteRows(m.staffId)).toMatchObject([{ taken: false }]);
  });

  it("a note is never taken once its member was disabled, its staff session ended or changed, its account held, or its sign-in signed out", async () => {
    const voids: Array<(m: Member) => Promise<unknown>> = [
      (m) => database.pool.query("UPDATE staff.subject SET state='DISABLED' WHERE staff_id=$1", [m.staffId]),
      (m) => database.pool.query("UPDATE staff.privilege_session SET revoked_at=now() WHERE privilege_session_id=$1", [m.privilegeId]),
      (m) => database.pool.query("UPDATE staff.subject SET grant_revision=grant_revision+1 WHERE staff_id=$1", [m.staffId]),
      (m) => database.pool.query("INSERT INTO identity.account_security_hold(user_id,held) VALUES($1,true) ON CONFLICT(user_id) DO UPDATE SET held=true", [m.userId]),
      // A sign-out: the ordinary session the key touch was made in ends, and its staff session is left as it was.
      (m) => database.pool.query("UPDATE identity.session SET revoked_at=now() WHERE session_id=$1", [m.sessionId])
    ];
    for (const voidIt of voids) {
      await clearBoard();
      const m = await member();
      await notes.request(m.context as never, m.token);
      await voidIt(m);
      expect(await take()).toEqual({ outcome: "NO_REQUEST" });
      expect(await noteRows(m.staffId)).toMatchObject([{ taken: false }]);
    }
  });

  it("ten taken this UTC day: a fresh touch is refused (TOOLS_UNLOCK_DAY_LIMIT) and a note written anyway is not taken (DAY_LIMIT)", async () => {
    // Ten hours taken at the very start of the database's own UTC day. The day's limit is asked before whether an hour is starting,
    // so the answers are the same at any time of the day, the first minutes after midnight included.
    const dayStart = (await database.pool.query<{ start: Date }>(
      "SELECT date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS start")).rows[0]!.start;
    const m = await member();
    for (let n = 0; n < 10; n++) {
      await byHand(`INSERT INTO staff.tools_unlock_request(staff_id,privilege_session_id,requested_at,taken_at)
        VALUES($1,$2,$3::timestamptz,$3::timestamptz)`, [m.staffId, m.privilegeId, dayStart]);
    }
    expect((await notes.read(m.context as never, m.token)).usedToday).toBe(10);
    await expect(api.query(REQUEST, [m.context, m.token])).rejects.toMatchObject({ code: "P0001", message: "TOOLS_UNLOCK_DAY_LIMIT" });
    await byHand("INSERT INTO staff.tools_unlock_request(staff_id,privilege_session_id) VALUES($1,$2)", [m.staffId, m.privilegeId]);
    expect(await take()).toEqual({ outcome: "DAY_LIMIT" });
    expect((await noteRows(m.staffId)).filter((row) => !row.taken)).toHaveLength(1);
  });
});

describe("the note's audit row and alert", () => {
  it("are written only once the tools are unlocked: GRANT by the member, SECURITY_RESPONSE, team-tools-unlock, one alert, once", async () => {
    const m = await member();
    await notes.request(m.context as never, m.token);
    await take();
    const [note] = await noteRows(m.staffId);
    const listed = await alerts.readUnalerted(3);
    expect(listed).toContainEqual({ requestId: note!.request_id, operationId: note!.operation_id, staffId: m.staffId, userId: m.userId });
    const alert = { schema: "staff-alert-v1", event: "GRANT", operationId: note!.operation_id, envelope: envelope() };
    // Locked: 0088's guards refuse the audit row, and the note stays to be written later.
    await expect(alerts.recordAlert(note!.request_id, alert as never)).rejects.toThrow("STAFF_ALERT_UNAVAILABLE");
    expect(await noteRows(m.staffId)).toMatchObject([{ taken: true, alerted: false }]);
    await authorizeStaffAlertFixture(database.pool, note!.operation_id);
    expect(await alerts.recordAlert(note!.request_id, alert as never)).toBe("RECORDED");
    expect((await database.pool.query(`SELECT a.event_type,a.reason_code,a.ticket_ref,a.actor_staff_id,a.subject_staff_id,
      (SELECT count(*)::int FROM staff.alert_outbox o WHERE o.event_id=a.event_id) AS alerts FROM staff.audit_event a WHERE a.operation_id=$1`, [note!.operation_id])).rows)
      .toEqual([{ event_type: "GRANT", reason_code: "SECURITY_RESPONSE", ticket_ref: "team-tools-unlock", actor_staff_id: m.staffId, subject_staff_id: m.staffId, alerts: 1 }]);
    expect(await alerts.recordAlert(note!.request_id, alert as never)).toBe("ALREADY");
    expect((await alerts.readUnalerted(3)).map((entry) => entry.requestId)).not.toContain(note!.request_id);
    expect(await noteRows(m.staffId)).toMatchObject([{ taken: true, alerted: true }]);
  });

  it("a note root never took gets no audit row; a note taken more than a day ago is no longer offered", async () => {
    const m = await member();
    await notes.request(m.context as never, m.token);
    const [waiting] = await noteRows(m.staffId);
    await authorizeStaffAlertFixture(database.pool, waiting!.operation_id);
    await expect(marker.query("SELECT staff.record_tools_unlock_alert($1::uuid,$2::jsonb)", [waiting!.request_id,
      { schema: "staff-alert-v1", event: "GRANT", operationId: waiting!.operation_id, envelope: envelope() }])).rejects.toThrow("TOOLS_UNLOCK_ALERT_INVALID");
    await take();
    await byHand("UPDATE staff.tools_unlock_request SET requested_at=requested_at-interval '25 hours',taken_at=taken_at-interval '25 hours' WHERE staff_id=$1", [m.staffId]);
    expect((await alerts.readUnalerted(10)).map((entry) => entry.requestId)).not.toContain(waiting!.request_id);
    await expect(marker.query("SELECT staff.read_tools_unlock_unalerted(11)")).rejects.toThrow("TOOLS_UNLOCK_LIMIT_INVALID");
  });
});

describe("the notes are kept as they were written", () => {
  it("a note only moves forward and none is deleted, not even by the table's owner path", async () => {
    const m = await member();
    await notes.request(m.context as never, m.token);
    await take();
    const [note] = await noteRows(m.staffId);
    for (const change of ["requested_at=requested_at-interval '1 second'", "staff_id=gen_random_uuid()", "taken_at=taken_at+interval '1 second'",
      "operation_id=gen_random_uuid()"])
      await expect(database.pool.query(`UPDATE staff.tools_unlock_request SET ${change} WHERE request_id=$1`, [note!.request_id])).rejects.toThrow();
    await expect(database.pool.query("DELETE FROM staff.tools_unlock_request WHERE request_id=$1", [note!.request_id])).rejects.toThrow("STAFF_RECORD_IMMUTABLE");
    await expect(database.pool.query("TRUNCATE staff.tools_unlock_request")).rejects.toThrow("STAFF_RECORD_IMMUTABLE");
  });

  it("the step applies a second time with nothing changed", async () => {
    const before = (await database.pool.query("SELECT count(*)::int AS n FROM staff.tools_unlock_request")).rows[0].n;
    await database.pool.query(await readFile("migrations/0245_team_tools_unlock.sql", "utf8"));
    expect((await database.pool.query("SELECT count(*)::int AS n FROM staff.tools_unlock_request")).rows[0].n).toBe(before);
  });
});
