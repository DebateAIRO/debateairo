// tests/integration/set-aside-finish-0292.test.ts
// Migration 0292 on real PostgreSQL: what a set-aside gave back counts again when the debate finishes. Who may call each function and read each
// table; the moment the finish is recorded, by the runner's own end of a debate, and every other moment, when it is not; what each reader then
// counts and in which window, for a subscriber and for a team member; the two closings of a waiting debate that keep its calls counted; and the
// list of calls whose ended months the step leaves as they were, taken once. Failures and finishes are the product's own (packages/battery);
// a set-aside, its Continue and an old date are rows written with the checks set aside. Data is made up.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WorkItemRepository } from "@debateai/battery";
import {
  PostgresModelSpendStore, linkBeforeStartCalls, preStartSpendRef, readRunQuotaUsed, recordAskClarifyCharge, recordPreStartCharge
} from "@debateai/budget";
import { createPool, migrate, recordSpendWaiver, type Pool } from "@debateai/db";
import { ASK_CLARIFY_SPEND_REF } from "../../apps/api/src/ask-clarify.js";
import { AS_THE_RELEASE_BEFORE } from "../support/release-before-link.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const TABLES = ["ledger.set_aside_finish", "identity.before_start_frozen"] as const;
/** Every function of the step, with the one role beside its owner that may call it (none: null). */
const CALLERS: Readonly<Record<string, string | null>> = {
  "ledger.record_set_aside_finish(uuid)": "debateai_rls_all_accounts",
  "ledger.counted_again_at(uuid)": "debateai_staff_security_owner",
  "ledger.set_aside_finishes(uuid,timestamptz,timestamptz)": null,
  "ledger.read_set_aside_finishes(uuid,timestamptz,timestamptz)": "debateai_runtime",
  "core.before_start_given_back_until_v2(uuid)": "debateai_staff_security_owner",
  "core.run_question_is_open_again(uuid)": "debateai_staff_security_owner",
  "identity.link_before_start_calls_v2(uuid,text,uuid)": "debateai_runtime",
  "identity.before_start_calls_v2(uuid,timestamptz,timestamptz)": null,
  "identity.read_before_start_spent_v2(uuid,timestamptz,timestamptz)": "debateai_runtime",
  "identity.read_before_start_given_back_v2(uuid,uuid,uuid,timestamptz,timestamptz,boolean)": "debateai_runtime",
  "identity.read_run_quota_used_v3(uuid,uuid)": "debateai_runtime"
};
const WORKER = "runner:set-aside-finish";
const OURS = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";
const DAY = 86_400_000;
const MISMATCH = { code: "42501", message: "REQUEST_OWNER_MISMATCH" };
type Grant = Readonly<{ kind: "INTERNAL"; grantId: string; grantEventId: string }>;
type Person = Readonly<{ userId: string; ownerRef: string; planEvent: string; grant: Grant }>;

let database: TestDatabase;
let logins: RlsLogins;
let api: Pool;
let system: Pool;
let runner: Pool;

/** Rows the product writes elsewhere, written with their checks set aside for them alone. */
async function seeded(...statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
async function person(): Promise<Person> {
  const [userId, ownerRef, planEvent] = [randomUUID(), randomUUID(), randomUUID()];
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,owner_ref,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,$4,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `finish-${userId}`, ownerRef]);
  const grant: Grant = Object.freeze({ kind: "INTERNAL", grantId: randomUUID(), grantEventId: randomUUID() });
  await seeded([`INSERT INTO billing.internal_grant (grant_id,owner_ref,configured_event_id,revision,amount_micros,day_micros,week_micros,starts_at,expires_at,
      funding_approval_ref,policy_register_version)
    VALUES ($1,$2,$3,1,1100000,1100000,1100000,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day','fixture',1)`, [grant.grantId, ownerRef, grant.grantEventId]],
  ["INSERT INTO billing.internal_grant_event (event_id,grant_id,event_type,operation_id,revision) VALUES ($1,$2,'CONFIGURED',$3,1)", [grant.grantEventId, grant.grantId, randomUUID()]],
  // A request reads what a debate took only beside the plan it was pinned to.
  [`INSERT INTO billing.entitlement_event (event_id,owner_ref,plan_id,effective_at,period_anchor_at,cause,paid_through)
    VALUES ($1,$2,'PLUS',now()-interval '1 day',now()-interval '1 day','SUBSCRIBED',now()+interval '30 days')`, [planEvent, ownerRef]]);
  return { userId, ownerRef, planEvent, grant };
}
const refused = async (work: () => Promise<unknown>) => {
  try { await work(); return null; } catch (error) { const { code, message } = error as { code?: string; message?: string }; return { code, message }; }
};

