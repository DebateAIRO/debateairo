// tests/integration/before-start-link-0277.test.ts
// Migration 0277 on real PostgreSQL: what was made before Start (the clarifying questions and a dig's brief, and the path list) comes back when
// we stop the debate it was for, and for nothing else. Each way a debate ends is one row of a table: the same question asked by a subscriber
// and by a team member, its calls written by the product's own writers and given to its debate at Start, then the debate taken to that end, and
// what each reader counts read before and after. Failures, Continues and Ends are the product's own (packages/battery, 0261's); a set-aside, a
// re-admission and an old date are rows written with the checks set aside. The person's reads run on the API's request login inside their own
// request. Data is made up.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "@debateai/crypto";
import { RUN_PATH_SET_REFUSALS, WorkItemRepository } from "@debateai/battery";
import { preStartSpendRef, recordAskClarifyCharge, recordPreStartCharge } from "@debateai/budget";
import { configureContentEncryption, contentCipherFor, createPool, migrate, recordSpendWaiver, type Pool } from "@debateai/db";
import { ASK_CLARIFY_SPEND_REF } from "../../apps/api/src/ask-clarify.js";
import { RUN_STOP_CODES_NOT_OURS } from "../../apps/api/src/failed-tasks.js";
import { RUN_SETUP_CODES } from "../../apps/api/src/run-continue.js";
import { linkPreStartTry } from "../support/release-before-link.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const TABLES = ["identity.ask_clarify_try", "identity.before_start_link"] as const;
/** Every function of the step, with the one role beside its owner that may call it (none: null). */
const CALLERS: Readonly<Record<string, string | null>> = {
  "identity.guard_before_start_rows()": null,
  "identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text)": "debateai_rls_all_accounts",
  "core.run_line(uuid)": "debateai_staff_security_owner",
  "core.run_stop_is_the_persons(text)": null,
  "core.run_deleted_by_person_at(uuid)": null,
  "core.before_start_given_back_until(uuid,boolean)": "debateai_staff_security_owner",
  "core.run_cancelled_by_person(uuid)": "debateai_staff_security_owner",
  "identity.link_before_start_calls(uuid,text,uuid)": "debateai_runtime",
  "identity.before_start_calls(uuid,timestamptz,timestamptz)": null,
  "identity.read_before_start_spent(uuid,timestamptz,timestamptz)": "debateai_runtime",
  "identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean)": "debateai_runtime",
  "staff.read_team_before_start_given_back(timestamptz,timestamptz)": null,
  "identity.read_run_quota_used_v2(uuid,uuid)": "debateai_runtime"
};
const CANCELLED = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";
const OURS = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";
const WORKER = "runner:before-start-link";
const MISMATCH = { code: "42501", message: "REQUEST_OWNER_MISMATCH" };

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let other: Readonly<{ userId: string; ownerRef: string }>;
/** The API's request login inside the owner's own request, inside another person's, and outside any. */
let personal: Pool;
let stranger: Pool;
let api: Pool;
/** The API's system login (the writer's) and the runner's. */
let system: Pool;
let runner: Pool;
let grant: Readonly<{ grantId: string; grantEventId: string }>;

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
async function plainAccount(): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const [userId, ownerRef] = [randomUUID(), randomUUID()];
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,owner_ref,state,adult_affirmed_at)
    VALUES ($1,$2,'{}','{}','fixture-password',$3,$4,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `before-start-${userId}`, ownerRef]);
  return { userId, ownerRef };
}
const refused = async (work: () => Promise<unknown>) => {
  try { await work(); return null; } catch (error) { const { code, message } = error as { code?: string; message?: string }; return { code, message }; }
};
const today = (): string => new Date().toISOString().slice(0, 10);
const newTry = (): string => createHash("sha256").update(`try:${randomUUID()}`).digest("hex");
type Window = readonly [Date, Date];
const now = (): Window => [new Date(Date.now() - 1_800_000), new Date(Date.now() + 60_000)];
const number = async (pool: Pool, sql: string, values: readonly unknown[]): Promise<number> =>
  Number((await pool.query<{ value: string }>(`SELECT (${sql})::text AS value`, [...values])).rows[0]!.value);

// ---- The calls before Start --------------------------------------------------------------------------------------------------------------
const small = async (tryRef: string, micros: number, funded = false, of = owner.ownerRef): Promise<string> => {
  const chargeId = randomUUID();
  const outcome = (await system.query<{ outcome: string }>("SELECT identity.record_ask_clarify_try_charge($1,$2,$3,$4,$5,$6::date,$7,700,90,$8) AS outcome",
    [chargeId, of, funded ? grant.grantId : null, funded ? grant.grantEventId : null, ASK_CLARIFY_SPEND_REF, today(), micros, tryRef])).rows[0]!.outcome;
  expect(outcome).toBe("RECORDED");
  return chargeId;
};
const listed = async (tryRef: string, micros: number, funded = false): Promise<void> => {
  await recordPreStartCharge(system, { spendId: randomUUID(), ownerRef: owner.ownerRef, grant: funded ? grant : null, kind: "LIST",
    providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargedOn: today(), chargeMicros: micros, inputTokens: 700, outputTokens: 90, tryRef });
};
/** One question as the page asks it: a clarifying call and a path list for a subscriber, and the same for a team member. */
const SMALL = 22, LISTS = 33, TEAM_SMALL = 440, TEAM_LISTS = 550;
async function question(): Promise<string> {
  const tryRef = newTry();
  await small(tryRef, SMALL);
  await listed(tryRef, LISTS);
  await small(tryRef, TEAM_SMALL, true);
  await listed(tryRef, TEAM_LISTS, true);
  return tryRef;
}
const link = async (tryRef: string, runId: string, pool = personal, ownerRef = owner.ownerRef): Promise<number> =>
  number(pool, "identity.link_before_start_calls($1::uuid,$2,$3::uuid)", [ownerRef, tryRef, runId]);

// ---- What the readers say --------------------------------------------------------------------------------------------------------------
type Counted = Readonly<{ person: number; member: number; memberTotal: number; team: number }>;
async function counted([from, to]: Window = now()): Promise<Counted> {
  const member = async (whole: boolean) => await number(personal, "billing.read_internal_grant_spent($1,$2,$3,$4,$5,$6) - identity.read_before_start_given_back($1,$2,$3,$4,$5,$6)",
    [owner.ownerRef, grant.grantId, grant.grantEventId, from, to, whole]);
  return { person: await number(personal, "identity.read_before_start_spent($1,$2,$3)", [owner.ownerRef, from, to]), member: await member(false), memberTotal: await member(true),
    team: await number(database.pool, "staff.read_team_internal_spent($1,$2) - staff.read_team_before_start_given_back($1,$2)", [from, to]) };
}
const minus = (after: Counted, before: Counted): Counted => ({ person: after.person - before.person, member: after.member - before.member,
  memberTotal: after.memberTotal - before.memberTotal, team: after.team - before.team });
/** What a question's four calls add to each reader when its small calls, and its lists, count or not. */
const adds = (smallCounts: boolean, listsCount: boolean): Counted => {
  const team = (smallCounts ? TEAM_SMALL : 0) + (listsCount ? TEAM_LISTS : 0);
  return { person: (smallCounts ? SMALL : 0) + (listsCount ? LISTS : 0), member: team, memberTotal: team, team };
};
const quota = async (runId: string, pool = personal, ownerRef = owner.ownerRef): Promise<string | null> =>
  (await pool.query<{ used: string | null }>("SELECT identity.read_run_quota_used_v2($1,$2) AS used", [ownerRef, runId])).rows[0]!.used;
/** The readers the release before calls. */
const older = async ([from, to]: Window = now()) => ({
  small: await number(personal, "identity.read_ask_clarify_spent($1,$2,$3)", [owner.ownerRef, from, to]),
  lists: await number(personal, "identity.read_pre_start_spent($1,$2,$3)", [owner.ownerRef, from, to]),
  member: await number(personal, "billing.read_internal_grant_spent($1,$2,$3,$4,$5,false)", [owner.ownerRef, grant.grantId, grant.grantEventId, from, to]),
  team: await number(database.pool, "staff.read_team_internal_spent($1,$2)", [from, to]) });
const olderQuota = async (runId: string) => (await personal.query<{ used: string | null }>("SELECT identity.read_run_quota_used($1,$2) AS used", [owner.ownerRef, runId])).rows[0]!.used;

