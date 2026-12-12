import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPool,
  migrate,
  PostgresDigModelRunnerRepository,
  PostgresInvestigationReportRepository,
  PostgresInvestigationReportRunnerRepository,
  PostgresInvestigationRepository,
  PostgresPublicPageRepository,
  PostgresPublicTreeRunnerRepository,
  type InvestigationReportRecord,
  type PathRewriteRecord,
  type PieceSettingsVersion,
  type Pool,
  type WebSealed
} from "@debateai/db";
import { asRequestOf, seedLiveSession } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0260 on real PostgreSQL: a dig's rewrite and a report's answer served not checked. 0134's rule on a dig's rewrite and 0136's on a report's
 * answer, loosened by the mark on the row alone: a written row names its checker or is marked, never both, and only a row kept with a
 * reservation is marked; every other clause holds as before. The runner's twins of 0169's and 0197's writers store a marked row; the
 * release before's writers still store an ordinary one; the rewrite's shape says whether a row is marked; the owner reads which reports
 * carry a mark; a public report's answer may carry one too, never beside a checker. The step's SQL applied a second time changes nothing.
 * Data is made up.
 */
let database: TestDatabase;
let api: Pool;
let requests: Pool;
let runner: Pool;
let runtimeOnly: Pool;
let sequence = 9_800_000;
const SECRET = Buffer.alloc(32, 5);
const ENVELOPE = { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const LINEAGE = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
const REPORT_LINE = "INVESTIGATION_REPORT_INPUT_OVER_LIMIT";
const REWRITE_LINE = "PATH_REWRITE_INPUT_OVER_LIMIT";

type SqlError = { code?: string | undefined; message?: string | undefined; constraint?: string | undefined };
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
    VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `unchecked2-${userId}`]);
  const ownerRef = (await database.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
  return { userId, ownerRef, token: await seedLiveSession(database.pool, userId) };
}
const asking = (person: Account): Pool => asRequestOf(requests, person.token);
/** Rows the runner would write, or rows a rule must refuse on its own, as the superuser with triggers off (a CHECK still applies). */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
/** A settled private debate with content encryption and its attestation secret. */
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
async function sealed(runId: string, carrier: string, ref: string): Promise<WebSealed> {
  const attestation = (await database.pool.query<{ value: Buffer }>(`SELECT audit_crypto_internal.hmac(
      core.content_envelope_attestation_bytes($1,$2,$3,'content_ciphertext',$4::jsonb),$5::bytea,'sha256') AS value`,
    [runId, carrier, ref, JSON.stringify(ENVELOPE), SECRET])).rows[0]!.value;
  return { envelope: ENVELOPE as never, attestation };
}

/* ----------------------------------------------------------------- a dig's rewrite */

/** A dig of the owner's debate holding its turn on a path, first in line. */
async function digOnPath(owner: Account): Promise<Readonly<{ parent: string; dig: string }>> {
  const parent = await run(owner);
  const dig = await run(owner);
  await seeded([["INSERT INTO identity.path_rewrite_turn (run_id,owner_ref,parent_run_id,position_ref,path_seq) VALUES ($1,$2,$3,'pos-1',1)",
    [dig, owner.ownerRef, parent]]]);
  return { parent, dig };
}
const rewriteOf = async (dig: string, over: Partial<PathRewriteRecord> = {}): Promise<PathRewriteRecord & PieceSettingsVersion> => {
  const rewriteId = randomUUID();
  return { rewriteId, digRunId: dig, parentAnswerVersion: 1, basedOnRewriteId: null, outcome: "READY_WITH_RESERVATION", failureCode: null,
    fateBefore: "HELD_UP", fateAfter: "PARTLY_HELD", verdict: null, writerLineage: LINEAGE, checkerLineage: null, rounds: 1, artifactRefs: [randomUUID()],
    content: await sealed(dig, "identity.path_rewrite", rewriteId), settingsVersion: 31, notChecked: REWRITE_LINE, ...over };
};
/** A row inserted straight into the table (its turn's key off with the triggers): only the table's own rules judge it. */
const rawRewrite = (input: Readonly<{ outcome: string; checker: boolean; mark: string | null }>) => seeded([[`INSERT INTO identity.path_rewrite
    (rewrite_id,run_id,owner_ref,parent_run_id,parent_answer_version,position_ref,path_seq,outcome,failure_code,fate_before,fate_after,
     writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext,content_attestation,not_checked)
    VALUES ($1,$2,$3,$4,1,'pos-1',7,$5,NULL,'HELD_UP','PARTLY_HELD',$6::jsonb,$7::jsonb,1,'[]'::jsonb,$8::jsonb,$9,$10)`,
  [randomUUID(), randomUUID(), randomUUID(), randomUUID(), input.outcome, JSON.stringify(LINEAGE), input.checker ? JSON.stringify(LINEAGE) : null,
    JSON.stringify(ENVELOPE), Buffer.alloc(32, 1), input.mark]]]);

