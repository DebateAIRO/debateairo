// tests/integration/private-copy-list-0264.test.ts
// Migration 0264 on real PostgreSQL, on the product's own logins: the list of a person's private copies for "My questions"
// (held_copy.list_own_copies) and the public references of the page rows a copy's digs hang under (held_copy.read_own_parent_refs). The
// owner sees only their own, another person nothing; newest activity first, at most 50 with "more"; a copy marked deleted (by the person's
// Delete mark or a take-down) whose dig debates are still there listed as GONE with them to delete, and a copy made again beside it; a run
// made for a reservation and never joined; a copy erased with its first dig's run while a stray is left; a debate under review or taken
// down listed with its state and no text; whether a dig runs or is just starting; for every state built, the list names exactly the
// debates 0262's read_own_page answers something to delete for; each source read by the person's own index, with hundreds of other
// people's copies on the same debate; who may call each function; the step applied again. Debates and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate, type Pool } from "@debateai/db";
import { PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PATH = "b1";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let request: Pool;
let runner: Pool;
let sweep: Pool;
let erasure: Pool;
let exporter: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));
const opened: Pool[] = [];
type Debate = Readonly<{ root: string; ref: string }>;

async function account(): Promise<StoryEncryptedOwner> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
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

/** A finished debate of `author`'s, published as the transition publishes it. */
async function publishedDebate(author: StoryEncryptedOwner): Promise<Debate> {
  const root = await createEncryptedStoryRun(database.pool, author, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(),
    question: "Should Harbour Town build a second ferry pier?",
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: [], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false } });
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

