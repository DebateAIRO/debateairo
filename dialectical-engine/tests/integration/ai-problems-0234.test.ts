// tests/integration/ai-problems-0234.test.ts
// Migration 0234 on real PostgreSQL: the Owner's read of the AI problems of a span of days, and its door. On seeded sends (a report
// check refused with its rules and its backup cut off, a story check the vendor never answered and the backup that answered, a seat
// whose runner-up answered, a writer whose backup writer answered, a reply the repair AI put back into form, a refused reply from
// before 0233 asked again, a send with no run, one from forty days ago) what each send's kind is and how it ended, the rates' whole,
// the charges, the newest sends with their debate (private and public), the failed tasks, who may call the read and the door, and
// that nothing a person or a model wrote comes back. The read is called on the superuser here: the door only asks TEAM_GRANT
// around it. Amounts and names are made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAiProblemsRepository, createPool, migrate, type Pool } from "@debateai/db";
import * as contract from "@debateai/contract";
import { buildAiProblemsPage, type AiProblemsSpanAnswer } from "@debateai/budget";
import { provisionRlsLogins, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins;
const opened: Pool[] = [];
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"];
const QUESTION = "A question only a person wrote";
const REPLY = "A reply only a model wrote";
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const may = async (role: string, signature: string): Promise<boolean> => (await query(
  "SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, signature])).rows[0]!.ok as boolean;
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const GLM = "preview:glm-test";
const DEEPSEEK = "preview:deepseek-test";
const QWEN = "preview:qwen-test";
const HAIKU = "preview:haiku-test";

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

/** A debate run of the owner's, asked at `asOf`, on `plan`. */
async function ownRun(owner: RlsTestAccount, asOf: string, plan: "free" | "premium" | null = null): Promise<string> {
  const runId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([[`INSERT INTO core.run
      (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
       tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
       stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
       question_blind_index_version,content_encryption_version,plan_tier)
      VALUES ($1,$5,$2,$3,'ASKER',$6::timestamptz,'standard','standard','ASKER','fixture','low',
       '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1,$7)`,
      [runId, `owner:${owner.ownerRef}`, randomUUID(), seq, QUESTION, asOf, plan]],
    ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner.ownerRef, seq]]]);
  return runId;
}

type Reply = Readonly<{ parse: "PARSED" | "PARSE_FAILED" | "SCHEMA_FAILED" | "UNPARSED"; finish?: string; ceiling?: number; thinking?: number | null;
  failureClass?: string | null; issues?: readonly string[] | null }>;

/**
 * One send: its ledger row (started and finished `ago` days back, unless its own times are given), its reply when given, and its
 * charge when given. Its attempt id.
 */
async function send(input: Readonly<{ runId: string | null; subject: string; key: string; model: string; outcome: string; level?: string | null;
  reply?: Reply; micros?: number; inputTokens?: number; outputTokens?: number; ago?: number; startedAt?: string; finishedAt?: string }>): Promise<string> {
  const attemptId = randomUUID();
  const artifactId = input.reply === undefined ? null : randomUUID();
  const at = input.finishedAt ?? new Date(Date.now() - (input.ago ?? 0) * 86_400_000).toISOString();
  const reply = input.reply;
  await seeded([
    ...(reply === undefined ? [] : [[`INSERT INTO ledger.raw_artifact (
        raw_artifact_id, attempt_id, run_id, provider_ref, provider, model_id, maker, model_version, raw_text, metadata_json,
        parse_status, parse_error, input_hash, contract_hash, content_hash, at_seq, input_hash_version, content_hash_version,
        thinking_tokens, reply_failure_class, refusal_issues
      ) VALUES ($1,$2,$3,$4,'openai-compatible-http','model-x','Maker X','v1',$5,$6::jsonb,$7,$8,$9,$10,$11,ledger.allocate_sequence(),1,1,$12,$13,$14::text[])`,
      [artifactId, attemptId, input.runId, input.model, REPLY,
        JSON.stringify({ status: 200, attempt: 1, finish_reason: reply.finish ?? "stop", token_ceiling: reply.ceiling ?? 8192 }),
        reply.parse, reply.parse === "PARSE_FAILED" || reply.parse === "SCHEMA_FAILED" ? `CONTENT_${reply.parse}` : null,
        "1".repeat(64), "2".repeat(64), "3".repeat(64), reply.thinking ?? null, reply.failureClass ?? null, reply.issues ?? null]] as const]),
    [`INSERT INTO ledger.ledger_entry (
        sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, thinking_level
      ) VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,$4,'UNASSIGNED',$5,$6,'input','contract',$7,$10::timestamptz,$8::timestamptz,$9)`,
      [input.runId, attemptId, input.key, input.subject, input.outcome, input.model, artifactId, at, input.level ?? null, input.startedAt ?? at]],
    ...(input.micros === undefined || input.runId === null ? [] : [[`INSERT INTO ledger.model_spend
        (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
        VALUES ($1,'RUN',$2,$3,$4::date,$5,$6,$7,$8)`,
      [randomUUID(), input.runId, input.model, at.slice(0, 10), input.micros, input.inputTokens ?? 110, input.outputTokens ?? 22, attemptId]] as const])
  ]);
  return attemptId;
}

type Seeded = Readonly<{ ana: RlsTestAccount; ben: RlsTestAccount; root: string; dig: string; pub: string; publication: string;
  refused: string; cut: string; silent: string; failedDebate: string; reportId: string; storyId: string }>;
let s: Seeded;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  const ana = await seedSessionAccount(database.pool, "ai-problems-ana");
  const ben = await seedSessionAccount(database.pool, "ai-problems-ben");
  // Ana's private debate and a dig of it; Ben's public debate.
  const root = await ownRun(ana, new Date(Date.now() - 2 * 86_400_000).toISOString(), "premium");
  const dig = await ownRun(ana, new Date(Date.now() - 86_400_000).toISOString(), "premium");
  const pub = await ownRun(ben, new Date(Date.now() - 86_400_000).toISOString(), "free");
  const publication = randomUUID();
  const investigationId = randomUUID();
  const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
  await seeded([
    ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, ana.ownerRef, root]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, ana.ownerRef]],
    ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
      [dig, investigationId, ana.ownerRef, root]],
    [`INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at)
      VALUES ($1::uuid,$2,1,jsonb_build_object('v','1','keyId','publication-snapshot:' || $1::uuid::text || ':v1','nonce','AA','ct','AA','tag','AA'),now())`, [publication, pub]],
    ["INSERT INTO core.run_visibility_event (run_id,publication_ref,state,actor_audit_token,warning_version,occurred_at,at_seq) VALUES ($1,$2,'PUBLISHED',$3,'PUBLIC_INDEXED_V1',now(),$4)",
      [pub, publication, randomUUID(), seq]]]);

  // A report's answer check: GLM's reply refused by its check (two rules), then the backup DeepSeek cut off at its limit, all of it
  // thinking; nobody else answered. Two more of GLM's answer checks went through, on other reports.
  const refused = await send({ runId: root, subject: "report-1", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, outcome: "FAILED", level: "high",
    reply: { parse: "SCHEMA_FAILED", ceiling: 32768, thinking: 2048, failureClass: "CONTENT", issues: ["too_big@problem", "invalid_type@satisfied"] },
    micros: 33, inputTokens: 15_400, outputTokens: 2_200 });
  const cut = await send({ runId: root, subject: "report-1", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", model: DEEPSEEK, outcome: "FAILED", level: "high",
    reply: { parse: "PARSE_FAILED", finish: "length", ceiling: 8192, thinking: 8192, failureClass: "CUT_OFF" }, micros: 55, inputTokens: 15_500, outputTokens: 8_192 });
  await send({ runId: root, subject: "report-2", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, outcome: "OK", level: "high", reply: { parse: "PARSED" }, micros: 11 });
  // A refused reply written before 0233 (no rule on record), and GLM's later send of the same call that answered.
  await send({ runId: root, subject: "report-3", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, outcome: "FAILED", level: "high",
    reply: { parse: "SCHEMA_FAILED", failureClass: "CONTENT" }, micros: 22 });
  await send({ runId: root, subject: "report-3", key: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, outcome: "OK", level: "high", reply: { parse: "PARSED" }, micros: 22 });
  // The first debate's story check: GLM's call never answered (no reply), and Qwen's backup that answered.
  const silent = await send({ runId: root, subject: "story", key: "STORY:CHECKER:1", model: GLM, outcome: "TIMED_OUT", level: "low" });
  await send({ runId: root, subject: "story", key: "STORY:CHECKER:1:BACKUP", model: QWEN, outcome: "OK", level: "none", reply: { parse: "PARSED" }, micros: 44 });
  // The dig's rewrite: Qwen's first write cut off, the backup writer GLM wrote at the backup loop's first round.
  await send({ runId: dig, subject: "rewrite", key: "PATH_REWRITE:WRITER:1", model: QWEN, outcome: "FAILED", level: "none",
    reply: { parse: "PARSE_FAILED", finish: "length", ceiling: 16384, thinking: null, failureClass: "CUT_OFF" }, micros: 66 });
  await send({ runId: dig, subject: "rewrite", key: "PATH_REWRITE:WRITER:3", model: GLM, outcome: "OK", level: "high", reply: { parse: "PARSED" }, micros: 77 });
  // Ben's public debate: a seat's main timed out and its runner-up answered; a point whose broken form the repair AI put back.
  await send({ runId: pub, subject: "node-1", key: "JUDGE:root:0:seat:main", model: QWEN, outcome: "TIMED_OUT", level: "none" });
  await send({ runId: pub, subject: "node-1", key: "JUDGE:root:0:seat:runnerUp", model: GLM, outcome: "OK", level: "high", reply: { parse: "PARSED" }, micros: 88 });
  await send({ runId: pub, subject: "node-2", key: "JUDGE:defender:root0:r0:p0", model: QWEN, outcome: "FAILED", level: "none",
    reply: { parse: "PARSE_FAILED", failureClass: "STRUCTURE", issues: ["PARSE_FAILED"] }, micros: 99 });
  await send({ runId: pub, subject: "node-2", key: "REPAIR:STRUCTURE:JUDGE:defender:root0:r0:p0", model: HAIKU, outcome: "OK", reply: { parse: "PARSED" }, micros: 11 });
  // A send that names no run; a refused vendor call of a key no page knows; one from forty days ago.
  await send({ runId: null, subject: "nowhere", key: "WEB:plan", model: QWEN, outcome: "FAILED" });
  await send({ runId: pub, subject: "node-3", key: `JUDGE:review:${randomUUID()}`, model: DEEPSEEK, outcome: "REFUSED", level: "none" });
  await send({ runId: root, subject: "old", key: "STORY:CHECKER:1", model: GLM, outcome: "FAILED", reply: { parse: "SCHEMA_FAILED" }, micros: 1_100, ago: 40 });
  // Web reader 1 on Ben's debate, three answers, each with a batch cut off at its limit. Reader 1 sends a cut-off batch's pages again
  // in its next round, in smaller pieces at higher batch indexes, and starts a round only once every answer of the round before is
  // in. Answer 0: a batch of the same round that finished later, then the piece of the next round that answered. Answer 1: only a
  // batch of the same round that finished later, which is no piece of it. Answer 2: nothing later.
  const clock = (seconds: number): string => new Date(Date.now() - 60_000 + seconds * 1000).toISOString();
  const readerCut: Reply = { parse: "PARSE_FAILED", finish: "length", ceiling: 8192, thinking: null, failureClass: "CUT_OFF" };
  for (const answer of [0, 1, 2]) {
    await send({ runId: pub, subject: `web-${String(answer)}`, key: `WEB:read1:${String(answer)}:0`, model: QWEN, outcome: "FAILED", level: "none",
      reply: readerCut, micros: 22, startedAt: clock(0), finishedAt: clock(10) });
    if (answer === 2) continue;
    await send({ runId: pub, subject: `web-${String(answer)}`, key: `WEB:read1:${String(answer)}:1`, model: QWEN, outcome: "OK", level: "none",
      reply: { parse: "PARSED" }, micros: 22, startedAt: clock(1), finishedAt: clock(15) });
  }
  await send({ runId: pub, subject: "web-0", key: "WEB:read1:0:2", model: QWEN, outcome: "OK", level: "none", reply: { parse: "PARSED" }, micros: 11,
    startedAt: clock(16), finishedAt: clock(20) });

  // Tasks that ended failed: a report version and a first debate's story of Ana's debate; Ben's debate's work item (with a reason
  // that is no code next to it); a dig's own work item, which the Failed steps tab lists instead.
  const reportId = randomUUID();
  const storyId = randomUUID();
  const failedDebate = randomUUID();
  await seeded([
    [`INSERT INTO identity.investigation_report (investigation_id,report_version,report_id,owner_ref,root_run_id,outcome,failure_code,
        dossier_fingerprint,ladder_step,left_out,answer_rounds,story_rounds,artifact_refs,spent_micros)
      VALUES ($1,1,$2,$3,$4,'FAILED','STORY_CHECK_UNAVAILABLE',$5,1,0,1,0,'[]'::jsonb,88)`, [investigationId, reportId, ana.ownerRef, root, "a".repeat(64)]],
    [`INSERT INTO serve.answer_story (story_id,run_id,answer_id,answer_version,outcome,failure_code,rounds,artifact_refs,content)
      VALUES ($1,$2,$3,1,'FAILED','STORY_CHECK_UNAVAILABLE',0,'[]'::jsonb,'{}'::jsonb)`, [storyId, root, randomUUID()]],
    [`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,$2,'row','[]'::jsonb,$3,'FAILED','RUNNER_EXECUTION_FAILED:PROVIDER',ledger.allocate_sequence())`, [failedDebate, pub, randomUUID()]],
    [`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,$2,'row','[]'::jsonb,$3,'FAILED','a reason in words',ledger.allocate_sequence())`, [randomUUID(), pub, randomUUID()]],
    [`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,$2,'row','[]'::jsonb,$3,'FAILED','RUNNER_EXECUTION_FAILED:PROVIDER',ledger.allocate_sequence())`, [randomUUID(), dig, randomUUID()]]]);
  s = { ana, ben, root, dig, pub, publication, refused, cut, silent, failedDebate, reportId, storyId };
}, 300_000);

