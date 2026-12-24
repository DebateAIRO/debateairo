import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
// Test-only: loadMigrationPlan returns the real plan with its forward chain cut or extended while `chain.shape` is set
// (a database left by the release before 0123, or the real chain plus a probe step). The mocked module instance is the
// one migrate() imports, because migrate comes from the same source module below.
const chain = vi.hoisted(() => ({ shape: undefined as undefined | ((steps: readonly unknown[]) => readonly unknown[]) }));
vi.mock("../../packages/db/src/migration-lineage.js", async (original) => {
  const real = await original<typeof import("../../packages/db/src/migration-lineage.js")>();
  return {
    ...real,
    loadMigrationPlan: async () => {
      const plan = await real.loadMigrationPlan();
      return chain.shape === undefined ? plan : { ...plan, forwardChain: Object.freeze([...chain.shape(plan.forwardChain)]) };
    }
  };
});
import { migrate } from "../../packages/db/src/index.js";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { applyForwardStep, replayForwardChain, type ChainStep } from "../../packages/db/src/migration-forward-chain.js";
import { parseN1Header, type N1Declaration } from "../../packages/db/src/migration-n1.js";
import { seedInstalledAuth106 } from "../support/auth106.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { FORWARD_STEPS, stepsFrom } from "../support/forward-chain-steps.js";

/**
 * One transaction per forward step (side-by-side spec 2026-10-21 §5, "Each step runs on its own"; plan A, task A6,
 * Review Focus 1 and 2). migrate() takes the schema-migrations advisory lock for its session, runs a prologue
 * transaction (the base recipe, 0108, 0110, the replay of every applied chain step), then each pending step in its own
 * transaction with SET LOCAL lock_timeout = '2s', five tries, a 2 s pause, then MIGRATION_LOCK_TIMEOUT. CI skips this
 * directory; run it alone.
 */