/** An allowed dig of `who`'s on the public page at PATH, with its page row: the place a private dig may hang under. */
async function allowedPublicDig(who: StoryEncryptedOwner, debate: Debate): Promise<Readonly<{ run: string; pageRow: string }>> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would a night ferry pay?");
  const pageRow = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,$5,'ALLOWED',$6,clock_timestamp())`, [run, who.ownerRef, debate.ref, debate.root, PATH, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [pageRow, run, who.ownerRef, debate.root, PATH]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, pageRow, PATH, run, JSON.stringify(envelope)]]]);
  return { run, pageRow };
}

const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
const api = () => new PostgresHeldCopyRepository(request);
const store = () => new PostgresHeldCopyRunnerRepository(runner);
const seal = (run: string, carrier: "held_copy.line_update" | "held_copy.answer" | "held_copy.input" | "held_copy.material" | "identity.dig_pick", id: string, value: unknown) =>
  encryptAttestedContentForRun(database.pool, run, carrier as never, id, value).then((sealed) => sealed!);
const count = async (table: string, where: string, values: readonly unknown[]) =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, [...values])).rows[0]!.n;

/** The dig's own rewrite on the copy (step 0), written on the text the line gives it now. */
async function ownRewrite(run: string, parentRunId: string, positionRef = PATH): Promise<string> {
  const updateId = randomUUID();
  expect(await store().takeTurn({ updateId, runId: run, parentRunId, positionRef, kind: "DIG", climbStep: 0, causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN");
  const turn = await store().readTurn(updateId);
  expect(turn?.state).toBe("FRONT");
  expect(await store().recordUpdate({ updateId, basedOnKind: turn!.base_kind, basedOnId: turn!.base_id, outcome: "READY", failureCode: null, changed: true,
    fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [],
    content: await seal(run, "held_copy.line_update", updateId, { line: "A second pier would carry the summer queue." }) })).toBe("RECORDED");
  return updateId;
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-list-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  logins = await provisionRlsLogins(database);
  request = logins.apiPools().runtime;
  if (contentCipherFor(request) === undefined) configureContentEncryption(request, contentCipherFor(database.pool)!);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  sweep = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
  exporter = createPool(logins.url("DATA_EXPORT_DATABASE_URL"));
  opened.push(runner, sweep, erasure, exporter);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

/** 0262's reservation and its join, inside the person's own request, as Start makes them: the run's id chosen first, then reserved. */
const reserve = async (who: StoryEncryptedOwner, debate: Debate, parentRunId = debate.root, positionRef = PATH, parentRef: string | null = null) => {
  const runId = randomUUID();
  return { ...await asOwner(who, () => api().reserveDig({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId, parentRef, positionRef, runId })), runId };
};
const joinReserved = (who: StoryEncryptedOwner, reservationId: string, run: string) => asOwner(who, () => api().joinReserved(who.ownerRef, reservationId, run));
/** The run a reservation was made for, made as Start's submit makes it (marked a dig in the statement that creates it). */
const madeRun = (who: StoryEncryptedOwner, runId: string, mark: Readonly<{ digRun?: true }> = { digRun: true }) =>
  createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?", undefined, { ...mark, runId });
/** The run made for a reservation, then joined by it. */
async function reservedDig(who: StoryEncryptedOwner, debate: Debate, parentRunId = debate.root, positionRef = PATH, parentRef: string | null = null) {
  const reserved = await reserve(who, debate, parentRunId, positionRef, parentRef);
  expect(reserved.outcome).toBe("RESERVED");
  const run = await madeRun(who, reserved.runId);
  return { run, joined: await joinReserved(who, reserved.reservationId!, run) };
}

const takeDown = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
const hide = (debate: Debate) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
type ListEntry = Readonly<{ publication_ref: string; page_state: string; copy: "LIVE" | "GONE"; made_at: string | null; rests_on_at: string | null; dig_count: number;
  running: boolean; waiting: boolean; stray_count: number; left_count: number; last_activity_at: string }>;
type List = Readonly<{ copies: readonly ListEntry[]; more: boolean }> | null;
const listOf = (who: StoryEncryptedOwner, ownerRef = who.ownerRef) => asOwner(who, async () =>
  (await request.query<{ list: List }>("SELECT held_copy.list_own_copies($1) AS list", [ownerRef])).rows[0]!.list);
const parentRefsOf = (who: StoryEncryptedOwner, debate: Debate, ownerRef = who.ownerRef) => asOwner(who, async () =>
  (await request.query<{ refs: unknown }>("SELECT held_copy.read_own_parent_refs($1,$2) AS refs", [ownerRef, debate.ref])).rows[0]!.refs);
/**
 * The list's promise: every debate it names has something of the person's in 0262's read_own_page, and every debate of `refs` on which
 * read_own_page finds a copy or something to delete is named.
 */
async function expectListMatchesPages(who: StoryEncryptedOwner, refs: readonly string[]): Promise<void> {
  const listed = new Set((await listOf(who))!.copies.map((line) => line.publication_ref));
  for (const ref of new Set([...refs, ...listed])) {
    const page = await asOwner(who, () => api().readOwnPage(who.ownerRef, ref));
    const holds = page !== null && (page.copy !== null || page.delete_target !== null);
    expect(listed.has(ref), ref).toBe(holds);
  }
}
// 0269 adds a live copy's review facts (closed_at and delete_on only for a page closed for good).
const ENTRY_KEYS = ["changed_by_review", "copy", "dig_count", "hidden_by_review", "last_activity_at", "left_count", "made_at", "page_state", "publication_ref", "rests_on_at",
  "running", "stray_count", "waiting"];
const work = async (run: string, state: "READY" | "DONE"): Promise<void> => {
  await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
    VALUES ($1,$2,'row','[]'::jsonb,$3,$4,ledger.allocate_sequence())`, [randomUUID(), run, randomUUID(), state]]]);
};

