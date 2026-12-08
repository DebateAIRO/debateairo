// tests/integration/debate-ai-calls-0236.test.ts
// Migration 0236 on real PostgreSQL: every AI call of one debate's tree, and its door. A tree of a root, a dig of it and a dig of a
// public page's debate made by someone else, with healthy and failed calls, a same-AI second send, a backup checker, a seat's
// runner-up, a backup writer, a repair, a numbered retry and a reply that says it was a follow-up, beside another debate whose calls
// must not appear and a pile of calls that make the tree hold more than one page. What each call says (when, which run, the site,
// the AI, the level, how it ended, the kind, how it was sent, the tokens, the limit, the reply's id), the order, the page bound and
// its cursor, the problem calls alone, the three ids that name the same debate, the door (the Owner with every charge; a member the
// Owner allowed only while the server offers the reading and with no charge; a member without it refused in the database), that the
// read reads its tables by their indexes, that nothing a person or a model wrote comes back, and the step applied a second time.
// Beside it, 0238's read and door: 0236's under new names, each call also with what it wrote to the vendor's prompt cache (a count
// where its reply records one, null where it records none or there is no reply), behind the same door rule; 0236's own answer
// stays as it was, for the release before. Amounts and names are made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAiProblemsRepository, createPool, migrate, type Pool } from "@debateai/db";
import * as contract from "@debateai/contract";
import { buildAiCallsPage, type AiCallsAnswer } from "@debateai/budget";
import { seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let api: Pool;
/** The API's login: the billing role and the runtime, as the API's own pool. */
let apiUrl: string;
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const READ = "ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)";
const DOOR = "staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)";
/** 0238's read and door: 0236's, each call with what it wrote to the vendor's prompt cache. */
const READ_V2 = "ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)";
const DOOR_V2 = "staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)";
const QUESTION = "A question only a person wrote";
const REPLY = "A reply only a model wrote";
/** A refused reply's parse error column holds only its code (0040's CHECK); the check's own words are sealed with the reply. */
const refusalCode = (parse: string): string => `CONTENT_${parse}`;
const GLM = "preview:glm-test";
const DEEPSEEK = "preview:deepseek-test";
const QWEN = "preview:qwen-test";
const HAIKU = "preview:haiku-test";
/** Calls added to one dig so the tree holds more than one page. */
const PILE = 520;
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

/** A debate run of the owner's, asked at `asOf`. */
async function ownRun(owner: RlsTestAccount, asOf: string): Promise<string> {
  const runId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([[`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version,plan_tier)
      VALUES ($1,$5,$2,$3,'ASKER',$6::timestamptz,'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1,'premium')`,
      [runId, `owner:${owner.ownerRef}`, randomUUID(), seq, QUESTION, asOf]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]]]);
  return runId;
}

type Reply = Readonly<{ parse: "PARSED" | "PARSE_FAILED" | "SCHEMA_FAILED"; finish?: string; ceiling?: number; thinking?: number | null;
  cached?: number | null; failureClass?: string | null; form?: string | null; cacheWrite?: number | null; cacheWriteHour?: number | null }>;

/**
 * One call: its ledger row started at `at(minute)` and finished a minute later, its reply when given, and its charge when given.
 * `attemptId`: an attempt another row already names, for a second ledger row of the same attempt.
 */
