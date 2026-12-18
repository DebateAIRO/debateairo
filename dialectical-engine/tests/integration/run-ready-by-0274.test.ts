// tests/integration/run-ready-by-0274.test.ts
// Migration 0274 on real PostgreSQL: the person's own read of their running debate's kind and its first AI call (UX review finding 24,
// design C at the foot of every page), from which the API says "Usually ready by 14:38". The debate is the encrypted owner's, started as
// the API starts one (packages/db RunRepository); each AI call's ledger row is set on its row as the product's ledger writer would write
// it, its checks set aside for those rows. The read runs on the API's request login inside the owner's own request, through the product's
// own source. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, RunRepository, type Pool } from "@debateai/db";
import { PostgresOwnRunReadyKindSource } from "@debateai/budget";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const KIND = "ledger.read_own_run_ready_kind(uuid,uuid)";
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_staff_security_owner", "debateai_rls_all_accounts"] as const;

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
/** Another person: an active account of their own (no debate of theirs is needed). */
let other: Readonly<{ userId: string; ownerRef: string }>;
/** The API's request login, inside the owner's own request. */
let personal: Pool;
/** The API's request login, inside the other person's request. */
let stranger: Pool;
/** The API's request login, outside any request. */
let api: Pool;

/** Rows the product writes elsewhere, written as the superuser with their checks set aside for them alone. */
async function seeded(sql: string, values: readonly unknown[]): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } finally {
    seed.release();
  }
}

/** An active account, as the encrypted owner's fixture writes one, without its content keys. */
async function plainAccount(): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
      password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
  [userId, randomBytes(32), `ready-${randomUUID()}`, randomUUID(), ownerRef]);
  return { userId, ownerRef };
}

/** The owner's debate, as the API starts one: three paths of the plus panel, web reading, the person's depth choices. */
async function debate(of: StoryEncryptedOwner, mark: Readonly<{ digRun?: true }> = {}): Promise<string> {
  return new RunRepository(database.pool).startRun({
    questionLine: "When is it usually ready?", principal: { kind: "server", userId: of.userId, ownerRef: of.ownerRef },
    sessionId: of.sessionId, callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
    tierProvenanceRef: "asker:test", compositionBudgetTier: "low", planTier: "premium",
    depthParams: { depth: 1, depthMode: "adaptive", scrutiny: "deep", answerLength: "detailed" },
    discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
    envelopeBasis: { ...fixtureStructuralCeiling(4), shape: { plan: "plus", paths: 3, paths_source: "MENU" }, web: { depth: "QUICK" } },
    registerVersion: 1, batteryVersion: "test", askContract: {}, batteryRows: [], ...(mark.digRun === true ? { digRun: true as const } : {})
  });
}

/** One AI call of `runId` starting at `started`. */
async function call(runId: string, callSite: string, started: Date): Promise<void> {
  await seeded(`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome,
      actor_ref, input_hash, contract_hash, started_at, finished_at)
    VALUES ((SELECT COALESCE(max(sequence), 0) + 1000 FROM ledger.ledger_entry), $1, $2, 'MODEL_CALL', $3, 'subject', 'UNASSIGNED', 'OK', 'actor', 'h', 'c',
      $4, $5)`, [runId, randomUUID(), callSite, started, new Date(started.getTime() + 30_000)]);
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  other = await plainAccount();
  logins = await provisionRlsLogins(database);
  const request = () => createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) });
  personal = asRequestOf(request(), await seedLiveSession(database.pool, owner.userId));
  stranger = asRequestOf(request(), await seedLiveSession(database.pool, other.userId));
  api = createPool(logins.url("DATABASE_URL"));
}, 600_000);

afterAll(async () => {
  for (const pool of [personal, stranger, api]) await pool?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0274 when a running debate is usually ready", () => {
  it("the owner reads their debate's kind, as 0270 groups the finished runs, and the start of its first call that is not its story's", async () => {
    const runId = await debate(owner);
    const read = () => new PostgresOwnRunReadyKindSource(personal).readOwnRunReadyKind(owner.ownerRef, runId);
    // No call yet: the kind, and no first call.
    expect(await read()).toEqual({ planTier: "premium", panel: "plus", depth: "1", depthMode: "adaptive", scrutiny: "deep",
      answerLength: "detailed", web: true, dig: false, paths: "3", firstCallAt: null });
    const first = new Date(Date.now() - 300_000);
    // A story call never starts the wait, even one that comes first on record.
    await call(runId, "STORY:main", new Date(first.getTime() - 60_000));
    await call(runId, "JUDGE:defender:b:r0", new Date(first.getTime() + 40_000));
    await call(runId, "JUDGE:defender:a:r0", first);
    expect((await read())?.firstCallAt?.toISOString()).toBe(first.toISOString());
    const dig = await debate(owner, { digRun: true });
    expect((await new PostgresOwnRunReadyKindSource(personal).readOwnRunReadyKind(owner.ownerRef, dig))?.dig).toBe(true);
  }, 120_000);

  it("says nothing to another person, for another person's owner reference, outside the owner's request, or for no debate", async () => {
    const runId = await debate(owner);
    await call(runId, "JUDGE:defender:a:r0", new Date());
    // Another person, asking with their own reference or with the owner's.
    expect(await new PostgresOwnRunReadyKindSource(stranger).readOwnRunReadyKind(other.ownerRef, runId)).toBeNull();
    expect(await new PostgresOwnRunReadyKindSource(stranger).readOwnRunReadyKind(owner.ownerRef, runId)).toBeNull();
    // The API's login outside any request.
    expect(await new PostgresOwnRunReadyKindSource(api).readOwnRunReadyKind(owner.ownerRef, runId)).toBeNull();
    // No such debate.
    expect(await new PostgresOwnRunReadyKindSource(personal).readOwnRunReadyKind(owner.ownerRef, randomUUID())).toBeNull();
  }, 120_000);

  it("only the API's request login may call the read", async () => {
    for (const role of ROLES) {
      const may = (await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, KIND])).rows[0]!.ok;
      expect(may, role).toBe(role === "debateai_billing_runtime");
    }
    expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege('public',$1,'EXECUTE') AS ok", [KIND])).rows[0]!.ok).toBe(false);
  }, 120_000);

  it("applies a second time over itself", async () => {
    await database.pool.query(await readFile(new URL("../../migrations/0274_run_ready_by.sql", import.meta.url), "utf8"));
    const runId = await debate(owner);
    expect((await new PostgresOwnRunReadyKindSource(personal).readOwnRunReadyKind(owner.ownerRef, runId))?.paths).toBe("3");
  }, 120_000);
});
