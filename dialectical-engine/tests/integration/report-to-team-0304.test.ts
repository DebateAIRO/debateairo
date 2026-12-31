// tests/integration/report-to-team-0304.test.ts
// Migration 0304 on real PostgreSQL, on the product's own logins: a report the automatic check stopped, sent straight to the team. Three a day for
// each person by Romania's clock, two presses at once, a press that arrives twice, a debate that is not public, who may call and read what, the
// team's queue and notice, the emails, and the step applied twice. Every person, debate and report is made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresPublicFlagRepository, migrate, type Pool } from "@debateai/db";
import { asRequestOf, inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const timeout = 300_000;
let database: TestDatabase;
let logins: RlsLogins;
let sequence = 9_970_000;
const boss = randomUUID();
const sealed = (ref: string) => ({ v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "AAAA", tag: "AAAA", ct: "YQ==" }) as never;

type Person = Readonly<{ userId: string; ownerRef: string; request: Pool; reports: PostgresPublicFlagRepository }>;
async function person(): Promise<Person> {
  const userId = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `to-team-${userId}`]);
  const ownerRef = (await database.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
  const request = asRequestOf(logins.apiPools().runtime, await seedLiveSession(database.pool, userId));
  return { userId, ownerRef, request, reports: new PostgresPublicFlagRepository(request) };
}
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
async function debate(publisher: Person, state = "PUBLISHED"): Promise<string> {
  const [runId, ref, seq] = [randomUUID(), randomUUID(), ++sequence];
  await seeded([
    [`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version)
      VALUES ($1,'Fixture question',$2,$3,'ASKER',now(),'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1)`, [runId, `owner:${publisher.ownerRef}`, randomUUID(), seq]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, publisher.ownerRef, seq]],
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())", [ref, runId, JSON.stringify(sealed(ref))]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,$4,$5,2,CASE $4 WHEN 'PUBLISHED' THEN 'PUBLIC_INDEXED_V1' ELSE 'COPIES_MAY_PERSIST_V1' END,now(),$6)`, [randomUUID(), runId, ref, state, randomUUID(), ++sequence]]]);
  return ref;
}
const send = (who: Person, ref: string, requestId = randomUUID(), readReport: string | null = null, content: ReturnType<typeof sealed> | null = sealed(ref)) =>
  who.reports.sendToTeam({ ownerRef: who.ownerRef, publicationRef: ref, flagId: randomUUID(), requestId, content, readReport });
const reportsOf = async (who: Person) => (await database.pool.query<{ flag_id: string; state: string; verdict: string | null }>(
  "SELECT flag_id,state,verdict FROM identity.public_flag WHERE reporter_ref=$1 ORDER BY created_at", [who.ownerRef])).rows;
async function stopped(who: Person, ref: string, ago = "0 seconds"): Promise<string> {
  const flagId = randomUUID();
  await database.pool.query(`INSERT INTO identity.public_flag (flag_id,publication_ref,reporter_ref,state,verdict,judged_at,content_ciphertext)
    VALUES ($1,$2,$3,'NOT_FOUND','NOT_FOUND',clock_timestamp() - $5::interval,$4::jsonb)`, [flagId, ref, who.ownerRef, JSON.stringify(sealed(ref)), ago]);
  return flagId;
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  await seeded([["INSERT INTO staff.owner_designation (staff_id, active) VALUES ($1, true)", [boss]]]);
}, timeout);
afterAll(async () => { await database?.stop(); }, timeout);