/* ----------------------------------------------------------------- a report */

async function investigation(owner: Account): Promise<Readonly<{ id: string; root: string }>> {
  const investigations = new PostgresInvestigationRepository(asking(owner));
  const root = await run(owner);
  const id = (await investigations.open(owner.ownerRef, root))!;
  expect(await investigations.close(owner.ownerRef, id)).toMatchObject({ outcome: "CLOSED" });
  return { id, root };
}
const reportOf = async (id: string, root: string, over: Partial<InvestigationReportRecord> = {}): Promise<InvestigationReportRecord & PieceSettingsVersion> => {
  const reportId = randomUUID();
  return { investigationId: id, reportVersion: 1, reportId, outcome: "READY_WITH_RESERVATION", storyOutcome: "READY", failureCode: null,
    coveredRewrite: null, dossierFingerprint: "a".repeat(64), ladderStep: 1, leftOut: 0, answerRounds: 1, storyRounds: 1,
    writerLineage: LINEAGE, checkerLineage: null, artifactRefs: [randomUUID()], spentMicros: 90_000,
    content: await sealed(root, "identity.investigation_report", reportId), settingsVersion: 31, storyNotChecked: null, answerNotChecked: REPORT_LINE, ...over };
};
const rawReport = (input: Readonly<{ outcome: string; checker: boolean; mark: string | null }>) => seeded([[`INSERT INTO identity.investigation_report
    (investigation_id,report_version,report_id,owner_ref,root_run_id,outcome,story_outcome,failure_code,dossier_fingerprint,ladder_step,left_out,
     answer_rounds,story_rounds,writer_lineage,checker_lineage,artifact_refs,spent_micros,content_ciphertext,content_attestation,answer_not_checked)
    VALUES ($1,1,$2,$3,$4,$5,'READY',NULL,$6,1,0,1,1,$7::jsonb,$8::jsonb,'[]'::jsonb,0,$9::jsonb,$10,$11)`,
  [randomUUID(), randomUUID(), randomUUID(), randomUUID(), input.outcome, "b".repeat(64), JSON.stringify(LINEAGE), input.checker ? JSON.stringify(LINEAGE) : null,
    JSON.stringify(ENVELOPE), Buffer.alloc(32, 1), input.mark]]]);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Replay-safe: the step's own SQL applied a second time changes nothing, and the chain's postconditions still hold after it.
  await database.pool.query(await readFile(new URL("../../migrations/0260_rewrite_and_answer_served_not_checked.sql", import.meta.url), "utf8"));
  await migrate(database.pool);
  await database.pool.query("CREATE ROLE unc2_api LOGIN PASSWORD 'unc2-api-test-only' IN ROLE debateai_runtime,debateai_billing_runtime");
  await database.pool.query("CREATE ROLE unc2_runner LOGIN PASSWORD 'unc2-runner-test-only' IN ROLE debateai_runtime,debateai_rls_all_accounts");
  await database.pool.query("CREATE ROLE unc2_runtime LOGIN PASSWORD 'unc2-runtime-test-only' IN ROLE debateai_runtime");
  api = loginPool("unc2_api", "unc2-api-test-only");
  runner = loginPool("unc2_runner", "unc2-runner-test-only");
  runtimeOnly = loginPool("unc2_runtime", "unc2-runtime-test-only");
  const apiUrl = new URL(database.connectionString);
  apiUrl.username = "unc2_api";
  apiUrl.password = "unc2-api-test-only";
  requests = createPool(apiUrl.toString(), { crossAccount: api });
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end(), runtimeOnly?.end(), requests?.end()]);
  await database?.stop();
});

