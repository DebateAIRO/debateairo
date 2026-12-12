import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WorkItemRepository } from "@debateai/battery";
import { BudgetRepository, PostgresModelSpendStore } from "@debateai/budget";
import { createPool, migrate, PostgresPassageRetentionRepository, type Pool, type WebSealed } from "@debateai/db";
import { LEGACY_RELEASE_KEY } from "@debateai/kernel";
import { LedgerRepository } from "@debateai/ledger";
import { buildFramedPrompt, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { postgresRunnerPreviewTeamGateStore } from "../../apps/runner/src/runner-preview-team-gate.js";
import { callCreditsOf, createReplayBook, recordedCalls, replayingGateway, waiveCallsMadeAgain, waiveRedoneCalls, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0253 on real PostgreSQL: a debate whose work failed keeps its page texts, quotes, packs and readers' saved replies for 30 days from
 * when it failed, then is swept as before; a continued debate is running again and is swept once it finishes; a paused debate and a
 * deleted one behave as before; a failure written before 0253 (no time) holds nothing. Every writer of FAILED in packages/battery dates
 * the failure, a reason written again keeps the first date, and a failure after a Continue is dated anew. The clock is moved the way
 * the neighbouring tests move it: the failure's time is set back by the migrator. Data are made up.
 */
let database: TestDatabase;
let runner: Pool;
let bareRuntime: Pool;
let erasure: Pool;
let sequence = 9_900_000;
const SECRET = Buffer.alloc(32, 7);
const ENVELOPE = { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const NEW_FUNCTIONS = [
  "ledger.call_waived_attempts_of_run(uuid)",
  "identity.failed_debate_passage_hold()",
  "identity.failed_debate_holds_passages(uuid)",
  "identity.debate_nothing_runs_after_hold(uuid)",
  "identity.wipe_debate_passages_after_hold(uuid,text)",
  "identity.read_debates_holding_passages_after_hold(integer)"
];

const loginPool = (role: string, password: string): Pool => {
  const url = new URL(database.connectionString);
  url.username = role;
  url.password = password;
  return createPool(url.toString());
};
type Account = Readonly<{ userId: string; ownerRef: string }>;
async function account(): Promise<Account> {
  const userId = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `keep-${userId}`]);
  const ownerRef = (await database.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
  return { userId, ownerRef };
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
/** A live private debate of `owner`, sealed with its own key, in the legacy release. */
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
    ["INSERT INTO core.run_content_attestation_secret(run_id,secret,created_at) VALUES ($1,$2,now())", [runId, SECRET]]]);
  return runId;
}
/** The debate's one work item, READY or DONE as the battery leaves it. */
async function work(runId: string, state: "READY" | "DONE"): Promise<string> {
  const workItemId = randomUUID();
  await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
    VALUES ($1,$2,'fixture','[]'::jsonb,$3,$4,$5)`, [workItemId, runId, `fixture:${randomUUID()}`, state, ++sequence]]]);
  return workItemId;
}
/** The runner's own write of a failure (packages/battery), on the runner's login, for this debate's legacy release. */
const failures = (): WorkItemRepository => new WorkItemRepository(runner, { releaseKey: LEGACY_RELEASE_KEY, workerId: "worker:keep" });
async function fail(runId: string, workItemId: string, reason = "RUNNER_EXECUTION_FAILED:FIXTURE"): Promise<void> {
  expect(await failures().recordTerminalFailure({ runId, workItemId, reason })).toBe(true);
}
const failedAt = async (workItemId: string): Promise<Date | null> =>
  (await database.pool.query<{ failed_at: Date | null }>("SELECT failed_at FROM core.work_item WHERE work_item_id=$1", [workItemId])).rows[0]!.failed_at;
/** Moves the failure back by `days` (the migrator, as the neighbouring tests move a clock). */
const failedDaysAgo = (workItemId: string, days: number) =>
  database.pool.query("UPDATE core.work_item SET failed_at = clock_timestamp() - make_interval(days => $2) WHERE work_item_id=$1", [workItemId, days]);
async function sealed(runId: string, carrier: string, ref: string): Promise<WebSealed> {
  const attestation = (await database.pool.query<{ value: Buffer }>(`SELECT audit_crypto_internal.hmac(
      core.content_envelope_attestation_bytes($1,$2,$3,'content_ciphertext',$4::jsonb),$5::bytea,'sha256') AS value`,
    [runId, carrier, ref, JSON.stringify(ENVELOPE), SECRET])).rows[0]!.value;
  return { envelope: ENVELOPE as never, attestation };
}
/** 0132's rows of a web step (a top page and an "other page", a pick, an extract with its shown quote, a pack) and a saved reply. */
async function webStep(owner: Account, runId: string): Promise<Readonly<{ top: string; other: string }>> {
  const search = randomUUID();
  const [top, other] = [randomUUID(), randomUUID()];
  const extractId = randomUUID();
  const envelope = JSON.stringify(ENVELOPE);
  const digest = Buffer.alloc(32, 3);
  await seeded([
    [`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,outcome,charge_micros,result_count,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,'pos-1','for','english','en','none','FOUND',1,2,$4::jsonb,$5)`, [search, runId, owner.ownerRef, envelope, SECRET]],
    ...[[top, 1], [other, 2]].flatMap(([page, rank]) => [
      [`INSERT INTO identity.web_page (page_id,run_id,owner_ref,search_id,rank,read_depth,text_kept,text_chars,text_digest,content_ciphertext,content_attestation)
        VALUES ($1,$2,$3,$4,$5,'whole',true,10,$6,$7::jsonb,$8)`, [page, runId, owner.ownerRef, search, rank, digest, envelope, SECRET]] as const,
      [`INSERT INTO identity.web_page_text (page_id,run_id,owner_ref,content_ciphertext,content_attestation) VALUES ($1,$2,$3,$4::jsonb,$5)`,
        [page, runId, owner.ownerRef, envelope, SECRET]] as const]),
    ["INSERT INTO identity.web_pick (run_id,owner_ref,path_ref,rank,page_id) VALUES ($1,$2,'pos-1',1,$3)", [runId, owner.ownerRef, top]],
    [`INSERT INTO identity.web_extract (extract_id,run_id,owner_ref,page_id,path_ref,label,found_by,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,$4,'pos-1','S1-1','{1}',$5::jsonb,$6)`, [extractId, runId, owner.ownerRef, top, envelope, SECRET]],
    [`INSERT INTO identity.web_pack (pack_id,run_id,owner_ref,path_ref,extract_labels,content_ciphertext,content_attestation)
      VALUES ($1,$2,$3,'pos-1','{S1-1}',$4::jsonb,$5)`, [randomUUID(), runId, owner.ownerRef, envelope, SECRET]]]);
  const retention = new PostgresPassageRetentionRepository(runner);
  expect(await retention.recordShownQuote(runId, extractId, await sealed(runId, "identity.web_shown_quote", extractId))).toBe("RECORDED");
  const artifact = randomUUID();
  expect(await retention.recordReplyText(runId, artifact, await sealed(runId, "identity.web_reply_text", artifact))).toBe("RECORDED");
  return { top, other };
}
const count = async (table: string, runId: string): Promise<number> =>
  Number((await database.pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE run_id=$1`, [runId])).rows[0]!.n);