const SIDE_BY_SIDE = "0123_side_by_side_releases.sql";
const DIG_TREE_SETTLED = "0153_dig_tree_settled.sql";
/** The security review's fixes in the database. */
const SECURITY_REVIEW = "0171_security_review_hardening.sql";
const EXPAND: N1Declaration = Object.freeze({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
/** A later step with constant digests, as forward-chain-replay-verifiers.test.ts builds its probes, plus its n1 header. */
function probe(previous: ChainStep, name: string, sql: string, n1: N1Declaration = EXPAND): ChainStep {
  return Object.freeze({
    name, version: `${name}-v1`, manifestSha256: "f".repeat(64), sourceSha256: "e".repeat(64), sql,
    previousName: previous.name, previousManifestSha256: previous.manifestSha256, previousVerifierSha256: previous.verifierSha256,
    verifierPath: previous.verifierPath, verifierSha256: previous.verifierSha256, verifierSql: previous.verifierSql,
    postconditionEvidence: async () => "d".repeat(64), n1
  });
}
const extendedBy = (make: (last: ChainStep) => ChainStep) => (steps: readonly unknown[]): readonly unknown[] =>
  [...steps, make(steps.at(-1) as ChainStep)];
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let db: TestDatabase;
const ledger = async (): Promise<string[]> =>
  (await db.pool.query<{ name: string }>("SELECT name FROM public.debateai_schema_migration ORDER BY name")).rows.map((row) => row.name);
const receipts = async (): Promise<string[]> =>
  (await db.pool.query<{ source_name: string }>("SELECT source_name FROM public.debateai_schema_migration_step ORDER BY source_name")).rows.map((row) => row.source_name);
/** Every table of the site with a row, by its row count and a digest of its rows; the migrations' own tables are left out. */
async function rows(): Promise<Record<string, string>> {
  const tables = (await db.pool.query<{ name: string }>(`SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind='r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND c.relname NOT LIKE 'debateai\\_schema%' ORDER BY 1`)).rows;
  const found: Record<string, string> = {};
  for (const { name } of tables) {
    const row = (await db.pool.query<{ n: number; digest: string | null }>(
      `SELECT count(*)::int AS n, md5(string_agg(md5(t::text), ',' ORDER BY md5(t::text))) AS digest FROM ${name} t`)).rows[0]!;
    if (row.n > 0) found[name] = `${String(row.n)} ${String(row.digest)}`;
  }
  return found;
}
afterEach(() => { chain.shape = undefined; vi.restoreAllMocks(); });

describe("Review Focus 1: a step that fails (or a kill) between steps", () => {
  beforeAll(async () => {
    db = await startTestDatabase();
    // An installed Auth106 database: migrate() records the 0093 compatibility resolution, and a chain step that moves
    // its evidence (0115) re-seals it, so a stale re-seal would be refused by the next run (MIGRATION_RESOLUTION_BINDING_DRIFT).
    await seedInstalledAuth106(db.pool);
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  it("a failing step leaves every earlier step committed", async () => {
    const real = (await loadMigrationPlan()).forwardChain.map((step) => step.name);
    expect(real).toEqual([...FORWARD_STEPS]);
    // A probe numbered 0901 sorts after every real step, whichever step is the chain head.
    chain.shape = extendedBy((last) => probe(last, "0901_probe_fail.sql", "SELECT 1/0"));
    await expect(migrate(db.pool)).rejects.toMatchObject({ code: "22012" });
    chain.shape = undefined;
    // Every real step was applied by that same run and stays committed; the probe left nothing.
    expect(await receipts()).toEqual(real);
    expect((await db.pool.query("SELECT count(*)::int AS n FROM public.debateai_schema_migration_step")).rows[0].n).toBe(FORWARD_STEPS.length);
    expect(await ledger()).toEqual(expect.arrayContaining(real));
    expect(await ledger()).not.toContain("0901_probe_fail.sql");
    // The next run continues where the last one stopped: everything replays, nothing is left to apply.
    await migrate(db.pool);
    expect(await receipts()).toEqual(real);
  }, 300_000);
});

/**
 * Security review F2 (0171): a dig is known by its own row (identity.dig_run), which every dig's run is created with from 0171 on. A dig made before
 * the step has only the records it left (its link to its parent, its place in an investigation under its parent, its picks, its public
 * contribution, a carry-on dig's binding, its start paths made from its picks), and its parent's erasure takes the first two, so the step marks each such dig as it applies, by its run's owner now, leaving out a
 * run that was erased and an owner that is gone. Nothing published is touched (the operator's step, migrations/lineage/README.md).
 */
describe("0171's backfill: a dig made before the step has its own row after it, and stays a dig when its parent is erased", () => {
  let seq = 8_800_000;
  beforeAll(async () => {
    db = await startTestDatabase();
    chain.shape = (steps) => steps.slice(0, (steps as readonly ChainStep[]).findIndex((step) => step.name === SECURITY_REVIEW));
    try { await migrate(db.pool); } finally { chain.shape = undefined; }
    expect(await ledger()).toContain(DIG_TREE_SETTLED);
    expect(await ledger()).not.toContain(SECURITY_REVIEW);
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  /** Rows as the steps before 0171 left them, written past their guards and keys (the tests' own seeding). */
  async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const [sql, values] of statements) await client.query(sql, [...values]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }
  async function account(): Promise<string> {
    const userId = randomUUID();
    await db.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
      VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `backfill-${userId}`]);
    return (await db.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
  }
  /** A debate of `owner`'s (any id: an erased account's owner too), as its run row and its ownership event. */
  async function debate(owner: string): Promise<string> {
    const runId = randomUUID();
    seq += 1;
    await seeded([[`INSERT INTO core.run
        (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,tier_source,tier_provenance_ref,composition_budget_tier,
         depth_params,agent_count,discovered_panel,stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
         question_blind_index_version,content_encryption_version)
        VALUES ($1,'Fixture question',$2,$3,'ASKER',now(),'standard','standard','ASKER','fixture','low','{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,
         'fixture','{}'::jsonb,$4,1,1)`, [runId, `owner:${owner}`, randomUUID(), seq]],
      ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner, seq]]]);
    return runId;
  }
  const marks = async (): Promise<ReadonlyArray<Readonly<{ run_id: string; owner_ref: string }>>> =>
    (await db.pool.query<{ run_id: string; owner_ref: string }>("SELECT run_id::text, owner_ref::text FROM identity.dig_run ORDER BY run_id")).rows;
  const isDig = async (runId: string): Promise<boolean> =>
    (await db.pool.query<{ dig: boolean }>("SELECT identity.run_is_dig($1) AS dig", [runId])).rows[0]!.dig;

  it("marks the link-only, member-only, picks, public, carry-on and pick-path digs by their run's owner now, leaves out an erased run, a gone owner, a binding with no run and a debate that is no dig, and the marks outlive the parent", async () => {
    const owner = await account();
    const heir = await account();
    const parent = await debate(owner);
    const [linked, member, picked, contributed, erased, handedOver, carried, pathsOfPicks, plainStart] = await Promise.all([debate(owner), debate(owner), debate(owner),
      debate(owner), debate(owner), debate(owner), debate(owner), debate(owner), debate(owner)]);
    const userOf = (await db.pool.query<{ user_id: string }>('SELECT user_id FROM identity."user" WHERE owner_ref=$1', [owner])).rows[0]!.user_id;
    const neverMade = randomUUID();
    const bound = (runId: string, parentRunId: string | null, pathId: string | null) => ["INSERT INTO identity.run_execution_binding (execution_ref,user_id,identity_session_id,run_id,created_at,carry_on_parent_run_id,carry_on_path_id) VALUES ($1,$2,$3,$4,clock_timestamp(),$5,$6)",
      [randomUUID(), userOf, randomUUID(), runId, parentRunId, pathId]] as const;
    const paths = (runId: string, source: "DIG_PICKS" | "MENU") => ["INSERT INTO core.start_path_set (run_id,source,width,path_count,chosen_by,carry_on_to_report,content_ciphertext,content_attestation) VALUES ($1,$2,1,1,'PERSON',false,'{}'::jsonb,'\\x00'::bytea)",
      [runId, source]] as const;
    const orphaned = await debate(randomUUID());
    const investigationId = randomUUID();
    const publicationRef = randomUUID();
    seq += 1;
    await seeded([
      // A dig whose link alone was written (the page's own call after a join that did not take), and one whose link was all it had, then erased.
      ...[linked, erased].map((dig) => ["INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')",
        [dig, owner, parent]] as const),
      ["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [erased]],
      // A dig that is a member of its parent's investigation alone.
      ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigationId, owner, parent]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [parent, investigationId, owner]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,mode) VALUES ($1,$2,$3,$4,'quick')", [member, investigationId, owner, parent]],
      // A dig with its picks, and one whose picks stayed when its run changed hands since (its row names its owner now).
      ...[picked, handedOver].map((dig) => ["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,pick_count) VALUES ($1,$2,$3,0)", [dig, owner, parent]] as const),
      ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [handedOver, heir, seq]],
      // A public dig whose contribution was written, and one whose account was erased since (0137 sets the contribution's owner to none).
      ["INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id) VALUES ($1,$2,$3,$4,$4)", [contributed, owner, publicationRef, parent]],
      ["INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id) VALUES ($1,NULL,$2,$3,$3)", [orphaned, publicationRef, parent]],
      // A carry-on dig whose join did not land, its binding all it left (0163), and a page dig whose start paths from its picks were sealed before a join that did not land.
      bound(carried, parent, "b1"), paths(pathsOfPicks, "DIG_PICKS"),
      // A carry-on prepare whose run was never made, and a debate with an ordinary binding and start paths from a menu: none of them is a dig's row.
      bound(neverMade, parent, "b2"), bound(plainStart, null, null), paths(plainStart, "MENU")
    ]);
    // The step applies over them.
    await migrate(db.pool);
    expect(await ledger()).toContain(SECURITY_REVIEW);
    const expected = [...[linked, member, picked, contributed, carried, pathsOfPicks].map((run_id) => ({ run_id, owner_ref: owner })), { run_id: handedOver, owner_ref: heir }]
      .sort((left, right) => left.run_id.localeCompare(right.run_id));
    expect(await marks()).toEqual(expected);
    expect([await isDig(parent), await isDig(orphaned), await isDig(plainStart)]).toEqual([false, true, false]);
    // The parent erased as a deletion finishes it: its tombstone, then its per-debate forgets, which take its links and its investigation.
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [parent]]]);
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      for (const forget of ["page_memory", "investigation"]) await client.query(`SELECT identity.forget_erased_debate_${forget}($1)`, [parent]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    expect(Number((await db.pool.query<{ n: string }>("SELECT count(*) AS n FROM identity.dig_link WHERE parent_run_id=$1", [parent])).rows[0]!.n)).toBe(0);
    expect(Number((await db.pool.query<{ n: string }>("SELECT count(*) AS n FROM identity.investigation_member WHERE run_id=$1", [member])).rows[0]!.n)).toBe(0);
    for (const dig of [linked, member, picked, contributed, handedOver, carried, pathsOfPicks]) expect(await isDig(dig), dig).toBe(true);
    // Applied again (the next migrate()), nothing moves.
    await migrate(db.pool);
    expect(await marks()).toEqual(expected);
  }, 300_000);
});