describe("0264: the list of a person's private copies", () => {
  it("lists the owner's own copies only, newest activity first, with their counts and times and no text; nobody else sees any of it", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const [older, newer] = [await publishedDebate(ana), await publishedDebate(ana)];
    const { run: first } = await reservedDig(bo, older);
    await reservedDig(bo, newer);
    const { run: second } = await reservedDig(bo, older, older.root, "c2");
    // The second dig on `older` is its newest activity: it comes first.
    const list = await listOf(bo);
    expect(list?.more).toBe(false);
    expect(list?.copies.map((line) => line.publication_ref)).toEqual([older.ref, newer.ref]);
    for (const line of list!.copies) expect(Object.keys(line).sort()).toEqual(ENTRY_KEYS);
    const copy = (await store().readDig(first))!;
    expect(list!.copies[0]).toMatchObject({ page_state: "OPEN", copy: "LIVE", dig_count: 2, running: false, waiting: false, stray_count: 0, left_count: 0 });
    expect(Date.parse(list!.copies[0]!.rests_on_at!)).toBe(Date.parse(copy.rests_on_at));
    expect(list!.copies[0]!.made_at).not.toBeNull();
    expect(Date.parse(list!.copies[0]!.last_activity_at)).toBeGreaterThanOrEqual(Date.parse(list!.copies[1]!.last_activity_at));
    // A dig of the copy working now, and a dig just starting (a reservation of the page less than an hour old).
    await work(second, "READY");
    const pending = await reserve(bo, older, older.root, "d3");
    expect(pending.outcome).toBe("RESERVED");
    expect((await listOf(bo))!.copies[0]).toMatchObject({ running: true, waiting: true });
    // Someone else: an empty list of their own; asking for this person's from their own request, nothing at all.
    expect(await listOf(cy)).toEqual({ copies: [], more: false });
    expect(await listOf(cy, bo.ownerRef)).toBeNull();
    // Outside any request, nothing.
    expect((await request.query("SELECT held_copy.list_own_copies($1) AS list", [bo.ownerRef])).rows[0]!.list).toBeNull();
    await expectListMatchesPages(bo, [older.ref, newer.ref]);
    await expectListMatchesPages(cy, [older.ref, newer.ref]);
  }, 300_000);

  it("a copy erased with its first dig's run (0256's cascade takes the copy's row) while a stray is left: listed as GONE by its stray", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    const reserved = await reserve(bo, debate, debate.root, "c2");
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [first]);
    const late = await madeRun(bo, reserved.runId);
    expect((await joinReserved(bo, reserved.reservationId!, late)).outcome).toBe("STRAYED");
    expect((await listOf(bo))!.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, page_state: "OPEN", copy: "GONE", made_at: null,
      rests_on_at: null, dig_count: 0, stray_count: 1, left_count: 0, running: false })]);
    await expectListMatchesPages(bo, [debate.ref]);
    // A stray whose debate works counts as running.
    await work(late, "READY");
    expect((await listOf(bo))!.copies[0]!.running).toBe(true);
    // Once the stray's debate is gone too, nothing of the page is left to list.
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [late]);
    expect(await listOf(bo)).toEqual({ copies: [], more: false });
    await expectListMatchesPages(bo, [debate.ref]);
  }, 300_000);

  it("a copy marked deleted whose dig debates are still there is GONE with them to delete; made again, it is one LIVE line that still counts them", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await reservedDig(bo, debate);
    await reservedDig(bo, debate, debate.root, "c2");
    // The person's Delete mark (0256's delete_copy): the copy's texts go at once, its row and its digs' rows wait for their debates' deletion.
    expect((await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).outcome).toBe("DELETED");
    expect(await count("held_copy.copy", "owner_ref=$1 AND deleted_at IS NOT NULL", [bo.ownerRef])).toBe(1);
    expect((await listOf(bo))!.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, page_state: "OPEN", copy: "GONE", made_at: null,
      rests_on_at: null, dig_count: 0, stray_count: 0, left_count: 2, running: false })]);
    await expectListMatchesPages(bo, [debate.ref]);
    // A new kept-private dig makes a new copy: one line, LIVE, the old copy's two digs still to delete.
    await reservedDig(bo, debate, debate.root, "d3");
    expect((await listOf(bo))!.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, copy: "LIVE", dig_count: 1, left_count: 2 })]);
    await expectListMatchesPages(bo, [debate.ref]);
  }, 300_000);

  it("a copy of a page taken down and then marked deleted: listed as TAKEN_DOWN and GONE, its dig debates left to delete", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await reservedDig(bo, debate);
    await takeDown(debate);
    // 0265 took held_copy.take_down from the runner's login; the copy is marked deleted as its owner's own Delete mark leaves it.
    expect(await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).toMatchObject({ outcome: "DELETED" });
    expect((await listOf(bo))!.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, page_state: "TAKEN_DOWN", copy: "GONE", dig_count: 0,
      left_count: 1 })]);
    await expectListMatchesPages(bo, [debate.ref]);
  }, 300_000);

  it("a run made for a reservation and never joined is left to delete, with a dig just starting", async () => {
    const [ana, bo] = [await account(), await account()];
    const [fresh, withCopy] = [await publishedDebate(ana), await publishedDebate(ana)];
    // No copy yet: only the reserved run.
    const first = await reserve(bo, fresh);
    await madeRun(bo, first.runId);
    // A copy, and a second reservation whose run was made but not joined.
    await reservedDig(bo, withCopy);
    const second = await reserve(bo, withCopy, withCopy.root, "c2");
    await madeRun(bo, second.runId);
    // A reservation whose run was never made holds nothing to delete and makes no line.
    const empty = await publishedDebate(ana);
    expect((await reserve(bo, empty)).outcome).toBe("RESERVED");
    const lines = new Map((await listOf(bo))!.copies.map((line) => [line.publication_ref, line]));
    expect([...lines.keys()].sort()).toEqual([fresh.ref, withCopy.ref].sort());
    expect(lines.get(fresh.ref)).toMatchObject({ copy: "GONE", dig_count: 0, left_count: 1, waiting: true });
    expect(lines.get(withCopy.ref)).toMatchObject({ copy: "LIVE", dig_count: 1, left_count: 1, waiting: true });
    await expectListMatchesPages(bo, [fresh.ref, withCopy.ref, empty.ref]);
  }, 300_000);

  it("a debate under review and one taken down are listed with their state, and nothing of any text", async () => {
    const [ana, bo] = [await account(), await account()];
    const [hidden, gone] = [await publishedDebate(ana), await publishedDebate(ana)];
    const { run: onHidden } = await reservedDig(bo, hidden);
    const { run: onGone } = await reservedDig(bo, gone);
    for (const run of [onHidden, onGone]) await ownRewrite(run, run === onHidden ? hidden.root : gone.root);
    await hide(hidden);
    await takeDown(gone);
    const list = (await listOf(bo))!;
    expect(new Map(list.copies.map((line) => [line.publication_ref, line.page_state]))).toEqual(new Map([[hidden.ref, "UNDER_REVIEW"], [gone.ref, "TAKEN_DOWN"]]));
    for (const line of list.copies) expect(line).toMatchObject({ copy: "LIVE", dig_count: 1 });
    expect(JSON.stringify(list)).not.toMatch(/summer queue|"content"|"line"|"ct"/u);
    await expectListMatchesPages(bo, [hidden.ref, gone.ref]);
  }, 300_000);

  it("names at most 50, newest first, and says when there are more", async () => {
    const bo = await account();
    // Fifty-one pages with one stray each, written straight into the tables (the order and the ceiling are what is tested, not the joins).
    const pages: Array<readonly [string, Date]> = Array.from({ length: 51 }, (_, at) => [randomUUID(), new Date(Date.UTC(2026, 11, 1, 0, at))] as const);
    await seeded(pages.flatMap(([ref, at]) => [
      ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,'{}'::jsonb,now())", [ref, randomUUID()]],
      ["INSERT INTO held_copy.stray (run_id,owner_ref,publication_ref,reason,recorded_at) VALUES ($1,$2,$3,'PAGE_TAKEN_DOWN',$4)", [randomUUID(), bo.ownerRef, ref, at]]] as const));
    const list = (await listOf(bo))!;
    expect(list.more).toBe(true);
    expect(list.copies.map((line) => line.publication_ref)).toEqual([...pages].reverse().slice(0, 50).map(([ref]) => ref));
    expect(list.copies.every((line) => line.page_state === "TAKEN_DOWN" && line.copy === "GONE" && line.stray_count === 1)).toBe(true);
  }, 300_000);
});

