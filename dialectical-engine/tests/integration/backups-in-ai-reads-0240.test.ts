// tests/integration/backups-in-ai-reads-0240.test.ts
// Migration 0240 on real PostgreSQL: the next versions of the AI problems read (0234) and of the read of one debate's calls (0238),
// and their doors, which know three backups the earlier versions missed. On seeded calls: a path debate whose first writer is refused
// and whose backup writer of another maker answers at `COMPOSER:SYNTHESIZER:RETRY:<r>`; a path debate whose backup writer is refused
// too; a classic debate whose answer and checker backups answer at the planned key; the same keys in a classic debate's answer by
// another AI at a later round; the web planner's and reader 2's runner-ups after a key with no seat suffix, beside a seat's main and
// runner-up; and a contribution check's first maker refused and its second maker answering. How each problem ended and how each
// call was sent, by the new reads and by the earlier ones (which stay as they were, for the release before), the doors' rule, the
// repository, that nothing a person or a model wrote comes back, and the step applied a second time. Amounts and names are made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAiProblemsRepository, createPool, migrate, type Pool } from "@debateai/db";
import * as contract from "@debateai/contract";
import { buildAiCallsPage, buildAiProblemsPage, type AiCallsAnswer, type AiProblemsSpanAnswer } from "@debateai/budget";
import { seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let api: Pool;
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const PROBLEMS = "ledger.read_ai_problems_v2(integer)";
const PROBLEMS_DOOR = "staff.read_ai_problems_v3(jsonb,text,integer,boolean)";
const CALLS = "ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)";
const CALLS_DOOR = "staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)";
const QUESTION = "A question only a person wrote";
const REPLY = "A reply only a model wrote";
const HAIKU = "preview:haiku-test";
const GLM = "preview:glm-test";
const DEEPSEEK = "preview:deepseek-test";
const QWEN = "preview:qwen-test";
/** The subject every call of a path debate's main answer names (apps/runner paths-main-answer.ts). */
const PATH_ANSWER = "paths-main-answer";
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const may = async (role: string, signature: string): Promise<boolean> => (await query(
  "SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, signature])).rows[0]!.ok as boolean;
/** A fixed clock for the calls' times, so their order is the test's: `at(5)` is five minutes after the first. */
const START = Date.now() - 6 * 3_600_000;
const at = (minutes: number): string => new Date(START + minutes * 60_000).toISOString();

/** Rows written with their triggers off, as the runner's definers would have written them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** A debate run of the owner's: a tree of its own. */
async function ownRun(owner: RlsTestAccount): Promise<string> {
  const runId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([[`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version,plan_tier)
      VALUES ($1,$5,$2,$3,'ASKER',$6::timestamptz,'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1,'premium')`,
      [runId, `owner:${owner.ownerRef}`, randomUUID(), seq, QUESTION, at(-30)]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]]]);
  return runId;
}

/** A refused reply (its parse error column holds only its code) or a read one. */
type Reply = Readonly<{ parse: "PARSED" | "SCHEMA_FAILED" }>;
let minute = 0;

/** One call: its ledger row a minute after the one before, its reply when given, and its charge. */
async function send(input: Readonly<{ runId: string; subject: string; key: string; model: string; outcome: string; reply?: Reply }>): Promise<void> {
  const attemptId = randomUUID();
  const replyRef = input.reply === undefined ? null : randomUUID();
  minute += 1;
  await seeded([
    ...(input.reply === undefined ? [] : [[`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http','model-x','Maker X','v1',$5,$6::jsonb,$7,$8,$9,$10,$11,ledger.allocate_sequence(),1,1)`,
      [replyRef, attemptId, input.runId, input.model, REPLY, JSON.stringify({ status: 200, attempt: 1, finish_reason: "stop", token_ceiling: 8192 }),
        input.reply.parse, input.reply.parse === "PARSED" ? null : `CONTENT_${input.reply.parse}`, "1".repeat(64), "2".repeat(64), "3".repeat(64)]] as const]),
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,$4,'UNASSIGNED',$5,$6,'input','contract',$7,$8::timestamptz,$9::timestamptz)`,
      [input.runId, attemptId, input.key, input.subject, input.outcome, input.model, replyRef, at(minute), at(minute)]],
    [`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
      VALUES ($1,'RUN',$2,$3,$4::date,11,110,22,$5)`, [randomUUID(), input.runId, input.model, at(minute).slice(0, 10), attemptId]]
  ]);
}
const refused: Reply = { parse: "SCHEMA_FAILED" };
const read: Reply = { parse: "PARSED" };

type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let owner: Actor;
/** A team member the Owner never allowed to read AI work. */
let member: Actor;
/** A team member the Owner allowed to read AI work. */
let reader: Actor;

/** A staff member as the staff ceremony leaves one, with its privilege session; the Owner holds TEAM_GRANT and the owner designation. */
async function staffActor(designated: boolean): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID();
  await query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), userId]);
  await query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await query("INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())", [userId]);
  await query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId,
    designated ? ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"] : ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE"]]);
  if (designated) {
    await query("UPDATE staff.owner_designation SET active=false WHERE active");
    await query("INSERT INTO staff.owner_designation(staff_id) VALUES($1)", [staffId]);
  }
  await query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context as Record<string, unknown>;
  return { userId, sessionId, staffId, privilegeId, context };
}

type Row = Record<string, unknown>;
type Problems = Readonly<Record<string, unknown>> & { lines: Row[]; latest: Row[]; money?: boolean };
type Calls = Readonly<{ root_run_id: string; calls: number; problems: number; rows: Row[]; next: number | null; money?: boolean }>;
/** The reads themselves, on the superuser: the doors only ask who is calling around them. 0234's and 0238's beside them. */
const problemsOf = async (version: "v1" | "v2"): Promise<Problems> => (await query(
  `SELECT ${version === "v1" ? "ledger.read_ai_problems" : "ledger.read_ai_problems_v2"}(7) AS read`)).rows[0]!.read as Problems;
const callsOf = async (version: "v2" | "v3", ref: string): Promise<Calls> => (await query(
  `SELECT ledger.read_debate_ai_calls_${version}($1::uuid,NULL,false,true) AS read`, [ref])).rows[0]!.read as Calls;
/** The doors, on the API's login, as `actor`. */
const problemsDoor = async (actor: Actor, offered = true): Promise<Problems> =>
  (await api.query("SELECT staff.read_ai_problems_v3($1::jsonb,$2,7,$3) AS problems", [actor.context, hash(actor.sessionId), offered])).rows[0]!.problems as Problems;
const callsDoor = async (actor: Actor, ref: string, offered = true): Promise<Calls | null> =>
  (await api.query("SELECT staff.read_debate_ai_calls_v3($1::jsonb,$2,$3::uuid,NULL,false,$4) AS calls", [actor.context, hash(actor.sessionId), ref, offered])).rows[0]!.calls as Calls | null;
/** How each problem send of a run ended, oldest first: [site, AI, ended]. */
const endings = (answer: Problems, runId: string) => answer.latest.filter((row) => row.run_id === runId)
  .map((row) => [row.site, row.model, row.ended]).reverse();
/** How each call of a run was sent: [site, AI, second_send, backup]. */
const ways = (answer: Calls) => answer.rows.map((row) => [row.site, row.model, row.second_send, row.backup]);

type Seeded = Readonly<{ path: string; pathRefused: string; classic: string; classicLater: string; web: string; contribution: string }>;
let s: Seeded;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  await query("CREATE ROLE backups_in_ai_reads_api LOGIN PASSWORD 'backups-in-ai-reads-fixture-only' IN ROLE debateai_runtime,debateai_billing_runtime");
  const url = new URL(database.connectionString);
  url.username = "backups_in_ai_reads_api";
  url.password = "backups-in-ai-reads-fixture-only";
  api = createPool(url.toString());
  owner = await staffActor(true);
  member = await staffActor(false);
  reader = await staffActor(false);
  // The Owner's gift of "may read AI work", as 0235's change writes it.
  await query(`INSERT INTO staff.ai_work_reader(staff_id,granted_by_staff_id,granted_designation_id,granted_operation_id)
    VALUES($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [reader.staffId, owner.staffId, randomUUID()]);
  const ana = await seedSessionAccount(database.pool, "backups-in-ai-reads-ana");
  const [path, pathRefused, classic, classicLater, web, contribution] = [await ownRun(ana), await ownRun(ana), await ownRun(ana),
    await ownRun(ana), await ownRun(ana), await ownRun(ana)];
  // A path debate's main answer, as tests/integration/v2-paths-run.test.ts records it: Haiku's draft refused twice (its own call's
  // second send), then a writer of a third company on the rounds after Haiku's, GLM's check, and the backup writer's second round.
  await send({ runId: path, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:INITIAL:1", model: HAIKU, outcome: "FAILED", reply: refused });
  await send({ runId: path, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:INITIAL:1", model: HAIKU, outcome: "FAILED", reply: refused });
  await send({ runId: path, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:RETRY:3", model: DEEPSEEK, outcome: "OK", reply: read });
  await send({ runId: path, subject: PATH_ANSWER, key: "POST_COMPOSE_R9:EVALUATOR:3", model: GLM, outcome: "FAILED", reply: refused });
  await send({ runId: path, subject: PATH_ANSWER, key: "POST_COMPOSE_R9:EVALUATOR:3:BACKUP", model: QWEN, outcome: "OK", reply: read });
  await send({ runId: path, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:RETRY:4", model: DEEPSEEK, outcome: "OK", reply: read });
  // A path debate whose backup writer is refused too, and the next backup writer never answered: nobody wrote the answer.
  await send({ runId: pathRefused, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:INITIAL:1", model: HAIKU, outcome: "FAILED", reply: refused });
  await send({ runId: pathRefused, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:RETRY:3", model: DEEPSEEK, outcome: "FAILED", reply: refused });
  await send({ runId: pathRefused, subject: PATH_ANSWER, key: "COMPOSER:SYNTHESIZER:RETRY:3", model: QWEN, outcome: "TIMED_OUT" });
  // A classic debate's answer (apps/runner answer-backups.ts): the planned writer refused and a backup at the planned key; the planned
  // checker refused and a backup at its key; then the planned writer's own second round.
  const answerId = randomUUID();
  await send({ runId: classic, subject: answerId, key: "COMPOSER:SYNTHESIZER:INITIAL:1", model: HAIKU, outcome: "FAILED", reply: refused });
  await send({ runId: classic, subject: answerId, key: "COMPOSER:SYNTHESIZER:INITIAL:1", model: DEEPSEEK, outcome: "OK", reply: read });
  await send({ runId: classic, subject: answerId, key: "POST_COMPOSE_R9:EVALUATOR:1", model: GLM, outcome: "FAILED", reply: refused });
  await send({ runId: classic, subject: answerId, key: "POST_COMPOSE_R9:EVALUATOR:1", model: QWEN, outcome: "OK", reply: read });
  await send({ runId: classic, subject: answerId, key: "COMPOSER:SYNTHESIZER:RETRY:2", model: HAIKU, outcome: "OK", reply: read });
  // The same keys in a classic debate's answer, another AI at a later round: no backup writer's loop, so no backup by the new rule.
  const laterId = randomUUID();
  await send({ runId: classicLater, subject: laterId, key: "COMPOSER:SYNTHESIZER:INITIAL:1", model: HAIKU, outcome: "FAILED", reply: refused });
  await send({ runId: classicLater, subject: laterId, key: "COMPOSER:SYNTHESIZER:RETRY:2", model: DEEPSEEK, outcome: "OK", reply: read });
  // The web: a dig's pick planner never answered and its runner-up did; reader 2 timed out and its runner-up read in its place; and a
  // seat's main and its runner-up, which 0234's rule already paired.
  await send({ runId: web, subject: "pick-2", key: "WEB:plan:2", model: HAIKU, outcome: "FAILED" });
  await send({ runId: web, subject: "pick-2", key: "WEB:plan:2:seat:runnerUp", model: QWEN, outcome: "OK", reply: read });
  await send({ runId: web, subject: "web-0", key: "WEB:read-top:0:2", model: DEEPSEEK, outcome: "TIMED_OUT" });
  await send({ runId: web, subject: "web-0", key: "WEB:read-top:0:2:seat:runnerUp", model: GLM, outcome: "OK", reply: read });
  await send({ runId: web, subject: "node-1", key: "JUDGE:root:0:seat:main", model: QWEN, outcome: "TIMED_OUT" });
  await send({ runId: web, subject: "node-1", key: "JUDGE:root:0:seat:runnerUp", model: GLM, outcome: "OK", reply: read });
  // A contribution check: the first maker refused at `:1`, the next maker answered at `:2`.
  await send({ runId: contribution, subject: "contribution-check", key: "CONTRIBUTION_CHECK:CHECKER:1", model: GLM, outcome: "FAILED", reply: refused });
  await send({ runId: contribution, subject: "contribution-check", key: "CONTRIBUTION_CHECK:CHECKER:2", model: QWEN, outcome: "OK", reply: read });
  s = { path, pathRefused, classic, classicLater, web, contribution };
}, 300_000);

afterAll(async () => {
  await api?.end();
  await database?.stop();
});

describe("0240: how a problem send ended, by the AI problems read's next version", () => {
  it("a path debate's first writer refused and a backup writer of another maker answering on the later rounds: answered by a backup", async () => {
    expect(endings(await problemsOf("v2"), s.path)).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "BACKUP"], ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "BACKUP"],
      ["POST_COMPOSE_R9:EVALUATOR:3", GLM, "BACKUP"], ["POST_COMPOSE_R9:EVALUATOR:3:BACKUP", QWEN, "BACKUP"]]);
    // 0234's read, which the release before calls, still says nobody answered the first writer.
    expect(endings(await problemsOf("v1"), s.path)[0]).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "NOT_ANSWERED"]);
    const line = (await problemsOf("v2")).lines.find((entry) => entry.site === "COMPOSER:SYNTHESIZER:INITIAL:1" && entry.model === HAIKU);
    // Haiku's two refused sends here, and its one in each of the other three debates of these keys.
    expect(line).toMatchObject({ kind: "FORM_REFUSED", times: 5, backup: 3, not_answered: 2 });
  });

  it("a path debate whose backup writers gave nothing usable either: not answered, every send of it", async () => {
    expect(endings(await problemsOf("v2"), s.pathRefused)).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "NOT_ANSWERED"], ["COMPOSER:SYNTHESIZER:RETRY:3", DEEPSEEK, "NOT_ANSWERED"],
      ["COMPOSER:SYNTHESIZER:RETRY:3", QWEN, "NOT_ANSWERED"]]);
  });

  it("a classic debate's answer and checker backups at the planned key are read as before; the same keys by another AI at a later round are no backup", async () => {
    for (const version of ["v1", "v2"] as const) {
      const answer = await problemsOf(version);
      expect(endings(answer, s.classic), version).toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "BACKUP"], ["POST_COMPOSE_R9:EVALUATOR:1", GLM, "BACKUP"]]);
      expect(endings(answer, s.classicLater), version).toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "NOT_ANSWERED"]]);
    }
  });

  it("a runner-up after a key with no seat suffix, and a contribution check's second maker: answered by a backup; 0234's read said nobody", async () => {
    const answer = await problemsOf("v2");
    expect(endings(answer, s.web)).toEqual([["WEB:plan:2", HAIKU, "BACKUP"], ["WEB:read-top:0:2", DEEPSEEK, "BACKUP"], ["JUDGE:root:0:seat:main", QWEN, "BACKUP"]]);
    expect(endings(answer, s.contribution)).toEqual([["CONTRIBUTION_CHECK:CHECKER:1", GLM, "BACKUP"]]);
    const before = await problemsOf("v1");
    expect(endings(before, s.web)).toEqual([["WEB:plan:2", HAIKU, "NOT_ANSWERED"], ["WEB:read-top:0:2", DEEPSEEK, "NOT_ANSWERED"], ["JUDGE:root:0:seat:main", QWEN, "BACKUP"]]);
    expect(endings(before, s.contribution)).toEqual([["CONTRIBUTION_CHECK:CHECKER:1", GLM, "NOT_ANSWERED"]]);
  });

  it("changes nothing else: every other key, count, charge, line and task is 0234's", async () => {
    const [before, after] = [await problemsOf("v1"), await problemsOf("v2")];
    // The sends the three rules now read as answered by a backup, and nothing more.
    const moved = (row: Row) => (row.run_id === s.path && row.site === "COMPOSER:SYNTHESIZER:INITIAL:1")
      || (row.run_id === s.web && (row.site === "WEB:plan:2" || row.site === "WEB:read-top:0:2")) || row.run_id === s.contribution;
    expect(after.latest.filter(moved).every((row) => row.ended === "BACKUP")).toBe(true);
    expect(after.latest.filter(moved)).toHaveLength(5);
    expect(after.latest.map((row) => moved(row) ? { ...row, ended: "NOT_ANSWERED" } : row)).toEqual(before.latest);
    const shifted = (line: Row): Row => {
      const now = after.lines.find((entry) => entry.site === line.site && entry.model === line.model && entry.kind === line.kind)!;
      const gained = (now.backup as number) - (line.backup as number);
      return { ...line, backup: now.backup, not_answered: (line.not_answered as number) - gained };
    };
    expect(after.lines).toEqual(before.lines.map(shifted));
    const { latest: _a, lines: _b, ...restAfter } = after;
    const { latest: _c, lines: _d, ...restBefore } = before;
    expect(restAfter).toEqual(restBefore);
  });
});

