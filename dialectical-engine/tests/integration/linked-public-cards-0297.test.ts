// tests/integration/linked-public-cards-0297.test.ts
// Migration 0297 on real PostgreSQL, on the product's own logins: several cards of a public debate in one dig, and which cards are being dug.
// The cards a Start holds before its run is made, the join of them all, what frees them, what the page's read and its mark say of them, and
// that for a dig on one card the state is 0202's, whose function the release before calls. Debates and digs are made up; a dig's outcome, its
// row on the path, the page's copy, a failed debate, a pause and a review's steps are written past their triggers. No vendor is contacted.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, migrate, PostgresPublicTreeRepository, readPublicCards, type Pool, type PublicCardsRead } from "@debateai/db";
import { PostgresLiveMarksRepository } from "../../apps/api/src/live/marks.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

let database: TestDatabase;
let logins: RlsLogins | undefined;
let runtime: Pool;
let marksPool: Pool;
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

/** As the release before's asks route calls it: on the API's request login, inside the person's own request. */
const stateOf = (ref: string, positionRef: string, who: StoryEncryptedOwner) =>
  inAccountRequest(tokens.get(who.ownerRef)!, async () =>
    (await runtime.query<{ state: string | null }>("SELECT identity.read_public_card_state($1,$2) AS state", [ref, positionRef])).rows[0]!.state);
/** A page copy's sealed shape (0137's envelope under the publication's key); its bytes are never opened here. */
const envelopeOf = (ref: string) => JSON.stringify({ v: "1", keyId: `publication-snapshot:${ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
/** The page's copy of a dig's row, next in the page's order, as the API's sweep writes it, with the reference the page names it by. */
async function copiedRow(debate: Readonly<{ ref: string }>, run: string, positionRef: string, row: string): Promise<string> {
  const publicRef = randomUUID();
  await seeded([[`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
    SELECT $1, COALESCE(max(update_seq),0)+1, $2, 'PATH', $3, $4, $5::jsonb FROM identity.public_debate_update WHERE publication_ref=$1`,
  [debate.ref, row, positionRef, run, envelopeOf(debate.ref)]],
  ["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [row, publicRef]]]);
  return publicRef;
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
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-linked-cards-"));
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
  marksPool = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  opened.push(marksPool);
  if (contentCipherFor(runtime) === undefined) configureContentEncryption(runtime, contentCipherFor(database.pool)!);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

const treeOf = () => new PostgresPublicTreeRepository(runtime);
const inRequest = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
const hold = (who: StoryEncryptedOwner, debate: Readonly<{ ref: string }>, runId: string, positionRefs: readonly string[]) =>
  inRequest(who, () => treeOf().holdCards({ ownerRef: who.ownerRef, publicationRef: debate.ref, runId, positionRefs }));
const joinCards = (who: StoryEncryptedOwner, debate: Readonly<{ ref: string; root: string }>, run: string, positionRefs: readonly string[]) =>
  inRequest(who, () => treeOf().joinCards({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: run, positionRefs }));
const release = (who: StoryEncryptedOwner, runId: string) => inRequest(who, () => treeOf().releaseCards(who.ownerRef, runId));
/** A Start as the API makes it: the cards held under an id chosen first, the run made under that id, then its join. */
async function started(who: StoryEncryptedOwner, debate: Readonly<{ ref: string; root: string }>, positionRefs: readonly string[]): Promise<string> {
  const run = randomUUID();
  expect(await hold(who, debate, run, positionRefs)).toEqual({ outcome: "HELD" });
  await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?", undefined, { digRun: true, runId: run });
  await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  expect(await joinCards(who, debate, run, positionRefs)).toEqual({ outcome: "JOINED", digLevel: 1 });
  return run;
}
const cardsOf = async (ref: string): Promise<PublicCardsRead> => (await readPublicCards(runtime, ref))!;
const takenOf = async (ref: string) => Object.fromEntries((await cardsOf(ref)).taken);
const holdsOf = async (ref: string) => (await database.pool.query<{ position_ref: string }>(
  "SELECT position_ref FROM identity.public_card_hold WHERE publication_ref=$1 ORDER BY run_id, card_no", [ref])).rows.map((row) => row.position_ref);
const alsoOf = async (run: string) => (await database.pool.query<{ position_ref: string }>(
  "SELECT position_ref FROM identity.public_dig_also_card WHERE dig_run_id=$1 ORDER BY card_no", [run])).rows.map((row) => row.position_ref);
const markOf = async (ref: string) => (await new PostgresLiveMarksRepository(marksPool).publicMarks([ref]))[0]!;
/** A joined dig's own row on its path, then allowed, as the runner and the check leave it. */
async function allowed(who: StoryEncryptedOwner, debate: Readonly<{ ref: string; root: string }>, run: string, positionRef: string): Promise<string> {
  const row = randomUUID();
  await seeded([
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL)`, [row, run, who.ownerRef, debate.root, positionRef]],
    [`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,outcome,changed,fate_before,fate_after,writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
      VALUES ($1,$2,$3,$4,$5,'READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`, [row, run, who.ownerRef, debate.root, positionRef]],
    ["UPDATE identity.public_contribution SET outcome='ALLOWED', checked_at=now() WHERE dig_run_id=$1", [run]]]);
  return row;
}
const PAIR = ["added:w", "added:o:0"] as const;

