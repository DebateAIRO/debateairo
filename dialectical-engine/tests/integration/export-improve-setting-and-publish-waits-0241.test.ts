// tests/integration/export-improve-setting-and-publish-waits-0241.test.ts
// Migration 0241 on real PostgreSQL: the person's data export reads their "Help us improve" choice and whether it applies to a
// debate of theirs now, and the presses of Publish their account made that waited for their checks, each through its own reader on
// the export worker's login, behind 0128's lease gate. The choice never changed, turned off, back on, for an account with and without
// a debate of its own, compared with what Settings reads; whether it applies to a debate now, which is not whether Settings draws the
// switch; the waits of the account's own (refused with its statement of codes, waiting, stopped), another account's left out, and
// never a session, an answer id, a digest, a try or the team's record of openings; who may call each reader and who owns it; the
// account's deletion taking both tables' rows; and the step applied a second time. Exports and rows are fixture rows written by the
// superuser as the product writes them. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, type Pool } from "@debateai/db";
import { provisionRlsLogins, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const IMPROVE = "identity.read_data_export_improve_setting(uuid,uuid)";
const WAITS = "identity.read_data_export_publish_waits(uuid,uuid)";
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts", "debateai_staff_security_owner"];
const LEASE_INVALID = { code: "P0001", message: "DATA_EXPORT_LEASE_INVALID" };
const STATEMENT = { outcome: "BLOCK", parts: ["ANSWER"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
const DIGEST = "0241".repeat(16);

let database: TestDatabase;
let logins: RlsLogins;
/** The export worker's login (debateai_data_export_worker). */
let worker: Pool;
const opened: Pool[] = [];
/** An account with a session and a debate of its own (seedSessionAccount's), another such account, and one with neither. */
let ana: RlsTestAccount;
let ben: RlsTestAccount;
let cal: Readonly<{ userId: string; ownerRef: string }>;

const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
type Setting = Readonly<{ applies_to_a_debate_now: boolean; state: string; turned_off_at: string | null; changed_at: string | null }>;
/** The two readers, on `pool`, for an export and the lease the caller holds. */
const setting = async (pool: Pool, exportId: string, lease: string): Promise<Setting[]> =>
  (await pool.query<{ answer: Setting[] }>(`SELECT identity.read_data_export_improve_setting($1,$2) AS answer`, [exportId, lease])).rows[0]!.answer;
const waits = async (pool: Pool, exportId: string, lease: string): Promise<Array<Record<string, unknown>>> =>
  (await pool.query<{ answer: Array<Record<string, unknown>> }>(`SELECT identity.read_data_export_publish_waits($1,$2) AS answer`, [exportId, lease])).rows[0]!.answer;
/** What Settings reads, for the account, through 0235's own state. */
const settingsState = async (userId: string): Promise<Readonly<{ state: string; offSince: string | null; shown: boolean }>> =>
  (await query("SELECT identity.improve_setting_state_internal($1) AS state", [userId])).rows[0]!.state;
/** The export as each answers it, with every time as an instant, so the database's own rendering of a time does not matter. */
const instant = (value: string | null) => value === null ? null : new Date(value).toISOString();

/** An export of the account's, prepared and leased to a worker, as 0115's claim leaves one; one being prepared at a time. */
async function leasedExport(userId: string): Promise<Readonly<{ exportId: string; lease: string }>> {
  const exportId = randomUUID();
  const lease = randomUUID();
  await query("UPDATE identity.data_export SET status='CANCELLED',closed_at=clock_timestamp() WHERE user_id=$1 AND status='PREPARING'", [userId]);
  await query(`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
    VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '1 minute')`, [exportId, userId, randomUUID(), lease]);
  return { exportId, lease };
}

/** An account with no session and no debate. */
async function bareAccount(label: string): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const account = { userId: randomUUID(), ownerRef: randomUUID() };
  await query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
      password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
  [account.userId, randomBytes(32), `${label}-${randomUUID()}`, randomUUID(), account.ownerRef]);
  return account;
}

/** A wait as 0237's functions leave one. */
async function wait(ownerRef: string, values: Readonly<{ askedAt: string; outcome?: string; endedAt?: string; refusal?: unknown; publication?: string }>): Promise<string> {
  const runId = randomUUID();
  await query(`INSERT INTO identity.publish_wait(run_id,owner_ref,session_id,answer_id,answer_version,public_copy_digest,asked_at,tries,next_try_at,
      outcome,ended_at,refusal,publication_ref)
    VALUES($1,$2,$3,'answer-0241',2,$4,$5::timestamptz,3,$5::timestamptz + interval '1 hour',$6,$7::timestamptz,$8::jsonb,$9)`,
  [runId, ownerRef, randomUUID(), DIGEST, values.askedAt, values.outcome ?? null, values.endedAt ?? null,
    values.refusal === undefined ? null : JSON.stringify(values.refusal), values.publication ?? null]);
  return runId;
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  worker = logins.apiPools().dataExport;
  ana = await seedSessionAccount(database.pool, "export-0241-ana");
  ben = await seedSessionAccount(database.pool, "export-0241-ben");
  cal = await bareAccount("export-0241-cal");
}, 600_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
});