describe("0260 a dig's rewrite served not checked", () => {
  it("R1 0134's rule, loosened by the mark alone: no checker without the mark, never a mark beside a checker, a mark only with a reservation", async () => {
    // The old rule's cases still refuse: a written row with neither a checker nor the mark.
    for (const outcome of ["READY", "READY_WITH_RESERVATION"]) {
      expect(await sqlError(() => rawRewrite({ outcome, checker: false, mark: null }))).toMatchObject({ code: "23514", constraint: "path_rewrite_outcome_shape" });
    }
    // A marked row that names a checker, and a mark on a READY row.
    expect(await sqlError(() => rawRewrite({ outcome: "READY_WITH_RESERVATION", checker: true, mark: REWRITE_LINE })))
      .toMatchObject({ code: "23514", constraint: "path_rewrite_outcome_shape" });
    expect(await sqlError(() => rawRewrite({ outcome: "READY", checker: false, mark: REWRITE_LINE })))
      .toMatchObject({ code: "23514", constraint: "path_rewrite_outcome_shape" });
    // A mark that is no code.
    expect(await sqlError(() => rawRewrite({ outcome: "READY_WITH_RESERVATION", checker: false, mark: "not a code" })))
      .toMatchObject({ code: "23514", constraint: "path_rewrite_not_checked_check" });
    // What the loosened rule lets through: a marked row with no checker, and, as before, a checked one.
    await rawRewrite({ outcome: "READY_WITH_RESERVATION", checker: false, mark: REWRITE_LINE });
    await rawRewrite({ outcome: "READY", checker: true, mark: null });
  });

  it("R2 the runner's twins store the marked row; the release before's writer still stores a checked one; the rewrite's shape says which", async () => {
    const person = await account();
    const marked = await digOnPath(person);
    const record = await rewriteOf(marked.dig);
    expect(await new PostgresDigModelRunnerRepository(runner).recordRewrite(record)).toBe("RECORDED");
    const read = await new PostgresDigModelRunnerRepository(runner).readPathRewrites(marked.parent);
    expect(read?.paths).toEqual([expect.objectContaining({ run_id: marked.dig, state: "READY_WITH_RESERVATION", checker_lineage: null, not_checked: true })]);
    expect((await database.pool.query("SELECT not_checked FROM identity.path_rewrite WHERE rewrite_id=$1", [record.rewriteId])).rows)
      .toEqual([{ not_checked: REWRITE_LINE }]);
    // The twin refuses a mark beside a checker, or on a READY row, before anything is written.
    const other = await digOnPath(person);
    for (const wrong of [{ checkerLineage: LINEAGE }, { outcome: "READY" as const }]) {
      expect(await sqlError(async () => new PostgresDigModelRunnerRepository(runner).recordRewrite(await rewriteOf(other.dig, wrong))))
        .toMatchObject({ code: "22023", message: "PATH_REWRITE_INVALID" });
    }
    // And a row with neither still meets the table's rule.
    expect(await sqlError(async () => new PostgresDigModelRunnerRepository(runner).recordRewrite(await rewriteOf(other.dig, { notChecked: null }))))
      .toMatchObject({ code: "23514" });
    // 0169's writer, which the release before calls: a checked row, unmarked, read as not marked.
    const plain = await rewriteOf(other.dig, { outcome: "READY", checkerLineage: LINEAGE, notChecked: null });
    expect((await runner.query(`SELECT identity.record_path_rewrite_with_settings($1,$2,1,NULL,'READY',NULL,'HELD_UP','PARTLY_HELD',NULL,NULL,$3::jsonb,$4::jsonb,
        1::smallint,'[]'::jsonb,$5::jsonb,$6,31) AS outcome`, [plain.rewriteId, other.dig, JSON.stringify(LINEAGE), JSON.stringify(LINEAGE), JSON.stringify(ENVELOPE),
      plain.content!.attestation])).rows[0].outcome).toBe("RECORDED");
    expect((await new PostgresDigModelRunnerRepository(runner).readPathRewrites(other.parent))?.paths)
      .toEqual([expect.objectContaining({ run_id: other.dig, state: "READY", not_checked: false })]);
  });

  it("R3 the twins are the cross-account marker's alone", async () => {
    const person = await account();
    const { dig } = await digOnPath(person);
    for (const pool of [api, runtimeOnly]) {
      expect(await sqlError(async () => new PostgresDigModelRunnerRepository(pool).recordRewrite(await rewriteOf(dig)))).toMatchObject({ code: "42501" });
    }
  });
});

