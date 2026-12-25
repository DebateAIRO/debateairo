// tests/integration/public-open-point-hold-0303.test.ts
// Migration 0303 on real PostgreSQL, on the product's own logins: an open point of a public page is held as a card is (the owner, 25 December:
// "One goes on"). Two presses in one instant, the join, what frees the point, a hold's time, what the page's read says, 0297's cards beside it, and
// who may call it. Debates and digs are made up; a dig's outcome, its row on the path, the page's copy, a failed debate, a pause and a review's
// step are written past their triggers, as linked-public-cards-0297.test.ts writes them. No vendor is contacted.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, migrate, PostgresPublicTreeRepository, type Pool } from "@debateai/db";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type DevPrincipalKey, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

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
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-point-hold-"));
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

/** Four open points of a page, by the reference of the path each would add. */
const [BUTTER, FLOUR, SALT, EGGS] = ["a", "b", "c", "d"].map((digit) => `added:op:${digit.repeat(32)}`) as [string, string, string, string];
const inRequest = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
type Debate = Readonly<{ ref: string; root: string }>;
const hold = (who: StoryEncryptedOwner, debate: Readonly<{ ref: string }>, runId: string, point: string) => inRequest(who, async () =>
  (await runtime.query<{ outcome: string; point_state: string | null }>("SELECT outcome,point_state FROM identity.hold_public_point($1,$2,$3,$4)", [who.ownerRef, debate.ref, runId, point])).rows[0]!);
const joinPoint = (who: StoryEncryptedOwner, debate: Debate, run: string, point: string) => inRequest(who, async () =>
  (await runtime.query<{ outcome: string; dig_level: number | null }>("SELECT outcome,dig_level FROM identity.join_public_point($1,$2,$3,$4,$5)", [who.ownerRef, debate.ref, debate.root, run, point])).rows[0]!);
const release = (who: StoryEncryptedOwner, runId: string) => inRequest(who, async () =>
  (await runtime.query<{ said: string }>("SELECT identity.release_public_point($1,$2) AS said", [who.ownerRef, runId])).rows[0]!.said);
/** The points of a page that are not free, as the page's own read says them: outside anybody's request. */
const pointsOf = async (ref: string) => {
  const read = (await runtime.query<{ points: Array<{ card: string; state: string }> | null }>("SELECT identity.read_public_points($1) AS points", [ref])).rows[0]!.points;
  return read === null ? null : Object.fromEntries(read.map((one) => [one.card, one.state]));
};
const cardsOf = async (ref: string) => (await runtime.query<{ cards: unknown }>("SELECT identity.read_public_cards($1) AS cards", [ref])).rows[0]!.cards;
const holdsOf = async (ref: string) => (await database.pool.query<{ position_ref: string }>(
  "SELECT position_ref FROM identity.public_point_hold WHERE publication_ref=$1 ORDER BY 1", [ref])).rows.map((row) => row.position_ref);
/** A run made under an id chosen first, as the API makes it. */
async function runUnder(who: StoryEncryptedOwner, run: string): Promise<string> {
  await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?", undefined, { digRun: true, runId: run });
  await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  return run;
}
/** A Start as the API makes it: the point held under an id chosen first, the run made under that id, then its join. */
async function started(who: StoryEncryptedOwner, debate: Debate, point: string): Promise<string> {
  const run = randomUUID();
  expect(await hold(who, debate, run, point)).toEqual({ outcome: "HELD", point_state: null });
  await runUnder(who, run);
  expect(await joinPoint(who, debate, run, point)).toEqual({ outcome: "JOINED", dig_level: 1 });
  return run;
}
/** A joined dig's own row on its path, then allowed, as the runner and the check leave it. */
async function allowed(who: StoryEncryptedOwner, debate: Debate, run: string, point: string): Promise<string> {
  const row = randomUUID();
  await seeded([
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL)`, [row, run, who.ownerRef, debate.root, point]],
    [`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,outcome,changed,fate_before,fate_after,writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
      VALUES ($1,$2,$3,$4,$5,'READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`, [row, run, who.ownerRef, debate.root, point]],
    ["UPDATE identity.public_contribution SET outcome='ALLOWED', checked_at=now() WHERE dig_run_id=$1", [run]]]);
  return row;
}