/** The four kinds the sweep takes: page texts (both pages here), extracts, packs, saved replies. */
const held = async (runId: string): Promise<readonly number[]> => [await count("identity.web_page_text", runId), await count("identity.web_extract", runId),
  await count("identity.web_pack", runId), await count("identity.web_reply_text", runId)];
const retention = (): PostgresPassageRetentionRepository => new PostgresPassageRetentionRepository(runner);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  await database.pool.query("CREATE ROLE keep_runner LOGIN PASSWORD 'keep-runner-test-only' IN ROLE debateai_runtime,debateai_rls_all_accounts");
  await database.pool.query("CREATE ROLE keep_bare LOGIN PASSWORD 'keep-bare-test-only' IN ROLE debateai_runtime");
  await database.pool.query("CREATE ROLE keep_erasure LOGIN PASSWORD 'keep-erasure-test-only' IN ROLE debateai_erasure_runtime");
  runner = loginPool("keep_runner", "keep-runner-test-only");
  bareRuntime = loginPool("keep_bare", "keep-bare-test-only");
  erasure = loginPool("keep_erasure", "keep-erasure-test-only");
}, 600_000);
afterAll(async () => {
  await Promise.all([runner?.end(), bareRuntime?.end(), erasure?.end()]);
  await database?.stop();
});

