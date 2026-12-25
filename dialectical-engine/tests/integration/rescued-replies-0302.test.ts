// tests/integration/rescued-replies-0302.test.ts
// Migration 0302 on real PostgreSQL: the next version of the AI problems read, which also counts the replies the site put right before it read
// them, and its door. On seeded calls: replies put right at two steps by two AIs, one of them at two call sites, one with several codes; a
// reply that only had a code fence around it; a refused reply with codes of its own; a reply put right before the span. That they are counted
// beside the problems and never among them, that every earlier key is the version before's own, the doors' rule, the arranged page, that
// nothing a person or a model wrote comes back, and the step applied a second time. Amounts and names are made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAiProblemsRepository, createPool, migrate, type Pool } from "@debateai/db";
import * as contract from "@debateai/contract";
import { buildAiProblemsPage, type AiProblemsSpanAnswer } from "@debateai/budget";
import { END_GAME_REPLY_REPAIRS } from "@debateai/providers";
import { seedSessionAccount, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let api: Pool;
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const READ = "ledger.read_ai_problems_v3(integer)";
const DOOR = "staff.read_ai_problems_v4(jsonb,text,integer,boolean)";
const BEFORE = ["ledger.read_ai_problems_v2(integer)", "staff.read_ai_problems_v3(jsonb,text,integer,boolean)"] as const;
const QUESTION = "A question only a person wrote";
const REPLY = "A reply only a model wrote";
const GLM = "preview:glm-test";
const QWEN = "preview:qwen-test";
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const may = async (role: string, signature: string): Promise<boolean> => (await query(
  "SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, signature])).rows[0]!.ok as boolean;
/** `days` whole UTC days before today, at one minute past midnight: the first of a span's days when `days` is one less than the span. */
const dayStart = (days: number): string => {
  const today = new Date();
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - days, 0, 1)).toISOString();
};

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
      [runId, `owner:${owner.ownerRef}`, randomUUID(), seq, QUESTION, dayStart(8)]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]]]);
  return runId;
}

