// tests/integration/public-card-dig-0202.test.ts
// Migration 0202 on real PostgreSQL, on the product's own logins: one dig per card under a public debate's main question. A card's state
// (identity.read_public_card_state) and a card dig's join (identity.join_public_card_dig), as the asks route calls them on the API's request
// login. Debates and digs are made up; a dig's outcome, a failed debate, a pause and a review's take-out are written past their triggers, as
// the database's own fixtures do. No vendor is contacted.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, migrate, PostgresPublicTreeRepository, type Pool } from "@debateai/db";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const READ = "identity.read_public_card_state(uuid,text)";
const JOIN = "identity.join_public_card_dig(uuid,uuid,uuid,text)";
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

let database: TestDatabase;
let logins: RlsLogins | undefined;
let runtime: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));
const opened: Pool[] = [];

async function account(): Promise<StoryEncryptedOwner> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  // The session its debates are started under, and a live one its requests present.
  const sessionId = randomUUID();
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, `sha256:${randomBytes(32).toString("hex")}`, `sha256:${randomBytes(32).toString("hex")}`]);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  tokens.set(ownerRef, await seedLiveSession(database.pool, userId));
  return Object.freeze({ userId, ownerRef, sessionId, secretRoot, runKeys });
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

/** A finished debate of `author`'s, published as the transition publishes it: its snapshot under its own key and its visibility event. */
async function publishedDebate(author: StoryEncryptedOwner): Promise<Readonly<{ root: string; ref: string }>> {
  const root = await createEncryptedStoryRun(database.pool, author, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(),
    question: "Should Harbour Town build a second ferry pier?",
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: ["Winter storms close the pier."], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false } });
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(snapshot);
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  return { root, ref };
}

/** A run of the digger's own that may join as a dig: a debate of theirs, its work done. */
async function digRun(digger: StoryEncryptedOwner): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, digger, "Would winter ridership fill it?");
  await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  return run;
}

/** As the asks route calls them: on the API's request login, inside the digger's own request. */
const stateOf = (ref: string, positionRef: string, who: StoryEncryptedOwner) =>
  inAccountRequest(tokens.get(who.ownerRef)!, () => new PostgresPublicTreeRepository(runtime).readCardState(ref, positionRef));
const joinCard = (who: StoryEncryptedOwner, ref: string, run: string, positionRef: string) =>
  inAccountRequest(tokens.get(who.ownerRef)!, () => new PostgresPublicTreeRepository(runtime).joinCard({ ownerRef: who.ownerRef, publicationRef: ref, childRunId: run, positionRef }));