describe("0253: when a work item failed", () => {
  it("every writer of FAILED dates it; a reason written again keeps the first date; a failure after a Continue is dated anew", async () => {
    const ana = await account();
    const runId = await run(ana);
    const item = await work(runId, "READY");
    expect(await failedAt(item)).toBeNull();
    const before = (await database.pool.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0]!.now;
    await fail(runId, item);
    const first = await failedAt(item);
    expect(first).not.toBeNull();
    expect(first!.getTime()).toBeGreaterThanOrEqual(before.getTime());
    // The same item's reason written again (D2): the date stays, so the 30 days never grow.
    await fail(runId, item, "RUNNER_EXECUTION_FAILED:AGAIN");
    expect(await failedAt(item)).toEqual(first);
    // Continue re-opens it as 0165's core.continue_failed_run does (a claim by no live copy, the reason cleared); its next failure is new.
    await failedDaysAgo(item, 10);
    const moved = await failedAt(item);
    await database.pool.query("UPDATE core.work_item SET state='CLAIMED', terminal_reason=NULL, claimed_by='continue', claim_deadline=clock_timestamp() WHERE work_item_id=$1", [item]);
    await fail(runId, item, "RUNNER_EXECUTION_FAILED:AFTER_CONTINUE");
    expect((await failedAt(item))!.getTime()).toBeGreaterThan(moved!.getTime() + 9 * 24 * 3600_000);
    // The setup failure (the API's write, not fenced by release) and the set-aside date it too.
    const setupRun = await run(ana);
    expect(await new WorkItemRepository(runner).recordSetupFailure({ runId: setupRun, batteryRowId: "Q1" as never, commandKey: `S00:${setupRun}:Q1`,
      reason: "RUN_SETUP_FAILED:FIXTURE" })).toMatch(/^[0-9a-f-]{36}$/u);
    expect((await database.pool.query<{ dated: boolean }>("SELECT failed_at IS NOT NULL AS dated FROM core.work_item WHERE run_id=$1", [setupRun])).rows)
      .toEqual([{ dated: true }]);
    const asideRun = await run(ana);
    const aside = await work(asideRun, "READY");
    expect(await failures().setAsideWorkItem({ runId: asideRun, workItemId: aside, reason: "OWNER_STOPPED", readyOnly: true })).toBe(true);
    expect(await failedAt(aside)).not.toBeNull();
  });

  it("the call budget's failure, the backstop's set-aside of a release's open work and the team gate's failure date it too", async () => {
    const ana = await account();
    // Runs of a release of their own, so the backstop sets aside only this test's open work.
    const RELEASE = ["r9", "0253aaaaaaaa"].join("-");
    const inRelease = async (): Promise<Readonly<{ runId: string; item: string }>> => {
      const runId = await run(ana);
      await seeded([["UPDATE core.run SET release_key=$2 WHERE run_id=$1", [runId, RELEASE]]]);
      return { runId, item: await work(runId, "READY") };
    };
    const fence = new WorkItemRepository(runner, { releaseKey: RELEASE, workerId: "worker:keep" });
    const exhausted = await inRelease();
    expect(await fence.failFromExhaustedAttempt({ workItemId: exhausted.item, attemptId: randomUUID(), artifactRef: null })).toBe(true);
    expect(await failedAt(exhausted.item)).not.toBeNull();
    const backstop = await inRelease();
    expect((await fence.setAsideOpenWork({ reason: "BACKSTOP", limit: 100 })).map((row) => row.workItemId)).toEqual([backstop.item]);
    expect(await failedAt(backstop.item)).not.toBeNull();
    const gated = await inRelease();
    expect(await postgresRunnerPreviewTeamGateStore(runner, RELEASE).work.failClaimable({ runId: gated.runId, workItemId: gated.item,
      reason: "PREVIEW_TEAM_ONLY" })).toBe(true);
    expect(await failedAt(gated.item)).not.toBeNull();
    for (const { item } of [exhausted, backstop, gated]) {
      expect((await database.pool.query<{ state: string }>("SELECT state FROM core.work_item WHERE work_item_id=$1", [item])).rows[0]!.state).toBe("FAILED");
    }
  });
});