describe("0303: an open point of a public page is held as a card is", () => {
  it("a point held, joined and dug: taken from the hold on, arriving once its dig is allowed, then dug on the page; the other points stay free", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    expect(await pointsOf(debate.ref)).toEqual({});
    const run = randomUUID();
    expect(await hold(bo, debate, run, BUTTER)).toEqual({ outcome: "HELD", point_state: null });
    expect(await pointsOf(debate.ref)).toEqual({ [BUTTER]: "DIGGING" });
    await runUnder(bo, run);
    expect(await joinPoint(bo, debate, run, BUTTER)).toEqual({ outcome: "JOINED", dig_level: 1 });
    expect([await holdsOf(debate.ref), await pointsOf(debate.ref)]).toEqual([[], { [BUTTER]: "DIGGING" }]);
    // Said again by a Start that was cut and asks twice: nothing is written twice.
    expect(await joinPoint(bo, debate, run, BUTTER)).toMatchObject({ outcome: "ALREADY" });
    const row = await allowed(bo, debate, run, BUTTER);
    expect(await pointsOf(debate.ref)).toEqual({ [BUTTER]: "ARRIVING" });
    expect(await hold(ana, debate, randomUUID(), BUTTER)).toEqual({ outcome: "CARD_TAKEN", point_state: "DUG" });
    await copiedRow(debate, run, BUTTER, row);
    expect(await pointsOf(debate.ref)).toEqual({ [BUTTER]: "DUG" });
    expect(await hold(ana, debate, randomUUID(), FLOUR)).toMatchObject({ outcome: "HELD" });
    // 0297's read of the cards names no open point, and a card of the page is held beside a point.
    expect(await cardsOf(debate.ref)).toEqual({ cards: [], joined: {} });
    expect(await inRequest(ana, () => new PostgresPublicTreeRepository(runtime).holdCards({ ownerRef: ana.ownerRef, publicationRef: debate.ref, runId: randomUUID(), positionRefs: ["added:w"] }))).toEqual({ outcome: "HELD" });
    expect(await cardsOf(debate.ref)).toEqual({ cards: [{ card: "added:w", state: "DIGGING" }], joined: {} });
  }, 300_000);

  it("six people press on one point in the same instant: one has it, every other is told that it is being dug and holds nothing", async () => {
    const people = await Promise.all(Array.from({ length: 6 }, () => account()));
    const debate = await publishedDebate(people[0]!);
    const outcomes = await Promise.all(people.map((who) => hold(who, debate, randomUUID(), BUTTER)));
    expect(outcomes.filter((outcome) => outcome.outcome === "HELD")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.outcome !== "HELD")).toEqual(Array.from({ length: 5 }, () => ({ outcome: "CARD_TAKEN", point_state: "DIGGING" })));
    expect(await holdsOf(debate.ref)).toEqual([BUTTER]);
  }, 300_000);

  it("a hold waits for another Start's hold on the same point that is not written yet, and then is told", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await database.pool.connect();
    try {
      await first.query("BEGIN");
      await first.query("SELECT pg_advisory_xact_lock(hashtextextended('identity:public-tree:' || $1::text, 0))", [debate.ref]);
      await first.query("INSERT INTO identity.public_point_hold (run_id,owner_ref,publication_ref,position_ref) VALUES ($1,$2,$3,$4)", [randomUUID(), bo.ownerRef, debate.ref, BUTTER]);
      let answered = false;
      const second = hold(cy, debate, randomUUID(), BUTTER).finally(() => { answered = true; });
      await vi.waitFor(async () => expect(answered || (await database.pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%hold_public_point%' AND pid <> pg_backend_pid()")).rowCount === 1).toBe(true), { timeout: 30_000, interval: 25 });
      expect(answered).toBe(false);
      await first.query("COMMIT");
      expect(await second).toEqual({ outcome: "CARD_TAKEN", point_state: "DIGGING" });
    } catch (error) { await first.query("ROLLBACK"); throw error; } finally { first.release(); }
    expect(await holdsOf(debate.ref)).toEqual([BUTTER]);
  }, 300_000);

  it("a hold is given back by its own person only, stops counting after ten minutes, and still joins late while nobody took the point", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = randomUUID();
    await hold(bo, debate, run, BUTTER);
    expect(await release(cy, run)).toBe("NONE");
    expect([await release(bo, run), await release(bo, run)]).toEqual(["RELEASED", "NONE"]);
    expect(await pointsOf(debate.ref)).toEqual({});
    const aged = (who: StoryEncryptedOwner, on: Debate, under: string, minutes: number) => seeded([[`INSERT INTO identity.public_point_hold (run_id,owner_ref,publication_ref,position_ref,held_at)
      VALUES ($1,$2,$3,$4,now()-make_interval(mins => $5))`, [under, who.ownerRef, on.ref, BUTTER, minutes]]]);
    // The process that held it is gone, and nobody gave it back: it counts for nine minutes and no longer for eleven.
    const lost = await runUnder(bo, randomUUID());
    await aged(bo, debate, lost, 11);
    expect(await pointsOf(debate.ref)).toEqual({});
    expect(await joinPoint(bo, debate, lost, BUTTER)).toMatchObject({ outcome: "JOINED" });
    const other = await publishedDebate(ana);
    const late = await runUnder(bo, randomUUID());
    await aged(bo, other, late, 9);
    expect(await pointsOf(other.ref)).toEqual({ [BUTTER]: "DIGGING" });
    expect(await hold(cy, other, randomUUID(), BUTTER)).toMatchObject({ outcome: "CARD_TAKEN" });
    await seeded([["DELETE FROM identity.public_point_hold WHERE run_id=$1", [late]]]);
    await aged(bo, other, late, 11);
    await started(cy, other, BUTTER);
    // Somebody else's hold swept it: the late one has nothing to join by.
    expect(await joinPoint(bo, other, late, BUTTER)).toEqual({ outcome: "CARD_TAKEN", dig_level: null });
  }, 300_000);

  it("a join with no hold, or whose hold is another person's or of another point, joins only while the point is free", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const held = randomUUID();
    await hold(bo, debate, held, BUTTER);
    expect(await joinPoint(cy, debate, await runUnder(cy, randomUUID()), BUTTER)).toEqual({ outcome: "CARD_TAKEN", dig_level: null });
    expect(await joinPoint(cy, debate, await runUnder(cy, randomUUID()), FLOUR)).toMatchObject({ outcome: "JOINED" });
    // Held for one point, joined for another that somebody digs: the hold is not theirs to use for it.
    const mine = randomUUID();
    await hold(bo, debate, mine, SALT);
    expect(await joinPoint(bo, debate, await runUnder(bo, mine), FLOUR)).toEqual({ outcome: "CARD_TAKEN", dig_level: null });
    // Held by one person under a run's id that turns out to be somebody else's run.
    expect(await joinPoint(cy, debate, await runUnder(cy, held), BUTTER)).toEqual({ outcome: "CARD_TAKEN", dig_level: null });
    expect(await holdsOf(debate.ref)).toEqual([BUTTER, SALT]);
  }, 300_000);

  it("a dig that failed, was paused, was kept private, could not be checked or was taken out frees the point for somebody else, with nothing left held; one that goes on holds it again", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await started(bo, debate, BUTTER);
    const work = (state: string, reason: string | null) => seeded([["UPDATE core.work_item SET state=$2, terminal_reason=$3 WHERE run_id=$1", [run, state, reason]]]);
    const outcome = (value: string | null) => seeded([["UPDATE identity.public_contribution SET outcome=$2, checked_at=CASE WHEN $2::text IS NULL THEN NULL ELSE now() END WHERE dig_run_id=$1", [run, value]]]);
    const settled = (await database.pool.query<{ state: string; terminal_reason: string | null }>("SELECT state,terminal_reason FROM core.work_item WHERE run_id=$1 LIMIT 1", [run])).rows[0]!;
    /** Free for Cy, who takes it and gives it back. */
    const freeForCy = async (why: string) => {
      expect(await pointsOf(debate.ref), why).toEqual({});
      const theirs = randomUUID();
      expect(await hold(cy, debate, theirs, BUTTER), why).toMatchObject({ outcome: "HELD" });
      expect(await release(cy, theirs), why).toBe("RELEASED");
      expect(await holdsOf(debate.ref), why).toEqual([]);
    };
    await work("FAILED", "TEST_FAILED");
    await freeForCy("failed");
    await work(settled.state, settled.terminal_reason);
    expect(await pointsOf(debate.ref)).toEqual({ [BUTTER]: "DIGGING" });
    await seeded([[`INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
      VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)`, [run, bo.ownerRef]]]);
    await freeForCy("paused");
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind) VALUES ($1,2,$2,'RESUMED')", [run, bo.ownerRef]]]);
    expect(await hold(cy, debate, randomUUID(), BUTTER)).toEqual({ outcome: "CARD_TAKEN", point_state: "DIGGING" });
    for (const value of ["REFUSED", "UNAVAILABLE"]) { await outcome(value); await freeForCy(value); }
    await outcome(null);
    const row = await allowed(bo, debate, run, BUTTER);
    await copiedRow(debate, run, BUTTER, row);
    await reviewed(debate, "REMOVE_DIG", run);
    await freeForCy("taken out");
    // Somebody else digs it to the end.
    await started(cy, debate, BUTTER);
    expect(await pointsOf(debate.ref)).toEqual({ [BUTTER]: "DIGGING" });
  }, 300_000);

  it("refuses a wrong request: another account's, no session, no open point, an id a run or a card's hold already has, a page not public", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await expect(inRequest(ana, () => runtime.query("SELECT identity.hold_public_point($1,$2,$3,$4)", [bo.ownerRef, debate.ref, randomUUID(), BUTTER]))).rejects.toMatchObject({ code: "42501" });
    // The API's request login with no session names nobody (0171); its system login, outside a request, may, as for the cards.
    const noSession = createPool(logins!.url("DATABASE_URL"), { max: 1 });
    opened.push(noSession);
    await expect(noSession.query("SELECT identity.hold_public_point($1,$2,$3,$4)", [bo.ownerRef, debate.ref, randomUUID(), BUTTER])).rejects.toMatchObject({ code: "42501", message: "REQUEST_OWNER_MISMATCH" });
    await expect(inRequest(ana, () => runtime.query("SELECT identity.join_public_point($1,$2,$3,$4,$5)", [bo.ownerRef, debate.ref, debate.root, randomUUID(), BUTTER]))).rejects.toMatchObject({ code: "42501" });
    await expect(inRequest(ana, () => runtime.query("SELECT identity.release_public_point($1,$2)", [bo.ownerRef, randomUUID()]))).rejects.toMatchObject({ code: "42501" });
    for (const wrong of ["added:w", "added:o:0", "added:more-kp07", "added:op:", `${BUTTER}0`, BUTTER.toUpperCase(), BUTTER.slice("added:".length), `${BUTTER}\n`, ""]) {
      await expect(hold(bo, debate, randomUUID(), wrong), JSON.stringify(wrong)).rejects.toMatchObject({ code: "22023" });
      await expect(joinPoint(bo, debate, randomUUID(), wrong), JSON.stringify(wrong)).rejects.toMatchObject({ code: "22023" });
    }
    const card = randomUUID();
    await inRequest(bo, () => new PostgresPublicTreeRepository(runtime).holdCards({ ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: card, positionRefs: ["added:o:0"] }));
    for (const known of [card, await digRun(bo)]) await expect(hold(bo, debate, known, BUTTER)).rejects.toMatchObject({ code: "22023" });
    expect(await hold(bo, { ref: randomUUID() }, randomUUID(), BUTTER)).toEqual({ outcome: "NOT_PUBLIC", point_state: null });
    expect(await pointsOf(randomUUID())).toBeNull();
    expect(await holdsOf(debate.ref)).toEqual([]);
  }, 300_000);

  it("only its own login may call each function, and no login may touch the table; a hold goes with its person's account", async () => {
    const calls: ReadonlyArray<readonly [string, string, readonly unknown[]]> = [
      ["hold", "SELECT identity.hold_public_point($1,$2,$3,$4)", [randomUUID(), randomUUID(), randomUUID(), BUTTER]],
      ["join", "SELECT identity.join_public_point($1,$2,$3,$4,$5)", [randomUUID(), randomUUID(), randomUUID(), randomUUID(), BUTTER]],
      ["release", "SELECT identity.release_public_point($1,$2)", [randomUUID(), randomUUID()]],
      ["helper", "SELECT identity.public_point_taken($1,$2)", [randomUUID(), BUTTER]], ["table", "SELECT 1 FROM identity.public_point_hold", []]];
    const refused: readonly DevPrincipalKey[] = ["AUTHORIZATION_DATABASE_URL", "RUNNER_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL", "PUBLICATION_CLEANUP_DATABASE_URL"];
    for (const key of refused) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      for (const [name, sql, values] of calls) await expect(pool.query(sql, [...values]), `${key} ${name}`).rejects.toMatchObject({ code: "42501" });
    }
    for (const [name, sql, values] of calls.slice(3)) await expect(runtime.query(sql, [...values]), name).rejects.toMatchObject({ code: "42501" });
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await hold(bo, debate, randomUUID(), EGGS);
    await expect(database.pool.query("UPDATE identity.public_point_hold SET held_at=now() WHERE publication_ref=$1", [debate.ref])).rejects.toThrow();
    expect((await database.pool.query(`SELECT confdeltype AS rule FROM pg_constraint WHERE conrelid='identity.public_point_hold'::regclass AND contype='f' AND confrelid='identity."user"'::regclass`)).rows).toEqual([{ rule: "c" }]);
  }, 300_000);
});