async function send(input: Readonly<{ runId: string; subject: string; key: string; model: string; outcome: string; minute: number; level?: string | null;
  reply?: Reply; micros?: number; inputTokens?: number; outputTokens?: number; attemptId?: string }>): Promise<Readonly<{ attemptId: string; replyRef: string | null }>> {
  const attemptId = input.attemptId ?? randomUUID();
  const replyRef = input.reply === undefined ? null : randomUUID();
  const reply = input.reply;
  await seeded([
    ...(reply === undefined ? [] : [[`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version,
        thinking_tokens, cached_input_tokens, reply_failure_class, reply_form, cache_write_tokens, cache_write_1h_tokens
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http','model-x','Maker X','v1',$5,$6::jsonb,$7,$8,$9,$10,$11,ledger.allocate_sequence(),1,1,$12,$13,$14,$15,$16,$17)`,
      [replyRef, attemptId, input.runId, input.model, REPLY,
        JSON.stringify({ status: 200, attempt: 1, finish_reason: reply.finish ?? "stop", token_ceiling: reply.ceiling ?? 8192 }),
        reply.parse, reply.parse === "PARSED" ? null : refusalCode(reply.parse), "1".repeat(64), "2".repeat(64), "3".repeat(64), reply.thinking ?? null,
        reply.cached ?? null, reply.failureClass ?? null, reply.form ?? null, reply.cacheWrite ?? null, reply.cacheWriteHour ?? null]] as const]),
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, thinking_level
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,$4,'UNASSIGNED',$5,$6,'input','contract',$7,$8::timestamptz,$9::timestamptz,$10)`,
      [input.runId, attemptId, input.key, input.subject, input.outcome, input.model, replyRef, at(input.minute), at(input.minute + 1), input.level ?? null]],
    ...(input.micros === undefined ? [] : [[`INSERT INTO ledger.model_spend
        (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
        VALUES ($1,'RUN',$2,$3,$4::date,$5,$6,$7,$8)`,
      [randomUUID(), input.runId, input.model, at(input.minute).slice(0, 10), input.micros, input.inputTokens ?? 110, input.outputTokens ?? 22, attemptId]] as const])
  ]);
  return { attemptId, replyRef };
}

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
type Answer = Readonly<{ root_run_id: string; runs: Row[]; calls: number; problems: number; only_problems: boolean; rows: Row[]; next: number | null; money?: boolean }>;
/** The read itself, on the superuser: the door only asks who is calling around it. */
const read = async (ref: string, after: number | null = null, problems = false, money = true): Promise<Answer | null> =>
  (await query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,$2::bigint,$3,$4) AS read`, [ref, after, problems, money])).rows[0]!.read as Answer | null;
/** The door, on the API's login, as `actor`. */
const door = async (actor: Actor, ref: string, offered = true, after: number | null = null, problems = false): Promise<Answer | null> =>
  (await api.query("SELECT staff.read_debate_ai_calls($1::jsonb,$2,$3::uuid,$4::bigint,$5,$6) AS calls",
    [actor.context, hash(actor.sessionId), ref, after, problems, offered])).rows[0]!.calls as Answer | null;
/** 0238's read, on the superuser. */
const readV2 = async (ref: string, after: number | null = null, problems = false, money = true): Promise<Answer | null> =>
  (await query(`SELECT ${READ_V2.slice(0, READ_V2.indexOf("("))}($1::uuid,$2::bigint,$3,$4) AS read`, [ref, after, problems, money])).rows[0]!.read as Answer | null;
/** 0238's door, on the API's login, as `actor`. */
const doorV2 = async (actor: Actor, ref: string, offered = true, after: number | null = null, problems = false): Promise<Answer | null> =>
  (await api.query("SELECT staff.read_debate_ai_calls_v2($1::jsonb,$2,$3::uuid,$4::bigint,$5,$6) AS calls",
    [actor.context, hash(actor.sessionId), ref, after, problems, offered])).rows[0]!.calls as Answer | null;

type Seeded = Readonly<{ ana: RlsTestAccount; root: string; dig: string; publicDig: string; other: string; publication: string; replies: Record<string, string>; problems: number; calls: number }>;
let s: Seeded;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  await query("CREATE ROLE debate_ai_calls_api LOGIN PASSWORD 'debate-ai-calls-fixture-only' IN ROLE debateai_runtime,debateai_billing_runtime");
  const url = new URL(database.connectionString);
  url.username = "debate_ai_calls_api";
  url.password = "debate-ai-calls-fixture-only";
  apiUrl = url.toString();
  api = createPool(apiUrl);
  owner = await staffActor(true);
  member = await staffActor(false);
  reader = await staffActor(false);
  // The Owner's gift of "may read AI work", as 0235's change writes it.
  await query(`INSERT INTO staff.ai_work_reader(staff_id,granted_by_staff_id,granted_designation_id,granted_operation_id)
    VALUES($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [reader.staffId, owner.staffId, randomUUID()]);

  const ana = await seedSessionAccount(database.pool, "debate-ai-calls-ana");
  const ben = await seedSessionAccount(database.pool, "debate-ai-calls-ben");
  // Ana's debate (on a public page), her own dig of it, and Ben's dig made on that public page; and Ben's own debate beside them.
  const root = await ownRun(ana, at(-30));
  const dig = await ownRun(ana, at(-20));
  const publicDig = await ownRun(ben, at(-10));
  const other = await ownRun(ben, at(-5));
  const publication = randomUUID();
  const investigationId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([
    ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, ana.ownerRef, root]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, ana.ownerRef]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
      [dig, investigationId, ana.ownerRef, root]],
    [`INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at)
      VALUES ($1::uuid,$2,1,jsonb_build_object('v','1','keyId','publication-snapshot:' || $1::uuid::text || ':v1','nonce','AA','ct','AA','tag','AA'),now())`, [publication, root]],
    ["INSERT INTO core.run_visibility_event (run_id,publication_ref,state,actor_audit_token,warning_version,occurred_at,at_seq) VALUES ($1,$2,'PUBLISHED',$3,'PUBLIC_INDEXED_V1',now(),$4)",
      [root, publication, randomUUID(), seq]],
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,outcome,checked_at)
      VALUES ($1,$2,$3,$4,$4,'ALLOWED',now())`, [publicDig, ben.ownerRef, publication, root]]]);

  const replies: Record<string, string> = {};
  const keep = (name: string, sent: Readonly<{ replyRef: string | null }>) => { if (sent.replyRef !== null) replies[name] = sent.replyRef; };
  // The root. A seat's main the vendor never answered, and its runner-up that did.
  await send({ runId: root, subject: "node-1", key: "JUDGE:root:0:seat:main", model: QWEN, outcome: "TIMED_OUT", minute: 0, level: "none" });
  keep("runnerUp", await send({ runId: root, subject: "node-1", key: "JUDGE:root:0:seat:runnerUp", model: GLM, outcome: "OK", minute: 2, level: "high",
    reply: { parse: "PARSED", thinking: 512, cached: 4_400, cacheWrite: 1_100, cacheWriteHour: 440 }, micros: 33, inputTokens: 5_500, outputTokens: 660 }));
  // A report's answer check refused by its check, the same AI asked again, and the backup checker cut off at its limit.
  keep("refused", await send({ runId: root, subject: "report-1", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, outcome: "FAILED", minute: 4, level: "high",
    reply: { parse: "SCHEMA_FAILED", failureClass: "CONTENT", ceiling: 32_768 }, micros: 22 }));
  keep("again", await send({ runId: root, subject: "report-1", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, outcome: "OK", minute: 6, level: "high",
    reply: { parse: "PARSED", cacheWrite: 0 }, micros: 22 }));
  keep("cut", await send({ runId: root, subject: "report-1", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", model: DEEPSEEK, outcome: "FAILED", minute: 8,
    level: "high", reply: { parse: "PARSE_FAILED", finish: "length", ceiling: 8192, thinking: 8192, failureClass: "CUT_OFF" }, micros: 55 }));
  // A point's reply in a broken form, and the repair AI that put it back.
  await send({ runId: root, subject: "node-2", key: "JUDGE:defender:root0:r0:p0", model: QWEN, outcome: "FAILED", minute: 10,
    reply: { parse: "PARSE_FAILED", failureClass: "STRUCTURE" }, micros: 11 });
  keep("repair", await send({ runId: root, subject: "node-2", key: "REPAIR:STRUCTURE:JUDGE:defender:root0:r0:p0", model: HAIKU, outcome: "OK", minute: 12,
    reply: { parse: "PARSED", form: "STRUCTURE" }, micros: 11 }));
  // A story check's backup that answered, and a review whose key names a point by its id.
  keep("storyBackup", await send({ runId: root, subject: "story", key: "STORY:CHECKER:1:BACKUP", model: QWEN, outcome: "OK", minute: 14, reply: { parse: "PARSED" }, micros: 44 }));
  await send({ runId: root, subject: "node-3", key: `JUDGE:review:${randomUUID()}`, model: DEEPSEEK, outcome: "OK", minute: 16, reply: { parse: "PARSED" }, micros: 11 });
  // Ana's dig: its writer cut off and a backup writer at the backup loop's first round; a composer's numbered retry.
  await send({ runId: dig, subject: "rewrite", key: "PATH_REWRITE:WRITER:1", model: QWEN, outcome: "FAILED", minute: 18,
    reply: { parse: "PARSE_FAILED", finish: "length", ceiling: 16_384, failureClass: "CUT_OFF" }, micros: 66 });
  await send({ runId: dig, subject: "rewrite", key: "PATH_REWRITE:WRITER:3", model: GLM, outcome: "OK", minute: 20, reply: { parse: "PARSED" }, micros: 77 });
  await send({ runId: dig, subject: "answer", key: "COMPOSER:SYNTHESIZER:RETRY:2", model: GLM, outcome: "OK", minute: 22, reply: { parse: "PARSED" }, micros: 88 });
  // One attempt recorded in two ledger rows, with one charge: its charge and tokens are shown once, on its newer row.
  const twice = await send({ runId: dig, subject: "climb", key: "PATH_CLIMB:WRITER:1", model: GLM, outcome: "OK", minute: 23, reply: { parse: "PARSED" },
    micros: 121, inputTokens: 1_210, outputTokens: 242 });
  await send({ runId: dig, subject: "climb", key: "PATH_CLIMB:WRITER:1", model: GLM, outcome: "OK", minute: 23, attemptId: twice.attemptId });
  // Ben's public dig: a reply that says it was a same-AI follow-up with more room, and a healthy call.
  await send({ runId: publicDig, subject: "web-0", key: "WEB:read1:0:0", model: QWEN, outcome: "OK", minute: 24, reply: { parse: "PARSED", form: "LENGTH_RETRY" }, micros: 11 });
  keep("healthy", await send({ runId: publicDig, subject: "web-0", key: "WEB:plan", model: QWEN, outcome: "OK", minute: 26, reply: { parse: "PARSED" }, micros: 11 }));
  // A pile of healthy calls on Ben's dig, after all of the above, so the tree holds more than one page.
  await seeded([[`INSERT INTO ledger.ledger_entry (
      sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
      input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
    SELECT ledger.allocate_sequence(), $1, gen_random_uuid(), 'MODEL_CALL', 'JUDGE:critic:root0:r' || n || ':p0', 'pile-' || n, 'UNASSIGNED', 'OK', $2,
      'input', 'contract', NULL, $3::timestamptz + n * interval '1 second', $3::timestamptz + n * interval '1 second'
    FROM generate_series(1, $4::integer) AS n`, [publicDig, QWEN, at(30), PILE]]]);
  // A problem recorded after the pile, so a page of everything shows it only on the second page, and the problem calls at once.
  keep("newest", await send({ runId: root, subject: "late", key: "STORY:CHECKER:1", model: GLM, outcome: "FAILED", minute: 60, reply: { parse: "SCHEMA_FAILED" }, micros: 22 }));
  // A call that started early but was recorded last of all: the list follows the record, so it comes last.
  keep("early", await send({ runId: root, subject: "early", key: "LANGUAGE_CHECK", model: HAIKU, outcome: "OK", minute: 1, reply: { parse: "PARSED" } }));
  // Ben's own debate, which is no part of the tree.
  keep("other", await send({ runId: other, subject: "node-1", key: "JUDGE:root:0", model: GLM, outcome: "FAILED", minute: 3, reply: { parse: "SCHEMA_FAILED" }, micros: 99 }));
  s = { ana, root, dig, publicDig, other, publication, replies, problems: 7, calls: 18 + PILE };
}, 300_000);