afterAll(async () => {
  await Promise.all(opened.map((pool) => pool.end()));
  await logins?.end();
  await database?.stop();
});

type Answer = Readonly<Record<string, unknown>> & { lines: Array<Record<string, unknown>>; calls: Array<Record<string, unknown>>;
  latest: Array<Record<string, unknown>>; tasks: Record<"reports" | "stories" | "debates", { count: number; newest: Array<Record<string, unknown>> }> };
const read = async (days = 7): Promise<Answer> => (await query("SELECT ledger.read_ai_problems($1) AS read", [days])).rows[0]!.read as Answer;
const lineOf = (answer: Answer, site: string, model: string, kind: string) =>
  answer.lines.find((line) => line.site === site && line.model === model && line.kind === kind);

describe("0234: who may call the read and the door", () => {
  it("the read the staff owner's alone; the door the API's billing role's alone; neither PUBLIC's", async () => {
    for (const role of ROLES) {
      expect(await may(role, "ledger.read_ai_problems(integer)"), role).toBe(false);
      expect(await may(role, "staff.read_ai_problems(jsonb,text,integer)"), role).toBe(role === "debateai_billing_runtime");
    }
    expect(await may("debateai_staff_security_owner", "ledger.read_ai_problems(integer)")).toBe(true);
    for (const fn of ["ledger.read_ai_problems(integer)", "staff.read_ai_problems(jsonb,text,integer)"]) expect(await may("public", fn), fn).toBe(false);
    const owner = (await query("SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid = 'staff.read_ai_problems(jsonb,text,integer)'::regprocedure")).rows[0]!.owner;
    expect(owner).toBe("debateai_staff_security_owner");
  });

  it("the door refuses a caller with no staff authority before anything is read, and the repository keeps its time limit to its own transaction", async () => {
    const system = createPool(logins.url("API_SYSTEM_DATABASE_URL"), { max: 1 });
    opened.push(system);
    const context = { userId: randomUUID(), staffId: randomUUID(), privilegeSessionId: randomUUID(), securityEpoch: 0, accountSecurityEpoch: 0, grantRevision: 0, designation: "OWNER" };
    const token = `sha256:${"0".repeat(64)}`;
    expect((await system.query("SELECT has_function_privilege(current_user, 'staff.read_ai_problems(jsonb,text,integer)', 'EXECUTE') AS ok")).rows[0]!.ok).toBe(true);
    const refused = { message: expect.not.stringContaining("permission denied") as unknown };
    await expect(system.query("SELECT staff.read_ai_problems($1::jsonb,$2,7)", [context, token])).rejects.toMatchObject(refused);
    await expect(system.query("SELECT ledger.read_ai_problems(7)")).rejects.toMatchObject({ code: "42501" });
    const limit = async (): Promise<string> => (await system.query<{ statement_timeout: string }>("SHOW statement_timeout")).rows[0]!.statement_timeout;
    const before = await limit();
    await expect(new PostgresAiProblemsRepository(system).readSpan(context as never, token, 7, true)).rejects.toMatchObject(refused);
    expect(await limit()).toBe(before);
  });

  it("refuses a span out of bounds", async () => {
    for (const days of [0, 31, null]) {
      await expect(query("SELECT ledger.read_ai_problems($1)", [days]), String(days)).rejects.toMatchObject({ code: "22023", message: "AI_PROBLEMS_INPUT_INVALID" });
    }
  });
});