// ---- What becomes of a debate --------------------------------------------------------------------------------------------------------------
const debate = (): Promise<string> => createEncryptedStoryRun(database.pool, owner, `Should Harbour Town build a second pier? ${randomUUID()}`);
/** The paths the person chose from the list, kept with the debate (codes only). */
const keepsPaths = (runId: string) => seeded([`INSERT INTO core.start_path_set (run_id,source,width,path_count,chosen_by,carry_on_to_report,content_ciphertext,content_attestation)
  VALUES ($1,'MENU',3,3,'PERSON',false,'{}'::jsonb,'\\x00'::bytea)`, [runId]]);
const work = () => new WorkItemRepository(runner, { releaseKey: "legacy", workerId: WORKER });
/** The debate's work item, held by this file's runner. */
async function claimed(runId: string): Promise<string> {
  const id = randomUUID();
  await seeded([`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,claimed_by,claim_deadline,created_at_seq)
    VALUES ($1,$2,'Q1','[]'::jsonb,$3,'CLAIMED',$4,clock_timestamp()+interval '5 minutes',ledger.allocate_sequence())`, [id, runId, `before-start:${randomUUID()}`, WORKER]]);
  return id;
}
const failure = { code: "PROVIDER_PAGE_TEXT_UNPLACED", step: "ARGUING", pathRef: "b1", callSiteKey: "JUDGE", place: ["packages/providers/src/sent-form.ts:10 unplaced"], refusedPromptId: null };
/** The runner's own terminal failure of a claimed debate. */
async function fails(runId: string, workItemId: string, reason: string): Promise<void> {
  expect(await work().recordTerminalFailure({ runId, workItemId, reason, ...(reason === OURS ? { failure } : {}) })).toBe(true);
}
const stopped = async (runId: string, reason: string): Promise<string> => { const id = await claimed(runId); await fails(runId, id, reason); return id; };
/** The person's own Continue, then the runner taking the debate again. */
async function continues(runId: string, workItemId: string): Promise<void> {
  expect((await database.pool.query<{ outcome: string }>("SELECT core.continue_failed_run($1,$2,NULL,NULL) AS outcome", [owner.ownerRef, runId])).rows[0]!.outcome).toBe("RECORDED");
  await database.pool.query("UPDATE core.work_item SET claimed_by=$2, claim_deadline=clock_timestamp()+interval '5 minutes' WHERE work_item_id=$1", [workItemId, WORKER]);
}
const finishes = (workItemId: string) => seeded(["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE work_item_id=$1", [workItemId]]);
/** Set aside with the quota given back: the waiver and the failure, as the code that sets a debate aside writes both. */
async function setAside(runId: string, waiver: "BACKSTOP" | "OWNER_STOPPED" | "SETTINGS_VERSION_UNSUPPORTED" | "RELEASE_NOT_SERVED", reason: string): Promise<string> {
  const id = await claimed(runId);
  await recordSpendWaiver(database.pool, runId, waiver);
  await fails(runId, id, reason);
  return id;
}
/** The Continue of a set-aside debate, as 0168's re-open leaves it once the debate moved to the release now current. */
const continuesSetAside = (runId: string, workItemId: string, time = 1) => seeded(
  ["UPDATE core.work_item SET state='CLAIMED', terminal_reason=NULL, claimed_by=$2, claim_deadline=clock_timestamp()+interval '5 minutes' WHERE work_item_id=$1", [workItemId, WORKER]],
  ["INSERT INTO core.work_item_reopen (work_item_id,reopen_no,run_id) VALUES ($1,$3,$2)", [workItemId, runId, time]],
  ["INSERT INTO ledger.set_aside_continue (work_item_id,reopen_no,run_id) VALUES ($1,$3,$2)", [workItemId, runId, time]]);