describe("0253: a failed debate keeps its texts for 30 days", () => {
  it("holds them from its failure, still at 29 days, and is swept as before once 30 days have passed", async () => {
    const ana = await account();
    const runId = await run(ana);
    const item = await work(runId, "READY");
    const { other } = await webStep(ana, runId);
    await fail(runId, item);
    expect((await retention().readHolding(500))).not.toContain(runId);
    expect((await retention().wipe(runId, "NOTHING_RUNS")).outcome).toBe("STILL_RUNNING");
    expect((await retention().wipe(runId, "REPORT_WRITTEN")).outcome).toBe("STILL_RUNNING");
    expect(await held(runId)).toEqual([2, 1, 1, 1]);
    await failedDaysAgo(item, 29);
    expect((await retention().readHolding(500))).not.toContain(runId);
    expect((await retention().wipe(runId, "NOTHING_RUNS")).outcome).toBe("STILL_RUNNING");
    await failedDaysAgo(item, 31);
    expect((await retention().readHolding(500))).toContain(runId);
    expect(await retention().wipe(runId, "NOTHING_RUNS")).toEqual({ outcome: "WIPED", pageTexts: 1, extracts: 1, packs: 1, replies: 1 });
    // The other page keeps its text for its own 30 days; the quote, the pages and the wipe's one row stay.
    expect((await database.pool.query<{ page_id: string }>("SELECT page_id FROM identity.web_page_text WHERE run_id=$1", [runId])).rows.map((row) => row.page_id)).toEqual([other]);
    expect([await count("identity.web_shown_quote", runId), await count("identity.web_page", runId), await count("identity.web_passage_wipe", runId)]).toEqual([1, 2, 1]);
  });

  it("a failure written before 0253 carries no time and holds nothing, as before", async () => {
    const ana = await account();
    const runId = await run(ana);
    const item = await work(runId, "READY");
    await webStep(ana, runId);
    await fail(runId, item);
    await database.pool.query("UPDATE core.work_item SET failed_at = NULL WHERE work_item_id=$1", [item]);
    expect((await retention().readHolding(500))).toContain(runId);
    expect((await retention().wipe(runId, "NOTHING_RUNS")).outcome).toBe("WIPED");
  });

  it("a continued debate runs again and keeps them; once it finishes it is swept as usual", async () => {
    const ana = await account();
    const runId = await run(ana);
    const item = await work(runId, "READY");
    await webStep(ana, runId);
    await fail(runId, item);
    await failedDaysAgo(item, 40);
    // Continue (0165) re-opens the item: it runs, so 0139's rule keeps everything, whatever the old failure's date.
    await database.pool.query("UPDATE core.work_item SET state='CLAIMED', terminal_reason=NULL, claimed_by='continue', claim_deadline=clock_timestamp() WHERE work_item_id=$1", [item]);
    expect((await retention().readHolding(500))).not.toContain(runId);
    expect((await retention().wipe(runId, "NOTHING_RUNS")).outcome).toBe("STILL_RUNNING");
    await database.pool.query("UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE work_item_id=$1", [item]);
    expect((await retention().readHolding(500))).toContain(runId);
    expect(await retention().wipe(runId, "NOTHING_RUNS")).toEqual({ outcome: "WIPED", pageTexts: 1, extracts: 1, packs: 1, replies: 1 });
  });

  it("a paused debate keeps them as before, failed or not", async () => {
    const ana = await account();
    const runId = await run(ana);
    const item = await work(runId, "READY");
    await webStep(ana, runId);
    await fail(runId, item);
    await failedDaysAgo(item, 31);
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros) VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '1 day',1,1,1)", [runId, ana.ownerRef]]]);
    expect((await retention().readHolding(500))).not.toContain(runId);
    expect((await retention().wipe(runId, "NOTHING_RUNS")).outcome).toBe("STILL_RUNNING");
    const done = await run(ana);
    await work(done, "DONE");
    await webStep(ana, done);
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros) VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '1 day',1,1,1)", [done, ana.ownerRef]]]);
    expect((await retention().wipe(done, "NOTHING_RUNS")).outcome).toBe("STILL_RUNNING");
    expect(await held(done)).toEqual([2, 1, 1, 1]);
  });

  it("a debate paused at the month wall and idle more than 30 days keeps every page text: 0133's sweep of idle texts spares it, so Continue fetches nothing", async () => {
    const ana = await account();
    const paused = await run(ana);
    const pausedItem = await work(paused, "READY");
    await webStep(ana, paused);
    // The month pause leaves its work item CLAIMED, the claim given up (packages/battery releaseClaim), with its pause event.
    await seeded([["UPDATE core.work_item SET state='CLAIMED', claimed_by='worker:keep', claim_deadline=clock_timestamp() WHERE work_item_id=$1", [pausedItem]],
      ["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros) VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '1 day',1,1,1)", [paused, ana.ownerRef]],
      ["UPDATE identity.web_page_text SET stored_at = clock_timestamp() - interval '40 days' WHERE run_id=$1", [paused]]]);
    const done = await run(ana);
    await work(done, "DONE");
    const { other } = await webStep(ana, done);
    await seeded([["UPDATE identity.web_page_text SET stored_at = clock_timestamp() - interval '40 days' WHERE run_id=$1", [done]]]);
    await runner.query("SELECT identity.wipe_inactive_web_page_text_of_idle_debates(10000)");
    expect(await count("identity.web_page_text", paused)).toBe(2);
    expect((await database.pool.query<{ page_id: string }>("SELECT page_id FROM identity.web_page_text WHERE run_id=$1", [done])).rows.map((row) => row.page_id))
      .not.toContain(other);
  });

  it("a failed dig keeps them for its 30 days too, and after them is swept as before even with its rewrite unwritten", async () => {
    const ana = await account();
    const [root, dig] = [await run(ana), await run(ana)];
    await database.pool.query("SELECT outcome FROM identity.join_investigation_nested($1,$2,$3,'{}'::text[],'quick')", [ana.ownerRef, root, dig]);
    await seeded([["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count) VALUES ($1,$2,$3,'pos-1',0)", [dig, ana.ownerRef, root]]]);
    const item = await work(dig, "READY");
    await webStep(ana, dig);
    await fail(dig, item);
    expect((await retention().wipe(dig, "NOTHING_RUNS")).outcome).toBe("STILL_RUNNING");
    await failedDaysAgo(item, 31);
    expect((await retention().wipe(dig, "NOTHING_RUNS")).outcome).toBe("WIPED");
  });

  it("deleting a failed debate within its 30 days takes everything, as today", async () => {
    const ana = await account();
    const runId = await run(ana);
    const item = await work(runId, "READY");
    await webStep(ana, runId);
    await fail(runId, item);
    await seeded([[`INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count)
      VALUES ($1,clock_timestamp(),1,0)`, [runId]]]);
    await erasure.query("SELECT identity.forget_erased_debate_web_evidence($1)", [runId]);
    await erasure.query("SELECT identity.forget_erased_debate_passages($1)", [runId]);
    expect(await held(runId)).toEqual([0, 0, 0, 0]);
    expect([await count("identity.web_shown_quote", runId), await count("identity.web_page", runId)]).toEqual([0, 0]);
    expect((await retention().readHolding(500))).not.toContain(runId);
    expect((await retention().wipe(runId, "NOTHING_RUNS")).outcome).toBe("NOT_LIVE");
  });
});