afterAll(async () => {
  await api?.end();
  await database?.stop();
});

describe("0236: who may call the read and the door", () => {
  it("the read the staff owner's alone; the door the API's billing role's alone; neither PUBLIC's; the door the staff owner's", async () => {
    for (const role of ROLES) {
      expect(await may(role, READ), role).toBe(false);
      expect(await may(role, DOOR), role).toBe(role === "debateai_billing_runtime");
    }
    expect(await may("debateai_staff_security_owner", READ)).toBe(true);
    for (const fn of [READ, DOOR]) expect(await may("public", fn), fn).toBe(false);
    const owners = (await query("SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = $1::regprocedure", [DOOR])).rows[0]!.owner;
    expect(owners).toBe("debateai_staff_security_owner");
    await expect(api.query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,NULL,false,true)`, [s.root])).rejects.toMatchObject({ code: "42501" });
  });

  it("the Owner always, every call with its charge; the server's setting does not stop the Owner", async () => {
    for (const offered of [true, false]) {
      const answer = (await door(owner, s.root, offered))!;
      expect(answer.money).toBe(true);
      expect(answer.rows).toHaveLength(500);
      expect(answer.rows.every((row) => "charge_micros" in row)).toBe(true);
    }
  });

  it("a member the Owner allowed: only while the server offers the reading, and with no charge anywhere in the answer", async () => {
    await expect(door(reader, s.root, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    const answer = (await door(reader, s.root, true))!;
    expect(answer.money).toBe(false);
    expect(answer.calls).toBe(s.calls);
    expect(JSON.stringify(answer)).not.toContain("charge_micros");
    const owners = (await door(owner, s.root))!;
    // The same calls, the same reply ids, the charge alone left out.
    expect(answer.rows.map((row) => row.reply_ref)).toEqual(owners.rows.map((row) => row.reply_ref));
    expect(answer.rows[0]).toEqual(Object.fromEntries(Object.entries(owners.rows[0]!).filter(([key]) => key !== "charge_micros")));
  });

  it("refuses inside the database a member the Owner did not allow, and a context with no staff authority, before anything is read", async () => {
    await expect(door(member, s.root)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(door(member, s.root, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(door({ ...owner, context: { ...owner.context, staffId: randomUUID() } }, s.root)).rejects.toThrow();
    await expect(api.query("SELECT staff.read_debate_ai_calls($1::jsonb,$2,$3::uuid,NULL,false,true)", [owner.context, hash(), s.root])).rejects.toThrow();
  });

  it("the repository runs the door in its own transaction and leaves the connection's time limit as it was", async () => {
    const one = createPool(apiUrl, { max: 1 });
    try {
      const limit = async (): Promise<string> => (await one.query<{ statement_timeout: string }>("SHOW statement_timeout")).rows[0]!.statement_timeout;
      const before = await limit();
      const answer = await new PostgresAiProblemsRepository(one).readDebateCalls(owner.context as never, hash(owner.sessionId), s.dig, null, true, true) as Answer;
      expect(answer).toMatchObject({ root_run_id: s.root, only_problems: true, money: true });
      expect(await limit()).toBe(before);
      await expect(new PostgresAiProblemsRepository(one).readDebateCalls(member.context as never, hash(member.sessionId), s.dig, null, true, true))
        .rejects.toThrow("STAFF_AUTHORITY_INVALID");
    } finally { await one.end(); }
  });
});

describe("0236: one debate's calls", () => {
  it("names the same debate by its run, its dig, someone else's dig on its page, or its public page; nothing for an id that names none", async () => {
    const first = (await read(s.root))!;
    expect(first.root_run_id).toBe(s.root);
    for (const ref of [s.dig, s.publicDig, s.publication]) {
      const answer = (await read(ref))!;
      expect(answer.root_run_id, ref).toBe(s.root);
      expect(answer.calls, ref).toBe(first.calls);
    }
    // As 0207's read of one debate names it.
    for (const ref of [s.root, s.dig, s.publicDig, s.publication]) {
      const cost = (await query("SELECT ledger.read_ai_cost_debate($1) AS cost", [ref])).rows[0]!.cost as { root_run_id: string };
      expect(cost.root_run_id).toBe(s.root);
    }
    expect(await read(randomUUID())).toBeNull();
    expect(await door(owner, randomUUID())).toBeNull();
    // The runs: the root first, then each dig by when it was asked, with the run it was dug from.
    expect(first.runs).toEqual([
      { run_id: s.root, parent_run_id: null, started_at: expect.any(String), public_dig: false },
      { run_id: s.dig, parent_run_id: s.root, started_at: expect.any(String), public_dig: false },
      { run_id: s.publicDig, parent_run_id: s.root, started_at: expect.any(String), public_dig: true }]);
  });

  it("counts every call and every problem call of the tree, another debate's left out", async () => {
    const answer = (await read(s.root))!;
    expect(Object.keys(answer).sort()).toEqual(["calls", "next", "only_problems", "problems", "root_run_id", "rows", "runs"]);
    expect(answer.calls).toBe(s.calls);
    // The seat's main, the refused check, the cut-off backup, the broken point, the story check's backup that answered, the cut-off
    // writer and the newest refused call.
    expect(answer.problems).toBe(s.problems);
    expect(answer.only_problems).toBe(false);
    const other = (await read(s.other))!;
    expect(other).toMatchObject({ root_run_id: s.other, calls: 1, problems: 1 });
    expect(answer.rows.some((row) => row.reply_ref === s.replies.other)).toBe(false);
  });

  it("lists the calls in the order they ended, each with its run, site, AI, level, ending, kind, way of sending, tokens, limit and reply", async () => {
    const { rows } = (await read(s.root))!;
    // By the ledger's sequence alone, the order in which the calls were recorded as each ended.
    const recorded = rows.map((row) => row.sequence as number);
    expect([...recorded].sort((left, right) => left - right)).toEqual(recorded);
    expect(Object.keys(rows[0]!).sort()).toEqual(["backup", "cached_tokens", "charge_micros", "finished_at", "input_tokens", "kind", "level", "limit", "model",
      "outcome", "output_tokens", "repair", "reply_ref", "run_id", "second_send", "sequence", "site", "started_at", "thinking_tokens"]);
    expect(rows.slice(0, 3).map((row) => row.site)).toEqual(["JUDGE:root:0:seat:main", "JUDGE:root:0:seat:runnerUp", "INVESTIGATION_REPORT:ANSWER_CHECK:1"]);
    // Started early, recorded last: not on this page at all.
    expect(rows.some((row) => row.site === "LANGUAGE_CHECK")).toBe(false);
    const by = (site: string, model?: string) => rows.filter((row) => row.site === site && (model === undefined || row.model === model));
    expect(by("JUDGE:root:0:seat:main")[0]).toMatchObject({ run_id: s.root, model: QWEN, level: "none", outcome: "TIMED_OUT", kind: "NO_ANSWER",
      second_send: false, backup: false, repair: false, input_tokens: null, output_tokens: null, thinking_tokens: null, cached_tokens: null, limit: null,
      charge_micros: null, reply_ref: null });
    expect(by("JUDGE:root:0:seat:runnerUp")[0]).toMatchObject({ outcome: "OK", kind: null, backup: true, second_send: false, input_tokens: 5_500,
      output_tokens: 660, thinking_tokens: 512, cached_tokens: 4_400, limit: 8192, charge_micros: 33, reply_ref: s.replies.runnerUp });
    const [refused, again] = by("INVESTIGATION_REPORT:ANSWER_CHECK:1");
    expect(refused).toMatchObject({ outcome: "FAILED", kind: "FORM_REFUSED", second_send: false, backup: false, limit: 32_768, reply_ref: s.replies.refused });
    expect(again).toMatchObject({ outcome: "OK", kind: null, second_send: true, backup: false, reply_ref: s.replies.again });
    expect(by("INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP")[0]).toMatchObject({ model: DEEPSEEK, outcome: "FAILED", kind: "CUT_OFF", backup: true,
      second_send: false, thinking_tokens: 8192, limit: 8192, charge_micros: 55 });
    expect(by("JUDGE:defender:root0:r0:p0")[0]).toMatchObject({ kind: "FORM_REFUSED", repair: false });
    expect(by("REPAIR:STRUCTURE:JUDGE:defender:root0:r0:p0")[0]).toMatchObject({ model: HAIKU, kind: null, repair: true, backup: false, second_send: false });
    expect(by("STORY:CHECKER:1:BACKUP")[0]).toMatchObject({ outcome: "OK", kind: "BACKUP_ASKED", backup: true });
    // A key's uuid reads '#'.
    expect(by("JUDGE:review:#")[0]).toMatchObject({ model: DEEPSEEK, kind: null, backup: false, second_send: false });
    expect(by("PATH_REWRITE:WRITER:1")[0]).toMatchObject({ run_id: s.dig, kind: "CUT_OFF", backup: false, limit: 16_384 });
    expect(by("PATH_REWRITE:WRITER:3")[0]).toMatchObject({ run_id: s.dig, model: GLM, kind: null, backup: true, second_send: false });
    expect(by("COMPOSER:SYNTHESIZER:RETRY:2")[0]).toMatchObject({ run_id: s.dig, second_send: true, backup: false });
    expect(by("WEB:read1:0:0")[0]).toMatchObject({ run_id: s.publicDig, second_send: true, backup: false, repair: false });
    expect(by("WEB:plan")[0]).toMatchObject({ run_id: s.publicDig, kind: null, second_send: false, backup: false, repair: false, reply_ref: s.replies.healthy });
  });

  it("lists 500 calls a page and says where the next page starts; the next page holds the rest, newest last, and no call twice", async () => {
    const first = (await read(s.root))!;
    expect(first.rows).toHaveLength(500);
    expect(first.next).toBe(first.rows.at(-1)!.sequence);
    const second = (await read(s.root, first.next))!;
    expect(second.rows).toHaveLength(s.calls - 500);
    expect(second.next).toBeNull();
    expect(second.calls).toBe(s.calls);
    const seen = [...first.rows, ...second.rows].map((row) => row.sequence);
    expect(new Set(seen).size).toBe(s.calls);
    // The problem recorded after the pile, and the call recorded last of all though it started early, end the second page.
    expect(second.rows.slice(-2)).toMatchObject([{ site: "STORY:CHECKER:1", kind: "FORM_REFUSED", reply_ref: s.replies.newest },
      { site: "LANGUAGE_CHECK", reply_ref: s.replies.early }]);
    expect(first.rows.some((row) => row.reply_ref === s.replies.newest)).toBe(false);
  });

  it("shows a call's charge and tokens once, on the newest row of its attempt; the Owner's column adds up to the AI cost tab's for the debate", async () => {
    const first = (await read(s.root))!;
    const every = [...first.rows, ...(await read(s.root, first.next))!.rows];
    const [older, newer] = every.filter((row) => row.site === "PATH_CLIMB:WRITER:1");
    expect(older).toMatchObject({ charge_micros: null, input_tokens: null, output_tokens: null });
    expect(newer).toMatchObject({ charge_micros: 121, input_tokens: 1_210, output_tokens: 242 });
    const listed = every.reduce((sum, row) => sum + ((row.charge_micros as number | null) ?? 0), 0);
    const tokens = every.reduce((sum, row) => sum + ((row.input_tokens as number | null) ?? 0), 0);
    const cost = (await query(`SELECT sum((line->>'charge_micros')::bigint)::text AS charged, sum((line->>'input_tokens')::bigint)::text AS tokens
      FROM jsonb_array_elements(ledger.read_ai_cost_debate($1)->'groups') AS line`, [s.root])).rows[0]!;
    expect(listed).toBe(Number(cost.charged));
    expect(tokens).toBe(Number(cost.tokens));
    // The same by the door the Owner calls.
    const owners = (await door(owner, s.root))!;
    expect(owners.rows.filter((row) => row.site === "PATH_CLIMB:WRITER:1").map((row) => row.charge_micros)).toEqual([null, 121]);
  });

  it("the problem calls alone: all of them on one page, the newest included, in the order they ended", async () => {
    const answer = (await read(s.root, null, true))!;
    expect(answer).toMatchObject({ only_problems: true, calls: s.calls, problems: s.problems, next: null });
    expect(answer.rows.map((row) => row.kind)).toEqual(["NO_ANSWER", "FORM_REFUSED", "CUT_OFF", "FORM_REFUSED", "BACKUP_ASKED", "CUT_OFF", "FORM_REFUSED"]);
    expect(answer.rows.at(-1)!.reply_ref).toBe(s.replies.newest);
    // Its own cursor walks the problem calls only.
    const after = (await read(s.root, answer.rows[2]!.sequence as number, true))!;
    expect(after.rows.map((row) => row.kind)).toEqual(["FORM_REFUSED", "BACKUP_ASKED", "CUT_OFF", "FORM_REFUSED"]);
  });

  it("refuses a cursor of another debate, a cursor below one and a missing choice; leaves the money out when not asked", async () => {
    const otherCall = (await read(s.other))!.rows[0]!.sequence as number;
    await expect(read(s.root, otherCall)).rejects.toMatchObject({ code: "22023", message: "DEBATE_AI_CALLS_INPUT_INVALID" });
    await expect(read(s.root, 0)).rejects.toMatchObject({ code: "22023", message: "DEBATE_AI_CALLS_INPUT_INVALID" });
    await expect(query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,NULL,NULL,true)`, [s.root])).rejects.toMatchObject({ code: "22023" });
    await expect(query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,NULL,false,NULL)`, [s.root])).rejects.toMatchObject({ code: "22023" });
    expect(JSON.stringify(await read(s.root, null, false, false))).not.toContain("charge_micros");
  });

  it("fits the page's contract once arranged: each step by its short name, the reader's page with every charge null", async () => {
    const owners = buildAiCallsPage((await door(owner, s.root))! as unknown as AiCallsAnswer);
    const ownerPage = contract.AiCallsTabSchema.parse({ ...owners, reading: true, money: true });
    expect(ownerPage.rows.find((row) => row.site === "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP")).toMatchObject({
      step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", backup: true, kind: "CUT_OFF" });
    const readers = (await door(reader, s.root, true))!;
    const arranged = buildAiCallsPage({ ...readers, rows: readers.rows.map((row) => ({ ...row, charge_micros: null })) } as unknown as AiCallsAnswer);
    expect(contract.AiCallsTabSchema.parse({ ...arranged, reading: true, money: false }).rows.every((row) => row.charge_micros === null)).toBe(true);
  });

  it("returns nothing a person or a model wrote", async () => {
    const text = JSON.stringify([await read(s.root), await read(s.root, null, true), await door(reader, s.dig), await read(s.other)]);
    for (const words of [QUESTION, REPLY, refusalCode("SCHEMA_FAILED"), refusalCode("PARSE_FAILED")]) expect(text).not.toContain(words);
  });
});

describe("0236: the read reads its tables by their indexes", () => {
  it("with many other debates' calls beside the tree, reads no table whole: not the ledger, not the replies, not the charges", async () => {
    // Twenty thousand calls of another debate, each with a reply and a charge, so a whole-table read would be plain to see.
    // Their ledger places are taken from the allocator as one block, two per call (its reply's and its own).
    const crowd = s.other;
    await seeded([[`WITH block AS (UPDATE ledger.sequence_allocator SET next_sequence = next_sequence + 2 * $3::integer WHERE singleton = true
          RETURNING next_sequence - 2 * $3::integer AS first),
        made AS (SELECT gen_random_uuid() AS attempt, gen_random_uuid() AS reply, n, block.first FROM generate_series(1, $3::integer) AS n CROSS JOIN block),
        replies AS (INSERT INTO ledger.raw_artifact (raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text,
          metadata_json, parse_status, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version)
          SELECT made.reply, made.attempt, $1, $2, 'openai-compatible-http', 'model-x', 'Maker X', 'v1', 'crowd', '{}'::jsonb, 'PARSED',
            '${"1".repeat(64)}', '${"2".repeat(64)}', '${"3".repeat(64)}', made.first + 2 * made.n - 2, 1, 1 FROM made RETURNING 1),
        charges AS (INSERT INTO ledger.model_spend (spend_id, spend_source, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, attempt_id)
          SELECT gen_random_uuid(), 'RUN', $1, $2, current_date, 11, 1, 1, made.attempt FROM made RETURNING 1)
      INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
      SELECT made.first + 2 * made.n - 1, $1, made.attempt, 'MODEL_CALL', 'JUDGE:root:0', 'crowd-' || made.n, 'UNASSIGNED', 'OK', $2,
        'input', 'contract', made.reply, now(), now() FROM made`, [crowd, GLM, 20_000]]]);
    await query("ANALYZE ledger.ledger_entry, ledger.raw_artifact, ledger.model_spend");
    // A connection of its own, so the function's statements are planned now, on these numbers.
    const one = createPool(database.connectionString, { max: 1 });
    const client = await one.connect();
    try {
      await client.query("BEGIN");
      for (const problems of [false, true]) {
        const answer = (await client.query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,NULL,$2,true) AS read`, [s.dig, problems])).rows[0]!.read as Answer;
        expect(answer.calls).toBe(s.calls);
      }
      const page = (await client.query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,NULL,false,true) AS read`, [s.root])).rows[0]!.read as Answer;
      await client.query(`SELECT ${READ.slice(0, READ.indexOf("("))}($1::uuid,$2::bigint,false,true)`, [s.root, page.next]);
      const scans = (await client.query(`SELECT relname, seq_scan, idx_scan, idx_tup_fetch FROM pg_stat_xact_user_tables
        WHERE schemaname = 'ledger' AND relname IN ('ledger_entry', 'raw_artifact', 'model_spend') ORDER BY relname`)).rows;
      expect(scans.map((row) => row.relname)).toEqual(["ledger_entry", "model_spend", "raw_artifact"]);
      for (const row of scans) {
        expect(Number(row.seq_scan), row.relname).toBe(0);
        // Four reads of the tree's calls: far fewer rows than the twenty thousand of the other debate.
        expect(Number(row.idx_tup_fetch), row.relname).toBeLessThan(10_000);
      }
      expect(Number(scans[0]!.idx_scan)).toBeGreaterThan(0);
      await client.query("ROLLBACK");
    } finally { client.release(); await one.end(); }
  });
});

describe("0236: applied again", () => {
  it("applies a second time over itself, and the read and the door answer as before", async () => {
    const before = await read(s.root, null, true);
    const sql = await readFile(new URL("../../migrations/0236_debate_ai_calls.sql", import.meta.url), "utf8");
    await query(sql);
    expect(await read(s.root, null, true)).toEqual(before);
    expect((await door(reader, s.root))!.money).toBe(false);
    await expect(door(member, s.root)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
  });
});

describe("0236: a debate still running loses no call between two pages", () => {
  it("a call recorded after a page was read, though it started before every call on it, is on the next page; the same with the problem calls alone", async () => {
    // A debate of its own: 501 healthy calls and three problem calls, recorded in that order.
    const racing = await ownRun(s.ana, at(200));
    await seeded([[`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
      SELECT ledger.allocate_sequence(), $1, gen_random_uuid(), 'MODEL_CALL', 'JUDGE:critic:root0:r' || n || ':p0', 'race-' || n, 'UNASSIGNED', 'OK', $2,
        'input', 'contract', NULL, $3::timestamptz + n * interval '1 second', $3::timestamptz + n * interval '1 second'
      FROM generate_series(1, 501) AS n`, [racing, QWEN, at(210)]]]);
    for (const minute of [230, 231, 232]) {
      await send({ runId: racing, subject: `failed-${String(minute)}`, key: "STORY:CHECKER:1", model: GLM, outcome: "TIMED_OUT", minute });
    }
    const first = (await read(racing))!;
    expect(first).toMatchObject({ calls: 504, problems: 3 });
    expect(first.rows).toHaveLength(500);
    // A long call that started before every call on the first page ends now, after that page was read.
    await send({ runId: racing, subject: "long", key: "WEB:plan", model: QWEN, outcome: "OK", minute: 190, reply: { parse: "PARSED" } });
    const second = (await read(racing, first.next))!;
    expect(second.calls).toBe(505);
    expect(second.rows.map((row) => row.site)).toEqual(["JUDGE:critic:root0:r501:p0", "STORY:CHECKER:1", "STORY:CHECKER:1", "STORY:CHECKER:1", "WEB:plan"]);
    expect(first.rows.length + second.rows.length).toBe(second.calls);
    // The problem calls alone, from a cursor on the second of them: one follows, then a long problem call ends.
    const problems = (await read(racing, null, true))!;
    expect(problems.rows).toHaveLength(3);
    const cursor = problems.rows[1]!.sequence as number;
    expect((await read(racing, cursor, true))!.rows).toHaveLength(1);
    await send({ runId: racing, subject: "long-failed", key: "STORY:CHECKER:2", model: GLM, outcome: "FAILED", minute: 180 });
    const after = (await read(racing, cursor, true))!;
    expect(after.rows.map((row) => row.site)).toEqual(["STORY:CHECKER:1", "STORY:CHECKER:2"]);
    expect(after.problems).toBe(4);
  });
});

describe("0238: the same read and door, each call with what it wrote to the vendor's prompt cache", () => {
  /** A call of 0236's answer with 0238's one more key, as 0238's answer should list it. */
  const withWrites = (rows: readonly Row[], writes: (row: Row) => number | null): Row[] =>
    rows.map((row) => ({ ...row, cache_write_tokens: writes(row) }));
  /** What each listed call's reply records it wrote to the cache: the runner-up 1,100, the same AI asked again 0, none elsewhere. */
  const written = (row: Row): number | null => row.reply_ref === s.replies.runnerUp ? 1_100 : row.reply_ref === s.replies.again ? 0 : null;

  it("is 0236's answer, page for page, with one more key on each call; 0236's own answer names no cache writes", async () => {
    for (const problems of [false, true]) {
      const older = (await read(s.root, null, problems))!;
      expect((await readV2(s.root, null, problems))!).toEqual({ ...older, rows: withWrites(older.rows, written) });
      expect(JSON.stringify(older)).not.toContain("cache_write_tokens");
    }
    const first = (await read(s.root))!;
    const second = (await read(s.root, first.next))!;
    expect((await readV2(s.root, first.next))!).toEqual({ ...second, rows: withWrites(second.rows, written) });
    // The same debate by its dig, someone else's dig on its page and its public page; nothing for an id that names none.
    for (const ref of [s.dig, s.publicDig, s.publication]) expect((await readV2(ref))!.root_run_id, ref).toBe(s.root);
    expect(await readV2(randomUUID())).toBeNull();
    // Without the money no call carries a charge, as 0236's.
    expect(JSON.stringify(await readV2(s.root, null, false, false))).not.toContain("charge_micros");
  });

  it("gives the count where the reply records one, 0 kept as 0, and null where it records none or there is no reply", async () => {
    const { rows } = (await readV2(s.root))!;
    expect(Object.keys(rows[0]!).sort()).toEqual(["backup", "cache_write_tokens", "cached_tokens", "charge_micros", "finished_at", "input_tokens", "kind", "level",
      "limit", "model", "outcome", "output_tokens", "repair", "reply_ref", "run_id", "second_send", "sequence", "site", "started_at", "thinking_tokens"]);
    const by = (site: string) => rows.filter((row) => row.site === site);
    expect(by("JUDGE:root:0:seat:runnerUp")[0]).toMatchObject({ cached_tokens: 4_400, cache_write_tokens: 1_100, reply_ref: s.replies.runnerUp });
    const [refused, again] = by("INVESTIGATION_REPORT:ANSWER_CHECK:1");
    expect(refused).toMatchObject({ cache_write_tokens: null, reply_ref: s.replies.refused });
    expect(again).toMatchObject({ cache_write_tokens: 0, reply_ref: s.replies.again });
    expect(by("JUDGE:root:0:seat:main")[0]).toMatchObject({ reply_ref: null, cache_write_tokens: null });
    // The one-hour part stays on the reply's row; the list does not name it (the keys above).
    expect((await query("SELECT cache_write_1h_tokens FROM ledger.raw_artifact WHERE raw_artifact_id = $1", [s.replies.runnerUp])).rows)
      .toEqual([{ cache_write_1h_tokens: 440 }]);
  });

  it("the read the staff owner's alone; the door the API's billing role's alone and the staff owner's own; 0236's two left as they were", async () => {
    for (const role of ROLES) {
      expect(await may(role, READ_V2), role).toBe(false);
      expect(await may(role, DOOR_V2), role).toBe(role === "debateai_billing_runtime");
      expect(await may(role, DOOR), role).toBe(role === "debateai_billing_runtime");
    }
    expect(await may("debateai_staff_security_owner", READ_V2)).toBe(true);
    for (const fn of [READ_V2, DOOR_V2]) expect(await may("public", fn), fn).toBe(false);
    const owners = (await query("SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = $1::regprocedure", [DOOR_V2])).rows[0]!.owner;
    expect(owners).toBe("debateai_staff_security_owner");
    await expect(api.query(`SELECT ${READ_V2.slice(0, READ_V2.indexOf("("))}($1::uuid,NULL,false,true)`, [s.root])).rejects.toMatchObject({ code: "42501" });
  });

  it("the door's rule is 0236's: the Owner always with each charge; an allowed member only while offered and with no charge; any other refused", async () => {
    for (const offered of [true, false]) {
      const answer = (await doorV2(owner, s.root, offered))!;
      expect(answer.money).toBe(true);
      const older = (await door(owner, s.root, offered))!;
      expect(answer).toEqual({ ...older, rows: withWrites(older.rows, written) });
    }
    await expect(doorV2(reader, s.root, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    const readers = (await doorV2(reader, s.root, true))!;
    expect(readers.money).toBe(false);
    expect(JSON.stringify(readers)).not.toContain("charge_micros");
    // A member sees the cache writes as the Owner does: they are no charge.
    expect(readers.rows.find((row) => row.reply_ref === s.replies.runnerUp)).toMatchObject({ cache_write_tokens: 1_100 });
    await expect(doorV2(member, s.root)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(doorV2(member, s.root, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(doorV2({ ...owner, context: { ...owner.context, staffId: randomUUID() } }, s.root)).rejects.toThrow();
    await expect(api.query("SELECT staff.read_debate_ai_calls_v2($1::jsonb,$2,$3::uuid,NULL,false,true)", [owner.context, hash(), s.root])).rejects.toThrow();
    const otherCall = (await read(s.other))!.rows[0]!.sequence as number;
    await expect(doorV2(owner, s.root, true, otherCall)).rejects.toMatchObject({ code: "22023", message: "DEBATE_AI_CALLS_INPUT_INVALID" });
  });

  it("the repository reads it through the new door, and the arranged page fits the contract with the count on each row", async () => {
    const answer = await new PostgresAiProblemsRepository(api).readDebateCalls(owner.context as never, hash(owner.sessionId), s.root, null, false, true) as Answer;
    expect(answer.rows.find((row) => row.reply_ref === s.replies.runnerUp)).toMatchObject({ cache_write_tokens: 1_100 });
    const page = contract.AiCallsTabSchema.parse({ ...buildAiCallsPage(answer as unknown as AiCallsAnswer), reading: true, money: true });
    expect(page.rows.find((row) => row.reply_ref === s.replies.runnerUp)).toMatchObject({ cached_tokens: 4_400, cache_write_tokens: 1_100 });
    expect(page.rows.find((row) => row.reply_ref === s.replies.again)).toMatchObject({ cache_write_tokens: 0 });
    expect(page.rows.find((row) => row.site === "JUDGE:root:0:seat:main")).toMatchObject({ cache_write_tokens: null });
  });

  it("returns nothing a person or a model wrote", async () => {
    const text = JSON.stringify([await readV2(s.root), await readV2(s.root, null, true), await doorV2(reader, s.dig), await readV2(s.other)]);
    for (const words of [QUESTION, REPLY, refusalCode("SCHEMA_FAILED"), refusalCode("PARSE_FAILED")]) expect(text).not.toContain(words);
  });
});