describe("0241: the \"Help us improve\" choice, and whether it applies to a debate now", () => {
  it("never changed: on, no times, the same as Settings reads; it applies to an account with a debate of its own, not to one with none", async () => {
    const mine = await leasedExport(ana.userId);
    expect(await setting(worker, mine.exportId, mine.lease)).toEqual([{ applies_to_a_debate_now: true, state: "on", turned_off_at: null, changed_at: null }]);
    expect(await settingsState(ana.userId)).toEqual({ shown: true, state: "on", offSince: null });
    const bare = await leasedExport(cal.userId);
    expect(await setting(worker, bare.exportId, bare.lease)).toEqual([{ applies_to_a_debate_now: false, state: "on", turned_off_at: null, changed_at: null }]);
    expect(await settingsState(cal.userId)).toEqual({ shown: false, state: "on", offSince: null });
    // Settings' own function, on the person's own session, says the same.
    const settings = (await query("SELECT identity.read_improve_setting($1) AS state",
      [{ userId: ana.userId, sessionId: ana.sessionId, tokenHash: ana.tokenHash }])).rows[0]!.state;
    expect(settings).toEqual({ shown: true, state: "on", offSince: null });
  });

  it("turned off, then back on: the export's choice follows what Settings reads, with when the person last changed it; turning it off makes no debate", async () => {
    const off = "2026-12-01T09:00:00.000Z", on = "2026-12-04T18:30:00.000Z";
    await query("INSERT INTO identity.improve_setting(user_id,enabled,off_at,changed_at) VALUES($1,false,$2,$2)", [cal.userId, off]);
    const first = await leasedExport(cal.userId);
    const [turnedOff] = await setting(worker, first.exportId, first.lease);
    // Settings now draws the switch for this account (it turned it off once), but it still applies to no debate of its own.
    expect({ ...turnedOff, turned_off_at: instant(turnedOff!.turned_off_at), changed_at: instant(turnedOff!.changed_at) })
      .toEqual({ applies_to_a_debate_now: false, state: "off", turned_off_at: off, changed_at: off });
    const state = await settingsState(cal.userId);
    expect({ shown: state.shown, state: state.state, offSince: instant(state.offSince) }).toEqual({ shown: true, state: "off", offSince: off });
    await query("UPDATE identity.improve_setting SET enabled=true,on_at=$2,changed_at=$2 WHERE user_id=$1", [cal.userId, on]);
    const second = await leasedExport(cal.userId);
    const [backOn] = await setting(worker, second.exportId, second.lease);
    expect({ ...backOn, changed_at: instant(backOn!.changed_at) }).toEqual({ applies_to_a_debate_now: false, state: "on", turned_off_at: null, changed_at: on });
    expect(await settingsState(cal.userId)).toEqual({ shown: true, state: "on", offSince: null });
  });

  it("never says whether, when or by whom anything was opened: the team's record of openings is not read", async () => {
    const operation = randomUUID(), artifact = randomUUID(), staff = randomUUID();
    await query("INSERT INTO identity.ai_work_opening(operation_id,user_id,run_id,raw_artifact_id,staff_id,basis) VALUES($1,$2,$3,$4,$5,'PAID')",
      [operation, ana.userId, ana.runId, artifact, staff]);
    const mine = await leasedExport(ana.userId);
    const text = JSON.stringify([await setting(worker, mine.exportId, mine.lease), await waits(worker, mine.exportId, mine.lease)]);
    for (const absent of [operation, artifact, staff, "PAID", "basis"]) expect(text, absent).not.toContain(absent);
  });
});

