// tests/integration/public-card-dig-0202.test.ts
// Migration 0202 on real PostgreSQL, on the product's own logins: one dig per card under a public debate's main question. Every state here is
// asked of two functions on the API's request login, which must give one answer: 0202's own (identity.read_public_card_state), which the
// release before 0301 calls beside the new release and after a way back, and the one the asks route reads now (0301's
// identity.read_public_point_state, through readCardState). A card dig is joined as every public dig joins (0147's
// identity.join_public_tree). Debates and digs are made up; a dig's outcome, its own row on the path, the page's copy of it, a page
// skip, a failed debate, a pause and a review's steps are written past their triggers, as the database's own fixtures do. No vendor is
// contacted.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPublicAddedPathRef, PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, migrate, PostgresPublicTreeRepository, type Pool } from "@debateai/db";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const READ = "identity.read_public_card_state(uuid,text)";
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

/**
 * A card's state from 0202's own function, on the API's request login, inside the person's own request; what the asks route reads there now
 * (0301's function, through the repository) must say the same.
 */
const stateOf = (ref: string, positionRef: string, who: StoryEncryptedOwner) => inAccountRequest(tokens.get(who.ownerRef)!, async () => {
  const { state } = (await runtime.query<{ state: string | null }>("SELECT identity.read_public_card_state($1,$2) AS state", [ref, positionRef])).rows[0]!;
  expect(await new PostgresPublicTreeRepository(runtime).readCardState(ref, positionRef), `0301's function on ${JSON.stringify(positionRef)}`).toBe(state);
  return state;
});
/** A dig's join as the asks route joins every public dig, a card's too: 0147's join, under the debate itself, on the card's reference. */
const joinOn = (who: StoryEncryptedOwner, debate: Readonly<{ ref: string; root: string }>, run: string, positionRef: string) =>
  inAccountRequest(tokens.get(who.ownerRef)!, () => new PostgresPublicTreeRepository(runtime).join({ ownerRef: who.ownerRef, publicationRef: debate.ref,
    parentRunId: debate.root, childRunId: run, positionRef }));
