// tests/integration/run-expected-figure-0243.test.ts
// Migration 0243 on real PostgreSQL: the expected figure each debate or dig was asked with, written once with its hold. Every row is
// written by the code that writes it in the product (the room's spend store, on the API's system login, inside a transaction), read by
// the waiting line on the same login, by the person on the API's request login inside their own request, and forgotten on the erasure
// login. The debates are the story suites' encrypted runs; the Owner's comparison is read through its body, the door being TEAM_GRANT's.
// The estimator's reads (a kind's finished runs, each with its own work, and the recent answered calls) are read on the system login
// through the product's own sources. The conditions set elsewhere in the product (a charge scope, a dig's mark, a waived call, a call's ledger row) are
// set on their rows, their checks set aside for those rows. Data is made up.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, type Pool } from "@debateai/db";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresCallChargeSource, PostgresExpectedRunSampleSource, PostgresModelSpendStore, type ExpectedFigure, type ExpectedKindFamily } from "@debateai/budget";
import { RunRepository } from "@debateai/db";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FUNCTIONS = ["ledger.reject_run_expected_figure_update()",
  "ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)",
  "ledger.read_run_expected_high(uuid)", "ledger.run_own_work_micros(uuid)", "ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])",
  "ledger.read_expected_call_charges(date,integer)", "ledger.read_own_run_expected(uuid,uuid)", "ledger.read_expected_comparison(integer,integer)",
  "staff.read_expected_comparison(jsonb,text,integer,integer)", "identity.forget_erased_debate_expected_figure(uuid)"] as const;
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
const MAY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)": ["debateai_rls_all_accounts"],
  "ledger.read_run_expected_high(uuid)": ["debateai_rls_all_accounts"],
  "ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])": ["debateai_rls_all_accounts"],
  "ledger.read_expected_call_charges(date,integer)": ["debateai_rls_all_accounts"],
  "ledger.read_own_run_expected(uuid,uuid)": ["debateai_billing_runtime"],
  "staff.read_expected_comparison(jsonb,text,integer,integer)": ["debateai_billing_runtime"],
  "identity.forget_erased_debate_expected_figure(uuid)": ["debateai_erasure_runtime"]
});

/** A made-up FIRST figure and its shares of a month and a day, as the room shows them. */
const FIRST: ExpectedFigure = Object.freeze({ typicalMicros: 22_000, lowMicros: 16_500, highMicros: 39_600, basis: "FIRST", measuredRuns: 0 });
const SHOWN = Object.freeze({ monthPermille: 2, monthLowPermille: 2, monthHighPermille: 4, day: Object.freeze({ permille: 22, lowPermille: 17, highPermille: 40 }) });

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let ownerToken: string;
let other: RlsTestAccount;
/** The API's system login (the room's decision pool), the request login, the erasure login. */
let system: Pool;
let request: Pool;
let erasure: Pool;