describe("0240: how each call was sent, by the read of one debate's calls' next version", () => {
  it("a path debate's backup writer is a backup, its first round no second send, its next round the same AI again", async () => {
    expect(ways(await callsOf("v3", s.path))).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, false, false], ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, true, false],
      ["COMPOSER:SYNTHESIZER:RETRY:3", DEEPSEEK, false, true], ["POST_COMPOSE_R9:EVALUATOR:3", GLM, false, false],
      ["POST_COMPOSE_R9:EVALUATOR:3:BACKUP", QWEN, false, true], ["COMPOSER:SYNTHESIZER:RETRY:4", DEEPSEEK, true, true]]);
    // 0238's read called the backup writer's first round the same AI again, and neither round a backup.
    expect(ways(await callsOf("v2", s.path)).filter(([site]) => (site as string).startsWith("COMPOSER:SYNTHESIZER:RETRY:"))).toEqual([
      ["COMPOSER:SYNTHESIZER:RETRY:3", DEEPSEEK, true, false], ["COMPOSER:SYNTHESIZER:RETRY:4", DEEPSEEK, true, false]]);
  });

  it("a path debate's backup writers that gave nothing: the first a backup, the next one at the same key a backup too", async () => {
    expect(ways(await callsOf("v3", s.pathRefused))).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, false, false], ["COMPOSER:SYNTHESIZER:RETRY:3", DEEPSEEK, false, true],
      ["COMPOSER:SYNTHESIZER:RETRY:3", QWEN, false, true]]);
  });

  it("a classic debate's answer is read as before: its backups at the planned key, its writer's second round the same AI again, no backup", async () => {
    for (const ref of [s.classic, s.classicLater]) expect(ways(await callsOf("v3", ref)), ref).toEqual(ways(await callsOf("v2", ref)));
    expect(ways(await callsOf("v3", s.classic))).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, false, false], ["COMPOSER:SYNTHESIZER:INITIAL:1", DEEPSEEK, false, true],
      ["POST_COMPOSE_R9:EVALUATOR:1", GLM, false, false], ["POST_COMPOSE_R9:EVALUATOR:1", QWEN, false, true],
      ["COMPOSER:SYNTHESIZER:RETRY:2", HAIKU, true, false]]);
    expect(ways(await callsOf("v3", s.classicLater))).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, false, false], ["COMPOSER:SYNTHESIZER:RETRY:2", DEEPSEEK, true, false]]);
  });

  it("a contribution check's second maker is a backup; the web runner-ups were already", async () => {
    expect(ways(await callsOf("v3", s.contribution))).toEqual([
      ["CONTRIBUTION_CHECK:CHECKER:1", GLM, false, false], ["CONTRIBUTION_CHECK:CHECKER:2", QWEN, false, true]]);
    expect(ways(await callsOf("v2", s.contribution))[1]).toEqual(["CONTRIBUTION_CHECK:CHECKER:2", QWEN, false, false]);
    for (const version of ["v2", "v3"] as const) {
      expect(ways(await callsOf(version, s.web)).filter(([site]) => (site as string).endsWith(":seat:runnerUp")).map((way) => way[3]), version)
        .toEqual([true, true, true]);
    }
  });

  it("changes nothing else: every other key of every call, the counts and the pages are 0238's", async () => {
    for (const ref of Object.values(s)) {
      const [before, after] = [await callsOf("v2", ref), await callsOf("v3", ref)];
      const flags = ({ second_send: _a, backup: _b, ...rest }: Row) => rest;
      expect(after.rows.map(flags), ref).toEqual(before.rows.map(flags));
      expect({ ...after, rows: [] }, ref).toEqual({ ...before, rows: [] });
    }
  });
});