describe("0234: the span's problem sends", () => {
  it("names each send's kind, counts the rates' whole, adds the charges, and keeps the span to its days", async () => {
    const answer = await read();
    expect(Object.keys(answer).sort()).toEqual(["calls", "from", "latest", "lines", "problems", "sends", "tasks", "to"]);
    expect(answer.to).toBe(today);
    expect(answer.from).toBe(daysAgo(6));
    // Every send of the span: 22 seeded sends, the one forty days ago left out.
    expect(answer.sends).toBe(21);
    // The problems: the refused check, its cut-off backup, the refused reply before 0233, the silent story check, the story check's
    // backup that answered, the writer cut off, the seat's main, the broken point, the send with no run, the refused review, and
    // web reader 1's three cut-off batches.
    expect(answer.problems).toBe(13);
    expect(lineOf(answer, "INVESTIGATION_REPORT:ANSWER_CHECK:1", GLM, "FORM_REFUSED")).toMatchObject({
      times: 2, asked_again: 1, repaired: 0, backup: 0, not_answered: 1, unknown: 0, backup_sends: 0, charge_micros: 55, levels: ["high"],
      limit_max: null, peak: null, unrecorded: 1, issues: [{ entry: "invalid_type@satisfied", times: 1 }, { entry: "too_big@problem", times: 1 }] });
    expect(lineOf(answer, "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", DEEPSEEK, "CUT_OFF")).toMatchObject({
      times: 1, not_answered: 1, backup_sends: 1, charge_micros: 55, levels: ["high"], limit_max: 8192, peak: { thinking_tokens: 8192, limit: 8192 }, issues: [] });
    expect(lineOf(answer, "STORY:CHECKER:1", GLM, "NO_ANSWER")).toMatchObject({ times: 1, backup: 1, not_answered: 0, charge_micros: 0, levels: ["low"] });
    expect(lineOf(answer, "STORY:CHECKER:1:BACKUP", QWEN, "BACKUP_ASKED")).toMatchObject({ times: 1, backup: 1, backup_sends: 1, charge_micros: 44, levels: ["none"] });
    expect(lineOf(answer, "PATH_REWRITE:WRITER:1", QWEN, "CUT_OFF")).toMatchObject({ times: 1, backup: 1, limit_max: 16384, peak: null });
    expect(lineOf(answer, "JUDGE:root:0:seat:main", QWEN, "NO_ANSWER")).toMatchObject({ times: 1, backup: 1 });
    expect(lineOf(answer, "JUDGE:defender:root0:r0:p0", QWEN, "FORM_REFUSED")).toMatchObject({ times: 1, repaired: 1, issues: [{ entry: "PARSE_FAILED", times: 1 }] });
    expect(lineOf(answer, "WEB:plan", QWEN, "NO_ANSWER")).toMatchObject({ times: 1, unknown: 1 });
    // A key's uuid reads '#'.
    expect(lineOf(answer, "JUDGE:review:#", DEEPSEEK, "NO_ANSWER")).toMatchObject({ times: 1, not_answered: 1 });
    expect(answer.lines).toHaveLength(12);
    // The rates' whole: every send by site and model, problems and answers alike.
    expect(answer.calls).toContainEqual({ site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, sends: 4 });
    expect(answer.calls).toContainEqual({ site: "JUDGE:root:0:seat:runnerUp", model: GLM, sends: 1 });
    expect(answer.calls.reduce((sum, line) => sum + (line.sends as number), 0)).toBe(21);
    // A one-day span holds today's sends only; the old send is in a thirty-day span no more than in a seven-day one.
    expect((await read(1)).sends).toBe(21);
    expect((await read(30)).problems).toBe(13);
  });

  it("web reader 1's cut-off batch asked again in smaller pieces: answered by the next round's piece, never by a batch of the same round", async () => {
    const answer = await read();
    // The piece of the next round (a higher batch index, started after the cut-off batch finished, by the same AI) answered it.
    expect(lineOf(answer, "WEB:read1:0:0", QWEN, "CUT_OFF")).toMatchObject({ times: 1, asked_again: 1, not_answered: 0, backup: 0 });
    // A batch of the same round that merely finished later is no piece of it.
    expect(lineOf(answer, "WEB:read1:1:0", QWEN, "CUT_OFF")).toMatchObject({ times: 1, asked_again: 0, not_answered: 1 });
    expect(lineOf(answer, "WEB:read1:2:0", QWEN, "CUT_OFF")).toMatchObject({ times: 1, asked_again: 0, not_answered: 1 });
    const page = buildAiProblemsPage(answer as unknown as AiProblemsSpanAnswer, 7);
    expect(page.lines.find((entry) => entry.step === "WEB:read1")).toMatchObject({ words: "reading the pages found (reader 1)", model: QWEN,
      kind: "CUT_OFF", count: 3, sends: 6, ended: { asked_again: 1, not_answered: 2 }, cut_off: { limit: 8192, most_thinking: null } });
  });

  it("lists the newest problem sends, newest first, each with its debate: the root of a dig, a public page's link, nothing for a send with no run", async () => {
    const answer = await read();
    expect(answer.latest).toHaveLength(13);
    const at = answer.latest.map((row) => Date.parse(row.at as string));
    expect([...at].sort((left, right) => right - left)).toEqual(at);
    expect(Object.keys(answer.latest[0]!).sort()).toEqual(["at", "backup", "charge_micros", "ended", "input_tokens", "issues", "kind", "level", "limit",
      "model", "output_tokens", "plan_tier", "publication_ref", "reply_ref", "root_run_id", "run_id", "site", "started_at", "thinking_tokens"]);
    const refused = answer.latest.find((row) => row.site === "INVESTIGATION_REPORT:ANSWER_CHECK:1" && row.issues !== null)!;
    expect(refused).toMatchObject({ run_id: s.root, root_run_id: s.root, plan_tier: "premium", publication_ref: null, model: GLM, level: "high",
      kind: "FORM_REFUSED", backup: false, issues: ["too_big@problem", "invalid_type@satisfied"], input_tokens: 15_400, output_tokens: 2_200,
      thinking_tokens: 2048, limit: 32768, charge_micros: 33, ended: "NOT_ANSWERED" });
    expect(typeof refused.reply_ref).toBe("string");
    expect(answer.latest.find((row) => row.site === "PATH_REWRITE:WRITER:1")).toMatchObject({ run_id: s.dig, root_run_id: s.root, ended: "BACKUP" });
    expect(answer.latest.find((row) => row.site === "JUDGE:root:0:seat:main")).toMatchObject({ run_id: s.pub, root_run_id: s.pub, publication_ref: s.publication,
      plan_tier: "free", reply_ref: null, charge_micros: null, ended: "BACKUP" });
    expect(answer.latest.find((row) => row.site === "WEB:plan")).toMatchObject({ run_id: null, root_run_id: null, publication_ref: null, ended: "UNKNOWN" });
    expect(answer.latest.find((row) => row.site === "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP")).toMatchObject({ backup: true, kind: "CUT_OFF", thinking_tokens: 8192, limit: 8192 });
  });

  it("counts and lists the tasks that ended failed: a report version, a first debate's story, a debate; never a dig, never a reason in words", async () => {
    const { tasks } = await read();
    expect(tasks.reports).toMatchObject({ count: 1, newest: [{ report_id: s.reportId, root_run_id: s.root, version: 1, failure_code: "STORY_CHECK_UNAVAILABLE" }] });
    expect(tasks.stories).toMatchObject({ count: 1, newest: [{ story_id: s.storyId, run_id: s.root, failure_code: "STORY_CHECK_UNAVAILABLE" }] });
    expect(tasks.debates.count).toBe(2);
    expect(tasks.debates.newest.map((row) => row.run_id)).toEqual([s.pub, s.pub]);
    expect(tasks.debates.newest.find((row) => row.work_item_id === s.failedDebate)).toMatchObject({ reason: "RUNNER_EXECUTION_FAILED:PROVIDER" });
    expect(tasks.debates.newest.filter((row) => row.reason === null)).toHaveLength(1);
  });

  it("fits the page's contract once arranged: the steps in plain words, the call sites of one step added together", async () => {
    const page = contract.AiProblemsPageSchema.parse(buildAiProblemsPage((await read()) as unknown as AiProblemsSpanAnswer, 7));
    expect(page).toMatchObject({ days: 7, sends: 21, problems: 13, lines_total: 10 });
    const refused = page.lines.find((entry) => entry.step === "INVESTIGATION_REPORT:ANSWER_CHECK" && entry.model === GLM)!;
    expect(refused).toMatchObject({ name: "Report: answer check", words: "the final report: checking its answer", kind: "FORM_REFUSED", count: 2, sends: 4,
      ended: { asked_again: 1, not_answered: 1 }, refused: { unrecorded: 1, issues: [
        { code: "invalid_type", path: "satisfied", count: 1 }, { code: "too_big", path: "problem", count: 1 }] } });
    // The backup's cut-off is a line of the same step, by the backup's AI.
    expect(page.lines.find((entry) => entry.step === "INVESTIGATION_REPORT:ANSWER_CHECK" && entry.model === DEEPSEEK)).toMatchObject({
      kind: "CUT_OFF", count: 1, sends: 1, backup_sends: 1, cut_off: { limit: 8192, most_thinking: { thinking_tokens: 8192, limit: 8192 } } });
    // The worst first: the lines with a send nobody answered lead.
    expect(page.lines.slice(0, 3).every((entry) => entry.ended.not_answered > 0)).toBe(true);
    expect(page.latest[0]!.step).toEqual(expect.any(String));
    expect(page.tasks.reports.count).toBe(1);
  });

  it("returns nothing a person or a model wrote", async () => {
    const text = JSON.stringify([await read(), await read(30)]);
    for (const words of [QUESTION, REPLY, "a reason in words", "CONTENT_SCHEMA_FAILED", "CONTENT_PARSE_FAILED"]) expect(text).not.toContain(words);
  });
});