// ---- A question, its debate, and what becomes of it ------------------------------------------------------------------------------------------
const SMALL = 22, LISTS = 33;
const today = (): string => new Date().toISOString().slice(0, 10);
/** One question as the page asks it, for a plan or for the team: a clarifying call and a path list. */
async function question(who: Person, team = false): Promise<string> {
  const tryRef = createHash("sha256").update(`try:${randomUUID()}`).digest("hex");
  const entry = { ownerRef: who.ownerRef, grant: team ? who.grant : null, chargedOn: today(), inputTokens: 700, outputTokens: 90, tryRef };
  await recordAskClarifyCharge(system, { ...entry, spendId: randomUUID(), providerRef: ASK_CLARIFY_SPEND_REF, chargeMicros: SMALL });
  await recordPreStartCharge(system, { ...entry, spendId: randomUUID(), kind: "LIST", providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargeMicros: LISTS });
  return tryRef;
}
/** A debate of this person's, its use pinned to their plan or to the team; the question's calls are given to it. */
async function debate(who: Person, team = false, tryRef: string | null = null): Promise<string> {
  const run = randomUUID();
  await seeded([`INSERT INTO core.run (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,tier_source,tier_provenance_ref,composition_budget_tier,
      depth_params,agent_count,discovered_panel,stranger_sample_rate,envelope_basis,register_version,battery_version,created_at_seq)
    VALUES ($1::uuid,'finish','asker:finish-'||$1::uuid::text,'session:finish','ASKER',now(),'casual','casual','ASKER','asker-declaration:finish','low','{}',1,
      '[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',
      1,'{}',1,'s00',ledger.allocate_sequence())`, [run]],
  ["INSERT INTO core.run_ownership_event (run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [run, who.ownerRef]],
    [`INSERT INTO billing.run_charge_scope (run_id,owner_ref,plan_id,entitlement_event_id,admitted_at,funding_kind,internal_grant_id,internal_grant_event_id)
      VALUES ($1,$2,CASE WHEN $3::uuid IS NULL THEN 'PLUS' END,CASE WHEN $3::uuid IS NULL THEN $5::uuid END,clock_timestamp(),
        CASE WHEN $3::uuid IS NULL THEN 'SUBSCRIPTION' ELSE 'INTERNAL' END,$3,$4)`, [run, who.ownerRef, team ? who.grant.grantId : null, team ? who.grant.grantEventId : null, who.planEvent]]);
  if (tryRef !== null) expect(await linkBeforeStartCalls(runner, { ownerRef: who.ownerRef, tryRef, runId: run })).toBeGreaterThan(0);
  return run;
}
async function claimed(run: string): Promise<string> {
  const id = randomUUID();
  await seeded([`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,claimed_by,claim_deadline,created_at_seq)
    VALUES ($1,$2,'Q1','[]'::jsonb,$3,'CLAIMED',$4,clock_timestamp()+interval '5 minutes',ledger.allocate_sequence())`, [id, run, `finish:${randomUUID()}`, WORKER]]);
  return id;
}
async function spends(run: string, micros: number): Promise<string> {
  const attempt = randomUUID();
  await seeded([`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,attempt_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens)
    VALUES (gen_random_uuid(),'RUN',$1,$2,'fake-provider',(clock_timestamp() AT TIME ZONE 'UTC')::date,$3,1,1)`, [run, attempt, micros]]);
  return attempt;
}
const reads = (item: string, state: string, reason: string | null) => seeded([`UPDATE core.work_item SET state=$2, terminal_reason=$3, claimed_by=CASE WHEN $2='CLAIMED' THEN $4 END,
  claim_deadline=CASE WHEN $2='CLAIMED' THEN clock_timestamp()+interval '5 minutes' END, failed_at=CASE WHEN $2='FAILED' THEN clock_timestamp() ELSE failed_at END WHERE work_item_id=$1`, [item, state, reason, WORKER]]);
async function setAside(run: string, item: string): Promise<void> {
  await recordSpendWaiver(database.pool, run, "BACKSTOP");
  await reads(item, "FAILED", "RUN_SET_ASIDE:BACKSTOP");
}
const continues = async (run: string, item: string, time = 1): Promise<void> => {
  await reads(item, "CLAIMED", null);
  await seeded(["INSERT INTO ledger.set_aside_continue (work_item_id,reopen_no,run_id) VALUES ($1,$3,$2)", [item, run, time]]);
};
const settle = (item: string): Promise<boolean> =>
  new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER }).settle({ workItemId: item, attemptId: randomUUID(), artifactRef: randomUUID() });