/** A dig joined on the card as a press would join it, then left at `outcome` (null: still running). */
async function joinedDig(digger: StoryEncryptedOwner, debate: Readonly<{ ref: string }>, positionRef: string, outcome: "ALLOWED" | "REFUSED" | "UNAVAILABLE" | null = null): Promise<string> {
  const run = await digRun(digger);
  expect(await joinCard(digger, debate.ref, run, positionRef)).toEqual({ outcome: "JOINED", digLevel: 1 });
  if (outcome !== null) await seeded([["UPDATE identity.public_contribution SET outcome=$2, checked_at=now() WHERE dig_run_id=$1", [run, outcome]]]);
  return run;
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-public-card-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  logins = await provisionRlsLogins(database);
  // The API's request pool as main.ts wires it: the runtime login, api-system its cross-account target.
  runtime = logins.apiPools().runtime;
  if (contentCipherFor(runtime) === undefined) configureContentEncryption(runtime, contentCipherFor(database.pool)!);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("0202: one dig per card under a public debate's main question", () => {
  it("a card is free until a dig joins on it, then being dug while it runs, then dug once allowed; a second join is refused TAKEN", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("FREE");
    const first = await joinedDig(bo, debate, "added:w");
    expect(await stateOf(debate.ref, "added:w", cy)).toBe("DIGGING");
    // Its own retry answers as 0147's join does; another digger's join is refused, and nothing of theirs is written.
    expect(await joinCard(bo, debate.ref, first, "added:w")).toEqual({ outcome: "ALREADY", digLevel: null });
    const second = await digRun(cy);
    expect(await joinCard(cy, debate.ref, second, "added:w")).toEqual({ outcome: "TAKEN", digLevel: null });
    expect((await database.pool.query("SELECT 1 FROM identity.public_contribution WHERE dig_run_id=$1", [second])).rowCount).toBe(0);
    await seeded([["UPDATE identity.public_contribution SET outcome='ALLOWED', checked_at=now() WHERE dig_run_id=$1", [first]]]);
    expect(await stateOf(debate.ref, "added:w", cy)).toBe("DUG");
    expect(await joinCard(cy, debate.ref, second, "added:w")).toEqual({ outcome: "TAKEN", digLevel: null });
  }, 300_000);

  it("a dig kept private, failed, settled UNAVAILABLE, paused or taken out by a review frees its card; a reopened attempt holds it again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await joinedDig(bo, debate, "added:o:0", "REFUSED");
    expect(await stateOf(debate.ref, "added:o:0", bo)).toBe("FREE");
    const unavailable = await joinedDig(bo, debate, "added:o:1", "UNAVAILABLE");
    expect(await stateOf(debate.ref, "added:o:1", bo)).toBe("FREE");
    // A later release reopens it (0196 puts it back to unsettled): undecided again, it holds the card again.
    await seeded([["UPDATE identity.public_contribution SET outcome=NULL, checked_at=NULL WHERE dig_run_id=$1", [unavailable]]]);
    expect(await stateOf(debate.ref, "added:o:1", bo)).toBe("DIGGING");
    const failed = await joinedDig(bo, debate, "added:o:2");
    await seeded([["UPDATE core.work_item SET state='FAILED', terminal_reason='TEST_FAILED' WHERE run_id=$1", [failed]]]);
    expect(await stateOf(debate.ref, "added:o:2", bo)).toBe("FREE");
    const paused = await joinedDig(bo, debate, "added:o:3");
    await seeded([[`INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
      VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)`, [paused, bo.ownerRef]]]);
    expect(await stateOf(debate.ref, "added:o:3", bo)).toBe("FREE");
    const takenOut = await joinedDig(bo, debate, "added:o:4", "ALLOWED");
    expect(await stateOf(debate.ref, "added:o:4", bo)).toBe("DUG");
    await seeded([["INSERT INTO identity.public_review_detached (dig_run_id,publication_ref,revision) VALUES ($1,$2,1)", [takenOut, debate.ref]]]);
    expect(await stateOf(debate.ref, "added:o:4", bo)).toBe("FREE");
    // A freed card takes a new dig.
    await joinedDig(bo, debate, "added:o:0");
    expect(await stateOf(debate.ref, "added:o:0", bo)).toBe("DIGGING");
  }, 300_000);

  it("another publication, another card, a reference that names no card and a debate that is not public never interfere", async () => {
    const [ana, bo] = [await account(), await account()];
    const [one, two] = [await publishedDebate(ana), await publishedDebate(ana)];
    await joinedDig(bo, one, "added:w", "ALLOWED");
    expect(await stateOf(two.ref, "added:w", bo)).toBe("FREE");
    expect(await stateOf(one.ref, "added:o:0", bo)).toBe("FREE");
    expect(await stateOf(one.ref, "added:more-kp07", bo)).toBe("FREE");
    // A reference that names no card, and a publication that is not public: null.
    expect(await stateOf(one.ref, "b1", bo)).toBeNull();
    expect(await stateOf(randomUUID(), "added:w", bo)).toBeNull();
    // A join on a reference that names no card is refused before anything.
    await expect(joinCard(bo, one.ref, await digRun(bo), "b1")).rejects.toMatchObject({ code: "22023" });
    // A run that is not the joiner's own never joins.
    expect(await joinCard(bo, two.ref, await digRun(ana), "added:w")).toEqual({ outcome: "NOT_OWNED", digLevel: null });
  }, 300_000);

  it("two joins on one card in the same instant: exactly one joins, the other is refused TAKEN", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const [mine, theirs] = [await digRun(bo), await digRun(cy)];
    const outcomes = await Promise.all([joinCard(bo, debate.ref, mine, "added:w"), joinCard(cy, debate.ref, theirs, "added:w")]);
    expect(outcomes.map((one) => one.outcome).sort()).toEqual(["JOINED", "TAKEN"]);
    expect((await database.pool.query("SELECT 1 FROM identity.public_contribution WHERE publication_ref=$1 AND position_ref='added:w'", [debate.ref])).rowCount).toBe(1);
  }, 300_000);

  it("only the API's billing role may call them; the runner, the authorization login and the other workers may not", async () => {
    for (const signature of [READ, JOIN]) {
      const grantees = (await database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
        FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
        WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee);
      expect(grantees, signature).toEqual(["debateai_billing_runtime"]);
      // Definers with the search path pinned, owned as 0147's join is.
      expect((await database.pool.query(`SELECT p.prosecdef AS definer, p.proconfig AS config,
          p.proowner = (SELECT j.proowner FROM pg_proc AS j WHERE j.oid='identity.join_public_tree(uuid,uuid,uuid,uuid,text)'::regprocedure) AS same_owner
        FROM pg_proc AS p WHERE p.oid=$1::regprocedure`, [signature])).rows, signature).toEqual([{ definer: true, config: ["search_path=pg_catalog"], same_owner: true }]);
    }
    for (const key of ["AUTHORIZATION_DATABASE_URL", "RUNNER_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.read_public_card_state($1,$2)", [randomUUID(), "added:w"]), key).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT * FROM identity.join_public_card_dig($1,$2,$3,$4)", [randomUUID(), randomUUID(), randomUUID(), "added:w"]), key)
        .rejects.toMatchObject({ code: "42501" });
    }
  }, 120_000);
});