/** A dig joined on the reference as a press would join it, then left at `outcome` (null: still running). */
async function joinedDig(digger: StoryEncryptedOwner, debate: Readonly<{ ref: string; root: string }>, positionRef: string, outcome: "ALLOWED" | "REFUSED" | "UNAVAILABLE" | null = null): Promise<string> {
  const run = await digRun(digger);
  expect(await joinOn(digger, debate, run, positionRef)).toEqual({ outcome: "JOINED", digLevel: 1 });
  if (outcome !== null) await seeded([["UPDATE identity.public_contribution SET outcome=$2, checked_at=now() WHERE dig_run_id=$1", [run, outcome]]]);
  return run;
}
/** A page copy's sealed shape (0137's envelope under the publication's key); its bytes are never opened here. */
const envelopeOf = (ref: string) => JSON.stringify({ v: "1", keyId: `publication-snapshot:${ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
/**
 * A dig that wrote its own rewrite of the path (its step-0 row, as the runner writes it) and was allowed, as the check and the publication
 * check leave it; `copied`: the page's copy of that row is written too. Its row's id, which the page's copy and a page skip name.
 */
async function landedDig(digger: StoryEncryptedOwner, debate: Readonly<{ ref: string; root: string }>, positionRef: string, copied: boolean): Promise<Readonly<{ run: string; row: string }>> {
  const run = await joinedDig(digger, debate, positionRef);
  const row = randomUUID();
  await seeded([
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL)`, [row, run, digger.ownerRef, debate.root, positionRef]],
    [`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,outcome,changed,fate_before,fate_after,writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
      VALUES ($1,$2,$3,$4,$5,'READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`, [row, run, digger.ownerRef, debate.root, positionRef]],
    ["UPDATE identity.public_contribution SET outcome='ALLOWED', checked_at=now() WHERE dig_run_id=$1", [run]]]);
  if (copied) await copiedRow(debate, run, positionRef, row);
  return { run, row };
}
/** The page's copy of a dig's row, next in the page's order, as the API's sweep writes it. */
async function copiedRow(debate: Readonly<{ ref: string }>, run: string, positionRef: string, row: string): Promise<void> {
  await seeded([[`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
    SELECT $1, COALESCE(max(update_seq),0)+1, $2, 'PATH', $3, $4, $5::jsonb FROM identity.public_debate_update WHERE publication_ref=$1`,
  [debate.ref, row, positionRef, run, envelopeOf(debate.ref)]]]);
}
/** A review step on the debate (0150's log), next in its order: a dig taken out, or one row put back. */
async function reviewed(debate: Readonly<{ ref: string }>, action: "REMOVE_DIG" | "PUT_BACK", piece: string): Promise<void> {
  await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
    SELECT $1, COALESCE(max(revision),0)+1, $2, $3, $4, $5, $6, $7 FROM identity.public_review_event WHERE publication_ref=$1`,
  [debate.ref, action, action === "REMOVE_DIG" ? "DIG" : "UPDATE", piece, randomUUID(), randomUUID(), randomBytes(32).toString("hex")]]]);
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
  it("a card is free until a dig joins on it, being dug while it runs, and dug once allowed: its path's row about to be copied, then shown", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("FREE");
    const first = await joinedDig(bo, debate, "added:w");
    expect(await stateOf(debate.ref, "added:w", cy)).toBe("DIGGING");
    // Allowed, its own rewrite written and not yet copied to the page: nothing says it never will be.
    const landed = await landedDig(cy, debate, "added:o:0", false);
    expect(await stateOf(debate.ref, "added:o:0", bo)).toBe("DUG");
    await copiedRow(debate, landed.run, "added:o:0", landed.row);
    expect(await stateOf(debate.ref, "added:o:0", bo)).toBe("DUG");
    // An allowed dig with no row of its own on the path holds nothing: the page has nothing of it to show.
    await seeded([["UPDATE identity.public_contribution SET outcome='ALLOWED', checked_at=now() WHERE dig_run_id=$1", [first]]]);
    expect(await stateOf(debate.ref, "added:w", cy)).toBe("FREE");
  }, 300_000);

  it("a review that takes out an earlier dig hides the card's path and frees the card; putting the path's row back takes the card again", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    // A dig on one of the debate's own paths reaches the page first; the card's dig after it.
    const earlier = await landedDig(bo, debate, "b1", true);
    const card = await landedDig(cy, debate, "added:w", true);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("DUG");
    // Every row written after the dig taken out is off the page until it is put back (0150): the card's path left the page with it.
    await reviewed(debate, "REMOVE_DIG", earlier.run);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("FREE");
    await reviewed(debate, "PUT_BACK", card.row);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("DUG");
    // The card's own dig taken out frees it for good.
    await reviewed(debate, "REMOVE_DIG", card.run);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("FREE");
  }, 300_000);

  it("a path the page will never copy (its key went first, or the check on the copy refused it) frees the card", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const card = await landedDig(bo, debate, "added:w", false);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("DUG");
    await seeded([["INSERT INTO identity.public_page_skip (source_id,publication_ref,kind,code) VALUES ($1,$2,'PATH','KEY_GONE')", [card.row, debate.ref]]]);
    expect(await stateOf(debate.ref, "added:w", bo)).toBe("FREE");
  }, 300_000);

  it("two digs on one card joined in the same instant both join, under the debate itself, and the card is being dug", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const [mine, theirs] = [await digRun(bo), await digRun(cy)];
    const outcomes = await Promise.all([joinOn(bo, debate, mine, "added:w"), joinOn(cy, debate, theirs, "added:w")]);
    expect(outcomes).toEqual([{ outcome: "JOINED", digLevel: 1 }, { outcome: "JOINED", digLevel: 1 }]);
    expect((await database.pool.query("SELECT dig_run_id FROM identity.public_contribution WHERE publication_ref=$1 AND parent_run_id=$2 AND position_ref='added:w' ORDER BY 1",
      [debate.ref, debate.root])).rows.map((row: { dig_run_id: string }) => row.dig_run_id)).toEqual([mine, theirs].sort());
    expect(await stateOf(debate.ref, "added:w", ana)).toBe("DIGGING");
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
    const takenOut = await landedDig(bo, debate, "added:o:4", true);
    expect(await stateOf(debate.ref, "added:o:4", bo)).toBe("DUG");
    await seeded([["INSERT INTO identity.public_review_detached (dig_run_id,publication_ref,revision) VALUES ($1,$2,1)", [takenOut.run, debate.ref]]]);
    expect(await stateOf(debate.ref, "added:o:4", bo)).toBe("FREE");
    // A freed card takes a new dig.
    await joinedDig(bo, debate, "added:o:0");
    expect(await stateOf(debate.ref, "added:o:0", bo)).toBe("DIGGING");
  }, 300_000);

  it("another publication, another card and a debate that is not public never interfere", async () => {
    const [ana, bo] = [await account(), await account()];
    const [one, two] = [await publishedDebate(ana), await publishedDebate(ana)];
    await landedDig(bo, one, "added:w", true);
    expect(await stateOf(one.ref, "added:w", bo)).toBe("DUG");
    expect(await stateOf(two.ref, "added:w", bo)).toBe("FREE");
    expect(await stateOf(one.ref, "added:o:0", bo)).toBe("FREE");
    expect(await stateOf(one.ref, "added:more-kp07", bo)).toBe("FREE");
    expect(await stateOf(randomUUID(), "added:w", bo)).toBeNull();
  }, 300_000);

  it("only the three kinds of card the contract names have a state: the database and the contract agree on every reference", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    for (const ref of ["added:b1", "added:foo", "added:o:01", "added:added:w", "b1", ""]) expect(await stateOf(debate.ref, ref, bo), ref).toBeNull();
    const references = ["added:w", "added:o:0", "added:o:7", "added:o:12", `added:o:${"1".repeat(142)}`, "added:more-kp00", "added:more-kp07", "added:more-kp59",
      "added:b1", "added:foo", "added:o:01", "added:added:w", "added:W", "added:w ", " added:w", "added:o:", "added:o:-1", "added:o:1a", `added:o:${"1".repeat(143)}`,
      "added:more-kp60", "added:more-kp7", "added:more-kp070", "added:more-", "added:more-b1", "added:", "added", "w", "o:0", "more-kp07", "b1", "added:w\n", "ADDED:w"];
    const agreed = await Promise.all(references.map(async (ref) => [ref, (await stateOf(debate.ref, ref, bo)) !== null] as const));
    expect(agreed).toEqual(references.map((ref) => [ref, isPublicAddedPathRef(ref)] as const));
    // Both sides of the list are there, so the comparison above means something.
    expect(agreed.filter(([, card]) => card).map(([ref]) => ref)).toEqual(references.slice(0, 8));
  }, 300_000);

  it("only the API's billing role may read a card's state; the runner, the authorization login and the other workers may not; no card join exists", async () => {
    const grantees = (await database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [READ])).rows.map((row) => row.grantee);
    expect(grantees).toEqual(["debateai_billing_runtime"]);
    // A definer with the search path pinned, owned as 0147's join is.
    expect((await database.pool.query(`SELECT p.prosecdef AS definer, p.proconfig AS config, p.provolatile AS volatility,
        p.proowner = (SELECT j.proowner FROM pg_proc AS j WHERE j.oid='identity.join_public_tree(uuid,uuid,uuid,uuid,text)'::regprocedure) AS same_owner
      FROM pg_proc AS p WHERE p.oid=$1::regprocedure`, [READ])).rows).toEqual([{ definer: true, config: ["search_path=pg_catalog"], volatility: "s", same_owner: true }]);
    // A card dig joins with 0147's join like any dig: the step adds no join of its own.
    expect((await database.pool.query("SELECT 1 FROM pg_proc WHERE proname='join_public_card_dig'")).rowCount).toBe(0);
    for (const key of ["AUTHORIZATION_DATABASE_URL", "RUNNER_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.read_public_card_state($1,$2)", [randomUUID(), "added:w"]), key).rejects.toMatchObject({ code: "42501" });
    }
  }, 120_000);
});
