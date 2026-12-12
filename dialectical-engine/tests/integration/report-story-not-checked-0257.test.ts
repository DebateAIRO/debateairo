import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPool,
  migrate,
  PostgresInvestigationReportRepository,
  PostgresInvestigationReportRunnerRepository,
  PostgresInvestigationRepository,
  PostgresPublicPageRepository,
  PostgresPublicTreeRunnerRepository,
  type InvestigationReportRecord,
  type PieceSettingsVersion,
  type Pool,
  type WebSealed
} from "@debateai/db";
import { asRequestOf, seedLiveSession } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0257 on real PostgreSQL: a report's story served not checked. 0257 holds the marks' two tables and their guard; the runner writes a
 * private report and a report on a public debate through 0258's writers, which keep the mark beside the report in the same transaction
 * when the story's checker could never be asked, and the owner reads which of their reports carry it through 0258's reader. The guard
 * takes a mark only for a written report whose story is kept with a reservation, whoever writes it; the release before still writes and
 * reads reports through 0169's writer and 0136's reader, and reads a marked report as an ordinary written one; a mark goes only with its
 * report; no login reads or writes the marks directly. The step's SQL applied a second time changes nothing. Data is made up.
 */
let database: TestDatabase;
let api: Pool;
let requests: Pool;
let runner: Pool;
let erasure: Pool;
let runtimeOnly: Pool;
let sequence = 9_700_000;
const SECRET = Buffer.alloc(32, 7);
const ENVELOPE = { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const LINEAGE = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
const LINE = "INVESTIGATION_REPORT_INPUT_OVER_LIMIT";
const MARKS = ["identity.report_story_not_checked", "identity.public_report_story_not_checked"] as const;

type SqlError = { code?: string | undefined; message?: string | undefined };
async function sqlError(run: () => Promise<unknown>): Promise<SqlError> {
  try { await run(); return { code: undefined, message: undefined }; }
  catch (error) { return error as SqlError; }
}
const loginPool = (role: string, password: string): Pool => {
  const url = new URL(database.connectionString);
  url.username = role;
  url.password = password;
  return createPool(url.toString());
};
type Account = Readonly<{ userId: string; ownerRef: string; token: string }>;
async function account(): Promise<Account> {
  const userId = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `unchecked-${userId}`]);
  const ownerRef = (await database.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
  return { userId, ownerRef, token: await seedLiveSession(database.pool, userId) };
}
const asking = (person: Account): Pool => asRequestOf(requests, person.token);
/** Rows the runner or the scheduler would write, as the superuser with triggers off. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** A private debate with content encryption and its attestation secret. */
async function run(owner: Account): Promise<string> {
  const runId = randomUUID();
  const seq = ++sequence;
  await seeded([[`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version)
      VALUES ($1,'Fixture question',$2,$3,'ASKER',now(),'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1)`, [runId, `owner:${owner.ownerRef}`, randomUUID(), seq]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]],
    ["INSERT INTO core.run_content_attestation_secret(run_id,secret,created_at) VALUES ($1,$2,now())", [runId, SECRET]],
    [`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,created_at_seq) VALUES ($1,'fixture','[]'::jsonb,$2,'DONE',$3)`,
      [runId, `fixture:${randomUUID()}`, ++sequence]]]);
  return runId;
}
/** A settled root's investigation, closed (its version 1 waiting for its report). */
async function investigation(owner: Account): Promise<Readonly<{ id: string; root: string }>> {
  const investigations = new PostgresInvestigationRepository(asking(owner));
  const root = await run(owner);
  const id = (await investigations.open(owner.ownerRef, root))!;
  expect(await investigations.close(owner.ownerRef, id)).toMatchObject({ outcome: "CLOSED" });
  return { id, root };
}
async function sealed(runId: string, carrier: string, ref: string): Promise<WebSealed> {
  const attestation = (await database.pool.query<{ value: Buffer }>(`SELECT audit_crypto_internal.hmac(
      core.content_envelope_attestation_bytes($1,$2,$3,'content_ciphertext',$4::jsonb),$5::bytea,'sha256') AS value`,
    [runId, carrier, ref, JSON.stringify(ENVELOPE), SECRET])).rows[0]!.value;
  return { envelope: ENVELOPE as never, attestation };
}
/** A written private report whose story is kept with a reservation; `storyNotChecked` its mark's code, or null. */
const written = async (id: string, root: string, storyNotChecked: string | null): Promise<InvestigationReportRecord & PieceSettingsVersion> => {
  const reportId = randomUUID();
  return { investigationId: id, reportVersion: 1, reportId, outcome: "READY", storyOutcome: "READY_WITH_RESERVATION", failureCode: null,
    coveredRewrite: null, dossierFingerprint: "a".repeat(64), ladderStep: 1, leftOut: 0, answerRounds: 1, storyRounds: 1,
    writerLineage: LINEAGE, checkerLineage: { ...LINEAGE, maker: "maker-b" }, artifactRefs: [randomUUID()], spentMicros: 90_000,
    content: await sealed(root, "identity.investigation_report", reportId), settingsVersion: 31, storyNotChecked };
};
/** The ids of the owner's reports whose story carries the mark, by 0258's reader inside the person's request; null where it reads null. */
const storyMarks = async (person: Account, runId: string): Promise<string[] | null> => {
  const read = await new PostgresInvestigationReportRepository(asking(person)).readNotChecked(person.ownerRef, runId);
  return read === null ? null : read.filter((row) => row.story_not_checked).map((row) => row.report_id);
};
/** A mark written straight into its table by the superuser with triggers on: only the table's guard judges it. */
const rawMark = (table: (typeof MARKS)[number], reportId: string) =>
  database.pool.query(`INSERT INTO ${table} (report_id,cause) VALUES ($1,$2)`, [reportId, LINE]);