/** One transaction on the system login, as the room's decision writes the hold: the figure stored on it. */
async function record(runId: string, figure: ExpectedFigure, share: Parameters<PostgresModelSpendStore["recordExpectedFigure"]>[1]["share"]): Promise<void> {
  const client = await system.connect();
  try {
    await client.query("BEGIN");
    await new PostgresModelSpendStore(system).recordExpectedFigure(client, { runId, figure, share });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function readHigh(runId: string): Promise<number | null> {
  const client = await system.connect();
  try {
    return await new PostgresModelSpendStore(system).readExpectedHighMicros(client, runId);
  } finally {
    client.release();
  }
}

const readOwn = (token: string, ownerRef: string, runId: string) => inAccountRequest(token, async () =>
  (await request.query<{ shown: unknown }>("SELECT ledger.read_own_run_expected($1::uuid,$2::uuid) AS shown", [ownerRef, runId])).rows[0]!.shown);

const debate = (label: string) => createEncryptedStoryRun(database.pool, owner, `expected figure ${label} ${randomUUID()}`);

/** Rows the product writes elsewhere, written as the superuser with their checks set aside for them alone. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } finally {
    seed.release();
  }
}

/** The debate's charges counted against `ownerRef`'s subscription (0084's charge scope), as the room's start pins it. */
const pinned = (runId: string, ownerRef: string) => seeded([[`INSERT INTO billing.run_charge_scope
  (run_id, owner_ref, plan_id, entitlement_event_id, admitted_at, funding_kind) VALUES ($1,$2,'PLUS',$3,clock_timestamp(),'SUBSCRIPTION')`,
  [runId, ownerRef, randomUUID()]]]);

const HOUR = 3_600_000;
/** The family every estimator case below asks about, and the run settings it is asked with. */
const FAMILY: ExpectedKindFamily = Object.freeze({ planTier: "premium", panel: "plus", depth: 1, depthMode: "adaptive", scrutiny: "deep",
  answerLength: "detailed", web: false, origin: "START" });

/** A legacy asker's settled run of the family: its receipt names its paths and where they came from; a dig is marked as the product marks one. */
async function settledRun(input: Readonly<{ paths: number; pathsSource: "MENU" | "RUN_BUILT" | "DIG_PICKS"; dig: boolean; scrutiny?: string;
  depth?: number }>): Promise<string> {
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: "Does the expected figure read a dig as a dig?", principal: { kind: "legacy", legacyAskerId: `expected:${randomUUID()}` },
    sessionId: randomUUID(), callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
    tierProvenanceRef: "asker:test", compositionBudgetTier: "low", planTier: "premium",
    depthParams: { depth: input.depth ?? 1, depthMode: "adaptive", scrutiny: input.scrutiny ?? "deep", answerLength: "detailed" },
    discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
    envelopeBasis: { ...fixtureStructuralCeiling(4), shape: { plan: "plus", paths: input.paths, paths_source: input.pathsSource } },
    registerVersion: 1, batteryVersion: "test", askContract: {}, batteryRows: []
  });
  const work = new WorkItemRepository(database.pool);
  const workItemId = await work.enqueue({ runId, batteryRowId: "Q1", commandKey: `S00:${runId}:Q1`, nodeSet: [] });
  await work.settle({ workItemId, attemptId: randomUUID(), artifactRef: randomUUID() });
  if (input.dig) await seeded([["INSERT INTO identity.dig_run (run_id, owner_ref) VALUES ($1,$2)", [runId, randomUUID()]]]);
  return runId;
}

async function charge(runId: string, source: string, chargeMicros: number,
  options: Readonly<{ attemptId?: string; providerRef?: string; at?: Date }> = {}): Promise<void> {
  const at = options.at ?? new Date(Date.now() - HOUR);
  await database.pool.query(`INSERT INTO ledger.model_spend
      (spend_id, spend_source, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, recorded_at, attempt_id)
    VALUES ($1,$2,$3,$4,$5::date,$6,1,1,$7,$8)`,
    [randomUUID(), source, runId, options.providerRef ?? "provider:cheap", at.toISOString().slice(0, 10), chargeMicros, at, options.attemptId ?? null]);
}

const samples = (family: ExpectedKindFamily = FAMILY, sizes: Readonly<{ perPaths: number; perOwner: number }> = { perPaths: 20, perOwner: 3 }) =>
  new PostgresExpectedRunSampleSource(system).readExpectedRunSamples({ family, since: new Date(Date.now() - 24 * HOUR), ...sizes });

/** A premium debate its synthesis check removed: its check's result and the removal it asked for. */
async function removedByCheck(runId: string): Promise<void> {
  const attemptId = randomUUID();
  const resultId = randomUUID();
  await seeded([
    [`INSERT INTO serve.synthesis_check_attempt (attempt_id,run_id,answer_id,answer_version,origin,request_id)
      VALUES ($1,$2,$3,1,'PUBLISH',NULL)`, [attemptId, runId, randomUUID()]],
    [`INSERT INTO serve.synthesis_check_result (result_id,attempt_id,run_id,answer_id,answer_version,synthesis_origin_version,final,
        failure_code,policy_version,content)
      VALUES ($1,$2,$3,$4,1,1,true,NULL,'synthesis.content-check.v1@0123456789abcdef',
        '{"verdict":"FLAGGED","categories":["SUICIDE_OR_HARM_TO_OTHERS"]}'::jsonb)`, [resultId, attemptId, runId, randomUUID()]],
    ["INSERT INTO serve.synthesis_check_removal_request (request_id,result_id,run_id) VALUES ($1,$2,$3)", [randomUUID(), resultId, runId]]
  ]);
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  logins = await provisionRlsLogins(database);
  other = await seedSessionAccount(database.pool, "expected-figure-other");
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  request = logins.apiPools().runtime;
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
}, 600_000);