describe("0253's Continue: what is made again because our sweep took it is the site's", () => {
  /** One attempt of the run at `site`, charged `micros` to it (0 writes no charge), as the gateway records an attempt and its charge. */
  async function attempt(runId: string, site: string, micros: number, subject = "work-1"): Promise<string> {
    const attemptId = randomUUID();
    await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
        input_hash, contract_hash, started_at, finished_at)
      VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,$4,'UNASSIGNED','OK','provider:a','input','contract',clock_timestamp(),clock_timestamp())`,
      [runId, attemptId, site, subject]],
      ...(micros === 0 ? [] : [[`INSERT INTO ledger.model_spend (spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
        VALUES (gen_random_uuid(),'RUN','BODY',$1,'provider:a',(clock_timestamp() AT TIME ZONE 'UTC')::date,$2,1,1,$3)`, [runId, micros, attemptId]] as const])]);
    return attemptId;
  }

  it("this copy's attempts at a call made again are the site's; the earlier answer and every other call stay the person's; a search sent again too", async () => {
    const ana = await account();
    const runId = await run(ana);
    await database.pool.query(`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,plan_id,entitlement_event_id)
      VALUES ($1,$2,now() - interval '1 minute','SUBSCRIPTION','PLUS',gen_random_uuid())`, [runId, ana.ownerRef]);
    const from = new Date(Date.now() - 600_000);
    const to = new Date(Date.now() + 600_000);
    const person = () => new PostgresModelSpendStore(runner).readOwnerSpentMicros(ana.ownerRef, from, to);
    // The earlier copy: reader 1's answer (its saved reply since taken by the sweep) and the planner's.
    const earlier = await attempt(runId, "WEB:read1:0:0", 7);
    const planner = await attempt(runId, "WEB:plan", 3);
    const held = [earlier, planner];
    // This copy: reader 1 made again (a first try that failed but was charged, then its answer), and a new call of its own.
    await attempt(runId, "WEB:read1:0:0", 2);
    await attempt(runId, "WEB:read1:0:0", 5);
    await attempt(runId, "JUDGE:attack:root0:r1:p0", 11);
    // The same key under another subject of the run is another step's call: never taken here.
    await attempt(runId, "WEB:read1:0:0", 13, "other-subject");
    expect(await person()).toBe(41);
    expect(await waiveCallsMadeAgain(runner, runId, "work-1", "WEB:read1:0:0", held)).toBe(2);
    expect(await person()).toBe(34);
    // Asked again, nothing more is taken.
    expect(await waiveCallsMadeAgain(runner, runId, "work-1", "WEB:read1:0:0", held)).toBe(0);
    // A search sent again to fetch texts: its charge names its own attempt, and the runner hands it to the site.
    const search = randomUUID();
    await database.pool.query(`INSERT INTO ledger.model_spend (spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
      VALUES (gen_random_uuid(),'RUN','BODY',$1,'search:perplexity-search-fast',(clock_timestamp() AT TIME ZONE 'UTC')::date,1000,0,0,$2)`, [runId, search]);
    expect(await person()).toBe(1034);
    expect(await waiveRedoneCalls(runner, runId, [search])).toBe(1);
    expect(await person()).toBe(34);
  });

  it("the run's own ceilings count a call the site took over once: its money and its attempts leave the waived ones out, the site's day keeps them", async () => {
    const ana = await account();
    const runId = await run(ana);
    const spend = new PostgresModelSpendStore(runner);
    const budget = new BudgetRepository(runner);
    const day = (await database.pool.query<{ day: string }>("SELECT ((clock_timestamp() AT TIME ZONE 'UTC')::date)::text AS day")).rows[0]!.day;
    const site = new PostgresModelSpendStore(database.pool);
    const dayBefore = await site.readDaySpentMicros(day);
    const earlier = await attempt(runId, "WEB:read1:0:0", 7);
    const held = [earlier];
    await attempt(runId, "WEB:read1:0:0", 5);
    await attempt(runId, "WEB:read1:0:0", 0);
    expect(await spend.readRunSpentMicros(runId)).toBe(12);
    expect(await budget.countRunModelAttempts(runId)).toBe(3);
    expect(await waiveCallsMadeAgain(runner, runId, "work-1", "WEB:read1:0:0", held)).toBe(1);
    // The waived charge (5) and its attempt leave the run's ceilings; the uncharged try has no waiver and still counts as an attempt.
    expect(await spend.readRunSpentMicros(runId)).toBe(7);
    expect(await budget.countRunModelAttempts(runId)).toBe(2);
    expect(await site.readDaySpentMicros(day)).toBe(dayBefore + 12);
    // The reader is the cross-account marker's (the runner's), no other login's: not the bare runtime role a request login holds.
    expect((await runner.query<{ ids: string[] }>("SELECT ledger.call_waived_attempts_of_run($1) AS ids", [runId])).rows[0]!.ids).toHaveLength(1);
    for (const pool of [erasure, bareRuntime]) {
      await expect(pool.query("SELECT ledger.call_waived_attempts_of_run($1)", [runId])).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("the run's own ceilings also leave out an earlier copy's call that a later copy bought again (0165's older waiver): the new purchase counts once", async () => {
    const ana = await account();
    const runId = await run(ana);
    const spend = new PostgresModelSpendStore(runner);
    const budget = new BudgetRepository(runner);
    const day = (await database.pool.query<{ day: string }>("SELECT ((clock_timestamp() AT TIME ZONE 'UTC')::date)::text AS day")).rows[0]!.day;
    const site = new PostgresModelSpendStore(database.pool);
    const dayBefore = await site.readDaySpentMicros(day);
    // The first copy's call (a try that failed and its answer, both charged), which this copy could not hand back and bought again.
    const original = [await attempt(runId, "JUDGE:attack:root0:r1:p0", 2), await attempt(runId, "JUDGE:attack:root0:r1:p0", 7)];
    await attempt(runId, "JUDGE:attack:root0:r1:p0", 9);
    await attempt(runId, "WEB:plan", 3);
    expect(await spend.readRunSpentMicros(runId)).toBe(21);
    expect(await budget.countRunModelAttempts(runId)).toBe(4);
    // 57f's writer, as the replay gateway calls it for a call bought again: the earlier copy's charged attempts go to the site.
    expect(await waiveRedoneCalls(runner, runId, original)).toBe(2);
    expect(await spend.readRunSpentMicros(runId)).toBe(12);
    expect(await budget.countRunModelAttempts(runId)).toBe(2);
    expect(await site.readDaySpentMicros(day)).toBe(dayBefore + 21);
  });

  it("the structure repair of a call made again is the site's too: its tries in this copy are waived with the call's, another call's repair is not", async () => {
    const ana = await account();
    const runId = await run(ana);
    await database.pool.query(`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,plan_id,entitlement_event_id)
      VALUES ($1,$2,now() - interval '1 minute','SUBSCRIPTION','PLUS',gen_random_uuid())`, [runId, ana.ownerRef]);
    const from = new Date(Date.now() - 600_000);
    const to = new Date(Date.now() + 600_000);
    const person = () => new PostgresModelSpendStore(runner).readOwnerSpentMicros(ana.ownerRef, from, to);
    const held = [await attempt(runId, "WEB:read-top:0:2", 7), await attempt(runId, "REPAIR:STRUCTURE:WEB:read-top:0:2", 1)];
    // This copy: the call made again, its repair, and another call's repair (the person's).
    await attempt(runId, "WEB:read-top:0:2", 5);
    await attempt(runId, "REPAIR:STRUCTURE:WEB:read-top:0:2", 2);
    await attempt(runId, "REPAIR:STRUCTURE:JUDGE:attack:root0:r1:p0", 3);
    expect(await person()).toBe(18);
    expect(await waiveCallsMadeAgain(runner, runId, "work-1", "WEB:read-top:0:2", held)).toBe(2);
    expect(await person()).toBe(11);
  });

  it("a call site's allowance for a call the site pays for leaves the earlier copy's tries out, and still counts this copy's", async () => {
    const runId = await run(await account());
    const site = "WEB:read-top:0:2";
    const earlier = [await attempt(runId, site, 7), await attempt(runId, site, 0), await attempt(runId, site, 0)];
    await attempt(runId, site, 5);
    const ledger = new LedgerRepository(runner);
    const asked = { runId, workItemId: "work-1", contractHash: "contract", callSiteKey: site };
    expect(await ledger.countModelAttempts(asked)).toBe(4);
    expect(await ledger.countModelAttempts({ ...asked, leaveOut: earlier })).toBe(1);
    expect(await ledger.countModelAttempts({ ...asked, actorRef: "provider:a", leaveOut: earlier })).toBe(1);
    expect(await ledger.countModelAttempts({ ...asked, leaveOut: [] })).toBe(4);
  });

  it("each of the run's ceilings reads the run's waived attempts once per read, however many rows the run has", async () => {
    const ana = await account();
    const runId = await run(ana);
    const earlier = await attempt(runId, "WEB:read1:0:0", 7);
    await attempt(runId, "WEB:read1:0:0", 5);
    expect(await waiveCallsMadeAgain(runner, runId, "work-1", "WEB:read1:0:0", [earlier])).toBe(1);
    const rows = 40;
    for (let at = 0; at < rows; at += 1) await attempt(runId, `JUDGE:attack:root0:r1:p${String(at)}`, 1);
    /**
     * How often `read` ran 0253's reader, on the runner's login, counted by PostgreSQL before and after it in one transaction (the
     * backend's count not yet flushed carries over from its earlier transactions, so only the difference is the read's).
     */
    const readerCalls = async (read: (pool: Pool) => Promise<unknown>): Promise<Readonly<{ calls: number; value: unknown }>> => {
      const client = await database.pool.connect();
      const counted = async (): Promise<number> => (await client.query<{ calls: number }>(`SELECT coalesce(sum(calls),0)::int AS calls
        FROM pg_stat_xact_user_functions WHERE schemaname='ledger' AND funcname='call_waived_attempts_of_run'`)).rows[0]!.calls;
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL track_functions = 'all'");
        const before = await counted();
        await client.query("SET LOCAL ROLE keep_runner");
        const value = await read(client as unknown as Pool);
        await client.query("RESET ROLE");
        return { calls: await counted() - before, value };
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    };
    // The way the count is taken sees a reader called row by row: the same filter without the subquery runs it for every row.
    const perRow = await readerCalls((pool) => pool.query(`SELECT count(*) FROM ledger.model_spend
      WHERE run_id = $1 AND (attempt_id IS NULL OR NOT (attempt_id = ANY (ledger.call_waived_attempts_of_run($1))))`, [runId]));
    expect(perRow.calls).toBeGreaterThan(rows);
    // The run's money and its attempts: one read each, with the waived charge and attempt left out.
    expect(await readerCalls((pool) => new PostgresModelSpendStore(pool).readRunSpentMicros(runId))).toEqual({ calls: 1, value: 7 + rows });
    expect(await readerCalls((pool) => new BudgetRepository(pool).countRunModelAttempts(runId))).toEqual({ calls: 1, value: 1 + rows });
  });
});

describe("0253's Continue through the runner's replay gateway: real waiver rows, a repeat that fails, then one that is answered", () => {
  it("the first charge stays the person's; every try made again (failed or answered) is the site's; each attempt is waived once", async () => {
    const ana = await account();
    const runId = await run(ana);
    await database.pool.query(`INSERT INTO billing.run_charge_scope (run_id,owner_ref,admitted_at,funding_kind,plan_id,entitlement_event_id)
      VALUES ($1,$2,now() - interval '1 minute','SUBSCRIPTION','PLUS',gen_random_uuid())`, [runId, ana.ownerRef]);
    const from = new Date(Date.now() - 600_000);
    const to = new Date(Date.now() + 600_000);
    const person = () => new PostgresModelSpendStore(runner).readOwnerSpentMicros(ana.ownerRef, from, to);
    const waivers = async () => (await database.pool.query<{ attempt_id: string }>("SELECT attempt_id::text FROM ledger.model_spend_call_waiver WHERE run_id=$1",
      [runId])).rows.map((row) => row.attempt_id).sort();
    const SITE = "WEB:read-top:0:2";
    /** One attempt the vendor billed, as the real gateway writes it: its ledger row and its charge. */
    const billed = async (outcome: "OK" | "FAILED", micros: number): Promise<string> => {
      const attemptId = randomUUID();
      await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
          input_hash, contract_hash, started_at, finished_at)
        VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'work-1','UNASSIGNED',$4,'provider:a','input','contract',clock_timestamp(),clock_timestamp())`,
        [runId, attemptId, SITE, outcome]],
        [`INSERT INTO ledger.model_spend (spend_id,spend_source,spend_phase,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id)
          VALUES (gen_random_uuid(),'RUN','BODY',$1,'provider:a',(clock_timestamp() AT TIME ZONE 'UTC')::date,$2,1,1,$3)`, [runId, micros, attemptId]]]);
      return attemptId;
    };
    // The first copy: the reader's answer, charged 7; then the sweep took its saved reply.
    const first = await billed("OK", 7);
    const wiped = (attemptId: string): RecordedAttempt => ({ callSiteKey: SITE, actorRef: "provider:a", outcome: "OK", ledgerEntryRef: attemptId,
      rawArtifactRef: randomUUID(), thinkingLevel: null, promptFingerprint: "fp", artifact: null, attemptId, charged: true, replyWiped: true });
    const copyOf = (record: readonly RecordedAttempt[], held: readonly string[], answers: readonly ("OK" | "FAILED")[]) => {
      const book = createReplayBook({ calls: recordedCalls(record), earlierNodes: [], credits: callCreditsOf(record), heldAttemptIds: held });
      const inner: ProviderGateway = { call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        expect(request.sitePaid).toBe(true);
        for (const outcome of answers) {
          const attemptId = await billed(outcome, outcome === "OK" ? 5 : 3);
          if (outcome === "OK") return { rawArtifactRef: attemptId, ledgerEntryRef: attemptId, content: "{}", provider: "openai-compatible-http",
            model: "vendor/model-1", maker: "vendor", modelVersion: "vendor/model-1" };
        }
        throw Object.assign(new Error("vendor out"), { code: "PROVIDER_CALL_FAILED" });
      } };
      return replayingGateway(book, inner, () => undefined, false, (run_, ids) => waiveRedoneCalls(runner, run_, ids).then(() => undefined),
        (run_, subject, site, heldIds) => waiveCallsMadeAgain(runner, run_, subject, site, heldIds).then(() => undefined));
    };
    const request = { runId, subjectItemId: "work-1", callSiteKey: SITE, role: "JUDGE", lane: "served", contractHash: "contract",
      providerRef: "provider:a", bound: { maxAttempts: 3, deadlineMs: 1000, tokenCeiling: 100 },
      packet: buildFramedPrompt({ contract: { contractId: "test.read-again.v1", instruction: "Read the pages.", answerForm: "Return only one JSON object." },
        material: [{ name: "question_line", content: "pages" }] }).packet } as unknown as ProviderCallRequest;
    expect(await person()).toBe(7);
    // Continue 1: the repeat fails twice (each try billed 3): both are the site's, the person still pays the first answer only.
    await expect(copyOf([wiped(first)], [first], ["FAILED", "FAILED"]).call(request)).rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect(await person()).toBe(7);
    expect(await waivers()).toHaveLength(2);
    const afterFirst = (await database.pool.query<{ attempt_id: string }>("SELECT attempt_id::text FROM ledger.ledger_entry WHERE run_id=$1", [runId])).rows.map((row) => row.attempt_id);
    // Continue 2: the repeat is answered (billed 5): the site's too; the earlier failed tries are not waived a second time.
    await copyOf([wiped(first)], afterFirst, ["OK"]).call(request);
    expect(await person()).toBe(7);
    expect(await waivers()).toHaveLength(3);
    expect(await waivers()).not.toContain(first);
  });
});