const marks = async (table: (typeof MARKS)[number], reportId: string) => (await database.pool.query<{ cause: string }>(
  `SELECT cause FROM ${table} WHERE report_id=$1`, [reportId])).rows;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Replay-safe: the step's own SQL applied a second time changes nothing, and the chain's postconditions still hold after it.
  await database.pool.query(await readFile(new URL("../../migrations/0257_report_story_served_not_checked.sql", import.meta.url), "utf8"));
  await migrate(database.pool);
  await database.pool.query("CREATE ROLE unc_api LOGIN PASSWORD 'unc-api-test-only' IN ROLE debateai_runtime,debateai_billing_runtime");
  await database.pool.query("CREATE ROLE unc_runner LOGIN PASSWORD 'unc-runner-test-only' IN ROLE debateai_runtime,debateai_rls_all_accounts");
  await database.pool.query("CREATE ROLE unc_runtime LOGIN PASSWORD 'unc-runtime-test-only' IN ROLE debateai_runtime");
  await database.pool.query("CREATE ROLE unc_erasure LOGIN PASSWORD 'unc-erasure-test-only' IN ROLE debateai_erasure_runtime");
  api = loginPool("unc_api", "unc-api-test-only");
  runner = loginPool("unc_runner", "unc-runner-test-only");
  runtimeOnly = loginPool("unc_runtime", "unc-runtime-test-only");
  erasure = loginPool("unc_erasure", "unc-erasure-test-only");
  const apiUrl = new URL(database.connectionString);
  apiUrl.username = "unc_api";
  apiUrl.password = "unc-api-test-only";
  requests = createPool(apiUrl.toString(), { crossAccount: api });
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end(), runtimeOnly?.end(), erasure?.end(), requests?.end()]);
  await database?.stop();
});