describe("0304: a stopped report, straight to the team", () => {
  it("three a day: each is a report that waits for a person and tells the team; the fourth writes nothing", async () => {
    const [publisher, ana] = [await person(), await person()];
    const ref = await debate(publisher);
    const read = await stopped(ana, ref);
    expect(await ana.reports.readToTeam(ana.ownerRef, ref)).toEqual({ left: 3, a_day: 3, read_report: read });
    expect([await send(ana, ref), await send(ana, ref), await send(ana, ref), await send(ana, ref)])
      .toEqual([{ state: "SENT", left: 2 }, { state: "SENT", left: 1 }, { state: "SENT", left: 0 }, { state: "NONE_LEFT", left: 0 }]);
    const rows = await reportsOf(ana);
    expect(rows.map((row) => [row.state, row.verdict])).toEqual([["NOT_FOUND", "NOT_FOUND"], ["QUEUED", null], ["QUEUED", null], ["QUEUED", null]]);
    const told = await database.pool.query("SELECT kind FROM staff.public_flag_notice WHERE operation_id = ANY($1::uuid[])", [rows.slice(1).map((row) => row.flag_id)]);
    expect(told.rows).toEqual(Array(3).fill({ kind: "PUBLIC_FLAG_WAITING" }));
    const queue = (await database.pool.query<{ value: Array<{ flag_id: string; state: string }> }>("SELECT identity.public_flag_queue() AS value")).rows[0]!.value;
    expect(queue.filter((row) => rows.slice(1).some((own) => own.flag_id === row.flag_id)).map((row) => row.state)).toEqual(["QUEUED", "QUEUED", "QUEUED"]);
    // The person hears by email that each one arrived, as of any report a person will read.
    await database.pool.query("SELECT identity.queue_public_flag_mail()");
    expect((await database.pool.query("SELECT kind FROM identity.public_flag_mail WHERE flag_id = ANY($1::uuid[])", [rows.slice(1).map((row) => row.flag_id)])).rows)
      .toEqual(Array(3).fill({ kind: "RECEIPT" }));
    // Another person has their own three.
    const ben = await person();
    expect(await ben.reports.readToTeam(ben.ownerRef, ref)).toEqual({ left: 3, a_day: 3, read_report: null });
  }, timeout);

  it("the day is Romania's: yesterday's do not count, today's first minute does", async () => {
    const [publisher, ana] = [await person(), await person()];
    const ref = await debate(publisher);
    for (const at of ["- interval '1 second'", "- interval '20 hours'", ""]) {
      const flagId = randomUUID();
      await seeded([
        ["INSERT INTO identity.public_flag (flag_id,publication_ref,reporter_ref,state,content_ciphertext) VALUES ($1,$2,$3,'QUEUED',$4::jsonb)", [flagId, ref, ana.ownerRef, JSON.stringify(sealed(ref))]],
        [`INSERT INTO identity.public_flag_to_team (flag_id,request_id,sent_at) VALUES ($1,$2,(date_trunc('day', clock_timestamp() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest') ${at})`, [flagId, randomUUID()]]]);
    }
    expect((await ana.reports.readToTeam(ana.ownerRef, ref))?.left).toBe(2);
  }, timeout);

  it("two presses at once with one left: one is sent", async () => {
    const [publisher, ana] = [await person(), await person()];
    const ref = await debate(publisher);
    await send(ana, ref); await send(ana, ref);
    const both = await Promise.all([send(ana, ref), send(ana, await debate(publisher))]);
    expect(both.map((answer) => answer.state).sort()).toEqual(["NONE_LEFT", "SENT"]);
    expect(await reportsOf(ana)).toHaveLength(3);
  }, timeout);

  it("a press that arrives twice, at once or later, is one report, also when it was the day's last", async () => {
    const [publisher, ana] = [await person(), await person()];
    const ref = await debate(publisher);
    const press = randomUUID();
    expect(await Promise.all([send(ana, ref, press), send(ana, ref, press)])).toEqual(Array(2).fill({ state: "SENT", left: 2 }));
    await send(ana, ref); await send(ana, ref);
    expect(await send(ana, ref, press)).toEqual({ state: "SENT", left: 0 });
    expect(await reportsOf(ana)).toHaveLength(3);
    // The same id from somebody else is their own press.
    const ben = await person();
    expect(await send(ben, ref, press)).toEqual({ state: "SENT", left: 2 });
  }, timeout);

  it("`read_report` is a report of this person's here that the check has just read: not another debate's, not an older one, not one a person has", async () => {
    const [publisher, ana] = [await person(), await person()];
    const [ref, other] = [await debate(publisher), await debate(publisher)];
    const readHere = async (where = ref) => (await ana.reports.readToTeam(ana.ownerRef, where))?.read_report;
    expect(await readHere()).toBeNull();
    await stopped(ana, ref, "2 minutes");
    expect(await readHere(), "over the hour's limit no check runs, and the older verdict is about another report").toBeNull();
    const read = await stopped(ana, ref);
    expect([await readHere(), await readHere(other)]).toEqual([read, null]);
    // A second report on its way to a person, from another tab, changes nothing about the one the check read.
    await send(ana, ref, randomUUID(), read);
    expect(await readHere()).toBe(read);
  }, timeout);

  it("a report the check read goes on with that verdict and no model, so the emails and the author's statement say an AI read it first; no other report does", async () => {
    const [publisher, ana, ben] = [await person(), await person(), await person()];
    const [ref, other] = [await debate(publisher), await debate(publisher)];
    const [read, elsewhere, bens] = [await stopped(ana, ref), await stopped(ana, other), await stopped(ben, ref)];
    await send(ana, ref, randomUUID(), read);
    // Another debate's, and another person's: not what this press goes on from.
    await send(ana, ref, randomUUID(), elsewhere);
    await send(ana, ref, randomUUID(), bens);
    const rows = (await database.pool.query(`SELECT flag.verdict, flag.judged_at IS NOT NULL AS judged, flag.judge_model_id AS model FROM identity.public_flag AS flag
      JOIN identity.public_flag_to_team USING (flag_id) WHERE flag.reporter_ref=$1 ORDER BY flag.created_at`, [ana.ownerRef])).rows;
    expect(rows).toEqual([{ verdict: "NOT_FOUND", judged: true, model: null }, { verdict: null, judged: false, model: null }, { verdict: null, judged: false, model: null }]);
    // 0172's reader of the person's own emails.
    await database.pool.query("SELECT identity.queue_public_flag_mail()");
    const mails = (await database.pool.query<{ mail_id: string; verdict: string | null }>(`SELECT mail.mail_id, flag.verdict FROM identity.public_flag_mail AS mail JOIN identity.public_flag AS flag USING (flag_id)
      JOIN identity.public_flag_to_team USING (flag_id) WHERE flag.reporter_ref=$1`, [ana.ownerRef])).rows;
    expect(mails).toHaveLength(3);
    for (const mail of mails) {
      const claim = randomUUID();
      await seeded([["UPDATE identity.public_flag_mail SET claim_token=$2, claim_expires_at=clock_timestamp() + interval '1 minute' WHERE mail_id=$1", [mail.mail_id, claim]]]);
      const value = (await database.pool.query<{ value: { aiReadFirst: boolean } }>("SELECT identity.read_public_flag_mail($1,$2) AS value", [mail.mail_id, claim])).rows[0]!.value;
      expect(value.aiReadFirst).toBe(mail.verdict === "NOT_FOUND");
    }
  }, timeout);

  it("a guessed debate and one taken back write nothing, use none of the three, and read as nothing", async () => {
    const [publisher, ana] = [await person(), await person()];
    for (const ref of [randomUUID(), await debate(publisher, "PRIVATE")]) {
      expect(await send(ana, ref)).toEqual({ state: "NOT_PUBLIC", left: 3 });
      expect(await ana.reports.readToTeam(ana.ownerRef, ref)).toBeNull();
    }
    expect(await reportsOf(ana)).toEqual([]);
  }, timeout);

  it("a press taken before its debate went is still sent; a new one is not, and without words nothing is ever written", async () => {
    const [publisher, ana] = [await person(), await person()];
    const [ref, press] = [await debate(publisher), randomUUID()];
    await send(ana, ref, press);
    expect(await send(ana, ref, randomUUID(), null, null)).toEqual({ state: "NOT_PUBLIC", left: 2 });
    const run = (await database.pool.query<{ run_id: string }>("SELECT run_id FROM serve.publication_snapshot WHERE publication_ref=$1", [ref])).rows[0]!.run_id;
    await seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),$5)`, [randomUUID(), run, ref, randomUUID(), ++sequence]]]);
    expect(await ana.reports.readToTeam(ana.ownerRef, ref)).toBeNull();
    expect([await send(ana, ref, press, null, null), await send(ana, ref)]).toEqual([{ state: "SENT", left: 2 }, { state: "NOT_PUBLIC", left: 2 }]);
    expect(await reportsOf(ana)).toHaveLength(1);
  }, timeout);

  it("only the person's own signed-in request may read or press; no login touches the table or the count, and a row never changes", async () => {
    const [publisher, ana, ben] = [await person(), await person(), await person()];
    const ref = await debate(publisher);
    await expect(ben.reports.readToTeam(ana.ownerRef, ref)).rejects.toThrow("REQUEST_OWNER_MISMATCH");
    await expect(ben.reports.sendToTeam({ ownerRef: ana.ownerRef, publicationRef: ref, flagId: randomUUID(), requestId: randomUUID(), readReport: null, content: sealed(ref) })).rejects.toThrow("REQUEST_OWNER_MISMATCH");
    const nobody = new PostgresPublicFlagRepository(logins.apiPools().runtime);
    await expect(inAccountRequest(null, () => nobody.readToTeam(ana.ownerRef, ref))).rejects.toThrow("REQUEST_OWNER_MISMATCH");
    await expect(ana.request.query("SELECT 1 FROM identity.public_flag_to_team")).rejects.toThrow(/permission denied/u);
    await expect(ana.request.query("SELECT identity.public_flags_to_team_left($1)", [ana.ownerRef])).rejects.toThrow(/permission denied/u);
    await send(ana, ref);
    await expect(database.pool.query("UPDATE identity.public_flag_to_team SET sent_at = now()")).rejects.toThrow();
    await expect(database.pool.query("DELETE FROM identity.public_flag_to_team")).rejects.toThrow();
  }, timeout);

  it("applied again, it changes nothing", async () => {
    await migrate(database.pool);
    const [publisher, ana] = [await person(), await person()];
    expect(await send(ana, await debate(publisher))).toEqual({ state: "SENT", left: 2 });
  }, timeout);
});