/** 0261's own end, as the site ends a debate nobody continued for a year. */
async function ends(runId: string): Promise<void> {
  expect((await database.pool.query<{ ended: { outcome: string } }>("SELECT core.end_failed_run_internal($1,$2,$3,'WAITED_A_YEAR','YEAR',NULL,NULL) AS ended",
    [runId, OURS, RUN_STOP_CODES_NOT_OURS])).rows[0]!.ended.outcome).toBe("ENDED");
}
/** A waiting debate re-admitted by an upload: a new run that supersedes it. */
async function readmitted(runId: string): Promise<string> {
  const next = await debate();
  await seeded(["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [runId, next]]);
  return next;
}
/** The person's own Delete of one debate, as the API's route asks it: a fresh confirmation, then 0248's checked prepare. */
async function deletes(runId: string): Promise<void> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hashToken("step-up-grant", raw), owner.sessionId, owner.userId, runId]);
  expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM erasure_dig_rule.prepare_private_run_erasure_checked($1,$2,$3,$4,$5)",
    [runId, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", raw)])).rows[0]!.outcome).toBe("PREPARED");
}
/** What becomes of the run of a debate already deleted: its content is gone, so the failure is written past the checks that refuse it. */
const endsDeleted = async (runId: string, reason: string, waiver: string | null = null): Promise<void> => {
  const id = (await database.pool.query<{ id: string }>("SELECT work_item_id AS id FROM core.work_item WHERE run_id=$1", [runId])).rows[0]?.id ?? await claimed(runId);
  await seeded(["UPDATE core.work_item SET state='FAILED', claimed_by=NULL, claim_deadline=NULL, terminal_reason=$2, failed_at=clock_timestamp() WHERE work_item_id=$1", [id, reason]],
    ...(waiver === null ? [] : [["INSERT INTO ledger.model_spend_waiver (run_id,reason) VALUES ($1,$2) ON CONFLICT (run_id) DO NOTHING", [runId, waiver]] as const]));
};
const spends = (runId: string, micros: number) => database.pool.query(`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens)
  VALUES (gen_random_uuid(),'RUN',$1,'fake-provider',(clock_timestamp() AT TIME ZONE 'UTC')::date,$2,1,1)`, [runId, micros]);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  // Every earlier step's own objects are compared again here: a step that changed one would stop this second run.
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  other = await plainAccount();
  logins = await provisionRlsLogins(database);
  api = createPool(logins.url("DATABASE_URL"));
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
  const request = () => createPool(logins.url("DATABASE_URL"), { crossAccount: api });
  personal = asRequestOf(request(), await seedLiveSession(database.pool, owner.userId));
  stranger = asRequestOf(request(), await seedLiveSession(database.pool, other.userId));
  grant = { grantId: randomUUID(), grantEventId: randomUUID() };
  await seeded([`INSERT INTO billing.internal_grant (grant_id,owner_ref,configured_event_id,revision,amount_micros,day_micros,week_micros,starts_at,expires_at,
      funding_approval_ref,policy_register_version)
    VALUES ($1,$2,$3,1,1100000,1100000,1100000,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day','fixture',1)`, [grant.grantId, owner.ownerRef, grant.grantEventId]],
  ["INSERT INTO billing.internal_grant_event (event_id,grant_id,event_type,operation_id,revision) VALUES ($1,$2,'CONFIGURED',$3,1)", [grant.grantEventId, grant.grantId, randomUUID()]]);
}, 600_000);
afterAll(async () => {
  for (const pool of [personal, stranger, system, runner, api]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0277 changes nothing the release before reads", () => {
  it("with no call of the new writer and no link of the new kind, the new readers answer what the older ones answer, but for a dig that is stopped and can still continue", async () => {
    const plain = async (runId: string | null, menu = false): Promise<void> => {
      const tryRef = newTry();
      await recordAskClarifyCharge(system, { spendId: randomUUID(), ownerRef: owner.ownerRef, grant: null, providerRef: ASK_CLARIFY_SPEND_REF, chargedOn: today(), chargeMicros: 11, inputTokens: 1, outputTokens: 1, tryRef: null });
      await recordAskClarifyCharge(system, { spendId: randomUUID(), ownerRef: owner.ownerRef, grant, providerRef: ASK_CLARIFY_SPEND_REF, chargedOn: today(), chargeMicros: 110, inputTokens: 1, outputTokens: 1, tryRef: null });
      await listed(tryRef, 77);
      await listed(tryRef, 770, true);
      if (runId === null) return;
      if (menu) await keepsPaths(runId);
      expect(await linkPreStartTry(personal, { ownerRef: owner.ownerRef, tryRef, runId })).toBe(2);
    };
    const runs = await Promise.all(Array.from({ length: 8 }, () => debate()));
    const [running, done, stop, menuStop, aside, asideOn, setup, refusal] = runs as [string, string, string, string, string, string, string, string];
    await plain(null);
    for (const runId of runs) await plain(runId, runId === menuStop || runId === aside || runId === refusal);
    await claimed(running);
    await finishes(await claimed(done));
    await stopped(stop, OURS);
    await stopped(menuStop, OURS);
    await setAside(aside, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(asideOn, await setAside(asideOn, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP"));
    await stopped(setup, "RUN_SETUP_FAILED:DISPATCH");
    await stopped(refusal, "PATHS_SET_MISSING");
    const before = await older();
    expect(before.small).toBe(99);
    // Waiting for nothing, running, finished and stopped with its paths kept count their lists; the five others do not. The new readers count the
    // stopped dig's too, for it can still continue.
    expect(before.lists).toBe(4 * 77);
    const [from, to] = now();
    expect(await number(personal, "identity.read_before_start_spent($1,$2,$3)", [owner.ownerRef, from, to])).toBe(before.small + before.lists + 77);
    for (const whole of [false, true]) {
      expect(await number(personal, "identity.read_before_start_given_back($1,$2,$3,$4,$5,$6)", [owner.ownerRef, grant.grantId, grant.grantEventId, from, to, whole])).toBe(-770);
    }
    expect(await number(database.pool, "staff.read_team_before_start_given_back($1,$2)", [from, to])).toBe(-770);
    for (const runId of runs.filter((run) => run !== stop)) expect(await quota(runId), runId).toBe(await olderQuota(runId));
    expect([await olderQuota(stop), await quota(stop)]).toEqual(["NONE", "SOME"]);
    expect([await quota(running), await quota(setup)]).toEqual(["SOME", "NONE"]);
  }, 300_000);

  it("a call of the new writer is to every older reader the call 0144's writer records", async () => {
    const before = await older();
    const run = await debate();
    const tryRef = newTry();
    await small(tryRef, SMALL);
    await small(tryRef, TEAM_SMALL, true);
    expect(await link(tryRef, run)).toBe(2);
    await stopped(run, "RUN_SETUP_FAILED:DISPATCH");
    // Given back to the new readers, and still counted by the older ones: they can only count more, never less.
    expect(await older()).toEqual({ small: before.small + SMALL, lists: before.lists, member: before.member + TEAM_SMALL, team: before.team + TEAM_SMALL });
    expect(await quota(run)).toBe("NONE");
  }, 120_000);
});

type Case = Readonly<{ name: string; small: boolean; lists: boolean; menu?: true; becomes: (runId: string) => Promise<unknown> }>;
const CASES: readonly Case[] = [
  { name: "waits for its turn", small: true, lists: true, becomes: async () => undefined },
  { name: "runs", small: true, lists: true, becomes: claimed },
  { name: "finished", small: true, lists: true, becomes: async (run) => finishes(await claimed(run)) },
  { name: "stopped on our side, a dig: can still continue", small: true, lists: true, becomes: (run) => stopped(run, OURS) },
  { name: "stopped on our side, a debate that keeps its chosen paths: can still continue", small: true, lists: true, menu: true, becomes: (run) => stopped(run, OURS) },
  { name: "one company left at a later pickup: can still continue", small: true, lists: true, menu: true,
    becomes: (run) => stopped(run, "RUNNER_EXECUTION_FAILED:ONE_COMPANY_LEFT_LATER") },
  { name: "stopped on our side, continued, runs", small: true, lists: true, becomes: async (run) => continues(run, await stopped(run, OURS)) },
  { name: "stopped on our side, continued, finished", small: true, lists: true, becomes: async (run) => { const id = await stopped(run, OURS); await continues(run, id); await finishes(id); } },
  { name: "its two Continues failed: with the team, not ended", small: true, lists: true, menu: true, becomes: async (run) => {
    const id = await stopped(run, OURS);
    for (let press = 0; press < 2; press += 1) { await continues(run, id); await fails(run, id, OURS); }
  } },
  { name: "ended for good", small: false, lists: false, menu: true, becomes: async (run) => {
    const id = await stopped(run, OURS);
    for (let press = 0; press < 2; press += 1) { await continues(run, id); await fails(run, id, OURS); }
    await ends(run);
  } },
  { name: "set aside by an update", small: false, lists: false, menu: true, becomes: (run) => setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP") },
  { name: "set aside: settings no runner knows", small: false, lists: false, becomes: (run) => setAside(run, "SETTINGS_VERSION_UNSUPPORTED", "RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED") },
  { name: "set aside: its release is gone", small: false, lists: false, menu: true, becomes: (run) => setAside(run, "RELEASE_NOT_SERVED", "RUN_SET_ASIDE:RELEASE_NOT_SERVED") },
  { name: "one company left when its turn came", small: false, lists: false, menu: true, becomes: (run) => setAside(run, "OWNER_STOPPED", "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP") },
  { name: "set aside by an update, continued, runs", small: false, lists: false, menu: true, becomes: async (run) => continuesSetAside(run, await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP")) },
  { name: "set aside by an update, continued, finished", small: false, lists: false, becomes: async (run) => {
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP"); await continuesSetAside(run, id); await finishes(id);
  } },
  { name: "set aside by an update, continued, stopped on our side", small: false, lists: false, becomes: async (run) => {
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP"); await continuesSetAside(run, id); await fails(run, id, OURS);
  } },
  ...Object.keys(RUN_SETUP_CODES).filter((code) => `RUN_SETUP_FAILED:${code}` !== CANCELLED).map((code): Case => ({ name: `never set up: ${code}`, small: false, lists: false, menu: true,
    becomes: (run) => stopped(run, `RUN_SETUP_FAILED:${code}`) })),
  ...[...RUN_PATH_SET_REFUSALS].map((code): Case => ({ name: `its stored paths can never run: ${code}`, small: false, lists: false, menu: true, becomes: (run) => stopped(run, code) })),
  ...[...RUN_STOP_CODES_NOT_OURS].filter((code) => !RUN_PATH_SET_REFUSALS.has(code)).flatMap((code): readonly Case[] => [
    { name: `not our stop: ${code}, its chosen paths kept`, small: true, lists: true, menu: true, becomes: (run) => stopped(run, `RUNNER_EXECUTION_FAILED:${code}`) },
    { name: `not our stop: ${code}, a dig`, small: true, lists: true, becomes: (run) => stopped(run, code) }]),
  { name: "the person took it back while it waited", small: true, lists: true, menu: true, becomes: (run) => stopped(run, CANCELLED) },
  { name: "the person took a dig back while it waited", small: true, lists: true, becomes: (run) => stopped(run, CANCELLED) },
  ...["RUN_SETUP_FAILED:DELETED_BY_PERSON", "DELETED_BY_PERSON", "RUNNER_EXECUTION_FAILED:DELETED_BY_PERSON"].map((code): Case => ({
    name: `stopped by the person's Delete, before it is marked: ${code}`, small: true, lists: true, becomes: (run) => stopped(run, code) })),
  { name: "a code that only starts like the person's own cancel", small: false, lists: false, becomes: (run) => stopped(run, `${CANCELLED}_LATE`) }
];

describe("0277 what comes back, by what became of the debate", () => {
  it("a question never started counts at once and stays counted (a refusal before Start, such as personal details, is this case)", async () => {
    const before = await counted();
    await question();
    expect(minus(await counted(), before)).toEqual(adds(true, true));
  }, 120_000);

  it.each(CASES)("$name", async ({ small: smallCounts, lists, menu, becomes }) => {
    const before = await counted();
    const tryRef = await question();
    // At once, before there is a debate.
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    const run = await debate();
    if (menu === true) await keepsPaths(run);
    expect(await link(tryRef, run)).toBe(4);
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    await becomes(run);
    expect(minus(await counted(), before)).toEqual(adds(smallCounts, lists));
    expect(await quota(run)).toBe(smallCounts || lists ? "SOME" : "NONE");
  }, 120_000);

  it("the debate's own calls keep SOME when what was made before Start is given back, and a set-aside's do not", async () => {
    const [ran, aside] = [await debate(), await debate()];
    for (const run of [ran, aside]) { await link(await question(), run); await spends(run, 66); }
    await stopped(ran, "RUN_SETUP_FAILED:DISPATCH");
    await setAside(aside, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    expect([await quota(ran), await quota(aside)]).toEqual(["SOME", "NONE"]);
  }, 120_000);

  it("the person's Delete changes nothing: what counted stays counted, what was given back stays given back", async () => {
    const before = await counted();
    const [kept, back] = [await debate(), await debate()];
    await link(await question(), kept);
    await link(await question(), back);
    await finishes(await claimed(kept));
    await stopped(back, "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE");
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    for (const run of [kept, back]) await deletes(run);
    expect(minus(await counted(), before)).toEqual(adds(true, true));
  }, 120_000);
});

describe("0277 the person's Delete", () => {
  /** We stopped it first. What each reader counts just before the Delete is what it counts after it, and after anything later. */
  const STOPPED_FIRST: ReadonlyArray<readonly [string, boolean, boolean, boolean, (runId: string) => Promise<unknown>]> = [
    ["never set up", true, false, false, (run) => stopped(run, "RUN_SETUP_FAILED:DISPATCH")],
    ["its stored paths can never run", true, false, false, (run) => stopped(run, "PATHS_SET_MISSING")],
    ["set aside by an update", true, false, false, (run) => setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP")],
    ["one company left when its turn came", true, false, false, (run) => setAside(run, "OWNER_STOPPED", "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP")],
    ["set aside, continued, running", true, false, false, async (run) => continuesSetAside(run, await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP"))],
    ["ended for good", true, false, false, async (run) => {
      const id = await stopped(run, OURS);
      for (let press = 0; press < 2; press += 1) { await continues(run, id); await fails(run, id, OURS); }
      await ends(run);
    }],
    ["stopped on our side with its paths kept: counted, and stays counted", true, true, true, (run) => stopped(run, OURS)],
    ["a dig stopped on our side: counted, and stays counted", false, true, true, (run) => stopped(run, OURS)]
  ];
  it.each(STOPPED_FIRST)("our stop, then their Delete: %s", async (_name, menu, smallCounts, lists, becomes) => {
    const before = await counted();
    const run = await debate();
    if (menu) await keepsPaths(run);
    await link(await question(), run);
    await becomes(run);
    expect(minus(await counted(), before)).toEqual(adds(smallCounts, lists));
    const said = await quota(run);
    await deletes(run);
    expect(minus(await counted(), before)).toEqual(adds(smallCounts, lists));
    expect(await quota(run)).toBe(said);
  }, 120_000);

  const DELETED_FIRST: ReadonlyArray<readonly [string, (runId: string) => Promise<unknown>]> = [
    ["never set up", (run) => endsDeleted(run, "RUN_SETUP_FAILED:DISPATCH")],
    ["its stored paths cannot run", (run) => endsDeleted(run, "PATHS_SET_MISSING")],
    ["its private content is gone", (run) => endsDeleted(run, "RUNNER_EXECUTION_FAILED:PRIVATE_CONTENT_ERASED")],
    ["a failure on our side", (run) => endsDeleted(run, OURS)],
    ["set aside by an update", (run) => endsDeleted(run, "RUN_SET_ASIDE:BACKSTOP", "BACKSTOP")],
    ["one company left when its turn came", (run) => endsDeleted(run, "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", "OWNER_STOPPED")],
    ["ended for good", async (run) => {
      await endsDeleted(run, OURS, "RUN_ENDED");
      await seeded(["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [run]]);
    }]
  ];
  it.each(DELETED_FIRST)("their Delete of a waiting, a running and a re-admitted debate, then its run ends: %s", async (_name, becomes) => {
    const before = await counted();
    const [waiting, running, first] = [await debate(), await debate(), await debate()];
    for (const run of [waiting, running, first]) await link(await question(), run);
    await claimed(running);
    const next = await readmitted(first);
    const all = await counted();
    for (const run of [waiting, running, next]) {
      await deletes(run);
      expect(await counted()).toEqual(all);
      await becomes(run);
      expect(await counted()).toEqual(all);
      expect(await quota(run)).toBe("SOME");
    }
    expect(minus(all, before)).toEqual({ person: 3 * (SMALL + LISTS), member: 3 * (TEAM_SMALL + TEAM_LISTS), memberTotal: 3 * (TEAM_SMALL + TEAM_LISTS), team: 3 * (TEAM_SMALL + TEAM_LISTS) });
  }, 120_000);

  it.each(["RUN_SETUP_FAILED:CANCELLED_BY_PERSON", "RUN_SETUP_FAILED:DELETED_BY_PERSON", "DELETED_BY_PERSON", "RUNNER_EXECUTION_FAILED:DELETED_BY_PERSON"])(
    "a stop that is their own act gives nothing back when a waiver is written with it, and none after it: %s", async (code) => {
      const before = await counted();
      const [withIt, after] = [await debate(), await debate()];
      for (const run of [withIt, after]) await link(await question(), run);
      await setAside(withIt, "BACKSTOP", code);
      await stopped(after, code);
      await recordSpendWaiver(database.pool, after, "OWNER_STOPPED");
      await seeded(["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [after]]);
      const both = { person: 2 * (SMALL + LISTS), member: 2 * (TEAM_SMALL + TEAM_LISTS), memberTotal: 2 * (TEAM_SMALL + TEAM_LISTS), team: 2 * (TEAM_SMALL + TEAM_LISTS) };
      expect(minus(await counted(), before)).toEqual(both);
      expect([await quota(withIt), await quota(after)]).toEqual(["SOME", "SOME"]);
      for (const run of [withIt, after]) await deletes(run);
      expect(minus(await counted(), before)).toEqual(both);
    }, 120_000);

  it("the newest job says whose stop it was: their own act after an earlier stop of ours gives nothing back, though a waiver is written", async () => {
    const before = await counted();
    const run = await debate();
    await link(await question(), run);
    await stopped(run, OURS);
    await setAside(run, "BACKSTOP", "DELETED_BY_PERSON");
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    expect(await quota(run)).toBe("SOME");
  }, 120_000);

  it.each(["their own act", "their Delete while it runs"])("set aside and continued twice, then %s: what the second set-aside gave back stays given back too", async (then) => {
    const before = await counted();
    const tryRef = await question();
    const run = await debate();
    await link(tryRef, run);
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(run, id);
    await small(tryRef, 55);
    await link(tryRef, run);
    await fails(run, id, "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(run, id, 2);
    // Only what is recorded after the second Continue counts.
    await small(tryRef, 7);
    await link(tryRef, run);
    if (then === "their own act") await fails(run, id, "DELETED_BY_PERSON");
    else { await deletes(run); await finishes(id); }
    expect(minus(await counted(), before)).toEqual({ person: 7, member: 0, memberTotal: 0, team: 0 });
  }, 120_000);

  it("set aside, continued and then stopped by their own Delete: the first give-back stays, and what came after it counts", async () => {
    const before = await counted();
    const tryRef = await question();
    const run = await debate();
    await link(tryRef, run);
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(run, id);
    await small(tryRef, 55);
    await link(tryRef, run);
    await fails(run, id, "RUNNER_EXECUTION_FAILED:DELETED_BY_PERSON");
    const after = { person: 55, member: 0, memberTotal: 0, team: 0 };
    expect(minus(await counted(), before)).toEqual(after);
    await deletes(run);
    expect(minus(await counted(), before)).toEqual(after);
  }, 120_000);

  it.each([true, false])("a waiver written after their Delete gives nothing back, though we had stopped the debate before it (chosen paths kept: %s)", async (menu) => {
    const before = await counted();
    const run = await debate();
    if (menu) await keepsPaths(run);
    await link(await question(), run);
    await stopped(run, OURS);
    await deletes(run);
    await recordSpendWaiver(database.pool, run, "BACKSTOP");
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    expect(await quota(run)).toBe("SOME");
  }, 120_000);

  it("their Delete of a finished debate gives nothing back", async () => {
    const before = await counted();
    const run = await debate();
    await link(await question(), run);
    await finishes(await claimed(run));
    await deletes(run);
    expect(minus(await counted(), before)).toEqual(adds(true, true));
  }, 120_000);

  it("a debate set aside, continued, deleted and set aside again keeps the first give-back and gains none", async () => {
    const before = await counted();
    const tryRef = await question();
    const run = await debate();
    await link(tryRef, run);
    await continuesSetAside(run, await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP"));
    // A call recorded after the Continue counts: the set-aside gave back only what came before it.
    await small(tryRef, 55);
    expect(await link(tryRef, run)).toBe(1);
    const after = { person: 55, member: 0, memberTotal: 0, team: 0 };
    expect(minus(await counted(), before)).toEqual(after);
    await deletes(run);
    await endsDeleted(run, "RUN_SET_ASIDE:BACKSTOP", "BACKSTOP");
    expect(minus(await counted(), before)).toEqual(after);
  }, 120_000);

  it("set aside a second time before the Delete, everything stays given back", async () => {
    const before = await counted();
    const tryRef = await question();
    const run = await debate();
    await link(tryRef, run);
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(run, id);
    await small(tryRef, 55);
    await link(tryRef, run);
    await fails(run, id, "RUN_SET_ASIDE:BACKSTOP");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
    await deletes(run);
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("set aside, continued and then ended for good before the Delete, everything stays given back", async () => {
    const before = await counted();
    const tryRef = await question();
    const run = await debate();
    await link(tryRef, run);
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(run, id);
    await small(tryRef, 55);
    await link(tryRef, run);
    await seeded(["UPDATE core.work_item SET state='FAILED', claimed_by=NULL, claim_deadline=NULL, terminal_reason=$2, failed_at=clock_timestamp() WHERE work_item_id=$1", [id, OURS]],
      ["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [run]]);
    expect(minus(await counted(), before)).toEqual(adds(false, false));
    await deletes(run);
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("a failure with no time on record is read as before the Delete, so the person's total never rises", async () => {
    const before = await counted();
    const run = await debate();
    await link(await question(), run);
    const id = await stopped(run, "RUN_SETUP_FAILED:DISPATCH");
    await seeded(["UPDATE core.work_item SET failed_at=NULL WHERE work_item_id=$1", [id]]);
    await deletes(run);
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("a run the site erased is not the person's Delete: a stop of ours after it still gives back", async () => {
    const before = await counted();
    const run = await debate();
    await link(await question(), run);
    await seeded([`INSERT INTO identity.synthesis_check_erasure_binding (request_ref,run_id,owner_ref,audit_id,audit_actor_ref,audit_target_ref,created_at)
      VALUES (gen_random_uuid(),$1,$2,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp())`, [run, owner.ownerRef]],
    ["INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES (gen_random_uuid(),$1,$2,clock_timestamp(),'{}')", [owner.userId, run]]);
    await endsDeleted(run, "RUN_SETUP_FAILED:DISPATCH");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);
});

describe("0277 a debate re-admitted as a new run", () => {
  it("is read by its newest run: a stop of the new run gives everything back, though its calls are linked to the old one; the older readers never do", async () => {
    const before = await counted();
    const olderBefore = await older();
    const first = await debate();
    expect(await link(await question(), first)).toBe(4);
    const second = await readmitted(first);
    const third = await readmitted(second);
    const id = await claimed(third);
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    for (const run of [first, second, third]) expect(await quota(run)).toBe("SOME");
    // The older question knows only the run it is asked about, so it says nothing was used while the calls still count.
    expect(await olderQuota(third)).toBe("NONE");
    await fails(third, id, "RUN_SETUP_FAILED:PLAN_CHANGED");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
    for (const run of [first, second, third]) expect(await quota(run)).toBe("NONE");
    expect((await older()).lists - olderBefore.lists).toBe(LISTS);
  }, 120_000);

  it.each([
    ["set aside", false, false, (run: string) => setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP")],
    ["finished", true, true, async (run: string) => finishes(await claimed(run))],
    ["stopped on our side with its paths kept", true, true, async (run: string) => { await keepsPaths(run); await stopped(run, OURS); }]
  ] as const)("the new run %s", async (_name, smallCounts, lists, becomes) => {
    const before = await counted();
    const first = await debate();
    await link(await question(), first);
    await becomes(await readmitted(first));
    expect(minus(await counted(), before)).toEqual(adds(smallCounts, lists));
  }, 120_000);

  it("a stand-in run that failed before it superseded the waiting debate changes nothing for it", async () => {
    const before = await counted();
    const waiting = await debate();
    await link(await question(), waiting);
    await stopped(await debate(), "RUN_SETUP_FAILED:READMISSION");
    expect(minus(await counted(), before)).toEqual(adds(true, true));
  }, 120_000);
});

describe("0277 the question goes back to the person and is started again", () => {
  /** A question whose first debate the person took back, given to a second one. */
  async function secondStart(readmit = false): Promise<Readonly<{ before: Counted; first: string; second: string; tryRef: string }>> {
    const before = await counted();
    const tryRef = await question();
    const first = await debate();
    expect(await link(tryRef, first)).toBe(4);
    await stopped(readmit ? await readmitted(first) : first, CANCELLED);
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    const second = await debate();
    expect(await link(tryRef, second)).toBe(4);
    return { before, first, second, tryRef };
  }

  it("0168's readers would give the path list back after the person's own cancel; the new ones do not", async () => {
    const olderBefore = await older();
    const before = await counted();
    const run = await debate();
    await link(await question(), run);
    await stopped(run, CANCELLED);
    const olderAfter = await older();
    // The older readers: the lists are gone from the person's and the team member's totals, the small calls still in.
    expect([olderAfter.lists - olderBefore.lists, olderAfter.small - olderBefore.small, olderAfter.member - olderBefore.member]).toEqual([0, SMALL, TEAM_SMALL]);
    expect(await quota(run)).toBe("SOME");
    // The new ones count both, and the team member's correction adds the lists again.
    expect(minus(await counted(), before)).toEqual(adds(true, true));
  }, 120_000);

  it("0168's readers give the path list of a dig that stopped at the person's own quota back; the new ones do not", async () => {
    const [olderBefore, before] = [await older(), await counted()];
    const run = await debate();
    await link(await question(), run);
    await stopped(run, "PERSON_ALLOWANCE_REACHED");
    const olderAfter = await older();
    expect([olderAfter.lists - olderBefore.lists, olderAfter.small - olderBefore.small, olderAfter.member - olderBefore.member]).toEqual([0, SMALL, TEAM_SMALL]);
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    expect(await quota(run)).toBe("SOME");
  }, 120_000);

  it("a second debate we stop gives everything back; one that finishes does not", async () => {
    const stoppedOne = await secondStart();
    await setAside(stoppedOne.second, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    expect(minus(await counted(), stoppedOne.before)).toEqual(adds(false, false));
    expect([await quota(stoppedOne.first), await quota(stoppedOne.second)]).toEqual(["NONE", "NONE"]);
    const finishedOne = await secondStart();
    await finishes(await claimed(finishedOne.second));
    expect(minus(await counted(), finishedOne.before)).toEqual(adds(true, true));
    // The calls are the second debate's now.
    expect([await quota(finishedOne.first), await quota(finishedOne.second)]).toEqual(["NONE", "SOME"]);
  }, 120_000);

  it("also when the first debate had been re-admitted before the person took it back, and the second was re-admitted before we stopped it", async () => {
    const { before, second } = await secondStart(true);
    await stopped(await readmitted(second), "RUN_SETUP_FAILED:FUNDING_ENDED");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("taken back twice, the third debate decides; each link is kept, and the newest counts", async () => {
    const { before, first, second, tryRef } = await secondStart();
    await stopped(second, CANCELLED);
    const third = await debate();
    expect(await link(tryRef, third)).toBe(4);
    await setAside(third, "OWNER_STOPPED", "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
    const rows = (await database.pool.query<{ link_no: number; run_id: string }>(`SELECT l.link_no, l.run_id::text FROM identity.before_start_link l
      JOIN identity.ask_clarify_try t USING (charge_id) WHERE t.try_ref=$1 ORDER BY l.charge_id, l.link_no`, [tryRef])).rows;
    expect(rows).toEqual([first, second, third, first, second, third].map((run_id, at) => ({ link_no: at % 3 + 1, run_id })));
  }, 120_000);

  it("a call we had given back before the person took its debate back is not moved: it stays given back, whatever the next debate does", async () => {
    const before = await counted();
    const tryRef = await question();
    const first = await debate();
    await link(tryRef, first);
    const id = await setAside(first, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(first, id);
    // Recorded after the Continue, so it counts, and it is the only call the next debate may take over.
    await small(tryRef, 55);
    await link(tryRef, first);
    await fails(first, id, CANCELLED);
    const only = { person: 55, member: 0, memberTotal: 0, team: 0 };
    expect(minus(await counted(), before)).toEqual(only);
    const second = await debate();
    expect(await link(tryRef, second)).toBe(1);
    expect(minus(await counted(), before)).toEqual(only);
    await finishes(await claimed(second));
    expect(minus(await counted(), before)).toEqual(only);
    expect([await quota(first), await quota(second)]).toEqual(["NONE", "SOME"]);
  }, 120_000);

  it("a call given back on the run a waiting debate was moved to is not moved to the next debate either", async () => {
    const before = await counted();
    const tryRef = await question();
    const first = await debate();
    await link(tryRef, first);
    const moved = await readmitted(first);
    const id = await setAside(moved, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    await continuesSetAside(moved, id);
    await fails(moved, id, CANCELLED);
    expect(minus(await counted(), before)).toEqual(adds(false, false));
    const second = await debate();
    expect(await link(tryRef, second)).toBe(0);
    await finishes(await claimed(second));
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("a call another debate used is never moved: that debate finished, so a stop of the next one from the same question gives nothing back", async () => {
    const before = await counted();
    const tryRef = await question();
    const [first, second] = [await debate(), await debate()];
    await link(tryRef, first);
    await finishes(await claimed(first));
    expect(await link(tryRef, second)).toBe(0);
    await stopped(second, "RUN_SETUP_FAILED:DISPATCH");
    expect(minus(await counted(), before)).toEqual(adds(true, true));
    expect([await quota(first), await quota(second)]).toEqual(["SOME", "NONE"]);
  }, 120_000);

  it("calls given back stay given back when the person asks the same question again and that debate finishes", async () => {
    const before = await counted();
    const tryRef = await question();
    const [first, second] = [await debate(), await debate()];
    await link(tryRef, first);
    await stopped(first, "RUN_SETUP_FAILED:CHOICE_UNAVAILABLE");
    expect(await link(tryRef, second)).toBe(0);
    await finishes(await claimed(second));
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);
});

describe("0277 the link", () => {
  it("takes a call recorded after Start when it is asked again for the same debate, and gives a cancelled debate its own calls only once", async () => {
    const before = await counted();
    const tryRef = await question();
    const run = await debate();
    expect(await link(tryRef, run)).toBe(4);
    expect(await link(tryRef, run)).toBe(0);
    await small(tryRef, 55);
    expect(await link(tryRef, run)).toBe(1);
    await stopped(run, CANCELLED);
    expect(await link(tryRef, run)).toBe(0);
    const again = await debate();
    expect(await link(tryRef, again)).toBe(5);
    await stopped(again, "RUN_SETUP_FAILED:DISPATCH");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("also takes a path list 0165's own link gave to its first debate, and one it has not", async () => {
    const before = await counted();
    const tryRef = await question();
    const [first, second] = [await debate(), await debate()];
    expect(await linkPreStartTry(personal, { ownerRef: owner.ownerRef, tryRef, runId: first })).toBe(2);
    expect(await link(tryRef, first)).toBe(2);
    await stopped(first, CANCELLED);
    expect(await link(tryRef, second)).toBe(4);
    await stopped(second, "RUN_SETUP_FAILED:DISPATCH");
    expect(minus(await counted(), before)).toEqual(adds(false, false));
  }, 120_000);

  it("two Starts of one question at the same moment share nothing: each call goes to one of them", async () => {
    const tryRef = await question();
    const runs = [await debate(), await debate()];
    const given = await Promise.all(runs.map((run) => link(tryRef, run)));
    expect([...given].sort()).toEqual([0, 4]);
    // The same after a cancel, when both would take over the same calls.
    await stopped(runs[given.indexOf(4)]!, CANCELLED);
    const next = [await debate(), await debate()];
    expect((await Promise.all(next.map((run) => link(tryRef, run)))).sort()).toEqual([0, 4]);
  }, 120_000);

  it("answers the person's own connection only, for their own debate only, by its exact reference", async () => {
    const tryRef = await question();
    const run = await debate();
    expect(await refused(() => link(tryRef, run, stranger))).toEqual(MISMATCH);
    expect(await refused(() => link(tryRef, run, api))).toEqual(MISMATCH);
    // The other person, on their own connection: the debate is not theirs, so nothing is given.
    expect(await link(tryRef, run, stranger, other.ownerRef)).toBe(0);
    expect(await link(tryRef, randomUUID())).toBe(0);
    expect(await link(newTry(), run)).toBe(0);
    for (const bad of [tryRef.toUpperCase(), "Should the town build a pier?", ""]) {
      expect(await refused(() => link(bad, run)), bad).toEqual({ code: "23514", message: "BEFORE_START_TRY_INVALID" });
    }
    expect(await link(tryRef, run)).toBe(4);
  }, 120_000);

  it("never gives a person's own calls to another person's debate, so a stop of that debate gives them nothing back", async () => {
    const tryRef = newTry();
    await small(tryRef, 88, false, other.ownerRef);
    const theirs = async () => number(stranger, "identity.read_before_start_spent($1,$2,$3)", [other.ownerRef, ...now()]);
    const before = await theirs();
    const run = await debate();
    expect(await link(tryRef, run, stranger, other.ownerRef)).toBe(0);
    await stopped(run, "RUN_SETUP_FAILED:DISPATCH");
    expect(await theirs()).toBe(before);
    expect(await number(database.pool, "SELECT count(*) FROM identity.before_start_link AS link JOIN identity.ask_clarify_try AS t USING (charge_id) WHERE t.try_ref=$1", [tryRef])).toBe(0);
  }, 120_000);

  it("never gives a person another person's calls, though both used one reference", async () => {
    const tryRef = await question();
    await small(tryRef, 88, false, other.ownerRef);
    const run = await debate();
    expect(await link(tryRef, run)).toBe(4);
    expect(await number(database.pool, "SELECT count(*) FROM identity.before_start_link WHERE owner_ref=$1", [other.ownerRef])).toBe(0);
  }, 120_000);
});

describe("0277 when a call was made decides where its give-back counts", () => {
  it("an ended month goes down by the call, the current one does not move, and a later Continue never brings it back", async () => {
    const at = new Date(Date.now() - 45 * 86_400_000);
    const past: Window = [new Date(at.getTime() - 60_000), new Date(at.getTime() + 60_000)];
    const tryRef = newTry();
    const [smallId, listId, teamId] = [randomUUID(), randomUUID(), randomUUID()];
    await seeded(["INSERT INTO identity.ask_clarify_charge (charge_id,owner_ref,funding_kind,charge_micros,recorded_at) VALUES ($1,$2,'SUBSCRIPTION',$3,$4)", [smallId, owner.ownerRef, SMALL, at]],
      ["INSERT INTO identity.ask_clarify_try (charge_id,owner_ref,try_ref) VALUES ($1,$2,$3)", [smallId, owner.ownerRef, tryRef]],
      [`INSERT INTO identity.ask_clarify_charge (charge_id,owner_ref,funding_kind,internal_grant_id,internal_grant_event_id,charge_micros,recorded_at)
        VALUES ($1,$2,'INTERNAL',$3,$4,$5,$6)`, [teamId, owner.ownerRef, grant.grantId, grant.grantEventId, TEAM_SMALL, at]],
      ["INSERT INTO identity.ask_clarify_try (charge_id,owner_ref,try_ref) VALUES ($1,$2,$3)", [teamId, owner.ownerRef, tryRef]],
      ["INSERT INTO identity.pre_start_charge (charge_id,owner_ref,kind,funding_kind,charge_micros,recorded_at) VALUES ($1,$2,'LIST','SUBSCRIPTION',$3,$4)", [listId, owner.ownerRef, LISTS, at]],
      ["INSERT INTO identity.pre_start_try (charge_id,owner_ref,try_ref) VALUES ($1,$2,$3)", [listId, owner.ownerRef, tryRef]]);
    const run = await debate();
    expect(await link(tryRef, run)).toBe(3);
    const current = await counted();
    expect((await counted(past)).person).toBe(SMALL + LISTS);
    // The window's edges, as the older readers': its first instant in, its last out.
    expect((await counted([new Date(at.getTime() - 60_000), at])).person).toBe(0);
    expect((await counted([at, new Date(at.getTime() + 1)])).person).toBe(SMALL + LISTS);
    const id = await setAside(run, "BACKSTOP", "RUN_SET_ASIDE:BACKSTOP");
    expect((await counted(past)).person).toBe(0);
    await continuesSetAside(run, id);
    expect((await counted(past)).person).toBe(0);
    await finishes(id);
    expect((await counted(past)).person).toBe(0);
    // A team member's whole grant has no month: it goes down by the old call too, and only it does.
    expect(minus(await counted(), current)).toEqual({ person: 0, member: 0, memberTotal: -TEAM_SMALL, team: 0 });
  }, 120_000);

  it("a team member's give-back is read for the grant and for the event asked about, each its own", async () => {
    const tryRef = newTry();
    const [earlier, chargeId] = [randomUUID(), randomUUID()];
    // A call paid under an earlier event of the same grant, beside one under the event of today.
    await small(tryRef, TEAM_SMALL, true);
    await seeded([`INSERT INTO identity.ask_clarify_charge (charge_id,owner_ref,funding_kind,internal_grant_id,internal_grant_event_id,charge_micros)
      VALUES ($1,$2,'INTERNAL',$3,$4,77)`, [chargeId, owner.ownerRef, grant.grantId, earlier]],
    ["INSERT INTO identity.ask_clarify_try (charge_id,owner_ref,try_ref) VALUES ($1,$2,$3)", [chargeId, owner.ownerRef, tryRef]]);
    const back = async (grantId: string, eventId: string, whole: boolean) =>
      number(personal, "identity.read_before_start_given_back($1,$2,$3,$4,$5,$6)", [owner.ownerRef, grantId, eventId, ...now(), whole]);
    const all = async () => [await back(grant.grantId, grant.grantEventId, false), await back(grant.grantId, grant.grantEventId, true),
      await back(grant.grantId, earlier, false), await back(grant.grantId, earlier, true), await back(randomUUID(), grant.grantEventId, true)];
    const before = await all();
    const run = await debate();
    expect(await link(tryRef, run)).toBe(2);
    await stopped(run, "RUN_SETUP_FAILED:DISPATCH");
    expect((await all()).map((value, at) => value - before[at]!)).toEqual([TEAM_SMALL, TEAM_SMALL, 77, 77, 0]);
  }, 120_000);

  it("the site's day keeps every call", async () => {
    const day = () => number(database.pool, "SELECT coalesce(sum(charge_micros),0) FROM ledger.model_spend WHERE run_id IS NULL AND spend_source IN ('ASK_CLARIFY','PRE_START')", []);
    const before = await day();
    const run = await debate();
    await link(await question(), run);
    await stopped(run, "RUN_SETUP_FAILED:DISPATCH");
    expect(await day() - before).toBe(SMALL + LISTS + TEAM_SMALL + TEAM_LISTS);
  }, 120_000);
});

/**
 * Random histories of one question whose first calls were made in a month that has ended. After every event each total of the person and of the
 * team member, over the ended month, over the days since and whole, is at most what it was: only a new call adds to one, exactly itself.
 */
describe("0277 a month that has ended may be lowered by a give-back of ours, never raised", () => {
  const SEED = 20_261_223, HISTORIES = 600;
  const BOUNDARY = 20 * 86_400_000;
  const FINAL = ["RUN_SETUP_FAILED:DISPATCH", "RUN_SETUP_FAILED:PLAN_CHANGED", "PATHS_SET_MISSING"];
  const CONTINUABLE = [OURS, "PERSON_ALLOWANCE_REACHED", "RUN_SET_ASIDE:BACKSTOP", "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:BACKSTOP"];
  const MOVES = ["call", "start", "start", "link", "readmit", "cancel", "stop", "stop", "stop", "final", "their stop", "continue", "continue", "continue", "finish", "end", "delete"] as const;
  type Story = { run: string; menu: boolean; item: string | null; state: "WAITING" | "OPEN" | "FAILED" | "OVER"; reason: string; deleted: boolean; reopened: number };

  it(`over ${HISTORIES} random histories with the month's end inside`, async () => {
    let state = SEED;
    // mulberry32: the same histories on every run.
    const random = (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const seen = new Map<string, number>();
    let lowered = 0;
    for (let history = 0; history < HISTORIES; history += 1) {
      const who = await plainAccount();
      const [grantId, eventId, tryRef] = [randomUUID(), randomUUID(), newTry()];
      const stories: Story[] = [];
      const log: string[] = [];
      const call = async (ended: boolean): Promise<Readonly<{ team: boolean; micros: number }>> => {
        const [lists, team, micros, id] = [random() < 0.5, random() < 0.4, 1 + Math.floor(random() * 999), randomUUID()];
        const kind = lists ? "pre_start" : "ask_clarify";
        await seeded([`INSERT INTO identity.${kind}_charge (charge_id,owner_ref,${lists ? "kind," : ""}funding_kind,internal_grant_id,internal_grant_event_id,charge_micros,recorded_at)
          VALUES ($1,$2,${lists ? "'LIST'," : ""}$3,$4,$5,$6,clock_timestamp()-make_interval(days => $7))`,
        [id, who.ownerRef, team ? "INTERNAL" : "SUBSCRIPTION", team ? grantId : null, team ? eventId : null, micros, ended ? 40 : 0]],
        [`INSERT INTO identity.${kind}_try (charge_id,owner_ref,try_ref) VALUES ($1,$2,$3)`, [id, who.ownerRef, tryRef]]);
        log.push(`call ${kind}${team ? " team" : ""}${ended ? " ended month" : ""} ${micros}`);
        return { team, micros };
      };
      const made = async (menu: boolean): Promise<string> => {
        const run = randomUUID();
        await seeded(["INSERT INTO core.run_ownership_event (run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [run, who.ownerRef]]);
        if (menu) await keepsPaths(run);
        return run;
      };
      const linked = (story: Story) => link(tryRef, story.run, runner, who.ownerRef);
      const fail = async (story: Story, reason: string, waived = reason.includes("RUN_SET_ASIDE:")): Promise<void> => {
        story.item ??= await claimed(story.run);
        await seeded(["UPDATE core.work_item SET state='FAILED', claimed_by=NULL, claim_deadline=NULL, terminal_reason=$2, failed_at=clock_timestamp() WHERE work_item_id=$1", [story.item, reason]],
          ...(waived ? [["INSERT INTO ledger.model_spend_waiver (run_id,reason) VALUES ($1,'BACKSTOP') ON CONFLICT (run_id) DO NOTHING", [story.run]] as const] : []));
        [story.state, story.reason] = ["FAILED", reason];
      };
      const totals = async (): Promise<readonly number[]> => {
        const [start, split, end] = [new Date(0), new Date(Date.now() - BOUNDARY), new Date(Date.now() + 60_000)];
        const read: number[] = [];
        for (const [from, to] of [[start, split], [split, end], [start, end]] as const) {
          read.push(await number(runner, "identity.read_before_start_spent($1,$2,$3)", [who.ownerRef, from, to]),
            await number(runner, "billing.read_internal_grant_spent($1,$2,$3,$4,$5,false) - identity.read_before_start_given_back($1,$2,$3,$4,$5,false)", [who.ownerRef, grantId, eventId, from, to]));
        }
        read.push(await number(runner, "billing.read_internal_grant_spent($1,$2,$3,$4,$5,true) - identity.read_before_start_given_back($1,$2,$3,$4,$5,true)", [who.ownerRef, grantId, eventId, start, split]));
        return read;
      };
      const first = 2 + Math.floor(random() * 3);
      for (let at = 0; at < first; at += 1) await call(at < 2);
      let last = await totals();
      // An event that cannot happen to the debate as it stands is passed over and is no step.
      const steps = 6 + Math.floor(random() * 9);
      for (let step = 0; step < steps;) {
        const move = pick(MOVES);
        const story = stories.length === 0 ? null : pick(stories);
        // What the event adds to [person ended, member ended, person since, member since, person whole, member whole, grant whole].
        let added = [0, 0, 0, 0, 0, 0, 0];
        if (move === "call") {
          const { team, micros } = await call(false);
          added = team ? [0, 0, 0, micros, 0, micros, micros] : [0, 0, micros, 0, micros, 0, 0];
        } else if (move === "start") {
          if (stories.length === 3) continue;
          const menu = random() < 0.5;
          const next: Story = { run: await made(menu), menu, item: null, state: "WAITING", reason: "", deleted: false, reopened: 0 };
          stories.push(next);
          log.push(`start ${stories.length} takes ${await linked(next)}`);
        } else if (story === null) continue;
        else {
          const name = `${move} ${stories.indexOf(story) + 1}`;
          const [live, open] = [!story.deleted, story.state === "WAITING" || story.state === "OPEN"];
          if (move === "link") log.push(`${name} takes ${await linked(story)}`);
          else if (move === "readmit" && live && story.state === "WAITING" && story.item === null) {
            const next = await made(story.menu);
            await seeded(["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [story.run, next]]);
            story.run = next;
          } else if (move === "cancel" && live && open) await fail(story, CANCELLED);
          else if (move === "stop" && open) { await fail(story, pick(CONTINUABLE)); log.push(story.reason); }
          else if (move === "final" && open) { await fail(story, pick(FINAL)); log.push(story.reason); }
          else if (move === "their stop" && open) await fail(story, "DELETED_BY_PERSON", random() < 0.5);
          else if (move === "finish" && open) { await finishes(story.item ??= await claimed(story.run)); story.state = "OVER"; }
          else if (move === "continue" && live && story.state === "FAILED" && CONTINUABLE.includes(story.reason)) {
            story.reopened += 1;
            await seeded(["UPDATE core.work_item SET state='CLAIMED', terminal_reason=NULL, claimed_by=$2, claim_deadline=clock_timestamp()+interval '5 minutes' WHERE work_item_id=$1", [story.item, WORKER]],
              ...(story.reason.includes("RUN_SET_ASIDE:") ? [["INSERT INTO ledger.set_aside_continue (work_item_id,reopen_no,run_id) VALUES ($1,$2,$3)", [story.item, story.reopened, story.run]] as const] : []));
            story.state = "OPEN";
          } else if (move === "end" && live && story.state === "FAILED" && story.reason === OURS) {
            await seeded(["INSERT INTO ledger.model_spend_waiver (run_id,reason) VALUES ($1,'RUN_ENDED') ON CONFLICT (run_id) DO NOTHING", [story.run]], ["INSERT INTO ledger.run_end_waiver (run_id) VALUES ($1)", [story.run]]);
            story.state = "OVER";
          } else if (move === "delete" && live) {
            await seeded([`INSERT INTO identity.private_erasure_audit_binding (request_ref,user_id,session_id,run_id,grant_id,audit_id,audit_actor_ref,audit_target_ref,created_at)
              VALUES (gen_random_uuid(),$1,gen_random_uuid(),$2,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp())`, [who.userId, story.run]]);
            story.deleted = true;
          } else continue;
          log.push(name);
        }
        step += 1;
        seen.set(move, (seen.get(move) ?? 0) + 1);
        const next = await totals();
        for (const [at, value] of next.entries()) {
          const story = `history ${history}, total ${at}: ${log.join("; ")}`;
          expect(value, story).toBeGreaterThanOrEqual(0);
          expect(value, story).toBeLessThanOrEqual(last[at]! + added[at]!);
          if (move === "call") expect(value, story).toBe(last[at]! + added[at]!);
        }
        if (next[0]! < last[0]! || next[1]! < last[1]!) lowered += 1;
        last = next;
      }
    }
    // Every kind of event happened many times, and an ended month was lowered many times: the rule was tried, not passed by.
    for (const move of new Set(MOVES)) expect(seen.get(move) ?? 0, move).toBeGreaterThan(9);
    expect(lowered).toBeGreaterThan(30);
  }, 900_000);
});

describe("0277 who may do what", () => {
  it("each function is a definer callable by its one role; no login touches a table", async () => {
    const roles = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker",
      "debateai_content_provision", "debateai_rls_all_accounts", "debateai_staff_security_owner"];
    const inherits = (await database.pool.query<{ role: string }>("SELECT rolname AS role FROM pg_roles WHERE rolname=ANY($1) AND pg_has_role(rolname,'debateai_runtime','USAGE')", [roles])).rows.map(({ role }) => role);
    for (const [signature, caller] of Object.entries(CALLERS)) {
      const made = (await database.pool.query<{ definer: boolean; config: string[]; owner: string }>(
        "SELECT prosecdef AS definer, proconfig AS config, pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid=$1::regprocedure", [signature])).rows[0]!;
      expect([made.definer, made.config], signature).toEqual([true, ["search_path=pg_catalog"]]);
      for (const role of roles) {
        const may = (await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok;
        expect(may, `${role} ${signature}`).toBe(role === caller || role === made.owner || (caller === "debateai_runtime" && inherits.includes(role)));
      }
      expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege('public',$1,'EXECUTE') AS ok", [signature])).rows[0]!.ok, signature).toBe(false);
    }
    for (const table of TABLES) {
      for (const role of roles.slice(0, -1)) {
        expect((await database.pool.query<{ ok: boolean }>("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS ok", [role, table])).rows[0]!.ok, `${role} ${table}`).toBe(false);
      }
      expect((await refused(() => system.query(`SELECT * FROM ${table}`)))?.code).toBe("42501");
    }
  }, 120_000);

  it("a request login cannot record a call, and cannot read another person's", async () => {
    const write = (pool: Pool) => refused(() => pool.query("SELECT identity.record_ask_clarify_try_charge($1,$2,NULL,NULL,$3,$4::date,1,1,1,$5)",
      [randomUUID(), owner.ownerRef, ASK_CLARIFY_SPEND_REF, today(), newTry()]));
    expect((await write(personal))?.code).toBe("42501");
    expect((await write(api))?.code).toBe("42501");
    const [from, to] = now();
    for (const pool of [stranger, api]) {
      expect(await refused(() => pool.query("SELECT identity.read_before_start_spent($1,$2,$3)", [owner.ownerRef, from, to]))).toEqual(MISMATCH);
      expect(await refused(() => pool.query("SELECT identity.read_before_start_given_back($1,$2,$3,$4,$5,true)", [owner.ownerRef, grant.grantId, grant.grantEventId, from, to]))).toEqual(MISMATCH);
    }
    const run = await debate();
    await link(await question(), run);
    expect([await quota(run), await quota(run, stranger), await quota(run, stranger, other.ownerRef), await quota(run, api), await quota(randomUUID())]).toEqual(["SOME", null, null, null, null]);
    // A login that holds the cross-account marker reads a person's windows for their debates, as the runner does today.
    expect(await number(runner, "identity.read_before_start_spent($1,$2,$3)", [owner.ownerRef, from, to])).toBeGreaterThan(0);
  }, 120_000);

  it("the writer refuses a reference that is not a keyed hash, writes nothing then, names nobody who is gone, and puts a grant that is not the person's on their own plan", async () => {
    const write = (id: string, of: string, tryRef: string, grantId: string | null = null, eventId: string | null = null) =>
      system.query<{ outcome: string }>("SELECT identity.record_ask_clarify_try_charge($1,$2,$3,$4,$5,$6::date,11,1,1,$7) AS outcome", [id, of, grantId, eventId, ASK_CLARIFY_SPEND_REF, today(), tryRef]);
    const rows = async (id: string) => [await number(database.pool, "SELECT count(*) FROM ledger.model_spend WHERE spend_id=$1", [id]),
      await number(database.pool, "SELECT count(*) FROM identity.ask_clarify_charge WHERE charge_id=$1", [id]), await number(database.pool, "SELECT count(*) FROM identity.ask_clarify_try WHERE charge_id=$1", [id])];
    for (const bad of ["Should the town build a pier?", newTry().toUpperCase(), newTry().slice(1)]) {
      const id = randomUUID();
      expect(await refused(() => write(id, owner.ownerRef, bad)), bad).toEqual({ code: "23514", message: "BEFORE_START_TRY_INVALID" });
      expect(await rows(id)).toEqual([0, 0, 0]);
    }
    const gone = randomUUID();
    expect((await write(gone, randomUUID(), newTry())).rows[0]!.outcome).toBe("GONE");
    expect(await rows(gone)).toEqual([1, 0, 0]);
    const theirs = randomUUID();
    expect((await write(theirs, other.ownerRef, newTry(), grant.grantId, grant.grantEventId)).rows[0]!.outcome).toBe("RECORDED");
    expect((await database.pool.query("SELECT funding_kind FROM identity.ask_clarify_charge WHERE charge_id=$1", [theirs])).rows).toEqual([{ funding_kind: "SUBSCRIPTION" }]);
    expect(await rows(theirs)).toEqual([1, 1, 1]);
  }, 120_000);

  it("both tables hold ids and times only, are append-only, and leave with their account", async () => {
    const columns = (await database.pool.query<{ name: string }>(`SELECT attrelid::regclass::text||'.'||attname||':'||format_type(atttypid,atttypmod) AS name FROM pg_attribute
      WHERE attrelid=ANY($1::regclass[]) AND attnum>0 AND NOT attisdropped ORDER BY attrelid::regclass::text, attnum`, [TABLES])).rows.map(({ name }) => name);
    expect(columns).toEqual(["identity.ask_clarify_try.charge_id:uuid", "identity.ask_clarify_try.owner_ref:uuid", "identity.ask_clarify_try.try_ref:text",
      "identity.before_start_link.charge_id:uuid", "identity.before_start_link.link_no:integer", "identity.before_start_link.owner_ref:uuid", "identity.before_start_link.run_id:uuid",
      "identity.before_start_link.linked_at:timestamp with time zone"]);
    const leaving = await plainAccount();
    const chargeId = await small(newTry(), 11, false, leaving.ownerRef);
    await database.pool.query("INSERT INTO identity.before_start_link (charge_id,link_no,owner_ref,run_id) VALUES ($1,1,$2,$3)", [chargeId, leaving.ownerRef, randomUUID()]);
    for (const table of TABLES) {
      for (const sql of [`UPDATE ${table} SET owner_ref=owner_ref WHERE charge_id=$1`, `DELETE FROM ${table} WHERE charge_id=$1`]) {
        expect(await refused(() => database.pool.query(sql, [chargeId])), sql).toEqual({ code: "55000", message: "BEFORE_START_APPEND_ONLY" });
      }
      expect(await refused(() => database.pool.query(`TRUNCATE ${table}`)), table).not.toBeNull();
    }
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    for (const table of [...TABLES, "identity.ask_clarify_charge"]) expect(await number(database.pool, `SELECT count(*) FROM ${table} WHERE charge_id=$1`, [chargeId]), table).toBe(0);
    expect(await number(database.pool, "SELECT count(*) FROM ledger.model_spend WHERE spend_id=$1", [chargeId])).toBe(1);
  }, 120_000);

  it("applies a second time over itself and keeps what was written", async () => {
    const before = await counted();
    await database.pool.query(await readFile(new URL("../../migrations/0277_before_start_link.sql", import.meta.url), "utf8"));
    expect(await counted()).toEqual(before);
    await migrate(database.pool);
  }, 120_000);
});