describe("0260 a report's answer served not checked", () => {
  it("A1 0136's rule, loosened by the mark alone, with every other clause as before", async () => {
    for (const outcome of ["READY", "READY_WITH_RESERVATION"]) {
      expect(await sqlError(() => rawReport({ outcome, checker: false, mark: null }))).toMatchObject({ code: "23514", constraint: "investigation_report_shape" });
    }
    expect(await sqlError(() => rawReport({ outcome: "READY_WITH_RESERVATION", checker: true, mark: REPORT_LINE })))
      .toMatchObject({ code: "23514", constraint: "investigation_report_shape" });
    expect(await sqlError(() => rawReport({ outcome: "READY", checker: false, mark: REPORT_LINE })))
      .toMatchObject({ code: "23514", constraint: "investigation_report_shape" });
    expect(await sqlError(() => rawReport({ outcome: "READY_WITH_RESERVATION", checker: false, mark: "nope" })))
      .toMatchObject({ code: "23514", constraint: "investigation_report_answer_not_checked_check" });
    await rawReport({ outcome: "READY_WITH_RESERVATION", checker: false, mark: REPORT_LINE });
    await rawReport({ outcome: "READY", checker: true, mark: null });
  });

  it("A2 the runner's twin stores the marked report with 0259's story mark in one go; the owner reads both marks; the release before still writes", async () => {
    const person = await account();
    const other = await account();
    const reports = new PostgresInvestigationReportRunnerRepository(runner);
    const { id, root } = await investigation(person);
    const record = await reportOf(id, root, { storyOutcome: "READY_WITH_RESERVATION", storyNotChecked: REPORT_LINE });
    expect(await reports.record(record)).toBe("RECORDED");
    expect((await database.pool.query("SELECT answer_not_checked, checker_lineage FROM identity.investigation_report WHERE report_id=$1", [record.reportId])).rows)
      .toEqual([{ answer_not_checked: REPORT_LINE, checker_lineage: null }]);
    expect(await new PostgresInvestigationReportRepository(asking(person)).readNotChecked(person.ownerRef, root))
      .toEqual([{ report_id: record.reportId, story_not_checked: true, answer_not_checked: true }]);
    expect(await new PostgresInvestigationReportRepository(asking(other)).readNotChecked(other.ownerRef, root)).toBeNull();
    // 0136's reader, which the release before's API calls, reads the row as a written report kept with a reservation.
    expect((await new PostgresInvestigationReportRepository(asking(person)).read(person.ownerRef, root))?.reports)
      .toEqual([expect.objectContaining({ report_id: record.reportId, outcome: "READY_WITH_RESERVATION", story_outcome: "READY_WITH_RESERVATION", content: ENVELOPE })]);
    // The twin refuses a mark beside a checker, or on a READY answer, before anything is written.
    const second = await investigation(person);
    for (const wrong of [{ checkerLineage: LINEAGE }, { outcome: "READY" as const }]) {
      expect(await sqlError(async () => reports.record(await reportOf(second.id, second.root, wrong))))
        .toMatchObject({ code: "22023", message: "INVESTIGATION_REPORT_RECORD_INVALID" });
    }
    // 0169's writer, which the release before's runner calls, still stores a checked report; the owner reads no mark for it.
    const plain = await reportOf(second.id, second.root, { outcome: "READY", checkerLineage: LINEAGE, answerNotChecked: null });
    expect((await runner.query(`SELECT identity.record_investigation_report_version_with_settings($1,1,$2,'READY','READY',NULL,NULL,NULL,$3,1::smallint,0,
        1::smallint,1::smallint,$4::jsonb,$5::jsonb,'[]'::jsonb,0,$6::jsonb,$7,31) AS outcome`, [second.id, plain.reportId, plain.dossierFingerprint,
      JSON.stringify(LINEAGE), JSON.stringify(LINEAGE), JSON.stringify(ENVELOPE), plain.content!.attestation])).rows[0].outcome).toBe("RECORDED");
    expect(await new PostgresInvestigationReportRepository(asking(person)).readNotChecked(person.ownerRef, second.root)).toEqual([]);
  });

  it("A3 a public report's answer: marked only with a reservation and no checker; the page's reader says so", async () => {
    const writer = await account();
    const tree = new PostgresPublicTreeRunnerRepository(runner);
    const open = async () => {
      const reportId = randomUUID();
      const carrier = await run(writer);
      await seeded([[`INSERT INTO identity.public_report (report_id,publication_ref,report_version,writer_ref,carrier_run_id,free)
        VALUES ($1,$2,1,$3,$4,false)`, [reportId, randomUUID(), writer.ownerRef, carrier]]]);
      return { reportId, carrier };
    };
    const recordOf = async (opened: Readonly<{ reportId: string; carrier: string }>, over: Record<string, unknown> = {}) => ({
      reportId: opened.reportId, outcome: "READY_WITH_RESERVATION" as const, storyOutcome: "READY" as const, failureCode: null, fingerprint: "c".repeat(64),
      ladderStep: 1, leftOut: 0, answerRounds: 1, storyRounds: 1, writerLineage: LINEAGE, checkerLineage: null, artifactRefs: [], spentMicros: 40_000,
      content: await sealed(opened.carrier, "identity.public_report", opened.reportId), settingsVersion: 31, storyNotChecked: null, answerNotChecked: REPORT_LINE, ...over });
    const marked = await open();
    expect(await tree.recordReport(await recordOf(marked))).toBe("RECORDED");
    expect((await database.pool.query("SELECT answer_not_checked FROM identity.public_report WHERE report_id=$1", [marked.reportId])).rows)
      .toEqual([{ answer_not_checked: REPORT_LINE }]);
    for (const wrong of [{ checkerLineage: LINEAGE }, { outcome: "READY" }]) {
      expect(await sqlError(async () => tree.recordReport(await recordOf(await open(), wrong) as never))).toMatchObject({ code: "22023", message: "PUBLIC_REPORT_INVALID" });
    }
    // The table's own rule, whoever writes: a marked row beside a checker, or on a READY report, is refused; a marked one with neither stands.
    const rawPublic = (outcome: string, checker: boolean, mark: string | null) => seeded([[`INSERT INTO identity.public_report
        (report_id,publication_ref,report_version,carrier_run_id,free,outcome,recorded_at,checker_lineage,content_ciphertext,content_attestation,answer_not_checked)
        VALUES ($1,$2,1,$3,false,$4,now(),$5::jsonb,$6::jsonb,$7,$8)`,
      [randomUUID(), randomUUID(), randomUUID(), outcome, checker ? JSON.stringify(LINEAGE) : null, JSON.stringify(ENVELOPE), Buffer.alloc(32, 1), mark]]]);
    expect(await sqlError(() => rawPublic("READY_WITH_RESERVATION", true, REPORT_LINE))).toMatchObject({ code: "23514", constraint: "public_report_answer_not_checked_check" });
    expect(await sqlError(() => rawPublic("READY", false, REPORT_LINE))).toMatchObject({ code: "23514", constraint: "public_report_answer_not_checked_check" });
    // A row still being written (its outcome NULL) carries no mark.
    expect(await sqlError(() => seeded([[`INSERT INTO identity.public_report (report_id,publication_ref,report_version,carrier_run_id,free,answer_not_checked)
        VALUES ($1,$2,1,$3,false,$4)`, [randomUUID(), randomUUID(), randomUUID(), REPORT_LINE]]])))
      .toMatchObject({ code: "23514", constraint: "public_report_answer_not_checked_check" });
    await rawPublic("READY_WITH_RESERVATION", false, REPORT_LINE);
    expect(await new PostgresPublicPageRepository(runtimeOnly).readReportOutcomes(randomUUID())).toEqual([]);
  });
});

