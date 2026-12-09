// tests/integration/run-expected-figure-0243.test.ts
// Migration 0243 on real PostgreSQL: the expected figure each debate or dig was asked with, written once with its hold. Every row is
// written by the code that writes it in the product (the room's spend store, on the API's system login, inside a transaction), read by
// the waiting line on the same login, by the person on the API's request login inside their own request, and forgotten on the erasure
// login. The debates are the story suites' encrypted runs; the Owner's comparison is read through its body, the door being TEAM_GRANT's.
// Data is made up.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, type Pool } from "@debateai/db";
import { PostgresModelSpendStore, type ExpectedFigure } from "@debateai/budget";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FUNCTIONS = ["ledger.reject_run_expected_figure_update()",
  "ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)",
  "ledger.read_run_expected_high(uuid)", "ledger.read_own_run_expected(uuid,uuid)", "ledger.read_expected_comparison(integer,integer)",
  "staff.read_expected_comparison(jsonb,text,integer,integer)", "identity.forget_erased_debate_expected_figure(uuid)"] as const;
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
const MAY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)": ["debateai_rls_all_accounts"],
  "ledger.read_run_expected_high(uuid)": ["debateai_rls_all_accounts"],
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

  it("the person reads their own debate's shares and basis, never an amount; another person, a debate with none shown and an older one read nothing", async () => {
    const runId = await debate("own");
    await record(runId, FIRST, SHOWN);
    expect(await readOwn(ownerToken, owner.ownerRef, runId)).toEqual({ basis: "FIRST", month_permille: 2, month_low_permille: 2, month_high_permille: 4 });
    // Another account's connection, naming the owner or itself: nothing.
    expect(await readOwn(other.token, owner.ownerRef, runId)).toBeNull();
    expect(await readOwn(other.token, other.ownerRef, runId)).toBeNull();
    const funded = await debate("funded");
    await record(funded, FIRST, null);
    expect(await readOwn(ownerToken, owner.ownerRef, funded)).toBeNull();
    expect(await readOwn(ownerToken, owner.ownerRef, await debate("before"))).toBeNull();
  }, 120_000);

  it("the Owner's comparison lists each debate with what it was expected and what it took, and sums the finished ones", async () => {
    const runId = await debate("compared");
    await record(runId, FIRST, SHOWN);
    const read = (await database.pool.query<{ read: Record<string, unknown> }>("SELECT ledger.read_expected_comparison(30, 500) AS read")).rows[0]!.read;
    const listed = (read.rows as Array<Record<string, unknown>>).find((entry) => entry.run_id === runId);
    expect(listed).toMatchObject({ basis: "FIRST", measured_runs: 0, typical_micros: 22_000, low_micros: 16_500, high_micros: 39_600,
      took_micros: 0, dig: false });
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