type Sent = Readonly<{ key: string; model: string; outcome?: string; repairs?: readonly string[] | null; level?: string | null; when?: string }>;
/** One call with its reply and its charge; `repairs`: what the reader put right in it. */
async function send(runId: string, { key, model, outcome = "OK", repairs = null, level = "high", when = dayStart(0) }: Sent): Promise<void> {
  const [attemptId, replyRef] = [randomUUID(), randomUUID()];
  const taken = outcome === "OK";
  await seeded([
    [`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version, reply_repairs
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http','model-x','Maker X','v1',$5,$6::jsonb,$7,$8,$9,$10,$11,ledger.allocate_sequence(),1,1,$12)`,
      [replyRef, attemptId, runId, model, REPLY, JSON.stringify({ status: 200, attempt: 1, finish_reason: "stop", token_ceiling: 8192 }),
        taken ? "PARSED" : "SCHEMA_FAILED", taken ? null : "CONTENT_SCHEMA_FAILED", "1".repeat(64), "2".repeat(64), "3".repeat(64), repairs]],
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, thinking_level
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'paths-main-answer','UNASSIGNED',$4,$5,'input','contract',$6,$7::timestamptz,$7::timestamptz,$8)`,
      [runId, attemptId, key, outcome, model, replyRef, when, level]],
    [`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
      VALUES ($1,'RUN',$2,$3,$4::date,11,110,22,$5)`, [randomUUID(), runId, model, when.slice(0, 10), attemptId]]
  ]);
}

type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let owner: Actor;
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
type Answer = Readonly<Record<string, unknown>> & { lines: Row[]; latest: Row[]; rescued?: Row[]; sends: number; problems: number; money?: boolean };
/** The reads themselves, on the superuser: the doors only ask who is calling around them. */
const readOf = async (version: "v2" | "v3", days = 7): Promise<Answer> =>
  (await query(`SELECT ledger.read_ai_problems_${version}($1) AS read`, [days])).rows[0]!.read as Answer;
const doorOf = async (actor: Actor, offered = true): Promise<Answer> =>
  (await api.query("SELECT staff.read_ai_problems_v4($1::jsonb,$2,7,$3) AS problems", [actor.context, hash(actor.sessionId), offered])).rows[0]!.problems as Answer;
const ATTACK_1 = [
  { site: "ENDGAME:ATTACK:1", model: GLM, times: 2, levels: ["high", "low"], issues: [{ entry: "LINE_COPY_MATCHED", times: 2 }, { entry: "MARK_IN_TEXT_TOLD", times: 1 }] },
  { site: "ENDGAME:ATTACK:2", model: GLM, times: 1, levels: ["high"], issues: [{ entry: "LINE_COPY_MATCHED", times: 1 }] },
  { site: "JUDGE:node:#", model: QWEN, times: 1, levels: [], issues: [{ entry: "TRAILING_COMMA", times: 1 }] }
];

/** What the read answers before any call was made. */
let nothing: Answer;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  await query("CREATE ROLE rescued_replies_api LOGIN PASSWORD 'rescued-replies-fixture-only' IN ROLE debateai_runtime,debateai_billing_runtime");
  const url = new URL(database.connectionString);
  url.username = "rescued_replies_api";
  url.password = "rescued-replies-fixture-only";
  api = createPool(url.toString());
  owner = await staffActor(true);
  member = await staffActor(false);
  reader = await staffActor(false);
  // The Owner's gift of "may read AI work", as 0235's change writes it.
  await query(`INSERT INTO staff.ai_work_reader(staff_id,granted_by_staff_id,granted_designation_id,granted_operation_id)
    VALUES($1,$2,(SELECT designation_id FROM staff.owner_designation WHERE active),$3)`, [reader.staffId, owner.staffId, randomUUID()]);
  nothing = await readOf("v3");
  const run = await ownRun(await seedSessionAccount(database.pool, "rescued-replies-ana"));
  await send(run, { key: "ENDGAME:ATTACK:1", model: GLM, repairs: ["CODE_FENCE", "LINE_COPY_MATCHED", "MARK_IN_TEXT_TOLD"] });
  await send(run, { key: "ENDGAME:ATTACK:1", model: GLM, repairs: ["LINE_COPY_MATCHED", "LINE_COPY_MATCHED"], level: "low" });
  await send(run, { key: "ENDGAME:ATTACK:2", model: GLM, repairs: ["LINE_COPY_MATCHED"] });
  await send(run, { key: `JUDGE:node:${randomUUID()}`, model: QWEN, repairs: ["TRAILING_COMMA"], level: null });
  // Read as they came: nothing on record, or only something around the one object.
  await send(run, { key: "ENDGAME:ATTACK:3", model: QWEN });
  for (const around of ["CODE_FENCE", "OUTERMOST_OBJECT", "TRAILING_OBJECT"]) await send(run, { key: "ENDGAME:ATTACK:3", model: QWEN, repairs: [around] });
  // Refused all the same: a problem, whatever was put right in it.
  await send(run, { key: "ENDGAME:ATTACK:3", model: GLM, outcome: "FAILED", repairs: ["LINE_MARK_READ"] });
  // The first day of a span of seven, and the day before it.
  await send(run, { key: "STORY:CHECKER:1", model: QWEN, repairs: ["INNER_QUOTE"], when: dayStart(6) });
  await send(run, { key: "STORY:CHECKER:1", model: QWEN, repairs: ["INNER_QUOTE"], when: dayStart(7) });
}, 300_000);

afterAll(async () => {
  await api?.end();
  await database?.stop();
});

describe("0302: the replies the site put right", () => {
  it("counts them by step and AI with how often each code stands on them, and leaves out what was only around a reply, a refused one and another day's", async () => {
    expect((await readOf("v3", 1)).rescued).toEqual(ATTACK_1);
    expect((await readOf("v3", 7)).rescued).toEqual([...ATTACK_1,
      { site: "STORY:CHECKER:1", model: QWEN, times: 1, levels: ["high"], issues: [{ entry: "INNER_QUOTE", times: 1 }] }]);
    expect((await readOf("v3", 30)).rescued!.at(-1)).toMatchObject({ site: "STORY:CHECKER:1", times: 2 });
  });

  it("they are no problems: every earlier key is the version before's, whose problems, lines and latest hold none of them", async () => {
    for (const days of [1, 7, 30]) {
      const { rescued: _rescued, ...same } = await readOf("v3", days);
      expect(same).toEqual(await readOf("v2", days));
    }
    const answer = await readOf("v3");
    expect([answer.sends, answer.problems]).toEqual([10, 1]);
    expect(answer.latest.map((row) => [row.site, row.model])).toEqual([["ENDGAME:ATTACK:3", GLM]]);
  });

  it("refuses a span the version before refuses, in its words", async () => {
    for (const days of [0, 31, null]) {
      await expect(query("SELECT ledger.read_ai_problems_v3($1)", [days]), String(days)).rejects.toMatchObject({ code: "22023", message: "AI_PROBLEMS_INPUT_INVALID" });
    }
  });

  it("an empty list, never null, where nothing was put right", () => { expect(nothing.rescued).toEqual([]); });

  it("every code the end game's reader makes fits the column and comes back as a code of the page", async () => {
    expect((await query("SELECT array_to_string($1::text[], ',') ~ '^[A-Z][A-Z0-9_]{0,47}(,[A-Z][A-Z0-9_]{0,47})*$' AS ok", [[...END_GAME_REPLY_REPAIRS]])).rows[0]!.ok).toBe(true);
  });
});

describe("0302: the door", () => {
  it("the read is the staff owner's alone, the door the API's billing role's alone; the erasure login may run neither; the versions before are left as they were", async () => {
    for (const role of ROLES) {
      expect(await may(role, READ), role).toBe(false);
      for (const door of [DOOR, BEFORE[1]]) expect(await may(role, door), `${role} ${door}`).toBe(role === "debateai_billing_runtime");
    }
    expect(await may("debateai_staff_security_owner", READ)).toBe(true);
    for (const fn of [READ, DOOR]) expect(await may("public", fn), fn).toBe(false);
    const owners = (await query(`SELECT p.oid::regprocedure::text AS signature, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS definer,
        p.proconfig AS config, p.provolatile AS volatility FROM pg_proc AS p WHERE p.oid = ANY($1::regprocedure[])`, [[READ, DOOR, ...BEFORE]])).rows;
    const of = (signature: string) => { const { signature: _s, ...rest } = owners.find((row) => row.signature === signature)!; return rest; };
    expect(of(READ)).toEqual(of(BEFORE[0]));
    expect(of(DOOR)).toEqual(of(BEFORE[1]));
    await expect(api.query("SELECT ledger.read_ai_problems_v3(7)")).rejects.toMatchObject({ code: "42501" });
  });

  it("the Owner always, with every charge; an allowed member only while offered, with no charge and the same rescued replies; any other refused", async () => {
    const whole = await readOf("v3");
    for (const offered of [true, false]) expect(await doorOf(owner, offered)).toEqual({ ...whole, money: true });
    const readers = await doorOf(reader);
    expect(readers.money).toBe(false);
    expect(readers.rescued).toEqual(whole.rescued);
    expect(JSON.stringify(readers)).not.toContain("charge_micros");
    await expect(doorOf(reader, false)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(doorOf(member)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(doorOf({ ...owner, context: { ...owner.context, staffId: randomUUID() } })).rejects.toThrow();
  });

  it("the repository reads through the new door, and the arranged page fits the contract with one line for each step and AI", async () => {
    const span = await new PostgresAiProblemsRepository(api).readSpan(owner.context as never, hash(owner.sessionId), 7, true) as Answer;
    const page = contract.AiProblemsPageSchema.parse(buildAiProblemsPage(span as unknown as AiProblemsSpanAnswer, 7));
    expect(page.problems).toBe(1);
    expect(page.rescued!.map(({ step, model, count, sends, issues }) => [step, model, count, sends, issues])).toEqual([
      ["ENDGAME:ATTACK", GLM, 3, 4, [{ code: "LINE_COPY_MATCHED", count: 3 }, { code: "MARK_IN_TEXT_TOLD", count: 1 }]],
      ["JUDGE:node", QWEN, 1, 1, [{ code: "TRAILING_COMMA", count: 1 }]],
      ["STORY:CHECKER", QWEN, 1, 1, [{ code: "INNER_QUOTE", count: 1 }]]
    ]);
  });

  it("returns nothing a person or a model wrote", async () => {
    const text = JSON.stringify(await readOf("v3", 30));
    for (const words of [QUESTION, REPLY, "CONTENT_SCHEMA_FAILED"]) expect(text).not.toContain(words);
  });
});

describe("0302: replayed", () => {
  it("applies a second time over itself: both functions and the answer stay as they were", async () => {
    const functions = async () => (await query(`
      SELECT p.oid::regprocedure::text signature, pg_get_userbyid(p.proowner) owner, p.proacl::text acl, md5(pg_get_functiondef(p.oid)) body
      FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`, [[READ, DOOR]])).rows;
    const [before, answer] = [await functions(), await readOf("v3")];
    expect(before).toHaveLength(2);
    await query(await readFile(new URL("../../migrations/0302_rescued_replies.sql", import.meta.url), "utf8"));
    expect(await functions()).toEqual(before);
    expect(await readOf("v3")).toEqual(answer);
  });
});