describe("0297: several cards of a public debate in one dig, and which cards are being dug", () => {
  it("two cards held, joined and dug as one: both taken from the hold on, one path named after the first, with the other recorded", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    expect(await cardsOf(debate.ref)).toEqual({ taken: new Map(), arriving: new Set(), joined: new Map() });
    const run = randomUUID();
    expect(await hold(bo, debate, run, PAIR)).toEqual({ outcome: "HELD" });
    expect(await takenOf(debate.ref)).toEqual({ "added:w": "DIGGING", "added:o:0": "DIGGING" });
    await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true, runId: run });
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    expect(await joinCards(bo, debate, run, PAIR)).toEqual({ outcome: "JOINED", digLevel: 1 });
    expect([await holdsOf(debate.ref), await alsoOf(run)]).toEqual([[], ["added:o:0"]]);
    expect(await takenOf(debate.ref)).toEqual({ "added:w": "DIGGING", "added:o:0": "DIGGING" });
    // Said again by a Start that was cut and asks twice: nothing is written twice.
    expect(await joinCards(bo, debate, run, PAIR)).toMatchObject({ outcome: "ALREADY" });
    expect(await alsoOf(run)).toEqual(["added:o:0"]);
    const row = await allowed(bo, debate, run, "added:w");
    const arriving = await cardsOf(debate.ref);
    expect(arriving).toEqual({ taken: new Map([["added:o:0", "DUG"], ["added:w", "DUG"]]), arriving: new Set(["added:o:0", "added:w"]), joined: new Map() });
    const shown = await copiedRow(debate, run, "added:w", row);
    expect(await cardsOf(debate.ref)).toEqual({ ...arriving, arriving: new Set(), joined: new Map([[shown, [...PAIR]]]) });
  }, 300_000);

  it("holds taken in the same instant on overlapping cards: one has all of its cards, every other is told the first of its own that is not free and holds nothing", async () => {
    const people = await Promise.all(Array.from({ length: 6 }, () => account()));
    const debate = await publishedDebate(people[0]!);
    const asked = [["added:w", "added:o:0"], ["added:o:0", "added:o:1"], ["added:w", "added:o:1", "added:o:0"], ["added:o:0"], ["added:o:1", "added:o:0"], ["added:o:2", "added:o:0"]];
    const outcomes = await Promise.all(people.map((who, at) => hold(who, debate, randomUUID(), asked[at]!)));
    const won = outcomes.findIndex((outcome) => outcome.outcome === "HELD");
    expect(outcomes.filter((outcome) => outcome.outcome === "HELD")).toHaveLength(1);
    expect(await holdsOf(debate.ref)).toEqual(asked[won]);
    outcomes.forEach((outcome, at) => {
      if (at !== won) expect(outcome, String(at)).toEqual({ outcome: "CARD_TAKEN", state: "DIGGING", cardRef: asked[at]!.find((card) => asked[won]!.includes(card)) });
    });
  }, 300_000);

  it("a hold waits for another Start's hold on the same debate that is not written yet, and then is told", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await database.pool.connect();
    try {
      await first.query("BEGIN");
      // The lock and the row of the first Start, not committed yet.
      await first.query("SELECT pg_advisory_xact_lock(hashtextextended('identity:public-tree:' || $1::text, 0))", [debate.ref]);
      await first.query("INSERT INTO identity.public_card_hold (run_id,card_no,owner_ref,publication_ref,position_ref) VALUES ($1,1,$2,$3,'added:o:0')", [randomUUID(), bo.ownerRef, debate.ref]);
      let answered = false;
      const second = hold(cy, debate, randomUUID(), PAIR).finally(() => { answered = true; });
      await vi.waitFor(async () => expect(answered || (await database.pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%hold_public_cards%' AND pid <> pg_backend_pid()")).rowCount === 1).toBe(true), { timeout: 30_000, interval: 25 });
      expect(answered).toBe(false);
      await first.query("COMMIT");
      expect(await second).toEqual({ outcome: "CARD_TAKEN", state: "DIGGING", cardRef: "added:o:0" });
    } catch (error) { await first.query("ROLLBACK"); throw error; } finally { first.release(); }
    expect(await holdsOf(debate.ref)).toEqual(["added:o:0"]);
  }, 300_000);

  it("a hold is given back by its own person only, stops counting after ten minutes, and still joins late while nobody took the cards", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = randomUUID();
    await hold(bo, debate, run, PAIR);
    expect(await release(cy, run)).toBe("NONE");
    expect(await holdsOf(debate.ref)).toHaveLength(2);
    expect([await release(bo, run), await release(bo, run)]).toEqual(["RELEASED", "NONE"]);
    expect(await takenOf(debate.ref)).toEqual({});
    // The process that held them is gone, and nobody gave them back.
    const lost = await digRun(bo);
    await seeded([[`INSERT INTO identity.public_card_hold (run_id,card_no,owner_ref,publication_ref,position_ref,held_at)
      VALUES ($1,1,$2,$3,'added:w',now()-interval '11 minutes'),($1,2,$2,$3,'added:o:0',now()-interval '11 minutes')`, [lost, bo.ownerRef, debate.ref]]]);
    expect(await takenOf(debate.ref)).toEqual({});
    expect(await joinCards(bo, debate, lost, PAIR)).toMatchObject({ outcome: "JOINED" });
    const other = await publishedDebate(ana);
    const late = await digRun(bo);
    await seeded([[`INSERT INTO identity.public_card_hold (run_id,card_no,owner_ref,publication_ref,position_ref,held_at)
      VALUES ($1,1,$2,$3,'added:w',now()-interval '11 minutes')`, [late, bo.ownerRef, other.ref]]]);
    await started(cy, other, ["added:w"]);
    // Somebody else's hold swept it: the late one has nothing to join by.
    expect(await joinCards(bo, other, late, ["added:w"])).toEqual({ outcome: "CARD_TAKEN", digLevel: null });
  }, 300_000);

  it("a join with no hold, or whose hold is another person's or of other cards, joins only while every card is free", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const held = randomUUID();
    await hold(bo, debate, held, ["added:o:0"]);
    expect(await joinCards(cy, debate, await digRun(cy), PAIR)).toEqual({ outcome: "CARD_TAKEN", digLevel: null });
    expect(await takenOf(debate.ref)).toEqual({ "added:o:0": "DIGGING" });
    const free = await digRun(cy);
    expect(await joinCards(cy, debate, free, ["added:w", "added:o:1"])).toMatchObject({ outcome: "JOINED" });
    expect(await alsoOf(free)).toEqual(["added:o:1"]);
    // Held for one card, joined for two: the hold is not theirs to use for the second.
    const mine = randomUUID();
    await hold(bo, debate, mine, ["added:o:2"]);
    await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true, runId: mine });
    expect(await joinCards(bo, debate, mine, ["added:o:2", "added:o:1"])).toEqual({ outcome: "CARD_TAKEN", digLevel: null });
    // Held by one person under a run's id that turns out to be somebody else's run: the hold is not that person's to use, and it stays.
    const theirs = randomUUID();
    await hold(bo, debate, theirs, ["added:o:3"]);
    await createEncryptedStoryRun(database.pool, cy, "Would winter ridership fill it?", undefined, { digRun: true, runId: theirs });
    expect(await joinCards(cy, debate, theirs, ["added:o:3"])).toEqual({ outcome: "CARD_TAKEN", digLevel: null });
    expect(await holdsOf(debate.ref)).toContain("added:o:3");
  }, 300_000);

  it("a linked dig that was paused goes on after another on its first card landed: both are on one path, and each row says its own dig's cards", async () => {
    const [ana, eve, dan] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const eves = await started(eve, debate, PAIR);
    await seeded([[`INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
      VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)`, [eves, eve.ownerRef]]]);
    const dans = await started(dan, debate, ["added:w", "added:o:1"]);
    const first = await copiedRow(debate, dans, "added:w", await allowed(dan, debate, dans, "added:w"));
    expect(await cardsOf(debate.ref)).toEqual({ taken: new Map([["added:o:1", "DUG"], ["added:w", "DUG"]]), arriving: new Set(), joined: new Map([[first, ["added:w", "added:o:1"]]]) });
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind) VALUES ($1,2,$2,'RESUMED')", [eves, eve.ownerRef]]]);
    const evesRow = await allowed(eve, debate, eves, "added:w");
    const second = await copiedRow(debate, eves, "added:w", evesRow);
    expect(await cardsOf(debate.ref)).toEqual({ taken: new Map([["added:o:0", "DUG"], ["added:o:1", "DUG"], ["added:w", "DUG"]]), arriving: new Set(),
      joined: new Map([[first, ["added:w", "added:o:1"]], [second, [...PAIR]]]) });
    // A review that takes the first of them out takes the later row off the page too, until it is put back: a row off the page says no cards.
    await reviewed(debate, "REMOVE_DIG", dans);
    expect(await cardsOf(debate.ref)).toEqual({ taken: new Map(), arriving: new Set(), joined: new Map() });
    await reviewed(debate, "PUT_BACK", evesRow);
    expect(await cardsOf(debate.ref)).toEqual({ taken: new Map([["added:o:0", "DUG"], ["added:w", "DUG"]]), arriving: new Set(), joined: new Map([[second, [...PAIR]]]) });
  }, 300_000);

  it("whatever 0202 says of a card with one dig on it, the new read says; a linked dig's other cards go with it, freed and held again together", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await started(bo, debate, PAIR);
    const said = async () => {
      const [cards, before] = [await takenOf(debate.ref), await stateOf(debate.ref, "added:w", bo)];
      expect(cards["added:w"] ?? "FREE").toBe(before);
      expect(cards["added:o:0"] ?? "FREE").toBe(before);
      // The release before knows a linked dig by its first card alone.
      expect(await stateOf(debate.ref, "added:o:0", bo)).toBe("FREE");
      return before;
    };
    const work = (state: string, reason: string | null) => seeded([["UPDATE core.work_item SET state=$2, terminal_reason=$3 WHERE run_id=$1", [run, state, reason]]]);
    const outcome = (value: string | null) => seeded([["UPDATE identity.public_contribution SET outcome=$2, checked_at=CASE WHEN $2::text IS NULL THEN NULL ELSE now() END WHERE dig_run_id=$1", [run, value]]]);
    expect(await said()).toBe("DIGGING");
    const settled = (await database.pool.query<{ state: string; terminal_reason: string | null }>("SELECT state,terminal_reason FROM core.work_item WHERE run_id=$1 LIMIT 1", [run])).rows[0]!;
    await work("FAILED", "TEST_FAILED");
    expect(await said()).toBe("FREE");
    await work(settled.state, settled.terminal_reason);
    expect(await said()).toBe("DIGGING");
    await seeded([[`INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
      VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)`, [run, bo.ownerRef]]]);
    expect(await said()).toBe("FREE");
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind) VALUES ($1,2,$2,'RESUMED')", [run, bo.ownerRef]]]);
    expect(await said()).toBe("DIGGING");
    for (const value of ["REFUSED", "UNAVAILABLE"]) { await outcome(value); expect(await said(), value).toBe("FREE"); }
    await outcome(null);
    const row = await allowed(bo, debate, run, "added:w");
    expect(await said()).toBe("DUG");
    await seeded([["INSERT INTO identity.public_page_skip (source_id,publication_ref,kind,code) VALUES ($1,$2,'PATH','KEY_GONE')", [row, debate.ref]]]);
    expect(await said()).toBe("FREE");
    await seeded([["DELETE FROM identity.public_page_skip WHERE source_id=$1", [row]]]);
    await copiedRow(debate, run, "added:w", row);
    expect(await said()).toBe("DUG");
    await reviewed(debate, "REMOVE_DIG", run);
    expect(await said()).toBe("FREE");
    expect((await cardsOf(debate.ref)).joined).toEqual(new Map());
  }, 300_000);

  it("a dig a review took out frees its cards at once: while it is being dug, and once allowed with its path not on the page yet", async () => {
    const [ana, bo] = [await account(), await account()];
    for (const written of [false, true]) {
      const debate = await publishedDebate(ana);
      const run = await started(bo, debate, PAIR);
      if (written) await allowed(bo, debate, run, "added:w");
      expect(await takenOf(debate.ref), String(written)).toEqual(Object.fromEntries(PAIR.map((card) => [card, written ? "DUG" : "DIGGING"])));
      await reviewed(debate, "REMOVE_DIG", run);
      expect(await cardsOf(debate.ref), String(written)).toEqual({ taken: new Map(), arriving: new Set(), joined: new Map() });
      expect(await stateOf(debate.ref, "added:w", bo), String(written)).toBe("FREE");
    }
  }, 300_000);

  it("a dig its person deleted, and one whose person's account is not live, free their cards", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const deleted = await started(bo, debate, PAIR);
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,now(),1,0)", [deleted]]]);
    expect(await takenOf(debate.ref)).toEqual({});
    await started(bo, debate, PAIR);
    expect(await takenOf(debate.ref)).toEqual({ "added:w": "DIGGING", "added:o:0": "DIGGING" });
    await seeded([[`UPDATE identity."user" SET state='suspended' WHERE user_id=$1`, [bo.userId]]]);
    expect(await takenOf(debate.ref)).toEqual({});
    expect(await stateOf(debate.ref, "added:w", ana)).toBe("FREE");
  }, 300_000);

  it("a person's export reads the other cards of their own digs alone, and only while its own worker holds the lease", async () => {
    const [ana, eve, dan] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const eves = await started(eve, debate, PAIR);
    await started(dan, debate, ["added:o:1", "added:o:2"]);
    const [exportId, worker] = [randomUUID(), randomUUID()];
    await seeded([[`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
      VALUES ($1,$2,$3,'en','PREPARING',now(),1,$4,now()+interval '10 minutes')`, [exportId, eve.userId, eve.sessionId, worker]]]);
    const read = async (by: string) => (await database.pool.query<{ read: unknown }>("SELECT identity.read_data_export_linked_cards($1,$2) AS read", [exportId, by])).rows[0]!.read;
    expect(await read(worker)).toEqual({ also_cards: [{ dig_run_id: eves, card_no: 2, position_ref: "added:o:0" }] });
    await expect(read(randomUUID())).rejects.toThrow("DATA_EXPORT_LEASE_INVALID");
  }, 300_000);

  it("the cards' mark moves exactly when the cards a page says are being dug change, and the page's own mark does not move with them", async () => {
    const [ana, bo] = [await account(), await account()];
    const [debate, other] = [await publishedDebate(ana), await publishedDebate(ana)];
    const [empty, elsewhere] = [await markOf(debate.ref), await markOf(other.ref)];
    const run = randomUUID();
    await hold(bo, debate, run, PAIR);
    const held = await markOf(debate.ref);
    expect(held.cards).not.toBe(empty.cards);
    expect(held.mark).toBe(empty.mark);
    // From the hold to the joined dig nothing changes for a reader, and nobody is told.
    await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true, runId: run });
    await joinCards(bo, debate, run, PAIR);
    expect(await markOf(debate.ref)).toEqual(held);
    const row = await allowed(bo, debate, run, "added:w");
    expect((await markOf(debate.ref)).cards).toBe(held.cards);
    // The path lands: the page's mark moves, and the cards are no longer being dug.
    await copiedRow(debate, run, "added:w", row);
    const landed = await markOf(debate.ref);
    expect(landed.mark).not.toBe(empty.mark);
    expect(landed.cards).toBe(empty.cards);
    expect(await markOf(other.ref)).toEqual(elsewhere);
    // Taken, then given back: the mark is the first one again.
    const next = randomUUID();
    await hold(bo, debate, next, ["added:o:1"]);
    expect((await markOf(debate.ref)).cards).not.toBe(landed.cards);
    await release(bo, next);
    expect(await markOf(debate.ref)).toEqual(landed);
  }, 300_000);

  it("refuses what is no list of cards, another person's hand, an id a run already has, and a debate that is not public", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    for (const refs of [[], ["added:w", "added:w"], ["b1"], ["added:w", "added:b1"], ["added:o:01"], ["added:w", "added:o:0", "added:o:1", "added:o:2", "added:o:3"]]) {
      await expect(hold(bo, debate, randomUUID(), refs), refs.join()).rejects.toMatchObject({ code: "22023" });
      await expect(joinCards(bo, debate, randomUUID(), refs), refs.join()).rejects.toMatchObject({ code: "22023" });
    }
    await expect(hold(bo, debate, await digRun(bo), PAIR)).rejects.toMatchObject({ code: "22023" });
    const asOther = { ownerRef: ana.ownerRef, publicationRef: debate.ref, positionRefs: [...PAIR] };
    await expect(inRequest(cy, () => treeOf().holdCards({ ...asOther, runId: randomUUID() }))).rejects.toMatchObject({ code: "42501" });
    await expect(inRequest(cy, () => treeOf().joinCards({ ...asOther, parentRunId: debate.root, childRunId: randomUUID() }))).rejects.toMatchObject({ code: "42501" });
    await expect(inRequest(cy, () => treeOf().releaseCards(ana.ownerRef, randomUUID()))).rejects.toMatchObject({ code: "42501" });
    expect(await hold(bo, { ref: randomUUID() }, randomUUID(), PAIR)).toEqual({ outcome: "NOT_PUBLIC" });
    expect(await readPublicCards(runtime, randomUUID())).toBeNull();
    expect(await holdsOf(debate.ref)).toEqual([]);
  }, 300_000);

  it("each function has its one caller, no login reads or writes the two tables, and a recorded card stays with its dig", async () => {
    const callers = (await database.pool.query<{ name: string; grantee: string | null }>(`SELECT p.proname AS name, string_agg(coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC'), ',') FILTER (WHERE a.grantee<>p.proowner) AS grantee
      FROM pg_proc AS p LEFT JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a ON true
      WHERE p.pronamespace='identity'::regnamespace AND p.proname = ANY($1) GROUP BY p.oid, p.proname ORDER BY 1`,
    [["guard_public_dig_also_card", "public_cards_taken", "public_cards_now", "public_card_list_valid", "hold_public_cards", "join_public_cards", "release_public_cards", "read_public_cards", "count_public_dig_cards", "read_live_card_marks"]])).rows;
    expect(Object.fromEntries(callers.map((row) => [row.name, row.grantee]))).toEqual({ guard_public_dig_also_card: null, public_cards_taken: null, public_cards_now: null, public_card_list_valid: null,
      hold_public_cards: "debateai_billing_runtime", join_public_cards: "debateai_billing_runtime", release_public_cards: "debateai_billing_runtime",
      read_public_cards: "debateai_runtime", count_public_dig_cards: "debateai_rls_all_accounts", read_live_card_marks: "debateai_rls_all_accounts" });
    for (const table of ["identity.public_card_hold", "identity.public_dig_also_card"]) {
      await expect(runtime.query(`SELECT 1 FROM ${table}`), table).rejects.toMatchObject({ code: "42501" });
      await expect(marksPool.query(`SELECT 1 FROM ${table}`), table).rejects.toMatchObject({ code: "42501" });
    }
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await started(bo, debate, PAIR);
    await expect(database.pool.query("DELETE FROM identity.public_dig_also_card WHERE dig_run_id=$1", [run])).rejects.toMatchObject({ message: "PUBLIC_DEBATE_APPEND_ONLY" });
    await expect(database.pool.query("UPDATE identity.public_dig_also_card SET position_ref='added:o:3' WHERE dig_run_id=$1", [run])).rejects.toThrow();
    expect(await alsoOf(run)).toEqual(["added:o:0"]);
    const count = async (id: string) => (await marksPool.query<{ cards: number | null }>("SELECT identity.count_public_dig_cards($1) AS cards", [id])).rows[0]!.cards;
    expect([await count(run), await count(await started(bo, debate, ["added:o:1"])), await count(debate.root), await count(randomUUID())]).toEqual([2, 1, null, null]);
    expect((await database.pool.query(`SELECT role, has_function_privilege(role, 'identity.count_public_dig_cards(uuid)', 'EXECUTE') AS may
      FROM unnest(ARRAY['debateai_runtime','debateai_billing_runtime']) AS role ORDER BY role`)).rows).toEqual([{ role: "debateai_billing_runtime", may: false }, { role: "debateai_runtime", may: false }]);
  }, 300_000);

  it("applied again over itself it changes nothing", async () => {
    const shape = async () => (await database.pool.query(`SELECT p.proname, md5(p.prosrc) AS body, p.proacl::text AS acl, p.proowner::regrole::text AS owner FROM pg_proc AS p
      WHERE p.pronamespace='identity'::regnamespace AND p.proname ~ '(public_cards|public_card_list|public_dig_cards|live_card_marks|also_card)' ORDER BY 1`)).rows;
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await started(bo, debate, PAIR);
    const [before, taken] = [await shape(), await takenOf(debate.ref)];
    await database.pool.query(await readFile(join(process.cwd(), "migrations/0297_linked_public_cards.sql"), "utf8"));
    expect(await shape()).toEqual(before);
    expect(await takenOf(debate.ref)).toEqual(taken);
  }, 300_000);
});
