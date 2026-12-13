// tests/integration/setup-fault-mail-site-paid-0267.test.ts
// Migration 0267 on real PostgreSQL. (1) The support email for a debate whose set-up failed right after Start: the database's rule
// says what the API's stopToldToSupport says on every reason, 0257's rule (Continue's) is unchanged, a set-up fault of ours is emailed
// through the real drain and the mail program's composer without the Continue or Reopen lines, a stop that is no fault and one whose
// code cannot tell are not, a row written before this step stays as it is, and the team's list says why each one had no email. (2) The
// Owner's AI cost: what the site paid of a debate's total, read by the two new reads, is the total less what the two people's months
// count, on a seeded debate with a call bought again, an unanswered call, an ended dig and a dig set aside then continued. Who may call
// what, and the step applied twice. Data and amounts are made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresRunFailureMailRepository, configureContentEncryption, contentCipherFor, createPool, migrate, type Pool } from "@debateai/db";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS, WorkItemRepository } from "@debateai/battery";
import { OWNER_SPEND_SOURCES, PostgresModelSpendStore, buildAiCostDebate, buildAiCostPage, type AiCostDebateAnswer, type AiCostSpanAnswer } from "@debateai/budget";
import { recordSetupFailureRow } from "@debateai/api";
import { provisionRlsLogins, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { RUN_STOP_CODES_NOT_OURS, drainRunFailureMail, mailSkippedReasonShown, mailStateShown } from "../../apps/api/src/failed-tasks.js";
import { MemoryTemplatedMailSender } from "../../apps/api/src/mail-channel.js";
import { RUN_SETUP_CODES, RUN_SETUP_FAULTS, stopIsOurs, stopToldToSupport } from "../../apps/api/src/run-continue.js";
import { aiCostGateOf } from "../../apps/api/src/staff/ai-cost.js";

const FUNCTIONS: Readonly<Record<string, string | null>> = {
  "core.run_stop_told_to_support(text,text[],text[])": null,
  "core.claim_run_failure_mails_v2(integer,text[],text[])": "debateai_rls_all_accounts",
  "ledger.ai_cost_site_paid_runs(uuid[],date,date)": null,
  "ledger.read_ai_cost_span_v2(integer,integer)": null,
  "ledger.read_ai_cost_debate_v2(uuid)": null,
  "staff.read_ai_cost_v2(jsonb,text,integer,integer)": "debateai_billing_runtime",
  "staff.read_ai_cost_debate_v2(jsonb,text,uuid)": "debateai_billing_runtime",
  "core.setup_mail_held_internal()": null,
  "staff.read_setup_mail_held(jsonb,text,boolean)": "debateai_billing_runtime"
};
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
const WORKER = "runner:setup-fault-mail";

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let runner: Pool;
let api: Pool;
let system: Pool;

const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
/** Rows written with their triggers off, as their own definers would have written them. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Replay-safe: the step applied a second time changes nothing.
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
}, 600_000);
afterAll(async () => {
  for (const pool of [runner, api, system]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0267: who may call what", () => {
  it("the claim is the cross-account marker's alone, the doors the billing role's alone (the staff owner's), the rule and the reads nobody's", async () => {
    for (const [signature, granted] of Object.entries(FUNCTIONS)) {
      for (const role of ROLES) {
        expect((await query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok, `${role} ${signature}`)
          .toBe(granted === role);
      }
      expect((await query("SELECT has_function_privilege('public',$1,'EXECUTE') AS ok", [signature])).rows[0]!.ok, signature).toBe(false);
    }
    expect((await query(`SELECT DISTINCT pg_get_userbyid(proowner) AS owner FROM pg_proc
      WHERE oid = ANY (ARRAY['staff.read_ai_cost_v2(jsonb,text,integer,integer)','staff.read_ai_cost_debate_v2(jsonb,text,uuid)']::regprocedure[])`)).rows)
      .toEqual([{ owner: "debateai_staff_security_owner" }]);
    // 0257's claim and 0207's doors are still there, for the release before.
    for (const signature of ["core.claim_run_failure_mails(integer,text[])", "staff.read_ai_cost(jsonb,text,integer,integer)"]) {
      expect((await query("SELECT to_regprocedure($1) IS NOT NULL AS ok", [signature])).rows[0]!.ok, signature).toBe(true);
    }
    // A caller with no staff authority is refused by the Owner's doors before anything is read.
    const nobody = [{ userId: randomUUID(), sessionId: randomUUID() }, `sha256:${"0".repeat(64)}`];
    await expect(api.query("SELECT staff.read_ai_cost_v2($1::jsonb,$2,7,50)", nobody)).rejects.toThrow();
    await expect(api.query("SELECT staff.read_ai_cost_debate_v2($1::jsonb,$2,$3::uuid)", [...nobody, randomUUID()])).rejects.toThrow();
  });
});

describe("0267: whether the support mailbox is told of a stop", () => {
  it("the database's rule agrees with the API's stopToldToSupport on every reason; 0257's rule, Continue's, still says no set-up failure is ours", async () => {
    const setup = Object.keys(RUN_SETUP_CODES).map((code) => `RUN_SETUP_FAILED:${code}`);
    const reasons: (string | null)[] = [null, "", " ", "PROVIDER_PAGE_TEXT_UNPLACED", "RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR",
      "RUN_SET_ASIDE:BACKSTOP", "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:BACKSTOP", ...setup, "RUN_SETUP_FAILED:A_STEP_NOBODY_LISTED", "RUN_SETUP_FAILED:",
      "RUN_SETUP_FAILED:WORK_QUEUE:EXTRA", "RUNNER_EXECUTION_FAILED:RUN_SETUP_FAILED:PLAN_CHANGED",
      ...[...RUN_STOPS_NOT_OURS, ...RUN_PATH_SET_REFUSALS].flatMap((code) => [code, `RUNNER_EXECUTION_FAILED:${code}`])];
    const rows = (await query(`SELECT core.run_stop_told_to_support(reason, $2::text[], $3::text[]) AS told, core.run_stop_is_ours(reason, $2::text[]) AS ours
      FROM unnest($1::text[]) WITH ORDINALITY AS listed(reason, at) ORDER BY at`, [reasons, [...RUN_STOP_CODES_NOT_OURS], [...RUN_SETUP_FAULTS]])).rows;
    expect(rows.map((row) => row.told)).toEqual(reasons.map((reason) => stopToldToSupport(reason)));
    expect(rows.map((row) => row.ours)).toEqual(reasons.map((reason) => stopIsOurs(reason)));
    // Told exactly for the set-up codes that are faults; Continue's rule unchanged for every set-up code.
    for (const [code, kind] of Object.entries(RUN_SETUP_CODES)) {
      expect(stopToldToSupport(`RUN_SETUP_FAILED:${code}`), code).toBe(kind === "FAULT");
      expect(stopIsOurs(`RUN_SETUP_FAILED:${code}`), code).toBe(false);
    }
  });
});

describe("0267: the support email for a set-up failure", () => {
  it("a fault of ours is emailed without Continue or Reopen; no fault, an unclear code and a row written before the step send none, and the list says why", async () => {
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
    const mail = new PostgresRunFailureMailRepository(system);
    const setupFailure = async (code: string) => {
      const runId = await createEncryptedStoryRun(database.pool, owner, `setup ${code} ${randomUUID()}`);
      const reason = `RUN_SETUP_FAILED:${code}`;
      const workItemId = await work.recordSetupFailure({ runId, batteryRowId: "Q1", commandKey: `setup-fault-mail:${randomUUID()}`, reason });
      expect(workItemId).toMatch(/^[0-9a-f-]{36}$/u);
      await recordSetupFailureRow(runner, { runId, workItemId: workItemId!, reason });
      return runId;
    };
    const mailRows = async (runId: string) => (await query("SELECT state, skipped_reason FROM core.run_failure_mail WHERE run_id=$1", [runId])).rows;
    const resetDay = () => query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");

    // The release before's sweep (0257's two-argument claim) writes its row first: SKIPPED, as before this step.
    const before = await setupFailure("WORK_QUEUE");
    await resetDay();
    for (const claim of await mail.claim(50, RUN_STOP_CODES_NOT_OURS)) await mail.complete(claim, "SENT");
    expect(await mailRows(before)).toEqual([{ state: "SKIPPED", skipped_reason: "NOT_OURS" }]);

    const fault = await setupFailure("WORK_QUEUE");
    const dispatch = await setupFailure("DISPATCH");
    const noFault = await setupFailure("PLAN_CHANGED");
    const unclear = await setupFailure("MEMORY_QUESTION");
    const support = new MemoryTemplatedMailSender();
    await resetDay();
    await drainRunFailureMail({ repository: mail, mail: support, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" });

    const sentTo = (runId: string) => support.messages.filter((message) => message.mail.params.runId === runId);
    for (const runId of [fault, dispatch]) {
      const sent = sentTo(runId);
      expect(sent, runId).toHaveLength(1);
      expect(sent[0]!.mail).toMatchObject({ to: "support@dezbatere.ro", templateId: "RUN_FAILURE_NOTICE", locale: "en" });
      const text = mailText(sent[0]!.raw);
      expect(text).toContain("stopped on our side and is marked failed.");
      expect(text).toContain("It failed before any AI was asked, so it can be neither continued nor reopened.");
      expect(text).not.toMatch(/press Continue|press Reopen|Continue \(/u);
      expect(await mailRows(runId)).toEqual([{ state: "SENT", skipped_reason: null }]);
    }
    for (const runId of [before, noFault, unclear]) expect(sentTo(runId), runId).toEqual([]);
    expect(await mailRows(before)).toEqual([{ state: "SKIPPED", skipped_reason: "NOT_OURS" }]);
    expect(await mailRows(noFault)).toEqual([{ state: "SKIPPED", skipped_reason: "NOT_OURS" }]);
    expect(await mailRows(unclear)).toEqual([{ state: "SKIPPED", skipped_reason: "NOT_OURS" }]);
    // The team's list reads each one's reason by its code.
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:WORK_QUEUE", "NOT_OURS")).toBe("SETUP_OLDER_RULE");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:PLAN_CHANGED", "NOT_OURS")).toBe("SETUP_NOT_A_FAULT");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:MEMORY_QUESTION", "NOT_OURS")).toBe("SETUP_UNCLEAR");
    expect(mailSkippedReasonShown("PERSON_ALLOWANCE_REACHED", "NOT_OURS")).toBe("NOT_OURS");

    // Continue does not change: a set-up failure, emailed or not, is still not continuable.
    for (const runId of [fault, noFault]) {
      expect((await query("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, runId])).rows[0]!.outcome, runId)
        .toBe("NOT_CONTINUABLE");
    }
    // Claimed once: a second pass sends nothing more.
    const again = new MemoryTemplatedMailSender();
    await resetDay();
    await drainRunFailureMail({ repository: mail, mail: again, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" });
    expect(again.messages.filter((message) => [fault, dispatch].includes(message.mail.params.runId!))).toEqual([]);
  }, 180_000);

  it("set-up faults have at most 5 of the day's 20 emails, so a burst never holds back another failure's; the rest wait, and the list says so", async () => {
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
    const mail = new PostgresRunFailureMailRepository(system);
    const failed = async (reason: string) => {
      const runId = await createEncryptedStoryRun(database.pool, owner, `share ${reason} ${randomUUID()}`);
      const workItemId = await work.recordSetupFailure({ runId, batteryRowId: "Q1", commandKey: `setup-fault-share:${randomUUID()}`, reason });
      await recordSetupFailureRow(runner, { runId, workItemId: workItemId!, reason });
      return runId;
    };
    const ordinary = await failed("PROVIDER_PAGE_TEXT_UNPLACED");
    const burst: string[] = [];
    for (let at = 0; at < 7; at += 1) burst.push(await failed("RUN_SETUP_FAILED:WORK_QUEUE"));
    await query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    const support = new MemoryTemplatedMailSender();
    await drainRunFailureMail({ repository: mail, mail: support, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" });
    const sentRuns = new Set(support.messages.map((message) => message.mail.params.runId));
    // The burst is newer, so it comes first, but only five of it go; the older ordinary failure still gets its email the same day.
    expect(sentRuns.has(ordinary)).toBe(true);
    expect(burst.filter((runId) => sentRuns.has(runId))).toEqual(burst.slice(2));
    const waiting = burst.slice(0, 2);
    expect(waiting.some((runId) => sentRuns.has(runId))).toBe(false);
    for (const runId of waiting) {
      expect((await query("SELECT state FROM core.run_failure_mail WHERE run_id=$1", [runId])).rows).toEqual([{ state: "QUEUED" }]);
    }
    // Another pass the same day sends none of them: the share is used.
    const later = new MemoryTemplatedMailSender();
    await query("UPDATE core.run_failure_mail SET next_try_at = clock_timestamp() WHERE state = 'QUEUED'");
    await drainRunFailureMail({ repository: mail, mail: later, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" });
    expect(later.messages.filter((message) => waiting.includes(message.mail.params.runId!))).toEqual([]);
    // The team's list: exactly the two held back are said to wait for the day's share; any other queued email reads as waiting.
    const held = (await query("SELECT core.setup_mail_held_internal() AS held")).rows[0]!.held as { run_id: string; failure_no: number }[];
    expect(held.map((row) => row.run_id).sort()).toEqual([...waiting].sort());
    expect(mailStateShown("RUN_SETUP_FAILED:WORK_QUEUE", "QUEUED", true)).toBe("SETUP_WAITING");
    expect(mailStateShown("RUN_SETUP_FAILED:WORK_QUEUE", "QUEUED", false)).toBe("QUEUED");
    expect(mailStateShown("PROVIDER_PAGE_TEXT_UNPLACED", "QUEUED", true)).toBe("QUEUED");
    // The next UTC day they go.
    await query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    expect((await query("SELECT core.setup_mail_held_internal() AS held")).rows[0]!.held).toEqual([]);
    const next = new MemoryTemplatedMailSender();
    await drainRunFailureMail({ repository: mail, mail: next, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" });
    expect(next.messages.filter((message) => waiting.includes(message.mail.params.runId!)).map((message) => message.mail.params.runId).sort())
      .toEqual([...waiting].sort());
  }, 180_000);

  it("a sweep looks at the 200 newest due emails at most, and an older failure behind more than 200 waiting set-up faults is mailed by the next sweep", async () => {
    const work = new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
    const mail = new PostgresRunFailureMailRepository(system);
    const failed = async (reason: string) => {
      const runId = await createEncryptedStoryRun(database.pool, owner, `bound ${reason} ${randomUUID()}`);
      const workItemId = await work.recordSetupFailure({ runId, batteryRowId: "Q1", commandKey: `setup-fault-bound:${randomUUID()}`, reason });
      await recordSetupFailureRow(runner, { runId, workItemId: workItemId!, reason });
      return runId;
    };
    const ordinary = await failed("PROVIDER_PAGE_TEXT_UNPLACED");
    for (let at = 0; at < 205; at += 1) await failed("RUN_SETUP_FAILED:WORK_QUEUE");
    await query("UPDATE core.run_failure_mail SET claim_day = NULL, claims_that_day = 0");
    const sent: string[] = [];
    for (let sweep = 0; sweep < 3 && !sent.includes(ordinary); sweep += 1) {
      const support = new MemoryTemplatedMailSender();
      await drainRunFailureMail({ repository: mail, mail: support, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" });
      sent.push(...support.messages.map((message) => message.mail.params.runId!));
    }
    // The first sweep takes the day's five set-up faults from the newest 200; the next one no longer looks at set-up faults and reaches it.
    expect(sent).toContain(ordinary);
    expect(sent.filter((runId) => runId !== ordinary)).toHaveLength(5);
  }, 300_000);
});

/** The plain-text part of a message exactly as the mail program would receive it. */
function mailText(raw: string): string {
  const part = /Content-Type: text\/plain; charset=UTF-8\r?\nContent-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+/=\r\n]+?)\r?\n--alt-/u.exec(raw);
  expect(part).not.toBeNull();
  return Buffer.from(part![1]!.replace(/\r?\n/gu, ""), "base64").toString("utf8");
}