describe("0240: the doors", () => {
  it("each read the staff owner's alone, each door the API's billing role's alone and the staff owner's own; the earlier ones left as they were", async () => {
    for (const role of ROLES) {
      for (const read of [PROBLEMS, CALLS]) expect(await may(role, read), `${role} ${read}`).toBe(false);
      for (const door of [PROBLEMS_DOOR, CALLS_DOOR, "staff.read_ai_problems_v2(jsonb,text,integer,boolean)",
        "staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)"]) expect(await may(role, door), `${role} ${door}`).toBe(role === "debateai_billing_runtime");
    }
    for (const read of [PROBLEMS, CALLS]) expect(await may("debateai_staff_security_owner", read), read).toBe(true);
    for (const fn of [PROBLEMS, CALLS, PROBLEMS_DOOR, CALLS_DOOR]) expect(await may("public", fn), fn).toBe(false);
    const owners = (await query(`SELECT p.oid::regprocedure::text AS signature, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS definer,
        p.proconfig AS config, p.provolatile AS volatility FROM pg_proc AS p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`,
      [[PROBLEMS, PROBLEMS_DOOR, CALLS, CALLS_DOOR, "ledger.read_ai_problems(integer)", "staff.read_ai_problems_v2(jsonb,text,integer,boolean)",
        "ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)", "staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)"]])).rows;
    const of = (signature: string) => { const { signature: _s, ...rest } = owners.find((row) => row.signature === signature)!; return rest; };
    // The same owner, definer, search_path and volatility as the version each follows.
    expect(of(PROBLEMS)).toEqual(of("ledger.read_ai_problems(integer)"));
    expect(of(PROBLEMS_DOOR)).toEqual(of("staff.read_ai_problems_v2(jsonb,text,integer,boolean)"));
    expect(of(CALLS)).toEqual(of("ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)"));
    expect(of(CALLS_DOOR)).toEqual(of("staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)"));
    expect(of(PROBLEMS_DOOR)).toMatchObject({ owner: "debateai_staff_security_owner", definer: true, config: ["search_path=pg_catalog"] });
    await expect(api.query("SELECT ledger.read_ai_problems_v2(7)")).rejects.toMatchObject({ code: "42501" });
    await expect(api.query("SELECT ledger.read_debate_ai_calls_v3($1::uuid,NULL,false,true)", [s.path])).rejects.toMatchObject({ code: "42501" });
  });

  it("the AI problems door: the Owner always with every charge; an allowed member only while offered, with no charge; any other refused", async () => {
    for (const offered of [true, false]) {
      const answer = await problemsDoor(owner, offered);
      expect(answer.money).toBe(true);
      expect({ ...answer, money: undefined }).toEqual({ ...(await problemsOf("v2")), money: undefined });
    }
    const readers = await problemsDoor(reader, true);
    expect(readers.money).toBe(false);
    expect(JSON.stringify(readers)).not.toContain("charge_micros");
    expect(endings(readers, s.path)[0]).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU, "BACKUP"]);
    await expect(problemsDoor(reader, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(problemsDoor(member)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(problemsDoor({ ...owner, context: { ...owner.context, staffId: randomUUID() } })).rejects.toThrow();
  });

  it("the calls door: the Owner always with each charge; an allowed member only while offered, with no charge; any other refused; null for no debate", async () => {
    for (const offered of [true, false]) {
      const answer = (await callsDoor(owner, s.path, offered))!;
      expect(answer.money).toBe(true);
      expect(ways(answer)).toEqual(ways(await callsOf("v3", s.path)));
    }
    const readers = (await callsDoor(reader, s.path, true))!;
    expect(readers.money).toBe(false);
    expect(JSON.stringify(readers)).not.toContain("charge_micros");
    await expect(callsDoor(reader, s.path, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(callsDoor(member, s.path)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(await callsDoor(owner, randomUUID())).toBeNull();
  });

  it("the repository reads both through the new doors, and the arranged pages fit the contract", async () => {
    const repository = new PostgresAiProblemsRepository(api);
    const span = await repository.readSpan(owner.context as never, hash(owner.sessionId), 7, true) as Problems;
    expect(endings(span, s.contribution)).toEqual([["CONTRIBUTION_CHECK:CHECKER:1", GLM, "BACKUP"]]);
    const page = contract.AiProblemsPageSchema.parse(buildAiProblemsPage(span as unknown as AiProblemsSpanAnswer, 7));
    expect(page.lines.find((entry) => entry.step === "COMPOSER:SYNTHESIZER" && entry.model === HAIKU)).toMatchObject({ ended: { backup: 3, not_answered: 2 } });
    const calls = await repository.readDebateCalls(owner.context as never, hash(owner.sessionId), s.path, null, false, true) as Calls;
    const table = contract.AiCallsTabSchema.parse({ ...buildAiCallsPage(calls as unknown as AiCallsAnswer), reading: true, money: true });
    expect(table.rows.filter((row) => row.site === "COMPOSER:SYNTHESIZER:RETRY:3")).toMatchObject([{ backup: true, second_send: false }]);
  });

  it("returns nothing a person or a model wrote", async () => {
    const text = JSON.stringify([await problemsOf("v2"), ...await Promise.all(Object.values(s).map((ref) => callsOf("v3", ref)))]);
    for (const words of [QUESTION, REPLY, "CONTENT_SCHEMA_FAILED"]) expect(text).not.toContain(words);
  });
});

describe("0240: replayed", () => {
  it("applies a second time over itself: the four functions and both answers stay as they were", async () => {
    const functions = async () => (await query(`
      SELECT p.oid::regprocedure::text signature, pg_get_userbyid(p.proowner) owner, p.proacl::text acl, md5(pg_get_functiondef(p.oid)) body
      FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`, [[PROBLEMS, PROBLEMS_DOOR, CALLS, CALLS_DOOR]])).rows;
    const before = await functions();
    expect(before).toHaveLength(4);
    const [problems, calls] = [await problemsOf("v2"), await callsOf("v3", s.path)];
    await query(await readFile(new URL("../../migrations/0240_backups_in_ai_reads.sql", import.meta.url), "utf8"));
    expect(await functions()).toEqual(before);
    expect(await problemsOf("v2")).toEqual(problems);
    expect(await callsOf("v3", s.path)).toEqual(calls);
  });
});