describe("0241: the publish waits, by the account that pressed", () => {
  it("the account's own waits, oldest press first: the debate, when pressed, how it stands or ended, when, and a refusal's codes; nobody else's", async () => {
    const refused = await wait(ben.ownerRef, { askedAt: "2026-12-02T10:00:00Z", outcome: "REFUSED", endedAt: "2026-12-02T10:05:00Z", refusal: STATEMENT });
    const waiting = await wait(ben.ownerRef, { askedAt: "2026-12-03T10:00:00Z" });
    const stopped = await wait(ben.ownerRef, { askedAt: "2026-12-01T08:00:00Z", outcome: "CANCELLED", endedAt: "2026-12-01T08:10:00Z" });
    const published = await wait(ben.ownerRef, { askedAt: "2026-12-04T08:00:00Z", outcome: "PUBLISHED", endedAt: "2026-12-04T08:20:00Z", publication: randomUUID() });
    const anas = await wait(ana.ownerRef, { askedAt: "2026-12-02T12:00:00Z" });
    const export_ = await leasedExport(ben.userId);
    const rows = await waits(worker, export_.exportId, export_.lease);
    expect(rows.map((row) => ({ ...row, asked_at: instant(row.asked_at as string), ended_at: instant(row.ended_at as string | null) }))).toEqual([
      { run_id: stopped, asked_at: "2026-12-01T08:00:00.000Z", state: "CANCELLED", ended_at: "2026-12-01T08:10:00.000Z", refusal: null },
      { run_id: refused, asked_at: "2026-12-02T10:00:00.000Z", state: "REFUSED", ended_at: "2026-12-02T10:05:00.000Z", refusal: STATEMENT },
      { run_id: waiting, asked_at: "2026-12-03T10:00:00.000Z", state: "WAITING", ended_at: null, refusal: null },
      { run_id: published, asked_at: "2026-12-04T08:00:00.000Z", state: "PUBLISHED", ended_at: "2026-12-04T08:20:00.000Z", refusal: null }]);
    // Never the session that pressed, the answer, the digest, the tries, the next try, whether the page showed the ending, or the
    // publication (exported with the debate's own visibility history).
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["asked_at", "ended_at", "refusal", "run_id", "state"]);
    const text = JSON.stringify(rows);
    for (const absent of [anas, DIGEST, "answer-0241"]) expect(text, absent).not.toContain(absent);
    // An account with no wait exports an empty list.
    const none = await leasedExport(cal.userId);
    expect(await waits(worker, none.exportId, none.lease)).toEqual([]);
  });
});