describe("0260 a public dig's own rewrite served not checked", () => {
  const LINE = "PATH_REWRITE_INPUT_OVER_LIMIT";
  /** A row inserted straight into 0138's table (its turn's key off with the triggers): only the table's own rules judge it. */
  const rawUpdate = (input: Readonly<{ outcome: string; checker: boolean; mark: string | null }>) => seeded([[`INSERT INTO identity.path_update
      (update_id,run_id,owner_ref,parent_run_id,position_ref,outcome,failure_code,changed,fate_before,fate_after,writer_lineage,checker_lineage,rounds,
       artifact_refs,content_ciphertext,content_attestation,not_checked)
      VALUES ($1,$2,$3,$4,'pos-1',$5,NULL,true,'HELD_UP','PARTLY_HELD',$6::jsonb,$7::jsonb,1,'[]'::jsonb,$8::jsonb,$9,$10)`,
    [randomUUID(), randomUUID(), randomUUID(), randomUUID(), input.outcome, JSON.stringify(LINEAGE), input.checker ? JSON.stringify(LINEAGE) : null,
      JSON.stringify(ENVELOPE), Buffer.alloc(32, 1), input.mark]]]);
  /** The public lane's writer with the mark, as the runner calls it (the content and the version as any). */
  const twin = (pool: Pool, updateId: string, over: Readonly<{ checker?: boolean; outcome?: string; mark?: string | null }> = {}) => pool.query(
    `SELECT identity.record_public_path_update_with_check($1,NULL,NULL,$2,NULL,true,'HELD_UP','PARTLY_HELD',$3::jsonb,$4::jsonb,1::smallint,'[]'::jsonb,$5::jsonb,$6,31,$7) AS outcome`,
    [updateId, over.outcome ?? "READY_WITH_RESERVATION", JSON.stringify(LINEAGE), over.checker === true ? JSON.stringify(LINEAGE) : null, JSON.stringify(ENVELOPE),
      Buffer.alloc(32, 1), over.mark === undefined ? LINE : over.mark]);

  it("U1 0138's rule, loosened by the mark alone: no checker without the mark, never a mark beside a checker, a mark only with a reservation", async () => {
    for (const outcome of ["READY", "READY_WITH_RESERVATION"]) {
      expect(await sqlError(() => rawUpdate({ outcome, checker: false, mark: null }))).toMatchObject({ code: "23514", constraint: "path_update_outcome_shape" });
    }
    expect(await sqlError(() => rawUpdate({ outcome: "READY_WITH_RESERVATION", checker: true, mark: LINE }))).toMatchObject({ code: "23514", constraint: "path_update_outcome_shape" });
    expect(await sqlError(() => rawUpdate({ outcome: "READY", checker: false, mark: LINE }))).toMatchObject({ code: "23514", constraint: "path_update_outcome_shape" });
    expect(await sqlError(() => rawUpdate({ outcome: "READY_WITH_RESERVATION", checker: false, mark: "lower case" })))
      .toMatchObject({ code: "23514", constraint: "path_update_not_checked_check" });
    await rawUpdate({ outcome: "READY_WITH_RESERVATION", checker: false, mark: LINE });
    await rawUpdate({ outcome: "READY", checker: true, mark: null });
  });

  it("U2 the public lane's writer: a mark beside a checker or without a reservation is refused before anything is read; on a climb's turn too; the marker's alone", async () => {
    for (const over of [{ checker: true }, { outcome: "READY" }, { mark: "not a code" }]) {
      expect(await sqlError(() => twin(runner, randomUUID(), over))).toMatchObject({ code: "22023", message: "PATH_UPDATE_INVALID" });
    }
    // A climb's turn (step 1, caused by the rewrite below): its row never carries the mark.
    const climb = randomUUID();
    await seeded([[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id)
      VALUES ($1,$2,$3,$4,'pos-1','CLIMB',1,'PATH_REWRITE',$5)`, [climb, randomUUID(), randomUUID(), randomUUID(), randomUUID()]]]);
    expect(await sqlError(() => twin(runner, climb))).toMatchObject({ code: "22023", message: "PATH_UPDATE_INVALID" });
    // Without the mark the same call goes on to 0169's own checks (this made-up dig is no live debate).
    expect((await twin(runner, climb, { checker: true, mark: null, outcome: "READY" })).rows[0].outcome).toBe("NOT_LIVE");
    for (const pool of [api, runtimeOnly]) expect(await sqlError(() => twin(pool, randomUUID()))).toMatchObject({ code: "42501" });
  });
});