describe("0253: who may call it, and the step applied twice", () => {
  it("the sweep's list and deletion are the cross-account marker's alone; the 30 days and the rule are no login's", async () => {
    const runId = await run(await account());
    for (const sql of ["SELECT identity.read_debates_holding_passages_after_hold(1)", "SELECT * FROM identity.wipe_debate_passages_after_hold($1,'NOTHING_RUNS')"]) {
      await expect(bareRuntime.query(sql, sql.includes("$1") ? [runId] : [])).rejects.toMatchObject({ code: "42501" });
    }
    for (const sql of ["SELECT identity.failed_debate_passage_hold()", "SELECT identity.failed_debate_holds_passages($1)", "SELECT identity.debate_nothing_runs_after_hold($1)"]) {
      await expect(runner.query(sql, sql.includes("$1") ? [runId] : [])).rejects.toMatchObject({ code: "42501" });
    }
    expect((await database.pool.query<{ hold: string }>("SELECT identity.failed_debate_passage_hold()::text AS hold")).rows[0]!.hold).toBe("30 days");
    await expect(runner.query("SELECT * FROM identity.wipe_debate_passages_after_hold($1,'SOMETHING')", [runId])).rejects.toMatchObject({ code: "22023", message: "PASSAGE_WIPE_INVALID" });
    await expect(runner.query("SELECT identity.read_debates_holding_passages_after_hold(0)")).rejects.toMatchObject({ code: "22023", message: "PASSAGE_WIPE_INVALID" });
  });

  it("applies twice to the same functions and column: the step's SQL run again leaves them as they were", async () => {
    const measure = async () => (await database.pool.query<{ signature: string; owner: string; definition: string; acl: string | null }>(`
      SELECT signature,pg_get_userbyid(p.proowner) AS owner,pg_get_functiondef(p.oid) AS definition,p.proacl::text AS acl
      FROM unnest($1::text[]) AS signature JOIN pg_proc AS p ON p.oid=to_regprocedure(signature) ORDER BY signature`, [NEW_FUNCTIONS])).rows;
    const column = async () => (await database.pool.query("SELECT format_type(atttypid,atttypmod) AS type, attnotnull FROM pg_attribute WHERE attrelid='core.work_item'::regclass AND attname='failed_at'")).rows;
    const before = await measure();
    expect(before).toHaveLength(NEW_FUNCTIONS.length);
    // The hold's five share 0139's owner; the run's waived attempts, 0165's reader's owner.
    expect(new Set(before.filter((row) => row.signature.startsWith("identity.")).map((row) => row.owner)).size).toBe(1);
    const columnBefore = await column();
    expect(columnBefore).toEqual([{ type: "timestamp with time zone", attnotnull: false }]);
    await database.pool.query(await readFile(new URL("../../migrations/0253_failed_debate_keeps_its_texts.sql", import.meta.url), "utf8"));
    expect(await measure()).toEqual(before);
    expect(await column()).toEqual(columnBefore);
  });
});