describe("0257 a private report's story served not checked", () => {
  it("N1 the runner's writer stores the report and its mark in one go; the owner reads which reports carry it; another account reads null", async () => {
    const person = await account();
    const other = await account();
    const reports = new PostgresInvestigationReportRunnerRepository(runner);
    const { id, root } = await investigation(person);
    const record = await written(id, root, LINE);
    expect(await reports.record(record)).toBe("RECORDED");
    expect(await marks("identity.report_story_not_checked", record.reportId)).toEqual([{ cause: LINE }]);
    expect(await storyMarks(person, root)).toEqual([record.reportId]);
    expect(await storyMarks(other, root)).toBeNull();
    // A report whose story was checked carries none, and a debate in no investigation reads null.
    const checked = await investigation(person);
    expect(await reports.record(await written(checked.id, checked.root, null))).toBe("RECORDED");
    expect(await storyMarks(person, checked.root)).toEqual([]);
    expect(await storyMarks(person, await run(person))).toBeNull();
    // A second write of the same closing is ALREADY and adds no mark.
    const again = await written(checked.id, checked.root, LINE);
    expect(await reports.record(again)).toBe("ALREADY");
    expect(await marks("identity.report_story_not_checked", again.reportId)).toEqual([]);
  });

  it("N2 the release before reads a marked report as an ordinary written one, and its own writer still stores reports, unmarked", async () => {
    const person = await account();
    const { id, root } = await investigation(person);
    const record = await written(id, root, LINE);
    expect(await new PostgresInvestigationReportRunnerRepository(runner).record(record)).toBe("RECORDED");
    // 0136's reader, which the release before's API calls: the row as written, nothing of the mark.
    const read = await new PostgresInvestigationReportRepository(asking(person)).read(person.ownerRef, root);
    expect(read?.reports).toEqual([expect.objectContaining({ report_version: 1, report_id: record.reportId, outcome: "READY",
      story_outcome: "READY_WITH_RESERVATION", failure_code: null, content: ENVELOPE })]);
    expect(Object.keys(read!.reports[0]!).sort()).toEqual(["content", "covered_rewrite_id", "covered_rewrite_recorded_at", "failure_code", "ladder_step",
      "left_out", "outcome", "recorded_at", "report_id", "report_version", "spent_micros", "story_outcome"]);
    // 0169's writer, which the release before's runner calls, is untouched: it stores a report and no mark.
    const older = await investigation(person);
    const plain = await written(older.id, older.root, null);
    expect((await runner.query(`SELECT identity.record_investigation_report_version_with_settings($1,$2,$3,$4,$5,$6,NULL,NULL,$7,$8,$9,$10,$11,
        $12::jsonb,$13::jsonb,$14::jsonb,$15,$16::jsonb,$17,$18) AS outcome`, [plain.investigationId, 1, plain.reportId, "READY", "READY_WITH_RESERVATION", null,
      plain.dossierFingerprint, 1, 0, 1, 1, JSON.stringify(LINEAGE), JSON.stringify(LINEAGE), "[]", 0, JSON.stringify(ENVELOPE), plain.content!.attestation, 31]))
      .rows[0].outcome).toBe("RECORDED");
    expect(await marks("identity.report_story_not_checked", plain.reportId)).toEqual([]);
  });

  it("N3 a mark only on a written report whose story is kept with a reservation; anything else is refused and nothing is written", async () => {
    const person = await account();
    const reports = new PostgresInvestigationReportRunnerRepository(runner);
    const { id, root } = await investigation(person);
    const base = await written(id, root, LINE);
    for (const wrong of [{ ...base, storyOutcome: "READY" as const }, { ...base, storyNotChecked: "not a code" },
      { ...base, outcome: "FAILED" as const, storyOutcome: null, failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE", content: null }]) {
      expect(await sqlError(() => reports.record(wrong))).toMatchObject({ code: "22023", message: "INVESTIGATION_REPORT_RECORD_INVALID" });
    }
    expect(Number((await database.pool.query("SELECT count(*) AS n FROM identity.investigation_report WHERE investigation_id=$1", [id])).rows[0].n)).toBe(0);
    expect(await reports.record(base)).toBe("RECORDED");
  });

  it("N4 a mark goes only with its report: no delete or change of its own; the debate's erasure and the account's deletion take it", async () => {
    const person = await account();
    const { id, root } = await investigation(person);
    const record = await written(id, root, LINE);
    expect(await new PostgresInvestigationReportRunnerRepository(runner).record(record)).toBe("RECORDED");
    expect(await sqlError(() => database.pool.query("DELETE FROM identity.report_story_not_checked WHERE report_id=$1", [record.reportId])))
      .toMatchObject({ code: "55000", message: "REPORT_STORY_MARK_APPEND_ONLY" });
    expect(await sqlError(() => database.pool.query("UPDATE identity.report_story_not_checked SET cause='OTHER' WHERE report_id=$1", [record.reportId])))
      .toMatchObject({ code: "55000", message: "REPORT_STORY_MARK_APPEND_ONLY" });
    expect((await sqlError(() => database.pool.query("TRUNCATE identity.report_story_not_checked"))).code).toBeDefined();
    // The root's erasure: its investigation, closings and report go, and the mark with the report.
    await seeded([[`INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count)
      VALUES ($1,clock_timestamp(),1,0)`, [root]]]);
    await erasure.query("SELECT identity.forget_erased_debate_investigation($1)", [root]);
    expect(await marks("identity.report_story_not_checked", record.reportId)).toEqual([]);
    // The account's deletion: the same through the report's own owner cascade.
    const leaving = await account();
    const theirs = await investigation(leaving);
    const kept = await written(theirs.id, theirs.root, LINE);
    expect(await new PostgresInvestigationReportRunnerRepository(runner).record(kept)).toBe("RECORDED");
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect(await marks("identity.report_story_not_checked", kept.reportId)).toEqual([]);
  });

  it("N6 the guard, whoever writes: a mark only for a written report whose story is kept with a reservation", async () => {
    const person = await account();
    const reports = new PostgresInvestigationReportRunnerRepository(runner);
    // A FAILED report, and one whose story was checked (READY): each written by 0169's writer, then a mark asked of the table itself.
    const failed = await investigation(person);
    const failedId = randomUUID();
    await runner.query(`SELECT identity.record_investigation_report_version_with_settings($1,1,$2,'FAILED',NULL,'INVESTIGATION_REPORT_CHECK_UNAVAILABLE',
        NULL,NULL,$3,1::smallint,0,1::smallint,0::smallint,NULL,NULL,'[]'::jsonb,0,NULL,NULL,31)`, [failed.id, failedId, "d".repeat(64)]);
    const checked = await investigation(person);
    const checkedRecord = await written(checked.id, checked.root, null);
    expect(await reports.record({ ...checkedRecord, storyOutcome: "READY" })).toBe("RECORDED");
    for (const reportId of [failedId, checkedRecord.reportId, randomUUID()]) {
      expect(await sqlError(() => rawMark("identity.report_story_not_checked", reportId))).toMatchObject({ code: "23514", message: "REPORT_STORY_MARK_INVALID" });
    }
    // What it lets through: a written report whose story is kept with a reservation.
    const reserved = await investigation(person);
    const reservedRecord = await written(reserved.id, reserved.root, null);
    expect(await reports.record(reservedRecord)).toBe("RECORDED");
    await rawMark("identity.report_story_not_checked", reservedRecord.reportId);
    expect(await marks("identity.report_story_not_checked", reservedRecord.reportId)).toEqual([{ cause: LINE }]);
  });

  it("N5 no login reads or writes the marks directly; the writers are the cross-account marker's alone", async () => {
    for (const pool of [api, runner, runtimeOnly, erasure]) {
      for (const table of MARKS) {
        expect(await sqlError(() => pool.query(`SELECT count(*) FROM ${table}`)), table).toMatchObject({ code: "42501" });
      }
    }
    const person = await account();
    const { id, root } = await investigation(person);
    // A runtime login without the marker (the API's request login, the release before's runner role alone) may not call the writer.
    expect(await sqlError(async () => new PostgresInvestigationReportRunnerRepository(runtimeOnly).record(await written(id, root, LINE))))
      .toMatchObject({ code: "42501" });
    expect(await sqlError(async () => new PostgresInvestigationReportRunnerRepository(api).record(await written(id, root, LINE)))).toMatchObject({ code: "42501" });
  });
});

describe("0257 a public report's story served not checked", () => {
  /** A report on a public debate opened for writing (0147's row, its outcome still to come), carried by a run of the writer's. */
  async function openPublicReport(writer: Account): Promise<Readonly<{ reportId: string; carrier: string }>> {
    const reportId = randomUUID();
    const carrier = await run(writer);
    await seeded([[`INSERT INTO identity.public_report (report_id,publication_ref,report_version,writer_ref,carrier_run_id,free)
      VALUES ($1,$2,1,$3,$4,false)`, [reportId, randomUUID(), writer.ownerRef, carrier]]]);
    return { reportId, carrier };
  }
  const publicRecord = async (opened: Readonly<{ reportId: string; carrier: string }>, storyNotChecked: string | null) => ({
    reportId: opened.reportId, outcome: "READY" as const, storyOutcome: "READY_WITH_RESERVATION" as const, failureCode: null, fingerprint: "c".repeat(64),
    ladderStep: 1, leftOut: 0, answerRounds: 1, storyRounds: 1, writerLineage: LINEAGE, checkerLineage: LINEAGE, artifactRefs: [], spentMicros: 40_000,
    content: await sealed(opened.carrier, "identity.public_report", opened.reportId), settingsVersion: 31, storyNotChecked });

  it("P1 the runner's writer stores the report and its mark in one go; ALREADY adds none; the release before's writer still stores, unmarked", async () => {
    const writer = await account();
    const tree = new PostgresPublicTreeRunnerRepository(runner);
    const marked = await openPublicReport(writer);
    expect(await tree.recordReport(await publicRecord(marked, "PROVIDER_SENT_INPUT_OVER_LIMIT"))).toBe("RECORDED");
    expect(await marks("identity.public_report_story_not_checked", marked.reportId)).toEqual([{ cause: "PROVIDER_SENT_INPUT_OVER_LIMIT" }]);
    expect((await database.pool.query("SELECT outcome, story_outcome FROM identity.public_report WHERE report_id=$1", [marked.reportId])).rows)
      .toEqual([{ outcome: "READY", story_outcome: "READY_WITH_RESERVATION" }]);
    expect(await tree.recordReport(await publicRecord(marked, "PROVIDER_SENT_INPUT_OVER_LIMIT"))).toBe("ALREADY");
    expect(await tree.recordReport(await publicRecord({ reportId: randomUUID(), carrier: marked.carrier }, LINE))).toBe("NOT_FOUND");
    expect(await sqlError(async () => tree.recordReport({ ...(await publicRecord(await openPublicReport(writer), LINE)), storyOutcome: "READY" })))
      .toMatchObject({ code: "22023", message: "PUBLIC_REPORT_INVALID" });
    const plain = await openPublicReport(writer);
    const record = await publicRecord(plain, null);
    expect((await runner.query(`SELECT identity.record_public_report_with_settings($1,$2,$3,NULL,$4,1::smallint,0,1::smallint,1::smallint,$5::jsonb,$6::jsonb,
        '[]'::jsonb,0,$7::jsonb,$8,31) AS outcome`, [plain.reportId, "READY", "READY_WITH_RESERVATION", record.fingerprint, JSON.stringify(LINEAGE),
      JSON.stringify(LINEAGE), JSON.stringify(ENVELOPE), record.content.attestation])).rows[0].outcome).toBe("RECORDED");
    expect(await marks("identity.public_report_story_not_checked", plain.reportId)).toEqual([]);
    expect(await sqlError(() => database.pool.query("DELETE FROM identity.public_report_story_not_checked WHERE report_id=$1", [marked.reportId])))
      .toMatchObject({ code: "55000", message: "REPORT_STORY_MARK_APPEND_ONLY" });
  });

  it("P3 the guard on a public report: no mark while the report is still being written, or once its story was checked", async () => {
    const writer = await account();
    const pending = await openPublicReport(writer);
    expect(await sqlError(() => rawMark("identity.public_report_story_not_checked", pending.reportId)))
      .toMatchObject({ code: "23514", message: "REPORT_STORY_MARK_INVALID" });
    const checked = await openPublicReport(writer);
    expect(await new PostgresPublicTreeRunnerRepository(runner).recordReport({ ...(await publicRecord(checked, null)), storyOutcome: "READY" })).toBe("RECORDED");
    expect(await sqlError(() => rawMark("identity.public_report_story_not_checked", checked.reportId)))
      .toMatchObject({ code: "23514", message: "REPORT_STORY_MARK_INVALID" });
  });

  it("P2 the public page's reader answers what 0206's answers for a page that shows nothing, on the runtime role", async () => {
    const ref = randomUUID();
    expect(await new PostgresPublicPageRepository(runtimeOnly).readReportOutcomes(ref)).toEqual([]);
    expect((await runtimeOnly.query("SELECT identity.read_public_debate_report_outcomes($1) AS o", [ref])).rows[0].o).toEqual([]);
  });
});