describe("Review Focus 2: a page read holding a lock on core.run while 0123's ALTER waits", () => {
  beforeAll(async () => {
    db = await startTestDatabase();
    // The database a release before 0123 leaves: the chain up to 0123 (then the settings activation 0124, the
    // Italy-specific approval 0125, synthesis-flag's 0126 to 0129, row-level security's 0130, the V4 account memory
    // 0131, the Perplexity plan's 0132 and 0133, the dig model's 0134, the dig picks' 0135 and the investigation reports'
    // 0136, which migrate() applies after 0123 and which take no lock on core.run: 0125 alters legal.acceptance only, 0131
    // to 0136 create identity tables, 0134 and 0136 also re-add CHECKs on ledger.model_spend, NOT VALID).
    chain.shape = (steps) => steps.slice(0, (steps as readonly ChainStep[]).findIndex((step) => step.name === SIDE_BY_SIDE));
    try { await migrate(db.pool); } finally { chain.shape = undefined; }
    const applied = await ledger();
    for (const later of stepsFrom(SIDE_BY_SIDE)) expect(applied, later).not.toContain(later);
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  /** A page read: a transaction holding ACCESS SHARE on core.run, as any SELECT does until it ends. */
  async function holdCoreRun(): Promise<PoolClient> {
    const holder = await db.pool.connect();
    await holder.query("BEGIN");
    await holder.query("LOCK TABLE core.run IN ACCESS SHARE MODE");
    return holder;
  }
  /** Resolves once 0123's ALTER TABLE core.run is queued for its lock. */
  async function alterWaiting(): Promise<void> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const waiting = (await db.pool.query<{ waiting: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='core.run'::regclass AND mode='AccessExclusiveLock' AND NOT granted) AS waiting")).rows[0]!.waiting;
      if (waiting) return;
      await sleep(25);
    }
    throw new Error("ALTER_NEVER_WAITED");
  }
  const retryLines = (warn: Readonly<{ mock: Readonly<{ calls: readonly (readonly unknown[])[] }> }>): unknown[] =>
    warn.mock.calls.map((call) => call[0]).filter((line) => String(line).startsWith("[MIGRATION_LOCK_RETRY]"));

  it("a held lock: five short waits, then MIGRATION_LOCK_TIMEOUT", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const holder = await holdCoreRun();
    try {
      const started = Date.now();
      const attempt = migrate(db.pool).then(() => "NOT_REFUSED", (error: unknown) => error);
      // A third reader, started 1 s into the attempt and while the ALTER waits, queues behind it for at most one try.
      await sleep(1000);
      await alterWaiting();
      const reader = await db.pool.connect();
      try {
        await reader.query("SET statement_timeout = '3s'");
        expect((await reader.query<{ n: number }>("SELECT count(*)::int AS n FROM core.run")).rows[0]!.n).toBeGreaterThanOrEqual(0);
        await reader.query("RESET statement_timeout");
      } finally { reader.release(); }
      const refusal = await attempt;
      const elapsed = Date.now() - started;
      expect(refusal).toMatchObject({ code: "MIGRATION_LOCK_TIMEOUT", message: `MIGRATION_LOCK_TIMEOUT ${SIDE_BY_SIDE}` });
      // Five 2 s waits and four 2 s pauses.
      expect(elapsed).toBeGreaterThanOrEqual(16_000);
      expect(elapsed).toBeLessThan(40_000);
      expect(retryLines(warn)).toEqual([1, 2, 3, 4].map((n) => `[MIGRATION_LOCK_RETRY] ${SIDE_BY_SIDE} try ${n}/5`));
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    // Nothing of that step remains: no ledger row, no receipt, no column.
    expect(await ledger()).not.toContain(SIDE_BY_SIDE);
    expect(await receipts()).not.toContain(SIDE_BY_SIDE);
    expect((await db.pool.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid='core.run'::regclass AND attname='release_key'")).rows[0].n).toBe(0);
  }, 120_000);

  it("the step goes through once the lock is released", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const holder = await holdCoreRun();
    let attempt: Promise<unknown> | undefined;
    try {
      attempt = migrate(db.pool);
      await alterWaiting();
      await sleep(3000);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    await attempt;
    expect(await ledger()).toContain(SIDE_BY_SIDE);
    expect(await receipts()).toContain(SIDE_BY_SIDE);
    expect(retryLines(warn)).toContain(`[MIGRATION_LOCK_RETRY] ${SIDE_BY_SIDE} try 1/5`);
  }, 120_000);

  it("an outside-transaction step is recorded only over a valid index of its own table (A6 review)", async () => {
    // applyForwardStep alone, as migrate() runs it after runOutsideTransactionStep: here the build never ran, or left an
    // invalid index, or an index of that name sits on another table. Each is refused and leaves no ledger row or receipt.
    const name = "0901_probe_index_check.sql";
    const sql = "-- probe (side-by-side §5)\n-- n1: expand\n-- n1: keeps-verifier\n-- n1: outside-transaction\n"
      + "CREATE INDEX CONCURRENTLY IF NOT EXISTS probe_check_idx ON core.run (created_at_seq);\n";
    const real = await loadMigrationPlan();
    const step = probe(real.forwardChain.at(-1)!, name, sql, parseN1Header(name, sql));
    const extended = { ...real, forwardChain: Object.freeze([...real.forwardChain, step]) };
    const recordAlone = async (): Promise<unknown> => {
      const client = await db.pool.connect();
      try {
        await client.query("BEGIN");
        const done = await replayForwardChain(client, extended, new Set(await ledger()));
        await applyForwardStep(client, extended, step, done);
        await client.query("COMMIT");
        return "NOT_REFUSED";
      } catch (error) {
        await client.query("ROLLBACK");
        return error;
      } finally { client.release(); }
    };
    const refused = { code: "MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID", message: `MIGRATION_OUTSIDE_TRANSACTION_INDEX_INVALID ${name}` };
    try {
      expect(await recordAlone()).toMatchObject(refused);
      await db.pool.query("CREATE INDEX probe_check_idx ON core.run (created_at_seq)");
      await db.pool.query("UPDATE pg_index SET indisvalid=false WHERE indexrelid='core.probe_check_idx'::regclass");
      expect(await recordAlone()).toMatchObject(refused);
      await db.pool.query("DROP INDEX core.probe_check_idx");
      await db.pool.query("CREATE INDEX probe_check_idx ON core.work_item (run_id)");
      expect(await recordAlone()).toMatchObject(refused);
      expect(await ledger()).not.toContain(name);
      expect(await receipts()).not.toContain(name);
      // Over a valid index of its own table the same step is recorded.
      await db.pool.query("DROP INDEX core.probe_check_idx");
      await db.pool.query("CREATE INDEX probe_check_idx ON core.run (created_at_seq)");
      expect(await recordAlone()).toBe("NOT_REFUSED");
      expect(await receipts()).toContain(name);
    } finally {
      await db.pool.query("DELETE FROM public.debateai_schema_migration_step_n1 WHERE source_name=$1", [name]);
      await db.pool.query("DELETE FROM public.debateai_schema_migration_step WHERE source_name=$1", [name]);
      await db.pool.query("DELETE FROM public.debateai_schema_migration WHERE name=$1", [name]);
      await db.pool.query("DROP INDEX IF EXISTS core.probe_check_idx");
    }
  }, 120_000);

  it("an outside-transaction step builds its index concurrently", async () => {
    const name = "0901_probe_concurrent_index.sql";
    const sql = "-- probe (side-by-side §5)\n-- n1: expand\n-- n1: keeps-verifier\n-- n1: outside-transaction\n"
      + "CREATE INDEX CONCURRENTLY IF NOT EXISTS probe_run_seq_idx ON core.run (created_at_seq);\n";
    chain.shape = extendedBy((last) => probe(last, name, sql, parseN1Header(name, sql)));
    const index = async (): Promise<{ oid: string; valid: boolean } | undefined> => (await db.pool.query<{ oid: string; valid: boolean }>(
      "SELECT indexrelid::text AS oid, indisvalid AS valid FROM pg_index WHERE indexrelid=to_regclass('core.probe_run_seq_idx')")).rows[0];
    await migrate(db.pool);
    const built = await index();
    expect(built?.valid).toBe(true);
    expect(await receipts()).toContain(name);
    expect(await ledger()).toContain(name);
    // A build interrupted after its catalog row (an INVALID index left behind) and never recorded (no receipt, no
    // ledger row, no declaration row: side-by-side §5 writes all three in the step's transaction): the next run drops
    // the invalid index concurrently, builds it again and records the step.
    await db.pool.query("UPDATE pg_index SET indisvalid=false WHERE indexrelid='core.probe_run_seq_idx'::regclass");
    await db.pool.query("DELETE FROM public.debateai_schema_migration_step_n1 WHERE source_name=$1", [name]);
    await db.pool.query("DELETE FROM public.debateai_schema_migration_step WHERE source_name=$1", [name]);
    await db.pool.query("DELETE FROM public.debateai_schema_migration WHERE name=$1", [name]);
    await migrate(db.pool);
    const rebuilt = await index();
    expect(rebuilt?.valid).toBe(true);
    expect(rebuilt?.oid).not.toBe(built?.oid);
    expect(await receipts()).toContain(name);
    expect(await ledger()).toContain(name);
  }, 120_000);
});

/**
 * The end game's two steps (0280, 0281) meet a database the release before them used: debates, one handed over while it waited (0143, 0279), and a
 * clarifying call linked to its debate (0277). Every row that stood there stands there unchanged after them; both steps' own tables start empty.
 */
describe("0280 and 0281 apply over the rows a release at 0279 left", () => {
  const PATH_RESULT = "0280_path_result.sql";
  beforeAll(async () => {
    db = await startTestDatabase();
    chain.shape = (steps) => steps.slice(0, (steps as readonly ChainStep[]).findIndex((step) => step.name === PATH_RESULT));
    try { await migrate(db.pool); } finally { chain.shape = undefined; }
    expect(await ledger()).toContain("0279_waiting_run_handover.sql");
    for (const later of stepsFrom(PATH_RESULT)) expect(await ledger(), later).not.toContain(later);
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  it("no row that stood there moves, and a second run changes nothing", async () => {
    const userId = randomUUID();
    await db.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
      VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `rows-${userId}`]);
    const owner = (await db.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
    const [waited, linked] = [randomUUID(), randomUUID()];
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const [index, runId] of [waited, linked].entries()) {
        await client.query(`INSERT INTO core.run
          (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,tier_source,tier_provenance_ref,composition_budget_tier,
           depth_params,agent_count,discovered_panel,stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
           question_blind_index_version,content_encryption_version)
          VALUES ($1,'Fixture question',$2,$3,'ASKER',now(),'standard','standard','ASKER','fixture','low','{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,
           'fixture','{}'::jsonb,$4,1,1)`, [runId, `owner:${owner}`, randomUUID(), 8_900_001 + index]);
        await client.query("INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner, 8_900_001 + index]);
      }
      await client.query(`INSERT INTO identity.run_handover (run_id,hop,from_release_key,from_register_version,to_release_key,to_register_version)
        VALUES ($1,1,'r1-0123456789ab',1,'r2-0123456789ab',2)`, [waited]);
      await client.query("INSERT INTO identity.before_start_link (charge_id,link_no,owner_ref,run_id) VALUES ($1,1,$2,$3)", [randomUUID(), owner, linked]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    const before = await rows();
    for (const [table, count] of [["core.run", 2], ["core.run_ownership_event", 2], ["identity.run_handover", 1], ["identity.before_start_link", 1]] as const) {
      expect(before[table]?.split(" ")[0], table).toBe(String(count));
    }
    await migrate(db.pool);
    for (const step of stepsFrom(PATH_RESULT)) expect(await ledger(), step).toContain(step);
    expect(await rows()).toEqual(before);
    await migrate(db.pool);
    expect(await rows()).toEqual(before);
  }, 300_000);
});

/**
 * One dig per open point of a public page (0284) is one function: it meets a database the release before it used, with a published debate and its
 * piece of 0281, a dig on a card that is being argued, one that is on the page and one the check kept private, and leaves every row as it was.
 */
describe("0284 applies over the rows the step before it left", () => {
  const OPEN_POINT = "0284_public_open_point_dig.sql";
  beforeAll(async () => {
    db = await startTestDatabase();
    chain.shape = (steps) => steps.slice(0, (steps as readonly ChainStep[]).findIndex((step) => step.name === OPEN_POINT));
    try { await migrate(db.pool); } finally { chain.shape = undefined; }
    expect(await ledger()).toContain("0281_public_debate_result.sql");
    for (const later of stepsFrom(OPEN_POINT)) expect(await ledger(), later).not.toContain(later);
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  it("no row that stood there moves, a second run changes nothing, and the page's cards answer the same from the function before and the new one", async () => {
    const userId = randomUUID();
    await db.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
      VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), `rows-${userId}`]);
    const owner = (await db.pool.query<{ owner_ref: string }>('SELECT owner_ref FROM identity."user" WHERE user_id=$1', [userId])).rows[0]!.owner_ref;
    const [root, ref, argued, shown, kept, row] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const sealed = JSON.stringify({ v: "1", keyId: `publication-snapshot:${ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const [index, runId] of [root, argued, shown, kept].entries()) {
        await client.query(`INSERT INTO core.run
          (run_id,question_line,asker_id,session_id,caller_scope,as_of,asker_risk_tier,risk_tier,tier_source,tier_provenance_ref,composition_budget_tier,
           depth_params,agent_count,discovered_panel,stranger_sample_rate,envelope_basis,register_version,battery_version,ask_contract,created_at_seq,
           question_blind_index_version,content_encryption_version)
          VALUES ($1,'Fixture question',$2,$3,'ASKER',now(),'standard','standard','ASKER','fixture','low','{}'::jsonb,2,'[{},{}]'::jsonb,0,'{}'::jsonb,1,
           'fixture','{}'::jsonb,$4,1,1)`, [runId, `owner:${owner}`, randomUUID(), 8_950_001 + index]);
        await client.query("INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,$3)", [runId, owner, 8_950_001 + index]);
      }
      // The published debate: its first copy, its visibility and 0281's piece beside the copy.
      await client.query("INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())", [ref, root, sealed]);
      await client.query(`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
        VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),8950009)`, [randomUUID(), root, ref, randomUUID()]);
      await client.query("INSERT INTO identity.public_debate_result (publication_ref,piece,content_ciphertext) VALUES ($1,'first',$2::jsonb)", [ref, sealed]);
      // Three digs on three cards: one being argued, one on the page (its own row and the page's copy of it), one the check kept private.
      for (const [runId, card, outcome] of [[argued, "added:w", null], [shown, "added:o:0", "ALLOWED"], [kept, "added:more-kp07", "REFUSED"]] as const) {
        await client.query(`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,checked_at)
          VALUES ($1,$2,$3,$4,$4,$5,$6,CASE WHEN $6::text IS NULL THEN NULL ELSE now() END)`, [runId, owner, ref, root, card, outcome]);
      }
      await client.query(`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id)
        VALUES ($1,$2,$3,$4,'added:o:0','PUBLIC_DIG',0,'DIG_SETTLED',NULL)`, [row, shown, owner, root]);
      await client.query(`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,outcome,changed,fate_before,fate_after,writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
        VALUES ($1,$2,$3,$4,'added:o:0','READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`, [row, shown, owner, root]);
      await client.query(`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
        VALUES ($1,1,$2,'PATH','added:o:0',$3,$4::jsonb)`, [ref, row, shown, sealed]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    const cards = async (reader: "read_public_card_state" | "read_public_point_state") => (await db.pool.query<{ states: Array<string | null> }>(
      `SELECT array_agg(identity.${reader}($1, card) ORDER BY at) AS states FROM unnest($2::text[]) WITH ORDINALITY AS asked(card, at)`,
      [ref, ["added:w", "added:o:0", "added:more-kp07"]])).rows[0]!.states;
    const before = await rows();
    for (const [table, count] of [["core.run", 4], ["serve.publication_snapshot", 1], ["core.run_visibility_event", 1], ["identity.public_debate_result", 1],
      ["identity.public_contribution", 3], ["identity.path_update_turn", 1], ["identity.path_update", 1], ["identity.public_debate_update", 1]] as const) {
      expect(before[table]?.split(" ")[0], table).toBe(String(count));
    }
    const answered = await cards("read_public_card_state");
    expect(answered).toEqual(["DIGGING", "DUG", "FREE"]);
    await migrate(db.pool);
    expect(await ledger()).toContain(OPEN_POINT);
    expect(await rows()).toEqual(before);
    // The release before keeps asking the function it knows, and it answers as it did.
    expect(await cards("read_public_card_state")).toEqual(answered);
    expect(await cards("read_public_point_state")).toEqual(answered);
    await migrate(db.pool);
    expect(await rows()).toEqual(before);
  }, 300_000);
});