describe("0267: what the site paid, on the Owner's AI cost", () => {
  /** The run's charge scope as admission writes it: a subscription, the team's funding (a grant and its event), or none. */
  function scopeOf(runId: string, account: RlsTestAccount, plan: "PLUS" | "FREE" | Readonly<{ grantId: string; eventId: string }> | null):
    (readonly [string, readonly unknown[]])[] {
    if (plan === null) return [];
    if (typeof plan === "string") {
      return [[`INSERT INTO billing.run_charge_scope (run_id, owner_ref, plan_id, entitlement_event_id, admitted_at, funding_kind)
        VALUES ($1,$2,$3,$4,clock_timestamp() - interval '2 hours','SUBSCRIPTION')`, [runId, account.ownerRef, plan, randomUUID()]]];
    }
    return [[`INSERT INTO billing.run_charge_scope (run_id, owner_ref, admitted_at, funding_kind, internal_grant_id, internal_grant_event_id)
      VALUES ($1,$2,clock_timestamp() - interval '2 hours','INTERNAL',$3,$4)`, [runId, account.ownerRef, plan.grantId, plan.eventId]]];
  }
  /** A run of the account's, on a subscription (or on the team's funding, a grant and its event), admitted two hours ago; its id. */
  async function ownRun(account: RlsTestAccount, plan: "PLUS" | "FREE" | Readonly<{ grantId: string; eventId: string }> | null,
    tier: "premium" | null = null): Promise<string> {
    const runId = randomUUID();
    const seq = (await query("SELECT ledger.allocate_sequence() AS seq")).rows[0]!.seq as string;
    await seeded([[`INSERT INTO core.run
        (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,
         tier_source,tier_provenance_ref,composition_budget_tier,depth_params,agent_count,discovered_panel,
         stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
         question_blind_index_version,content_encryption_version,plan_tier)
        VALUES ($1,'A question only a person wrote',$2,$3,'ASKER',clock_timestamp() - interval '2 hours','standard','standard','ASKER','fixture','low',
         '{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,'fixture','{}'::jsonb,$4,1,1,$5)`,
        [runId, `owner:${account.ownerRef}`, randomUUID(), seq, tier]],
      ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, account.ownerRef, seq]],
      ...scopeOf(runId, account, plan)]);
    return runId;
  }
  /** One charge, recorded `minutesAgo` minutes ago (charged today); its attempt id. */
  async function charge(runId: string, source: string, micros: number, minutesAgo = 0, spendId: string = randomUUID()): Promise<string> {
    const attemptId = randomUUID();
    await seeded([[`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,attempt_id,recorded_at)
      VALUES ($1,$2,$3,'provider:alpha',(clock_timestamp() AT TIME ZONE 'UTC')::date,$4,10,5,$5,clock_timestamp() - make_interval(mins => $6))`,
    [spendId, source, runId, micros, source === "SYNTHESIS_CHECK" ? null : attemptId, minutesAgo]]]);
    return attemptId;
  }
  const window = () => [new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000)] as const;
  const months = () => new PostgresModelSpendStore(database.pool);
  const sitePaidOf = async (runId: string) =>
    buildAiCostDebate((await query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [runId])).rows[0]!.cost as AiCostDebateAnswer);

  it("is what a person's quota would have counted and the site gave back: a call bought again, an ended dig, a set-aside's charges before its Continue; never an unanswered call nor a run with no charge scope", async () => {
    const ana = await seedSessionAccount(database.pool, "site-paid-ana");
    const ben = await seedSessionAccount(database.pool, "site-paid-ben");
    const root = await ownRun(ana, "PLUS");
    const ended = await ownRun(ana, "PLUS");
    const aside = await ownRun(ben, "FREE");
    const unscoped = await ownRun(ana, null);
    const investigationId = randomUUID();
    await seeded([
      ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, ana.ownerRef, root]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [root, investigationId, ana.ownerRef]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
        [ended, investigationId, ana.ownerRef, root]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b2}','quick')",
        [aside, investigationId, ben.ownerRef, root]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b3}','quick')",
        [unscoped, investigationId, ana.ownerRef, root]]]);
    // The debate: a call the person pays, a call an earlier copy was charged for and a Continue bought again (the site's), a call sent
    // and never answered (nobody's), its story.
    await charge(root, "RUN", 100);
    const boughtAgain = await charge(root, "RUN", 40);
    await charge(root, "RUN_UNANSWERED", 9);
    await charge(root, "STORY", 70);
    // A dig the team ended: everything it spent is the site's.
    await charge(ended, "RUN", 25);
    await charge(ended, "RUN", 5);
    // A dig an upload set aside and its person continued half an hour ago: before the Continue the site's, after it the person's.
    await charge(aside, "PATH_CLIMB", 15, 60);
    await charge(aside, "PATH_CLIMB", 12, 0);
    // A dig with no charge scope whose call was bought again: no quota counted it, so nothing was given back.
    const unscopedAgain = await charge(unscoped, "RUN", 6);
    await seeded([
      ["INSERT INTO ledger.model_spend_call_waiver (attempt_id, run_id) VALUES ($1,$2)", [unscopedAgain, unscoped]],
      ["INSERT INTO ledger.model_spend_call_waiver (attempt_id, run_id) VALUES ($1,$2)", [boughtAgain, root]],
      ["INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES ($1,'RUN_ENDED')", [ended]],
      ["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [ended]],
      ["INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES ($1,'BACKSTOP')", [aside]],
      ["INSERT INTO ledger.set_aside_continue (work_item_id, reopen_no, run_id, continued_at) VALUES ($1,1,$2,clock_timestamp() - interval '30 minutes')",
        [randomUUID(), aside]]]);

    const months = new PostgresModelSpendStore(database.pool);
    const window = [new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000)] as const;
    const counted = await months.readOwnerSpentMicros(ana.ownerRef, ...window) + await months.readOwnerSpentMicros(ben.ownerRef, ...window);
    expect(counted).toBe(100 + 70 + 12);

    const debate = buildAiCostDebate((await query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [ended])).rows[0]!.cost as AiCostDebateAnswer);
    expect(debate.root_run_id).toBe(root);
    expect(debate.total).toMatchObject({ charge_micros: 282, charges: 9 });
    // The call bought again, the ended dig's two calls and the set-aside's call before its Continue: each charge once.
    expect(debate.site_paid).toEqual({ charge_micros: 40 + 25 + 5 + 15, charges: 4 });
    // 0207's read is as it was: no site_paid there.
    expect((await query("SELECT ledger.read_ai_cost_debate($1) ? 'site_paid' AS has", [root])).rows[0]!.has).toBe(false);

    const page = buildAiCostPage((await query("SELECT ledger.read_ai_cost_span_v2(1, 50) AS cost")).rows[0]!.cost as AiCostSpanAnswer, 1, aiCostGateOf);
    const line = page.debates.dearest.find((entry) => entry.root_run_id === root)!;
    expect(line).toMatchObject({ charge_micros: 282, charges: 9, site_paid_micros: 85, site_paid_charges: 4 });
    // The span's total line, by the same rule (this file's only charges so far).
    expect(page.total).toEqual({ charge_micros: 282, charges: 9, site_paid_micros: 85, site_paid_charges: 4 });
    // A debate nothing was waived on shows zero, never null; a name that is nobody's debate is SQL NULL, as 0207's.
    const plain = await ownRun(ana, "PLUS");
    await charge(plain, "RUN", 3);
    expect(buildAiCostDebate((await query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [plain])).rows[0]!.cost as AiCostDebateAnswer).site_paid)
      .toEqual({ charge_micros: 0, charges: 0 });
    expect((await query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [randomUUID()])).rows[0]!.cost).toBeNull();
    await expect(query("SELECT ledger.read_ai_cost_span_v2(0, 50)")).rejects.toMatchObject({ code: "22023" });
  }, 120_000);
  it("on team funding the same bound holds: a set-aside's charges before its Continue are given back, what the Continue bought counts in the allowance and is not in", async () => {
    const cy = await seedSessionAccount(database.pool, "site-paid-team");
    const grant = { grantId: randomUUID(), eventId: randomUUID() };
    const aside = await ownRun(cy, grant);
    await charge(aside, "RUN", 15, 60);
    await charge(aside, "RUN", 12, 0);
    await seeded([["INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES ($1,'BACKSTOP')", [aside]],
      ["INSERT INTO ledger.set_aside_continue (work_item_id, reopen_no, run_id, continued_at) VALUES ($1,1,$2,clock_timestamp() - interval '30 minutes')",
        [randomUUID(), aside]]]);
    const [from, to] = window();
    const allowance = Number((await query("SELECT billing.read_internal_grant_spent($1,$2,$3,$4,$5,false) AS spent",
      [cy.ownerRef, grant.grantId, grant.eventId, from, to])).rows[0]!.spent);
    expect(allowance).toBe(12);
    const debate = await sitePaidOf(aside);
    expect(debate.total.charge_micros).toBe(27);
    expect(debate.site_paid).toEqual({ charge_micros: 15, charges: 1 });
  }, 120_000);

  it("a report someone else asked on a public debate is its writer's: their month counts it and it is never in what the site paid", async () => {
    const dana = await seedSessionAccount(database.pool, "site-paid-author");
    const eli = await seedSessionAccount(database.pool, "site-paid-writer");
    const root = await ownRun(dana, "PLUS");
    await charge(root, "RUN", 100);
    const spendId = randomUUID();
    await charge(root, "PUBLIC_REPORT", 30, 0, spendId);
    await seeded([[`INSERT INTO identity.public_report_charge (spend_id, owner_ref, investigation_id, report_version, charge_micros)
      VALUES ($1,$2,$3,1,30)`, [spendId, eli.ownerRef, randomUUID()]]]);
    expect(await months().readOwnerSpentMicros(eli.ownerRef, ...window())).toBe(30);
    // Even when the debate itself is ended, the report stays its writer's: only Dana's call is given back.
    await seeded([["INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES ($1,'RUN_ENDED')", [root]],
      ["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [root]]]);
    const debate = await sitePaidOf(root);
    expect(debate.total.charge_micros).toBe(130);
    expect(debate.site_paid).toEqual({ charge_micros: 100, charges: 1 });
  }, 120_000);

  it("a premium answer removed after its safety check is given back on a subscription (in), and on team funding it still counts (out)", async () => {
    const gil = await seedSessionAccount(database.pool, "site-paid-premium");
    const grant = { grantId: randomUUID(), eventId: randomUUID() };
    const removed = async (plan: "PLUS" | Readonly<{ grantId: string; eventId: string }>) => {
      const run = await ownRun(gil, plan, "premium");
      await charge(run, "RUN", 9);
      // The check's result and the removal it asked for, as 0126's own writers leave them (serve.run_removed_by_synthesis_check reads these).
      const resultId = randomUUID();
      await seeded([
        [`INSERT INTO serve.synthesis_check_result (result_id, attempt_id, run_id, answer_id, answer_version, synthesis_origin_version, final,
            failure_code, policy_version, content) VALUES ($1,$2,$3,$4,1,1,true,NULL,'synthesis.content-check.v1@0123456789abcdef','{}'::jsonb)`,
          [resultId, randomUUID(), run, randomUUID()]],
        ["INSERT INTO serve.synthesis_check_removal_request (request_id, result_id, run_id) VALUES ($1,$2,$3)", [randomUUID(), resultId, run]]]);
      expect((await query("SELECT serve.run_removed_by_synthesis_check($1) AS removed", [run])).rows[0]!.removed).toBe(true);
      return run;
    };
    const before = await months().readOwnerSpentMicros(gil.ownerRef, ...window());
    const subscribed = await removed("PLUS");
    // The subscription reader leaves the removed run out of the person's quota: a give-back, so it is in.
    expect(await months().readOwnerSpentMicros(gil.ownerRef, ...window())).toBe(before);
    expect((await sitePaidOf(subscribed)).site_paid).toEqual({ charge_micros: 9, charges: 1 });
    // The team's reader has no such rule: the allowance still counts it, so it is out.
    const funded = await removed(grant);
    const [from, to] = window();
    expect(Number((await query("SELECT billing.read_internal_grant_spent($1,$2,$3,$4,$5,false) AS spent",
      [gil.ownerRef, grant.grantId, grant.eventId, from, to])).rows[0]!.spent)).toBe(9);
    expect((await sitePaidOf(funded)).site_paid).toEqual({ charge_micros: 0, charges: 0 });
  }, 120_000);

  it("every spend source the ledger knows is placed: in when a person's quota could have counted it and a give-back took it out, never otherwise", async () => {
    // Whether a person's quota counts each source of 0178's closed list (packages/budget OWNER_SPEND_SOURCES; a public report counts in its
    // writer's quota but no give-back takes it; the language and question checks, 0144's and 0158's charges carry no run by their own CHECKs,
    // so they are never in a debate's tree). A new source fails here until it is placed, here and in ledger.ai_cost_site_paid_runs.
    const PLACED: Readonly<Record<string, "QUOTA" | "NEVER" | "NO_RUN">> = {
      RUN: "QUOTA", STORY: "QUOTA", PATH_REWRITE: "QUOTA", INVESTIGATION_REPORT: "QUOTA", PATH_CLIMB: "QUOTA", ANSWER_UPDATE: "QUOTA",
      CONTRIBUTION_CHECK: "QUOTA", PUBLIC_REPORT: "NEVER", RUN_UNANSWERED: "NEVER", STORY_UNANSWERED: "NEVER", SUPPORT: "NEVER",
      SYNTHESIS_CHECK: "NEVER", LANGUAGE_CHECK: "NO_RUN", QUESTION_CHECK: "NO_RUN", ASK_CLARIFY: "NO_RUN", PRE_START: "NO_RUN"
    };
    const definition = (await query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'ledger.model_spend'::regclass AND conname = 'model_spend_spend_source_check'`)).rows[0]!.def as string;
    const sources = [...definition.matchAll(/'([A-Z_]+)'::text/gu)].map((match) => match[1]!).sort();
    expect(sources).toEqual(Object.keys(PLACED).sort());
    for (const source of OWNER_SPEND_SOURCES) expect(PLACED[source], source).toBe("QUOTA");
    const fay = await seedSessionAccount(database.pool, "site-paid-sources");
    for (const source of sources) {
      const kept = await ownRun(fay, "PLUS");
      const ended = await ownRun(fay, "PLUS");
      await seeded([["INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES ($1,'RUN_ENDED')", [ended]],
        ["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [ended]]]);
      if (PLACED[source] === "NO_RUN") {
        await expect(charge(kept, source, 7), source).rejects.toMatchObject({ code: "23514" });
        continue;
      }
      await charge(kept, source, 7);
      await charge(ended, source, 7);
      expect((await sitePaidOf(kept)).site_paid!.charge_micros, `${source} with nothing given back`).toBe(0);
      expect((await sitePaidOf(ended)).site_paid!.charge_micros, `${source} on an ended debate`).toBe(PLACED[source] === "QUOTA" ? 7 : 0);
    }
  }, 300_000);
});