/** A debate that spent 100 of its own, was set aside, continued by its person, and spent 40 more. */
async function continued(who: Person, team = false): Promise<Readonly<{ run: string; item: string }>> {
  const run = await debate(who, team, await question(who, team));
  const item = await claimed(run);
  await spends(run, 100);
  await setAside(run, item);
  await continues(run, item);
  await spends(run, 40);
  return { run, item };
}
const WHOLE = SMALL + LISTS + 100 + 40;
const finishRows = async (run: string): Promise<number> =>
  (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.set_aside_finish WHERE run_id=$1", [run])).rows[0]!.n;
/** What this person made lies `days` back. */
const ages = (who: Person, days: number, run: string | null = null) => {
  const by = `interval '${days} days'`;
  return seeded([`UPDATE identity.ask_clarify_charge SET recorded_at=recorded_at-${by} WHERE owner_ref=$1`, [who.ownerRef]],
    [`UPDATE identity.pre_start_charge SET recorded_at=recorded_at-${by} WHERE owner_ref=$1`, [who.ownerRef]],
    ...(run === null ? [] : ["billing.run_charge_scope.admitted_at", "ledger.model_spend.recorded_at", "ledger.model_spend_waiver.recorded_at", "ledger.set_aside_continue.continued_at",
      "ledger.set_aside_finish.finished_at", "core.work_item.failed_at"].map((column) => {
      const at = column.lastIndexOf(".");
      return [`UPDATE ${column.slice(0, at)} SET ${column.slice(at + 1)}=${column.slice(at + 1)}-${by} WHERE run_id=$1`, [run]] as const;
    })));
};

// ---- What the readers say ------------------------------------------------------------------------------------------------------------------------
const since = (days: number, until = 0): readonly [Date, Date] => [new Date(Date.now() - days * DAY), new Date(Date.now() - until * DAY + (until === 0 ? 60_000 : 0))];
const spent = (who: Person, window = since(20), team = false, whole = false): Promise<number> =>
  new PostgresModelSpendStore(runner).readOwnerSpentMicros(who.ownerRef, ...window, team ? who.grant : undefined, whole ? "PERSON_GRANT" : undefined);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Every earlier step's own objects are compared again here: a step that changed one would stop this second run.
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
}, 600_000);
afterAll(async () => {
  for (const pool of [system, runner, api]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
});

describe("0292: whose the new objects are", () => {
  it("each function has the one caller the step names, no login reads or writes the tables, and nothing changes a row once written", async () => {
    for (const [signature, caller] of Object.entries(CALLERS)) {
      const { rows } = await database.pool.query<{ callers: string[] | null; definer: boolean }>(`SELECT p.prosecdef AS definer,
        (SELECT array_agg(DISTINCT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END) FROM aclexplode(p.proacl) AS a WHERE a.grantee<>p.proowner) AS callers
        FROM pg_proc AS p WHERE p.oid=to_regprocedure($1)`, [signature]);
      expect(rows, signature).toEqual([{ definer: true, callers: caller === null ? null : [caller] }]);
    }
    const who = await person();
    const { run, item } = await continued(who);
    expect(await settle(item)).toBe(true);
    for (const pool of [api, system, runner]) for (const table of TABLES) expect((await refused(() => pool.query(`SELECT 1 FROM ${table}`)))?.code, table).toBe("42501");
    for (const sql of ["UPDATE ledger.set_aside_finish SET finished_at=now() WHERE run_id=$1", "DELETE FROM ledger.set_aside_finish WHERE run_id=$1"]) {
      expect(await refused(() => database.pool.query(sql, [run])), sql).not.toBeNull();
    }
    for (const table of TABLES) expect(await refused(() => database.pool.query(`TRUNCATE ${table}`)), table).not.toBeNull();
  });

  it("each reader and the link answer the person's own request, and refuse another's or tell it nothing; the finish's writer is no request's", async () => {
    const [who, stranger] = [await person(), await person()];
    const tryRef = await question(who);
    const { run, item } = await continued(who);
    expect(await settle(item)).toBe(true);
    const request = async (of: Person): Promise<Pool> => asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: api }), await seedLiveSession(database.pool, of.userId));
    const [mine, theirs] = [await request(who), await request(stranger)];
    try {
      const asked: readonly (readonly [string, readonly unknown[]])[] = [
        ["SELECT identity.read_before_start_spent_v2($1,'-infinity','infinity')", [who.ownerRef]],
        ["SELECT identity.read_before_start_given_back_v2($1,$2,$3,'-infinity','infinity',true)", [who.ownerRef, who.grant.grantId, who.grant.grantEventId]],
        ["SELECT * FROM ledger.read_set_aside_finishes($1,'-infinity','infinity')", [who.ownerRef]],
        ["SELECT identity.link_before_start_calls_v2($1,$2,$3)", [who.ownerRef, tryRef, run]]];
      for (const [sql, values] of asked) {
        expect(await refused(() => mine.query(sql, [...values])), sql).toBeNull();
        expect(await refused(() => theirs.query(sql, [...values])), sql).toEqual(MISMATCH);
      }
      // Another person's own reading names nobody's debate but theirs.
      expect((await theirs.query("SELECT * FROM ledger.read_set_aside_finishes($1,'-infinity','infinity')", [stranger.ownerRef])).rows).toEqual([]);
      expect((await mine.query<{ run_id: string }>("SELECT run_id FROM ledger.read_set_aside_finishes($1,'-infinity','infinity')", [who.ownerRef])).rows).toEqual([{ run_id: run }]);
      const used = (pool: Pool) => readRunQuotaUsed(pool, { ownerRef: who.ownerRef, runId: run });
      expect([await used(mine), await used(theirs)]).toEqual(["SOME", null]);
      expect((await refused(() => mine.query("SELECT ledger.record_set_aside_finish($1)", [item])))?.code).toBe("42501");
      // The figure is the same on the person's own request and on the runner's login.
      expect(await new PostgresModelSpendStore(mine).readOwnerSpentMicros(who.ownerRef, ...since(20))).toBe(await spent(who));
      expect(await spent(who)).toBe(WHOLE + SMALL + LISTS);
    } finally { await mine.end(); await theirs.end(); }
  });
});