describe("0264: each source is read by the person's own index", () => {
  it("with hundreds of other people's copies, digs, ends, strays and reservations on the same debate, no read walks their rows", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await reservedDig(bo, debate);
    expect((await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).outcome).toBe("DELETED");
    await reservedDig(bo, debate, debate.root, "c2");
    await seeded([
      [`WITH made AS (INSERT INTO held_copy.copy (copy_id,owner_ref,publication_ref,root_run_id,first_run_id,rests_on_seq,rests_on_at,deleted_at,deleted_xid)
          SELECT gen_random_uuid(),gen_random_uuid(),$1,$2,gen_random_uuid(),0,now(),CASE WHEN n % 4 = 0 THEN now() END,CASE WHEN n % 4 = 0 THEN pg_current_xact_id() END
          FROM generate_series(1,600) AS n RETURNING copy_id,owner_ref,first_run_id)
        INSERT INTO held_copy.dig (dig_run_id,copy_id,owner_ref,dig_order,parent_kind,parent_run_id,position_ref,dig_level,holds_private_text,copy_version)
        SELECT first_run_id,copy_id,owner_ref,1,'PUBLIC',$2,'b1',1,false,1 FROM made`, [debate.ref, debate.root]],
      [`INSERT INTO held_copy.dig_end (run_id,round,copy_id,owner_ref,outcome) SELECT dig.dig_run_id,0,dig.copy_id,dig.owner_ref,'WRITTEN'
        FROM held_copy.dig AS dig WHERE dig.owner_ref <> $1`, [bo.ownerRef]],
      [`INSERT INTO held_copy.stray (run_id,owner_ref,publication_ref,reason,recorded_at) SELECT gen_random_uuid(),gen_random_uuid(),$1,'COPY_GONE',now()
        FROM generate_series(1,400)`, [debate.ref]],
      [`INSERT INTO held_copy.reservation (reservation_id,run_id,owner_ref,publication_ref,rests_on_seq,rests_on_at,parent_kind,parent_run_id,position_ref,dig_level)
        SELECT gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),$1,0,now(),'PUBLIC',$2,'b1',1 FROM generate_series(1,400)`, [debate.ref, debate.root]],
      // Other people's debates at work, so the read of whether a stray works is planned on a table of realistic shape.
      [`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
        SELECT gen_random_uuid(),gen_random_uuid(),'row','[]'::jsonb,gen_random_uuid()::text,'READY',ledger.allocate_sequence() FROM generate_series(1,600)`, []]]);
    for (const table of ["held_copy.copy", "held_copy.dig", "held_copy.dig_end", "held_copy.stray", "held_copy.reservation", "core.work_item"]) {
      await database.pool.query(`ANALYZE ${table}`);
    }
    // The function's two statements, taken from the step's own text, planned with the person's values.
    const sql = await readFile(new URL("../../migrations/0264_private_copy_list.sql", import.meta.url), "utf8");
    const body = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION held_copy.list_own_copies("), sql.indexOf("$$;", sql.indexOf("CREATE OR REPLACE FUNCTION held_copy.list_own_copies(")));
    const pages = body.slice(body.indexOf("  SELECT pg_catalog.array_agg("), body.indexOf(") AS ordered;") + ") AS ordered".length)
      .replace("INTO v_refs, v_ats", "").replaceAll("p_owner_ref", "$1::uuid");
    const entries = body.slice(body.indexOf("  WITH mine AS MATERIALIZED"),
      body.indexOf("AND live.deleted_at IS NULL;") + "AND live.deleted_at IS NULL".length)
      .replace("INTO v_copies", "").replaceAll("p_owner_ref", "$1::uuid").replace("v_refs[1:50]", "$2::uuid[]").replace("v_ats[1:50]", "$3::timestamptz[]");
    expect(pages).not.toMatch(/\bv_[a-z]+|\bINTO\b/u);
    expect(entries).not.toMatch(/\bv_[a-z]+|\bINTO\b/u);
    const plan = async (text: string, values: readonly unknown[]) =>
      (await database.pool.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${text}`, [...values])).rows.map((row) => row["QUERY PLAN"]).join("\n");
    const pagesPlan = await plan(pages, [bo.ownerRef]);
    const entriesPlan = await plan(entries, [bo.ownerRef, [debate.ref], [new Date().toISOString()]]);
    process.stdout.write(`\nPLAN-0264 pages:\n${pagesPlan}\nPLAN-0264 entries:\n${entriesPlan}\n`);
    for (const [name, text] of [["pages", pagesPlan], ["entries", entriesPlan]] as const) {
      expect(text, name).not.toMatch(/Seq Scan on (?:held_copy\.|core\.)?(?:copy|dig|dig_end|stray|reservation|work_item)\b/u);
      // No other person's deleted copies are walked by the debate: the person's digs lead to their copies.
      expect(text, name).not.toContain("copy_publication");
    }
    // And the answer is still the person's own one line.
    expect((await listOf(bo))!.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, copy: "LIVE", dig_count: 1, left_count: 1 })]);
  }, 300_000);
});

describe("0264: the public references of the page rows a copy's digs hang under", () => {
  it("names the page's public reference of a public dig's row for its owner only; a dig under the debate itself has none", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const onPage = await allowedPublicDig(cy, debate);
    const publicRef = randomUUID();
    await seeded([["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [onPage.pageRow, publicRef]]]);
    await reservedDig(bo, debate);
    const { run } = await reservedDig(bo, debate, onPage.run, "x1", publicRef);
    expect(await store().readDig(run)).toMatchObject({ parent_update_id: onPage.pageRow });
    expect(await parentRefsOf(bo, debate)).toEqual([{ dig_run_id: run, parent_public_ref: publicRef }]);
    // The API's read of the copy carries it beside the row's own id, which stays on the server.
    const copy = await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref));
    expect(copy!.digs.map((dig) => dig.parent_public_ref)).toEqual([null, publicRef]);
    const page = await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref));
    expect(page!.copy!.digs.map((dig) => dig.parent_public_ref)).toEqual([null, publicRef]);
    // Nobody else: their own (none), and nothing for this person's.
    expect(await parentRefsOf(cy, debate)).toEqual([]);
    expect(await parentRefsOf(cy, debate, bo.ownerRef)).toBeNull();
  }, 300_000);
});

describe("0264: who may call what", () => {
  it("only the API's billing role, inside the person's request; the runner, the erasure login and the export worker may not", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await reservedDig(bo, debate);
    // The API's system login holds the billing role too, but is never inside a person's request: it reads nothing.
    expect((await sweep.query("SELECT held_copy.list_own_copies($1) AS list", [bo.ownerRef])).rows[0]!.list).toBeNull();
    expect((await sweep.query("SELECT held_copy.read_own_parent_refs($1,$2) AS refs", [bo.ownerRef, debate.ref])).rows[0]!.refs).toBeNull();
    for (const pool of [runner, erasure, exporter]) {
      await expect(pool.query("SELECT held_copy.list_own_copies($1)", [bo.ownerRef])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.read_own_parent_refs($1,$2)", [bo.ownerRef, debate.ref])).rejects.toMatchObject({ code: "42501" });
    }
    for (const signature of ["held_copy.list_own_copies(uuid)", "held_copy.read_own_parent_refs(uuid,uuid)"]) {
      for (const [role, may] of [["debateai_billing_runtime", true], ["public", false], ["debateai_runtime", false], ["debateai_authorization_runtime", false],
        ["debateai_erasure_runtime", false], ["debateai_replay", false], ["debateai_data_export_worker", false], ["debateai_rls_all_accounts", false],
        ["debateai_staff_security_owner", false]] as const) {
        expect((await database.pool.query<{ may: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS may", [role, signature])).rows[0]!.may, `${role} ${signature}`)
          .toBe(may);
      }
    }
  }, 300_000);
});

describe("0264 applied again", () => {
  // As 0262's suite does: migrate() again replays each applied step by its receipt and postcondition; the SQL never runs twice.
  it("changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await reservedDig(bo, debate);
    const before = await listOf(bo);
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name=$1", ["0264_private_copy_list.sql"])).rows)
      .toEqual([{ steps: 1 }]);
    expect(await listOf(bo)).toEqual(before);
  }, 300_000);
});