describe("0241: who may call the readers", () => {
  it("each behind the lease gate: another worker's lease, an export not leased, or no export at all are refused", async () => {
    const mine = await leasedExport(ana.userId);
    for (const read of [setting, waits]) {
      await expect(read(worker, mine.exportId, randomUUID())).rejects.toMatchObject(LEASE_INVALID);
      await expect(read(worker, randomUUID(), mine.lease)).rejects.toMatchObject(LEASE_INVALID);
    }
    await query("UPDATE identity.data_export SET lease_until=clock_timestamp()-interval '1 second' WHERE export_id=$1", [mine.exportId]);
    for (const read of [setting, waits]) await expect(read(worker, mine.exportId, mine.lease)).rejects.toMatchObject(LEASE_INVALID);
  });

  it("the export worker's alone, on its login; no request, system or erasure login, and each owned by the owner of the table it reads", async () => {
    for (const role of ROLES) {
      for (const signature of [IMPROVE, WAITS]) {
        expect((await query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok, `${role} ${signature}`)
          .toBe(role === "debateai_data_export_worker");
      }
    }
    for (const signature of [IMPROVE, WAITS]) expect((await query("SELECT has_function_privilege('public',$1,'EXECUTE') AS ok", [signature])).rows[0]!.ok).toBe(false);
    const mine = await leasedExport(ana.userId);
    for (const key of ["DATABASE_URL", "API_SYSTEM_DATABASE_URL", "ERASURE_DATABASE_URL"] as const) {
      const pool = createPool(logins.url(key), { max: 1 });
      opened.push(pool);
      for (const read of [setting, waits]) await expect(read(pool, mine.exportId, mine.lease), key).rejects.toMatchObject({ code: "42501" });
    }
    const owners = (await query(`SELECT
        (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=$1::regprocedure) AS improve,
        (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='identity.improve_setting_state_internal(uuid)'::regprocedure) AS state,
        (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=$2::regprocedure) AS waits,
        (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='identity.publish_wait'::regclass) AS wait_table`, [IMPROVE, WAITS])).rows[0]!;
    expect(owners.improve).toBe(owners.state);
    expect(owners.waits).toBe(owners.wait_table);
    const shapes = (await query(`SELECT p.prosecdef AS definer, p.provolatile AS volatility, p.proconfig AS config FROM pg_proc AS p
      WHERE p.oid = ANY($1::regprocedure[])`, [[IMPROVE, WAITS]])).rows;
    expect(shapes).toEqual([{ definer: true, volatility: "s", config: ["search_path=pg_catalog"] }, { definer: true, volatility: "s", config: ["search_path=pg_catalog"] }]);
    // The worker still reads neither table, nor the team's record of openings, itself.
    for (const table of ["identity.improve_setting", "identity.publish_wait", "identity.ai_work_opening"]) {
      expect((await query("SELECT has_table_privilege('debateai_data_export_worker',$1,'SELECT') AS ok", [table])).rows[0]!.ok, table).toBe(false);
      await expect(worker.query(`SELECT count(*) FROM ${table}`), table).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("0241: erasure and replay", () => {
  it("the account's deletion takes its setting and its waits; the step added nothing there", async () => {
    const leaving = await bareAccount("export-0241-leaving");
    await query("INSERT INTO identity.improve_setting(user_id,enabled,off_at,changed_at) VALUES($1,false,now(),now())", [leaving.userId]);
    await wait(leaving.ownerRef, { askedAt: "2026-12-05T10:00:00Z" });
    await query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect((await query("SELECT count(*)::int AS n FROM identity.improve_setting WHERE user_id=$1", [leaving.userId])).rows[0]!.n).toBe(0);
    expect((await query("SELECT count(*)::int AS n FROM identity.publish_wait WHERE owner_ref=$1", [leaving.ownerRef])).rows[0]!.n).toBe(0);
  });

  it("applies a second time over itself: both readers and their answers stay as they were", async () => {
    const functions = async () => (await query(`
      SELECT p.oid::regprocedure::text signature, pg_get_userbyid(p.proowner) owner, p.proacl::text acl, md5(pg_get_functiondef(p.oid)) body
      FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`, [[IMPROVE, WAITS]])).rows;
    const before = await functions();
    expect(before).toHaveLength(2);
    const mine = await leasedExport(ben.userId);
    const answers = [await setting(worker, mine.exportId, mine.lease), await waits(worker, mine.exportId, mine.lease)];
    await query(await readFile(new URL("../../migrations/0241_export_improve_setting_and_publish_waits.sql", import.meta.url), "utf8"));
    expect(await functions()).toEqual(before);
    expect([await setting(worker, mine.exportId, mine.lease), await waits(worker, mine.exportId, mine.lease)]).toEqual(answers);
  });
});