describe("0292: what a set-aside gave back counts again when the debate finishes", () => {
  it("all given back, 40 used after the Continue, all of it at the finish: for a plan and for a team member, once however often it is asked", async () => {
    for (const team of [false, true]) {
      const who = await person();
      const run = await debate(who, team, await question(who, team));
      const item = await claimed(run);
      await spends(run, 100);
      const mine = async () => [await spent(who, since(20), team), await spent(who, since(20), team, team), await spent(who, since(20), !team)];
      expect(await mine()).toEqual([SMALL + LISTS + 100, SMALL + LISTS + 100, 0]);
      await setAside(run, item);
      expect(await mine()).toEqual([0, 0, 0]);
      expect(await readRunQuotaUsed(runner, { ownerRef: who.ownerRef, runId: run })).toBe("NONE");
      await continues(run, item);
      expect(await mine()).toEqual([0, 0, 0]);
      await spends(run, 40);
      expect(await mine()).toEqual([40, 40, 0]);
      expect(await finishRows(run)).toBe(0);
      expect(await settle(item)).toBe(true);
      expect(await mine()).toEqual([WHOLE, WHOLE, 0]);
      expect(await finishRows(run)).toBe(1);
      // In the order they count in: what came back does so after what the Continue bought.
      expect((await new PostgresModelSpendStore(runner).readOwnerChargesMicros(who.ownerRef, ...since(20))).map((charge) => charge.chargeMicros)).toEqual(team ? [] : [40, 100]);
      // The end is recorded once: a second one is refused, and so is the writer asked by itself later.
      expect(await settle(item)).toBe(false);
      expect((await runner.query<{ wrote: boolean }>("SELECT ledger.record_set_aside_finish($1) AS wrote", [item])).rows[0]!.wrote).toBe(false);
      expect(await mine()).toEqual([WHOLE, WHOLE, 0]);
      // Its story, written after it, counts at its own time.
      await spends(run, 5);
      expect(await mine()).toEqual([WHOLE + 5, WHOLE + 5, 0]);
      // The release before goes on reading what it read: the calls after the Continue alone, and the small call it never gives back.
      expect(await new PostgresModelSpendStore(runner, AS_THE_RELEASE_BEFORE).readOwnerSpentMicros(who.ownerRef, ...since(20), team ? who.grant : undefined)).toBe(45 + SMALL);
    }
  });

  it("the month it was made in stays as the set-aside left it; the finish's month, week and day count it, and so do the lists of charges, the withdrawal and the debate's share", async () => {
    const who = await person();
    const { run, item } = await continued(who);
    await ages(who, 45, run);
    const store = new PostgresModelSpendStore(runner);
    const [made, now] = [since(60, 30), since(30)];
    expect([await spent(who, made), await spent(who, now)]).toEqual([40, 0]);
    expect(await settle(item)).toBe(true);
    const back = SMALL + LISTS + 100;
    expect([await spent(who, made), await spent(who, now), await spent(who, since(7)), await spent(who, since(1))]).toEqual([40, back, back, back]);
    expect(await store.readOwnerSpentInRangesMicros(who.ownerRef, [made, now].map(([from, to]) => ({ from, to })))).toEqual([40, back]);
    expect(await store.readOwnerChargesMicros(who.ownerRef, ...made)).toEqual([{ runId: run, chargeMicros: 40 }]);
    expect(await store.readOwnerChargesMicros(who.ownerRef, ...now)).toEqual([{ runId: run, chargeMicros: 100 }]);
    expect((await store.readWithdrawalSpend(who.ownerRef, ...now)).spentMicros).toBe(back);
    expect([(await store.readOwnerRunCharge(who.ownerRef, run))?.chargeMicros, (await store.readOwnerRunOwnWork(who.ownerRef, run))?.chargeMicros]).toEqual([140, 140]);
    // A month later the finish lies in a month that has ended, and nothing moves with it.
    await ages(who, 40, run);
    expect([await spent(who, since(120, 80)), await spent(who, since(60, 30)), await spent(who, now)]).toEqual([40, back, 0]);
  });

  it("set aside twice: everything before the last Continue counts once, at the one finish; a call bought again because of us never does, for a plan and for a team member", async () => {
    for (const team of [false, true]) {
      const who = await person();
      const { run, item } = await continued(who, team);
      const early = await spends(run, 9);
      await setAside(run, item);
      expect(await spent(who, since(20), team)).toBe(0);
      await continues(run, item, 2);
      const late = await spends(run, 7);
      expect(await spent(who, since(20), team)).toBe(7);
      // The next copy had to buy both calls again, one made before the set-aside and one after it: the earlier copies of them are the site's.
      for (const attempt of [early, late]) await seeded(["INSERT INTO ledger.model_spend_call_waiver (attempt_id,run_id) VALUES ($1,$2)", [attempt, run]]);
      await spends(run, 9);
      await spends(run, 7);
      expect(await settle(item)).toBe(true);
      expect(await spent(who, since(20), team)).toBe(WHOLE + 9 + 7);
      expect(await spent(who, since(20), team, team)).toBe(WHOLE + 9 + 7);
    }
  });

  it("never at anything but a finish: a second failure, an End, a Delete before the end, an answer the check took away, a debate never set aside, an end the release before writes", async () => {
    const quotaOf = (who: Person, run: string) => readRunQuotaUsed(runner, { ownerRef: who.ownerRef, runId: run });
    { // It fails again on our side: what came back stays back, what the Continue bought counts.
      const who = await person();
      const { run, item } = await continued(who);
      expect(await new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER }).failFromExhaustedAttempt({ workItemId: item, attemptId: randomUUID(), artifactRef: null })).toBe(true);
      expect([await spent(who), await finishRows(run), await quotaOf(who, run)]).toEqual([40, 0, "SOME"]);
      // Ended by the site for good: all of it is back.
      await seeded(["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [run]]);
      expect([await spent(who), await quotaOf(who, run)]).toEqual([0, "NONE"]);
    }
    { // Its person deleted it while it ran: an end that still arrives is no debate they have.
      const who = await person();
      const { run, item } = await continued(who);
      await seeded([`INSERT INTO identity.private_erasure_audit_binding (request_ref,user_id,session_id,run_id,grant_id,audit_id,audit_actor_ref,audit_target_ref,created_at)
        VALUES (gen_random_uuid(),$1,gen_random_uuid(),$2,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp())`, [who.userId, run]]);
      expect(await settle(item)).toBe(true);
      expect([await spent(who), await finishRows(run)]).toEqual([40, 0]);
    }
    { // The person deletes it after it finished: its calls stay counted.
      const who = await person();
      const { run, item } = await continued(who);
      expect(await settle(item)).toBe(true);
      await seeded([`INSERT INTO identity.private_erasure_audit_binding (request_ref,user_id,session_id,run_id,grant_id,audit_id,audit_actor_ref,audit_target_ref,created_at)
        VALUES (gen_random_uuid(),$1,gen_random_uuid(),$2,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp())`, [who.userId, run]]);
      expect(await spent(who)).toBe(WHOLE);
    }
    for (const team of [false, true]) { // The end-of-debate check takes the answer away: the person is left with nothing, so nothing counts again.
      const who = await person();
      const { run, item } = await continued(who, team);
      expect(await settle(item)).toBe(true);
      await seeded(["INSERT INTO serve.synthesis_check_removal_request (request_id,result_id,run_id) VALUES (gen_random_uuid(),gen_random_uuid(),$1)", [run]]);
      expect(await spent(who, since(20), team)).toBe(40);
    }
    { // Never set aside: a stop on our side it continued from keeps everything counted, and its finish writes nothing.
      const who = await person();
      const run = await debate(who, false, await question(who));
      const item = await claimed(run);
      await spends(run, 100);
      await reads(item, "FAILED", OURS);
      await reads(item, "CLAIMED", null);
      expect(await settle(item)).toBe(true);
      expect([await spent(who), await finishRows(run)]).toEqual([SMALL + LISTS + 100, 0]);
    }
    { // The runner of the release before ends it without this step's record: it stays given back, and nobody can write the record afterwards.
      const who = await person();
      const { run, item } = await continued(who);
      await runner.query(`UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL, settled_attempt_id=gen_random_uuid(), settled_artifact_ref=gen_random_uuid()
        WHERE work_item_id=$1`, [item]);
      expect((await runner.query<{ wrote: boolean }>("SELECT ledger.record_set_aside_finish($1) AS wrote", [item])).rows[0]!.wrote).toBe(false);
      expect([await spent(who), await finishRows(run)]).toEqual([40, 0]);
    }
  });

  it("a debate that waited through an upload finishes as its newest run: the calls linked to the older one count again too", async () => {
    const who = await person();
    const waited = await debate(who, false, await question(who));
    const run = await debate(who);
    await seeded(["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [waited, run]]);
    const item = await claimed(run);
    await spends(run, 100);
    await setAside(run, item);
    expect(await spent(who)).toBe(0);
    await continues(run, item);
    await ages(who, 45, run);
    expect(await settle(item)).toBe(true);
    expect([await spent(who, since(60, 30)), await spent(who, since(30))]).toEqual([0, SMALL + LISTS + 100]);
    for (const one of [waited, run]) expect(await readRunQuotaUsed(runner, { ownerRef: who.ownerRef, runId: one })).toBe("SOME");
  });

  it("a record that cannot be written never costs the person their finished debate: it ends, its calls stay given back, and one line says so", async () => {
    const who = await person();
    const { run, item } = await continued(who);
    const said = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await database.pool.query("REVOKE EXECUTE ON FUNCTION ledger.record_set_aside_finish(uuid) FROM debateai_rls_all_accounts");
    try {
      expect(await settle(item)).toBe(true);
      expect(said.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([{ kind: "DEBATEAI_SET_ASIDE_FINISH", event: "NOT_RECORDED", workItemId: item, code: "42501" }]);
    } finally {
      await database.pool.query("GRANT EXECUTE ON FUNCTION ledger.record_set_aside_finish(uuid) TO debateai_rls_all_accounts");
      said.mockRestore();
    }
    expect((await database.pool.query<{ state: string }>("SELECT state FROM core.work_item WHERE work_item_id=$1", [item])).rows[0]!.state).toBe("DONE");
    expect([await spent(who), await finishRows(run)]).toEqual([40, 0]);
  });
});

describe("0292: a waiting debate closed because the plan changed or the team funding ended", () => {
  it("keeps its calls counted, says SOME, and gives them to the next debate from the same question, which then decides", async () => {
    for (const code of ["PLAN_CHANGED", "FUNDING_ENDED"]) for (const team of [false, true]) {
      const who = await person();
      const tryRef = await question(who, team);
      const closed = await debate(who, team, tryRef);
      await reads(await claimed(closed), "FAILED", `RUN_SETUP_FAILED:${code}`);
      expect([await spent(who, since(20), team), await readRunQuotaUsed(runner, { ownerRef: who.ownerRef, runId: closed })], code).toEqual([SMALL + LISTS, "SOME"]);
      const next = await debate(who, team, tryRef);
      expect([await spent(who, since(20), team), await readRunQuotaUsed(runner, { ownerRef: who.ownerRef, runId: closed })], code).toEqual([SMALL + LISTS, "NONE"]);
      // We stop the next one for good: the calls were made for it, so they come back.
      await reads(await claimed(next), "FAILED", "RUN_SETUP_FAILED:DISPATCH");
      expect(await spent(who, since(20), team), code).toBe(0);
      // Given back, they are nobody's to give again.
      expect(await linkBeforeStartCalls(runner, { ownerRef: who.ownerRef, tryRef, runId: await debate(who, team) })).toBe(0);
    }
  });

  it("every other setup that failed still gives everything back", async () => {
    for (const code of ["DISPATCH", "CHOICE_UNAVAILABLE", "READMISSION", "RELEASE_NOT_SERVED"]) {
      const who = await person();
      const closed = await debate(who, false, await question(who));
      await reads(await claimed(closed), "FAILED", `RUN_SETUP_FAILED:${code}`);
      expect(await spent(who), code).toBe(0);
    }
  });
});

describe("0292: the months that had ended when the step ran", () => {
  it("a path list the rule before had given back stays out of the month it was made in, for ever, and counts in a month still open; the list is taken once", async () => {
    const before = (who: Person, window: readonly [Date, Date], team = false) =>
      new PostgresModelSpendStore(runner, AS_THE_RELEASE_BEFORE).readOwnerSpentMicros(who.ownerRef, ...window, team ? who.grant : undefined);
    const [made, now] = [since(60, 30), since(30)];
    const people = [await person(), await person(), await person()] as const;
    const [old, recent, plan] = people;
    const runs: string[] = [];
    const items: string[] = [];
    for (const who of people) {
      for (const team of [false, true]) {
        const run = await debate(who, team, await question(who, team));
        const item = await claimed(run);
        // Stopped, and its person can still continue it; the third one's was closed as their plan changed.
        await reads(item, "FAILED", who === plan ? "RUN_SETUP_FAILED:PLAN_CHANGED" : OURS);
        runs.push(run); items.push(item);
      }
      if (who !== recent) await ages(who, 45);
    }
    // The step's moment: its file run where its table is not there yet. The figures the site showed until then, and shows from then on.
    const sql = await readFile(new URL("../../migrations/0292_set_aside_finish.sql", import.meta.url), "utf8");
    for (const who of people) for (const team of [false, true]) expect([await before(who, made, team), await before(who, now, team)]).toEqual(who === recent ? [0, SMALL] : [SMALL, 0]);
    expect(await spent(old, made)).toBe(SMALL + LISTS);
    await database.pool.query("DROP TABLE identity.before_start_frozen");
    await database.pool.query(sql);
    const frozen = async () => (await database.pool.query<{ owner_ref: string }>("SELECT owner_ref FROM identity.before_start_frozen WHERE owner_ref=ANY($1::uuid[])", [people.map((who) => who.ownerRef)])).rows.length;
    expect(await frozen()).toBe(6);
    for (const team of [false, true]) {
      expect([await spent(old, made, team), await spent(plan, made, team), await spent(recent, made, team)]).toEqual([SMALL, SMALL, 0]);
      expect([await spent(old, now, team), await spent(plan, now, team), await spent(recent, now, team)]).toEqual([0, 0, SMALL + LISTS]);
    }
    // A day that ended is left as it was too.
    expect(await spent(old, since(46, 44))).toBe(SMALL);
    // Run again over its own table it adds nothing: a list given back since then is not listed late.
    const late = await person();
    await reads(await claimed(await debate(late, false, await question(late))), "FAILED", OURS);
    await ages(late, 45);
    await database.pool.query(sql);
    expect(await frozen()).toBe(6);
    expect(await spent(late, made)).toBe(SMALL + LISTS);
    // The person goes on with the first debate: that month still reads what it read.
    await reads(items[0]!, "CLAIMED", null);
    expect(await spent(old, made)).toBe(SMALL);
    // We set it aside, they continue it, and it finishes: now everything of it counts, in this month, and never in that one.
    await setAside(runs[0]!, items[0]!);
    expect(await spent(old, made)).toBe(0);
    await continues(runs[0]!, items[0]!);
    expect(await settle(items[0]!)).toBe(true);
    expect([await spent(old, made), await spent(old, now)]).toEqual([0, SMALL + LISTS]);
  });
});