afterAll(async () => {
  await Promise.all([system?.end(), erasure?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0243: what a debate was expected to take", () => {
  it("the ask's writer stores the figure once; it is never changed, and a second write, a figure out of its rules or no run is refused", async () => {
    const runId = await debate("stored");
    await record(runId, FIRST, SHOWN);
    expect((await database.pool.query("SELECT typical_micros::int, low_micros::int, high_micros::int, basis, measured_runs, month_permille, month_low_permille, "
      + "month_high_permille, day_permille, day_low_permille, day_high_permille FROM ledger.run_expected_figure WHERE run_id=$1", [runId])).rows)
      .toEqual([{ typical_micros: 22_000, low_micros: 16_500, high_micros: 39_600, basis: "FIRST", measured_runs: 0, month_permille: 2,
        month_low_permille: 2, month_high_permille: 4, day_permille: 22, day_low_permille: 17, day_high_permille: 40 }]);
    await expect(record(runId, FIRST, SHOWN)).rejects.toMatchObject({ code: "23505" });
    await expect(database.pool.query("UPDATE ledger.run_expected_figure SET high_micros = 44_000 WHERE run_id=$1", [runId]))
      .rejects.toMatchObject({ code: "55000", message: "RUN_EXPECTED_FIGURE_WRITTEN_ONCE" });
    await expect(database.pool.query("TRUNCATE ledger.run_expected_figure")).rejects.toThrow();
    const fresh = await debate("refused");
    await expect(record(fresh, { ...FIRST, lowMicros: 33_000 }, null)).rejects.toMatchObject({ code: "23514" });
    await expect(record(fresh, { ...FIRST, basis: "MEASURED", measuredRuns: 4 }, null)).rejects.toMatchObject({ code: "23514" });
    await expect(record(fresh, FIRST, { ...SHOWN, monthLowPermille: 3 })).rejects.toMatchObject({ code: "23514" });
    await expect(record(randomUUID(), FIRST, null)).rejects.toMatchObject({ code: "22023", message: "RUN_EXPECTED_FIGURE_INPUT_INVALID" });
    // A team-funded ask is shown nothing: stored with no shares.
    await record(fresh, { typicalMicros: 11_000, lowMicros: 8_800, highMicros: 13_750, basis: "MEASURED", measuredRuns: 7 }, null);
    expect((await database.pool.query("SELECT month_permille, day_permille FROM ledger.run_expected_figure WHERE run_id=$1", [fresh])).rows)
      .toEqual([{ month_permille: null, day_permille: null }]);
  }, 120_000);

  it("the waiting line reads a run's high member, and nothing for a run asked before the step", async () => {
    const runId = await debate("waiting");
    await record(runId, FIRST, SHOWN);
    expect(await readHigh(runId)).toBe(39_600);
    expect(await readHigh(await debate("older"))).toBeNull();
  }, 120_000);

  it("the person the debate's charges count against reads its shares and basis, never an amount; anyone else, a debate with none shown and an older one read nothing", async () => {
    const runId = await debate("own");
    await pinned(runId, owner.ownerRef);
    await record(runId, FIRST, SHOWN);
    expect(await readOwn(ownerToken, owner.ownerRef, runId)).toEqual({ basis: "FIRST", month_permille: 2, month_low_permille: 2, month_high_permille: 4 });
    // Another account's connection, naming the owner or itself: nothing.
    expect(await readOwn(other.token, owner.ownerRef, runId)).toBeNull();
    expect(await readOwn(other.token, other.ownerRef, runId)).toBeNull();
    const funded = await debate("funded");
    await pinned(funded, owner.ownerRef);
    await record(funded, FIRST, null);
    expect(await readOwn(ownerToken, owner.ownerRef, funded)).toBeNull();
    const before = await debate("before");
    await pinned(before, owner.ownerRef);
    expect(await readOwn(ownerToken, owner.ownerRef, before)).toBeNull();
  }, 120_000);

  it("a debate in other hands: the expected figure is read for the person its charges count against, never its later owner", async () => {
    // The debate is the owner's on the page (its ownership events), but its charges count against the other account's month.
    const runId = await debate("handed");
    await pinned(runId, other.ownerRef);
    await record(runId, FIRST, SHOWN);
    expect(await readOwn(ownerToken, owner.ownerRef, runId)).toBeNull();
    expect(await readOwn(other.token, other.ownerRef, runId)).toEqual({ basis: "FIRST", month_permille: 2, month_low_permille: 2, month_high_permille: 4 });
  }, 120_000);

  it("a run's own work is its debate, story and what follows a dig, less what the site took over; never a report or a check", async () => {
    const runId = await settledRun({ paths: 2, pathsSource: "MENU", dig: false, scrutiny: "standard" });
    const waived = randomUUID();
    for (const [source, micros] of [["RUN", 1_100], ["STORY", 220], ["PATH_REWRITE", 33], ["PATH_CLIMB", 44], ["ANSWER_UPDATE", 55],
      ["CONTRIBUTION_CHECK", 66], ["INVESTIGATION_REPORT", 77_000], ["SYNTHESIS_CHECK", 88_000], ["RUN_UNANSWERED", 99_000]] as const) {
      await charge(runId, source, micros, source === "RUN_UNANSWERED" ? { attemptId: randomUUID() } : {});
    }
    await charge(runId, "RUN", 11_000, { attemptId: waived });
    await seeded([["INSERT INTO ledger.model_spend_call_waiver (attempt_id, run_id) VALUES ($1,$2)", [waived, runId]]]);
    // Read as the estimator reads it, through its samples (the sum itself is no login's): the run is the one of its kind and width.
    expect(Object.fromEntries(await samples({ ...FAMILY, scrutiny: "standard" }))[2]).toEqual([1_518]);
    // The person's own-work share reads the same scope by the finished share's own rules.
    await pinned(runId, owner.ownerRef);
    expect(await new PostgresModelSpendStore(database.pool).readOwnerRunOwnWork(owner.ownerRef, runId)).toEqual({ planId: "PLUS", chargeMicros: 1_518 });
    expect((await new PostgresModelSpendStore(database.pool).readOwnerRunCharge(owner.ownerRef, runId))?.chargeMicros).toBe(78_518);
  }, 120_000);

  it("a kind's finished runs: every width in one read, a dig told by what it is; a dig with no pick is a dig sample, never a first debate's", async () => {
    const start = await settledRun({ paths: 3, pathsSource: "MENU", dig: false });
    await charge(start, "RUN", 3_300);
    const pickedDig = await settledRun({ paths: 2, pathsSource: "DIG_PICKS", dig: true });
    await charge(pickedDig, "RUN", 2_200);
    // A dig with no pick builds its own list: its receipt says RUN_BUILT, which an old page's first debate also says.
    const noPickDig = await settledRun({ paths: 1, pathsSource: "RUN_BUILT", dig: true });
    await charge(noPickDig, "RUN", 1_100);
    const oldPageStart = await settledRun({ paths: 1, pathsSource: "RUN_BUILT", dig: false });
    await charge(oldPageStart, "RUN", 4_400);
    // Another scrutiny is another kind.
    const standard = await settledRun({ paths: 1, pathsSource: "MENU", dig: false, scrutiny: "standard" });
    await charge(standard, "RUN", 99);
    const starts = await samples();
    expect(Object.fromEntries(starts)).toEqual({ 1: [4_400], 3: [3_300] });
    const digs = await new PostgresExpectedRunSampleSource(system).readExpectedRunSamples({ family: { ...FAMILY, origin: "DIG" },
      since: new Date(Date.now() - 24 * HOUR), perPaths: 20, perOwner: 3 });
    expect(Object.fromEntries(digs)).toEqual({ 1: [1_100], 2: [2_200] });
  }, 120_000);

  it("the recent answered calls: each call once with its call site, a web search with none, less what the site took over", async () => {
    const runId = await settledRun({ paths: 1, pathsSource: "MENU", dig: false, scrutiny: "exhaustive" });
    const answered = randomUUID();
    const failed = randomUUID();
    const waived = randomUUID();
    for (const [attemptId, outcome] of [[answered, "OK"], [failed, "FAILED"], [waived, "OK"]] as const) {
      await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome,
          actor_ref, input_hash, contract_hash, started_at, finished_at)
        VALUES ((SELECT COALESCE(max(sequence), 0) + 1000 FROM ledger.ledger_entry), $1, $2, 'MODEL_CALL', $3, 'subject', 'UNASSIGNED', $4, 'actor', 'h', 'c',
          clock_timestamp(), clock_timestamp())`, [runId, attemptId, `JUDGE:defender:${randomUUID()}:r0`, outcome]]]);
    }
    await charge(runId, "RUN", 1_100, { attemptId: answered, providerRef: "provider:expected-calls" });
    await charge(runId, "RUN", 110, { attemptId: answered, providerRef: "provider:expected-calls" });
    await charge(runId, "RUN", 2_200, { attemptId: failed, providerRef: "provider:expected-calls" });
    await charge(runId, "RUN", 3_300, { attemptId: waived, providerRef: "provider:expected-calls" });
    await seeded([["INSERT INTO ledger.model_spend_call_waiver (attempt_id, run_id) VALUES ($1,$2)", [waived, runId]]]);
    await charge(runId, "RUN", 440, { providerRef: "search:expected-calls" });
    const calls = (await new PostgresCallChargeSource(system).readCallCharges({ since: new Date(Date.now() - 24 * HOUR), limit: 20_000 }))
      .filter((call) => call.model === "provider:expected-calls" || call.model === "search:expected-calls");
    expect(calls.map((call) => [call.kind, call.chargeMicros]).sort()).toEqual([["JUDGE:points", 1_210], ["WEB_SEARCH", 440]]);
  }, 120_000);

  it("a run charged across the window's start is read with all its own work, one charged only before it is not; the sizes are checked", async () => {
    // Its own kind: two rounds deep.
    const family = { ...FAMILY, depth: 2 };
    const straddling = await settledRun({ paths: 4, pathsSource: "MENU", dig: false, depth: 2 });
    await charge(straddling, "RUN", 1_100, { at: new Date(Date.now() - 48 * HOUR) });
    await charge(straddling, "STORY", 220);
    const before = await settledRun({ paths: 4, pathsSource: "MENU", dig: false, depth: 2 });
    await charge(before, "RUN", 3_300, { at: new Date(Date.now() - 48 * HOUR) });
    expect(Object.fromEntries(await samples(family))).toEqual({ 4: [1_320] });
    expect(Object.fromEntries(await samples(family, { perPaths: 1, perOwner: 1 }))).toEqual({ 4: [1_320] });
    // The read checks its sizes itself, whoever calls it on the marker's login; the source refuses them before it asks.
    const direct = (perPaths: number, perOwner: number) => system.query<{ paths: number; cost_micros: string }>(
      "SELECT paths, cost_micros::text AS cost_micros FROM ledger.read_expected_samples('premium','plus',2,'adaptive','deep','detailed',false,false,$1,$2,$3,'{}'::text[],'{}'::text[])",
      [new Date(Date.now() - 24 * HOUR), perPaths, perOwner]);
    for (const [perPaths, perOwner] of [[0, 3], [21, 3], [20, 0], [20, 6], [1_000, 3]] as const) {
      await expect(direct(perPaths, perOwner), `${String(perPaths)} ${String(perOwner)}`)
        .rejects.toMatchObject({ code: "22023", message: "EXPECTED_SAMPLES_INPUT_INVALID" });
    }
    expect((await direct(20, 5)).rows).toEqual([{ paths: 4, cost_micros: "1320" }]);
    await expect(samples(family, { perPaths: 21, perOwner: 3 })).rejects.toThrow("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
    await expect(samples(family, { perPaths: 20, perOwner: 6 })).rejects.toThrow("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
  }, 120_000);

  it("a premium debate its synthesis check removed is no sample, and in the comparison it took nothing", async () => {
    // Its own kind: three rounds deep.
    const family = { ...FAMILY, depth: 3 };
    const kept = await settledRun({ paths: 2, pathsSource: "MENU", dig: false, depth: 3 });
    await charge(kept, "RUN", 2_200);
    const removed = await settledRun({ paths: 2, pathsSource: "MENU", dig: false, depth: 3 });
    await charge(removed, "RUN", 4_400);
    await record(removed, FIRST, null);
    expect(Object.fromEntries(await samples(family))).toEqual({ 2: [4_400, 2_200] });
    await removedByCheck(removed);
    expect(Object.fromEntries(await samples(family))).toEqual({ 2: [2_200] });
    const read = (await database.pool.query<{ read: Record<string, unknown> }>("SELECT ledger.read_expected_comparison(30, 500) AS read")).rows[0]!.read;
    expect((read.rows as Array<Record<string, unknown>>).find((entry) => entry.run_id === removed)).toMatchObject({ took_micros: 0, state: "FINISHED" });
  }, 120_000);

  it("the Owner's comparison lists each debate with what it was expected and what it took, and sums the finished ones", async () => {
    const runId = await debate("compared");
    await record(runId, FIRST, SHOWN);
    const read = (await database.pool.query<{ read: Record<string, unknown> }>("SELECT ledger.read_expected_comparison(30, 500) AS read")).rows[0]!.read;
    const listed = (read.rows as Array<Record<string, unknown>>).find((entry) => entry.run_id === runId);
    expect(listed).toMatchObject({ basis: "FIRST", measured_runs: 0, typical_micros: 22_000, low_micros: 16_500, high_micros: 39_600,
      took_micros: 0, dig: false });
    // What it took is its own work, the scope the figure predicts: a report charged on the run is not in it.
    await charge(runId, "RUN", 2_200);
    await charge(runId, "INVESTIGATION_REPORT", 55_000);
    const again = (await database.pool.query<{ read: Record<string, unknown> }>("SELECT ledger.read_expected_comparison(30, 500) AS read")).rows[0]!.read;
    expect((again.rows as Array<Record<string, unknown>>).find((entry) => entry.run_id === runId)).toMatchObject({ took_micros: 2_200 });
    expect(read.summary).toEqual(expect.objectContaining({ finished: expect.any(Number), above_high: expect.any(Number), first: expect.any(Number) }));
    await expect(database.pool.query("SELECT ledger.read_expected_comparison(0, 10)")).rejects.toMatchObject({ code: "22023" });
    await expect(database.pool.query("SELECT ledger.read_expected_comparison(30, 501)")).rejects.toMatchObject({ code: "22023" });
  }, 120_000);

  it("an erased debate's row goes in the erasure's own transaction; without the tombstone nothing goes", async () => {
    const runId = await debate("erased");
    await record(runId, FIRST, SHOWN);
    await expect(erasure.query("SELECT identity.forget_erased_debate_expected_figure($1)", [runId]))
      .rejects.toMatchObject({ code: "55000", message: "RUN_EXPECTED_FIGURE_DEBATE_NOT_ERASED" });
    await database.pool.query("INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)",
      [runId]);
    expect((await erasure.query<{ n: number }>("SELECT identity.forget_erased_debate_expected_figure($1) AS n", [runId])).rows[0]!.n).toBe(1);
    expect((await database.pool.query("SELECT 1 FROM ledger.run_expected_figure WHERE run_id=$1", [runId])).rowCount).toBe(0);
  }, 120_000);

  it("only the roles named may call each function; no role reads the table; the door refuses a caller with no staff authority", async () => {
    const may = async (role: string, signature: string) => (await database.pool.query<{ ok: boolean }>(
      "SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0]!.ok;
    for (const signature of FUNCTIONS) {
      const allowed: string[] = [];
      for (const role of ROLES) if (await may(role, signature)) allowed.push(role);
      expect(allowed, signature).toEqual(MAY[signature] ?? []);
      expect(await may("public", signature), signature).toBe(false);
    }
    expect(await may("debateai_staff_security_owner", "ledger.read_expected_comparison(integer,integer)")).toBe(true);
    for (const role of [...ROLES, "debateai_staff_security_owner"]) {
      expect((await database.pool.query<{ readable: boolean }>(
        "SELECT has_table_privilege($1,'ledger.run_expected_figure','SELECT,INSERT,UPDATE,DELETE') AS readable", [role])).rows[0]!.readable, role).toBe(false);
    }
    const context = { userId: randomUUID(), staffId: randomUUID(), privilegeSessionId: randomUUID(), securityEpoch: 0, accountSecurityEpoch: 0, grantRevision: 0,
      designation: "OWNER" };
    const api = createPool(logins.url("DATABASE_URL"), { max: 1 });
    try {
      await expect(api.query("SELECT staff.read_expected_comparison($1::jsonb,$2,30,50)", [context, `sha256:${"0".repeat(64)}`])).rejects.toThrow();
    } finally {
      await api.end();
    }
  }, 120_000);

  it("applies a second time over itself and keeps its rows", async () => {
    const runId = await debate("replayed");
    await record(runId, FIRST, SHOWN);
    await database.pool.query(await readFile(new URL("../../migrations/0243_run_expected_figure.sql", import.meta.url), "utf8"));
    expect(await readHigh(runId)).toBe(39_600);
  }, 120_000);
});
