// tests/integration/private-copy-way-out-0262.test.ts
// Migrations 0262 and 0263 on real PostgreSQL, on the product's own logins: a dig kept on a person's private copy is decided once, before
// its run is made (the reservation, under the copy's and the public tree's locks), and the join after the run is made takes the reservation
// and is not refused for a change the person could not see; a place another person's public dig found is named by the page's public
// reference; a copy gone meanwhile keeps the run as a stray of the page; each round of a dig's work on the copy ends with an outcome, which
// its owner reads and may re-open twice; the round's give-up clock is the database's; whether a run is a dig of a copy is read from its own
// row; the copy's one Delete marks every dig debate of it and every stray under one confirmation, through 0247's prepare, and waits while
// a dig runs or a reservation is fresh; the public join refuses a dig of a copy (0263). Debates and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate, type Pool } from "@debateai/db";
import { PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { PostgresPublicTreeRepository } from "../../packages/db/src/public-tree.js";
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

/** A run of the person's just made as a dig (its mark, as the run's creation writes it for a dig), with no work ended yet. */
async function digRun(who: StoryEncryptedOwner): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?");
  await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [run, who.ownerRef]]]);
  return run;
}
/** The dig's own debate finished (its work done). */
const finished = (run: string) => persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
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
const joinCopy = (who: StoryEncryptedOwner, debate: Debate, run: string, parentRunId = debate.root, positionRef = PATH, parentUpdateId: string | null = null) =>
  asOwner(who, () => api().joinDig({ ownerRef: who.ownerRef, publicationRef: debate.ref, digRunId: run, parentRunId, parentUpdateId, positionRef }));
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
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-"));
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
/** Every row the copy's tables and 0262's hold of a person, and every run's attestation secret: what a Delete leaves. */
async function leftOf(who: StoryEncryptedOwner, runs: readonly string[]): Promise<Record<string, number>> {
  const left: Record<string, number> = {};
  for (const table of ["held_copy.copy", "held_copy.dig", "held_copy.turn", "held_copy.line_update", "held_copy.answer", "held_copy.reservation",
    "held_copy.stray", "held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"]) {
    left[table] = await count(table, "owner_ref=$1", [who.ownerRef]);
  }
  left.secrets = await count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [runs]);
  return left;
}
const NOTHING_LEFT = { "held_copy.copy": 0, "held_copy.dig": 0, "held_copy.turn": 0, "held_copy.line_update": 0, "held_copy.answer": 0,
  "held_copy.reservation": 0, "held_copy.stray": 0, "held_copy.dig_end": 0, "held_copy.reopen": 0, "held_copy.trouble": 0, secrets: 0 };
/** A later change of the page on `position` of the debate itself, by someone else's dig. */
async function pageChange(debate: Debate, position: string): Promise<void> {
  const turn = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [turn, randomUUID(), randomUUID(), debate.root, position]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, turn, position, randomUUID(), JSON.stringify(envelope)]]]);
}
/** The person's one-time confirmation for deleting a private debate, as the step-up writes it. */
async function deletionGrant(who: StoryEncryptedOwner, target: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hashToken("step-up-grant", raw), who.sessionId, who.userId, target]);
  return raw;
}
const eraseCopy = async (who: StoryEncryptedOwner, debate: Debate, target: string, grant: string) => (await erasure.query<{ outcome: string; erasure_id: string | null; failure_code: string | null }>(
  "SELECT * FROM erasure_held_copy.prepare_copy_erasure($1,$2,$3,$4,$5,$6)", [debate.ref, target, who.userId, who.ownerRef, who.sessionId, hashToken("step-up-grant", grant)])).rows[0]!;
const work = async (run: string, state: "READY" | "DONE"): Promise<string> => {
  const id = randomUUID();
  await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
    VALUES ($1,$2,'row','[]'::jsonb,$3,$4,ledger.allocate_sequence())`, [id, run, randomUUID(), state]]]);
  return id;
};

describe("0262: a kept-private dig is decided before it is paid, and its join cannot be refused after", () => {
  it("the reservation decides once; a change of the page after it does not refuse the join, and the copy rests on the reserved moment", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const reserved = await reserve(bo, debate);
    expect(reserved).toMatchObject({ outcome: "RESERVED", digLevel: 1 });
    // The page rewrites the very path after the reservation, before the run is made: 0256's join would now refuse the first dig's own
    // place on a copy resting on this moment; the reservation's join does not.
    await pageChange(debate, PATH);
    const run = await madeRun(bo, reserved.runId);
    expect(await joinReserved(bo, reserved.reservationId!, run)).toEqual({ outcome: "JOINED", copyId: expect.any(String), digOrder: 1, digLevel: 1, holdsPrivateText: false });
    expect(await store().readDig(run)).toMatchObject({ rests_on_seq: 0, dig_order: 1, parent_kind: "PUBLIC" });
    // The reservation is gone: a second join with it answers ALREADY for the same run, NOT_RESERVED for another.
    expect((await joinReserved(bo, reserved.reservationId!, run)).outcome).toBe("ALREADY");
    expect((await joinReserved(bo, reserved.reservationId!, await digRun(bo))).outcome).toBe("NOT_RESERVED");
    // A new dig on the changed path is refused before its run is made: the place is newer than the copy. Another path is not.
    expect((await reserve(bo, debate)).outcome).toBe("NEWER_THAN_COPY");
    expect((await reservedDig(bo, debate, debate.root, "c2")).joined).toMatchObject({ outcome: "JOINED", digOrder: 2, holdsPrivateText: true });
  }, 300_000);

  it("refusals come from the reservation only: hidden, not public, parent unknown, too deep; the join is the reservation owner's alone", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    expect((await reserve(bo, debate, await digRun(bo))).outcome).toBe("PARENT_UNKNOWN");
    expect((await reserve(bo, debate, debate.root, PATH, randomUUID())).outcome).toBe("PARENT_UNKNOWN");
    const reserved = await reserve(bo, debate);
    // Someone else's request may not use it, nor may anyone outside one.
    await expect(asOwner(cy, () => api().joinReserved(bo.ownerRef, reserved.reservationId!, randomUUID()))).rejects.toMatchObject({ code: "42501" });
    expect((await joinReserved(cy, reserved.reservationId!, await digRun(cy))).outcome).toBe("NOT_RESERVED");
    // The page hidden for a review: no reservation; but one made before still joins.
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
    expect((await reserve(bo, debate)).outcome).toBe("HIDDEN");
    expect((await joinReserved(bo, reserved.reservationId!, await madeRun(bo, reserved.runId))).outcome).toBe("JOINED");
    // A page no longer public.
    const other = await publishedDebate(ana);
    await seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), other.root, other.ref, randomUUID()]]]);
    expect((await reserve(bo, other)).outcome).toBe("NOT_PUBLIC");
    // Ten levels of the person's own private digs at most.
    const deep = await publishedDebate(ana);
    let parent = deep.root;
    for (let level = 1; level <= 10; level += 1) {
      const { run, joined } = await reservedDig(bo, deep, parent, level === 1 ? PATH : `a${String(level)}`);
      expect(joined).toMatchObject({ outcome: "JOINED", digLevel: level });
      parent = run;
    }
    expect((await reserve(bo, deep, parent, "a11")).outcome).toBe("TOO_DEEP");
  }, 300_000);

  it("a place another person's public dig found is named by the page's public reference and kept on the copy under that dig", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const onPage = await allowedPublicDig(cy, debate);
    const publicRef = randomUUID();
    await seeded([["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [onPage.pageRow, publicRef]]]);
    // The page's reference must name that very dig.
    expect((await reserve(bo, debate, debate.root, "x1", publicRef)).outcome).toBe("PARENT_UNKNOWN");
    const { run, joined } = await reservedDig(bo, debate, onPage.run, "x1", publicRef);
    expect(joined).toMatchObject({ outcome: "JOINED", digLevel: 2 });
    expect(await store().readDig(run)).toMatchObject({ parent_kind: "PUBLIC", parent_run_id: onPage.run, parent_update_id: onPage.pageRow, position_ref: "x1" });
  }, 300_000);

  it("a copy gone between the reservation and the join keeps the run as a stray of the page, which its owner reads and which never joins the public tree", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    const reserved = await reserve(bo, debate, debate.root, "c2");
    // The copy erased meanwhile (its first dig's run deleted, taking the copy with it).
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [first]);
    const late = await madeRun(bo, reserved.runId);
    expect((await joinReserved(bo, reserved.reservationId!, late)).outcome).toBe("STRAYED");
    const page = await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref));
    expect(page).toMatchObject({ copy: null, ends: [], strays: [{ run_id: late, reason: "COPY_GONE" }], reserved: false, delete_target: late });
    // 0263: the public join refuses it, and writes nothing.
    const tree = new PostgresPublicTreeRepository(request);
    expect(await asOwner(bo, () => tree.join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: late, positionRef: PATH })))
      .toMatchObject({ outcome: "CONFLICT" });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [late])).toBe(0);
    // Nobody else reads it.
    const cy = await account();
    expect(await asOwner(cy, () => api().readOwnPage(cy.ownerRef, debate.ref))).toBeNull();
    expect(await asOwner(cy, () => api().readOwnPage(bo.ownerRef, debate.ref))).toBeNull();
  }, 300_000);

  it("a reservation its Start did not use is given back at once; one never given back holds the Delete back for an hour only", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    const unused = await reserve(bo, debate, debate.root, "c2");
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.reserved).toBe(true);
    expect((await eraseCopy(bo, debate, first, await deletionGrant(bo, first))).outcome).toBe("RUNNING");
    expect(await asOwner(bo, () => api().releaseReservation(bo.ownerRef, unused.reservationId!))).toBe("RELEASED");
    expect(await asOwner(bo, () => api().releaseReservation(bo.ownerRef, unused.reservationId!))).toBe("NOT_FOUND");
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.reserved).toBe(false);
    // Once its run exists the reservation is never given back (the run would be on no copy): the runner's sweep places it.
    const made = await reserve(bo, debate, debate.root, "c5");
    const madeRunId = await madeRun(bo, made.runId);
    expect(await asOwner(bo, () => api().releaseReservation(bo.ownerRef, made.reservationId!))).toBe("RUN_MADE");
    expect(await store().joinBound(madeRunId)).toBe("JOINED");
    // A reservation older than an hour no longer holds the Delete back.
    const stale = await reserve(bo, debate, debate.root, "c3");
    await database.pool.query("ALTER TABLE held_copy.reservation DISABLE TRIGGER guard_record");
    await database.pool.query("UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE reservation_id=$1", [stale.reservationId]);
    await database.pool.query("ALTER TABLE held_copy.reservation ENABLE TRIGGER guard_record");
    expect((await eraseCopy(bo, debate, first, await deletionGrant(bo, first))).outcome).toBe("PREPARED");
    // The reservation whose run is not made yet stays (its week is not out): a run made late still finds it.
    expect(await count("held_copy.reservation", "owner_ref=$1", [bo.ownerRef])).toBe(1);
    expect(await count("held_copy.reservation", "reservation_id=$1", [stale.reservationId])).toBe(1);
  }, 300_000);
});

/** The public debate taken down (no longer public), as its owner's unpublish writes it. */
const takeDown = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
/** `later` made as a re-admission of `run` (the waker's new run of a waiting debate): its binding's marker and the supersession. */
const readmitted = async (who: StoryEncryptedOwner, run: string): Promise<string> => {
  const later = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?", undefined, { digRun: true });
  await seeded([["UPDATE identity.run_execution_binding SET readmitted_from_run_id=$2 WHERE run_id=$1", [later, run]],
    ["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [run, later]]]);
  return later;
};
/** The person's one Delete of the page, on whatever its owner's read names, with a fresh confirmation for it. */
const deleteAll = async (who: StoryEncryptedOwner, debate: Debate) => {
  const target = (await asOwner(who, () => api().readOwnPage(who.ownerRef, debate.ref)))!.delete_target!;
  return eraseCopy(who, debate, target, await deletionGrant(who, target));
};

describe("0262: no run made for a kept-private dig is ever on neither its copy nor a stray", () => {
  it("a run whose Start never joined it (the API stopped, or both joins failed): counted as the copy's at once, placed by the runner, deleted with the rest", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const reserved = await reserve(bo, debate);
    const run = await madeRun(bo, reserved.runId);
    // Before any join: the run is the copy's for the runner (nothing is bought for it as an ordinary debate), and the sweep lists it.
    expect(await store().isCopyDig(run)).toBe(true);
    expect(await store().readBound(new Date(Date.now() + 60_000), 500)).toContain(run);
    expect(await store().readBound(new Date(Date.now() - 60_000), 500)).not.toContain(run);
    expect(await store().joinBound(run)).toBe("JOINED");
    expect(await store().joinBound(run)).toBe("ALREADY");
    expect(await store().readBound(new Date(Date.now() + 60_000), 500)).not.toContain(run);
    // The Start's own join, had it come late, answers the same.
    expect((await joinReserved(bo, reserved.reservationId!, run)).outcome).toBe("ALREADY");
    expect(await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref))).toMatchObject({ page_state: "OPEN", ends: [{ run_id: run, ended: false }],
      delete_target: run });
    expect((await deleteAll(bo, debate)).outcome).toBe("PREPARED");
    expect(await leftOf(bo, [run])).toEqual(NOTHING_LEFT);
  }, 300_000);

  it("whatever the run's state, it ends joined or a stray; erased, nothing is left; and the Delete then leaves nothing", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    // Its work already done before the join (0256 called it NOT_FRESH): joined all the same.
    const done = await reserve(bo, debate);
    const doneRun = await madeRun(bo, done.runId);
    await finished(doneRun);
    expect((await joinReserved(bo, done.reservationId!, doneRun)).outcome).toBe("JOINED");
    // Made without the dig mark (0256's NOT_A_DIG), or already a public contribution: no dig of a copy and never a stray (each is reachable
    // by its own means); the reservation goes, and the answer says so.
    const unmarked = await reserve(bo, debate, debate.root, "c2");
    const unmarkedRun = await madeRun(bo, unmarked.runId, {});
    expect(await store().joinBound(unmarkedRun)).toBe("ELSEWHERE");
    const onPage = await reserve(bo, debate, debate.root, "c5");
    const onPageRun = await madeRun(bo, onPage.runId);
    await seeded([[`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,'c5','ALLOWED',$5,clock_timestamp())`, [onPageRun, bo.ownerRef, debate.ref, debate.root, randomUUID()]]]);
    expect((await joinReserved(bo, onPage.reservationId!, onPageRun)).outcome).toBe("ELSEWHERE");
    // Erased before the join (0256's NOT_LIVE): nothing is left of it to place, and its reservation goes.
    const erased = await reserve(bo, debate, debate.root, "c3");
    const erasedRun = await madeRun(bo, erased.runId);
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [erasedRun]);
    expect((await joinReserved(bo, erased.reservationId!, erasedRun)).outcome).toBe("GONE");
    // Someone else's run under the reservation's id (0256's NOT_OWNED; never so in practice, the server chooses the id): the reservation
    // goes and nothing of the other person's is kept on this person's page.
    const foreign = await reserve(bo, debate, debate.root, "c4");
    const foreignRun = await madeRun(cy, foreign.runId);
    expect(await store().joinBound(foreignRun)).toBe("NOT_OWNED");
    expect(await count("held_copy.reservation", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    const page = await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref));
    expect(page).toMatchObject({ ends: [{ run_id: doneRun }], strays: [], delete_target: doneRun });
    expect((await deleteAll(bo, debate)).outcome).toBe("PREPARED");
    expect(await leftOf(bo, [doneRun, erasedRun])).toEqual(NOTHING_LEFT);
    // Those two are the person's own debates, untouched by the copy's Delete.
    expect(await count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [[unmarkedRun, onPageRun]])).toBe(2);
  }, 300_000);

  it("a reservation whose run was never made expires after a week; one whose run exists stays until the runner places it", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const [never, made] = [await reserve(bo, debate), await reserve(bo, debate, debate.root, "c2")];
    const run = await madeRun(bo, made.runId);
    await database.pool.query("ALTER TABLE held_copy.reservation DISABLE TRIGGER guard_record");
    await database.pool.query("UPDATE held_copy.reservation SET reserved_at = now() - interval '8 days' WHERE owner_ref=$1", [bo.ownerRef]);
    await database.pool.query("ALTER TABLE held_copy.reservation ENABLE TRIGGER guard_record");
    expect((await reserve(bo, debate, debate.root, "c3")).outcome).toBe("RESERVED");
    expect(await count("held_copy.reservation", "reservation_id=$1", [never.reservationId])).toBe(0);
    expect(await count("held_copy.reservation", "reservation_id=$1", [made.reservationId])).toBe(1);
    expect(await store().joinBound(run)).toBe("JOINED");
  }, 300_000);

  it("a place newer than the moment a waiting reservation decided is refused, before any copy exists", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    expect((await reserve(bo, debate, debate.root, "c2")).outcome).toBe("RESERVED");
    await pageChange(debate, PATH);
    // The copy will rest on the first reservation's moment: a place the page changed after it is newer than the copy-to-be.
    expect((await reserve(bo, debate)).outcome).toBe("NEWER_THAN_COPY");
    expect((await reserve(bo, debate, debate.root, "c3")).outcome).toBe("RESERVED");
  }, 300_000);

  it("a re-admitted run of a copy's dig is kept as a stray, its dig ends for good, and the Delete takes the chain and every dig made from it", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    const { run: second } = await reservedDig(bo, debate, debate.root, "c2");
    // The waker re-admits a waiting dig of the copy as a new run.
    const later = await readmitted(bo, second);
    expect(await store().isCopyDig(later)).toBe(true);
    expect(await store().readBound(new Date(Date.now() + 60_000), 500)).toContain(later);
    expect(await store().joinBound(later)).toBe("STRAYED");
    expect(await store().isCopyDig(later)).toBe(false);
    const page = await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref));
    expect(page?.strays).toEqual([expect.objectContaining({ run_id: later, reason: "READMITTED" })]);
    expect(page?.ends.find((end) => end.run_id === second)).toMatchObject({ ended: true, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_READMITTED",
      reopenable: false });
    // An ordinary dig made from the copy's first dig (a carry-on or a dig of it while the switch was off), and a dig made from that one.
    const child = await createEncryptedStoryRun(database.pool, bo, "Would the old pier hold?", undefined, { digRun: true });
    const grandchild = await createEncryptedStoryRun(database.pool, bo, "Would it hold in storms?", undefined, { digRun: true });
    await seeded([["INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [child, bo.ownerRef, first]],
      ["INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [grandchild, bo.ownerRef, child]]]);
    // A dig made from it that is on the public page: 0247 would never erase it as a dig, and neither does the copy's Delete.
    const onPage = await createEncryptedStoryRun(database.pool, bo, "Would the ferry run at night?", undefined, { digRun: true });
    await seeded([["INSERT INTO identity.dig_link (child_run_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,'{}','quick')", [onPage, bo.ownerRef, first]],
      [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
        VALUES ($1,$2,$3,$4,$4,'c9','ALLOWED',$5,clock_timestamp())`, [onPage, bo.ownerRef, debate.ref, debate.root, randomUUID()]]]);
    // And should a run the copy names ever be on the public page (here the re-admitted stray, made public by hand), the Delete leaves it
    // too: only what 0247 would erase as a dig is erased.
    await seeded([[`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,'c8','ALLOWED',$5,clock_timestamp())`, [later, bo.ownerRef, debate.ref, debate.root, randomUUID()]]]);
    expect((await deleteAll(bo, debate)).outcome).toBe("PREPARED");
    expect(await leftOf(bo, [first, second, child, grandchild])).toEqual({ ...NOTHING_LEFT, "held_copy.stray": 1 });
    expect(await count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [[onPage, later]])).toBe(2);
  }, 300_000);

  it("RUNNING while a stray runs, or a dig of a copy already marked deleted: nothing marked; a stray made a moment ago is never erased mid-run", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    await finished(first);
    // A stray whose own debate is working (a re-admitted run of a dig of the copy).
    const { run: readmittedFrom } = await reservedDig(bo, debate, debate.root, "c2");
    const strayRun = await readmitted(bo, readmittedFrom);
    expect(await store().joinBound(strayRun)).toBe("STRAYED");
    const strayWork = await work(strayRun, "READY");
    expect((await deleteAll(bo, debate)).outcome).toBe("RUNNING");
    expect(await count("core.run_content_attestation_secret", "run_id=$1", [strayRun])).toBe(1);
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE work_item_id=$1", [strayWork]]]);
    // A copy marked deleted (0256's own Delete) whose dig still runs; the person's next copy of the page.
    expect((await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).outcome).not.toBe("NOT_FOUND");
    const firstWork = await work(first, "READY");
    const { run: next } = await reservedDig(bo, debate, debate.root, "c3");
    expect((await deleteAll(bo, debate)).outcome).toBe("RUNNING");
    expect(await count("core.run_content_attestation_secret", "run_id=$1", [first])).toBe(1);
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE work_item_id=$1", [firstWork]]]);
    expect((await deleteAll(bo, debate)).outcome).toBe("PREPARED");
    expect(await leftOf(bo, [first, readmittedFrom, strayRun, next])).toEqual(NOTHING_LEFT);
  }, 300_000);

  it("a page taken down: its owner still reads the copy's state and the Delete's target (no text), a reservation's run is kept as a stray, never a new copy", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    const pending = await reserve(bo, debate, debate.root, "c2");
    // Someone with no copy yet, whose reservation was made before the page went.
    const cyPending = await reserve(cy, debate, debate.root, "c2");
    await takeDown(debate);
    const page = await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref));
    expect(page).toMatchObject({ page_state: "TAKEN_DOWN", copy: { state: "TAKEN_DOWN", line: [], answers: [] }, delete_target: first });
    const late = await madeRun(bo, pending.runId);
    expect((await joinReserved(bo, pending.reservationId!, late)).outcome).toBe("STRAYED");
    const cyLate = await madeRun(cy, cyPending.runId);
    expect((await joinReserved(cy, cyPending.reservationId!, cyLate)).outcome).toBe("STRAYED");
    expect(await count("held_copy.copy", "owner_ref=$1", [cy.ownerRef])).toBe(0);
    expect(await asOwner(cy, () => api().readOwnPage(cy.ownerRef, debate.ref))).toMatchObject({ page_state: "TAKEN_DOWN", copy: null,
      strays: [{ run_id: cyLate, reason: "PAGE_TAKEN_DOWN" }], delete_target: cyLate });
    for (const [who, runs] of [[bo, [first, late]], [cy, [cyLate]]] as const) {
      expect((await deleteAll(who, debate)).outcome).toBe("PREPARED");
      expect(await leftOf(who, runs)).toEqual(NOTHING_LEFT);
    }
  }, 300_000);
});

describe("0262: a dig's round ends with an outcome its owner reads, and may be re-opened twice", () => {
  it("UNWRITTEN with its code, re-opened, listed again for the runner, ended again; then no more", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    expect(await store().readRound(run)).toMatchObject({ round: 0, open: true, outcome: null });
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("NOT_ENDED");
    // The round's give-up clock: written once, read back the same by every later call.
    const since = await store().noteTrouble(run);
    expect(since).toBeInstanceOf(Date);
    expect((await store().noteTrouble(run))?.getTime()).toBe(since!.getTime());
    expect(await store().recordEnd(run, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    expect(await store().recordEnd(run, "WRITTEN", null)).toBe("ALREADY");
    expect((await store().readDig(run))?.finished).toBe(true);
    expect(await store().readUnfinished(new Date(Date.now() + 60_000), 500)).not.toContain(run);
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.ends).toEqual([{ run_id: run, round: 0, ended: true, outcome: "UNWRITTEN",
      failure_code: "HELD_COPY_DIG_GAVE_UP", hidden_by_review: false, reopenable: true }]);
    // Someone else cannot re-open it.
    const cy = await account();
    expect(await asOwner(cy, () => api().reopenDig(cy.ownerRef, debate.ref, run))).toBe("NOT_FOUND");
    // Its own debate running again: wait.
    const running = await work(run, "READY");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("RUNNING");
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE work_item_id=$1", [running]]]);
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("NOT_ENDED");
    expect(await store().readRound(run)).toMatchObject({ round: 1, open: true, first_failed_at: null });
    expect(await store().readReopened(new Date(Date.now() + 60_000), 500)).toContain(run);
    expect((await store().noteTrouble(run))?.getTime()).not.toBe(since!.getTime());
    expect(await store().recordEnd(run, "PARTLY", "PATH_REWRITE_TRANSPORT_DEATH")).toBe("RECORDED");
    expect(await store().readReopened(new Date(Date.now() + 60_000), 500)).not.toContain(run);
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    expect(await store().recordEnd(run, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    // Two re-opens at most: the copy's line allows three attempts of a step.
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("NO_MORE");
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.ends[0]).toMatchObject({ round: 2, outcome: "UNWRITTEN", reopenable: false });
  }, 300_000);

  it("the main site guide's look before the runner's restart tells the paused debates from the running ones, and only reads", async () => {
    const guide = await readFile(new URL("../../deploy/preview-auth-dev/v1/MAIN-SITE.md", import.meta.url), "utf8");
    const looks = [...guide.matchAll(/`psqlq "(SELECT [^"`]*run_work_is_parked[^"`]*)"`/gu)].map((match) => match[1]!);
    expect(looks).toHaveLength(1);
    const ana = await account();
    const [running, paused, done] = [await digRun(ana), await digRun(ana), await digRun(ana)];
    await work(running, "READY");
    await work(paused, "READY");
    await work(done, "DONE");
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros) VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '1 day',1,1,1)",
      [paused, ana.ownerRef]]]);
    const reader = await database.pool.connect();
    try {
      await reader.query("BEGIN READ ONLY");
      const rows = (await reader.query<string[]>({ text: looks[0]!, rowMode: "array" })).rows.filter(([run]) => [running, paused, done].includes(run!));
      expect(new Map(rows as Array<[string, string]>)).toEqual(new Map([[running, "running or queued"], [paused, "paused"]]));
    } finally { await reader.query("ROLLBACK"); reader.release(); }
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE run_id = ANY($1::uuid[])", [[running, paused]]]]);
  }, 300_000);

  it("the release guide's look before a way back counts an unfinished private dig on a debate with a result, and only reads", async () => {
    const guide = await readFile(new URL("../../deploy/preview-release/v1/README.md", import.meta.url), "utf8");
    const lines = [...guide.matchAll(/`\. \/root\/preview-archive\/rNN-names\.sh; psqlq "(SELECT [^"`]+)"`/gu)].map((match) => match[1]!);
    const looks = lines.filter((sql) => sql.includes("held_copy.dig"));
    expect(looks).toHaveLength(1);
    /** The guide's own line, in a transaction the database lets write nothing. */
    let named: readonly string[] = [];
    const looked = async (sql: string): Promise<number> => {
      const reader = await database.pool.connect();
      try {
        await reader.query("BEGIN READ ONLY");
        const [counted, ids] = (await reader.query<string[]>({ text: sql, rowMode: "array" })).rows[0]![0]!.split(" ");
        named = ids === "-" ? [] : ids!.split(",");
        expect(named).toHaveLength(Number(counted));
        return Number(counted);
      } finally { await reader.query("ROLLBACK"); reader.release(); }
    };
    const [ana, bo] = [await account(), await account()];
    const [plain, withResult, published] = [await publishedDebate(ana), await publishedDebate(ana), await publishedDebate(ana)];
    const before = await looked(looks[0]!);
    // A debate with no result: the release before reads its material, so the dig is not counted.
    await reservedDig(bo, plain);
    expect(await looked(looks[0]!)).toBe(before);
    // Its page holds a result; or only the debate itself does (published while the release before served).
    const envelope = JSON.stringify({ v: "1", keyId: `publication-snapshot:${withResult.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
    await seeded([["INSERT INTO identity.public_debate_result (publication_ref,piece,content_ciphertext) VALUES ($1,'first',$2::jsonb)", [withResult.ref, envelope]],
      ["INSERT INTO core.path_result_part (run_id,part,content_ciphertext,content_attestation) VALUES ($1,'endgame:first',$2::jsonb,'\\x00')", [published.root, envelope]]]);
    const { run } = await reservedDig(bo, withResult);
    const second = await reservedDig(bo, published);
    expect(await looked(looks[0]!)).toBe(before + 2);
    expect(named).toEqual(expect.arrayContaining([run, second.run]));
    // Ended: no more counted; opened again by its owner: counted again.
    await finished(run);
    expect(await store().recordEnd(run, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    expect(await looked(looks[0]!)).toBe(before + 1);
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, withResult.ref, run))).toBe("REOPENED");
    expect(await looked(looks[0]!)).toBe(before + 2);
    for (const ended of [run, second.run]) expect(await store().recordEnd(ended, "WRITTEN", null)).toBe("RECORDED");
    expect(await looked(looks[0]!)).toBe(before);
  }, 300_000);

  it("WRITTEN, a code no later try gets past, and a closed copy are not re-opened; the round's end is the runner's only", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const [{ run: written }, { run: malformed }, { run: answer }] = [await reservedDig(bo, debate), await reservedDig(bo, debate, debate.root, "c2"),
      await reservedDig(bo, debate, debate.root, "c3")];
    expect(await store().recordEnd(written, "WRITTEN", null)).toBe("RECORDED");
    expect(await store().recordEnd(malformed, "UNWRITTEN", "HELD_COPY_MATERIAL_MALFORMED")).toBe("RECORDED");
    expect(await store().recordEnd(answer, "PARTLY", "MAIN_ANSWER_WRITE_REJECTED")).toBe("RECORDED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, written))).toBe("WRITTEN");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, malformed))).toBe("NOT_REOPENABLE");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, answer))).toBe("NOT_REOPENABLE");
    await expect(store().recordEnd(written, "WRITTEN", "A_CODE")).rejects.toMatchObject({ code: "22023" });
    // The request login may not write an end; the runner's marker may not re-open.
    await expect(asOwner(bo, () => request.query("SELECT held_copy.record_end($1,'WRITTEN',NULL)", [written]))).rejects.toMatchObject({ code: "42501" });
    await expect(runner.query("SELECT held_copy.reopen_dig($1,$2,$3)", [bo.ownerRef, debate.ref, malformed])).rejects.toMatchObject({ code: "42501" });
    // While the debate is hidden for a review the copy is closed: a dig that could be tried again waits for the review's end.
    const { run: gaveUp } = await reservedDig(bo, debate, debate.root, "c4");
    expect(await store().recordEnd(gaveUp, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, gaveUp))).toBe("HIDDEN");
  }, 300_000);

  it("whether a run is a dig of a copy is read from its own row alone, for the runner's marker only", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    expect(await store().isCopyDig(run)).toBe(true);
    expect(await store().isCopyDig(await digRun(bo))).toBe(false);
    expect(await store().isCopyDig(debate.root)).toBe(false);
    await expect(asOwner(bo, () => request.query("SELECT held_copy.is_copy_dig($1)", [run]))).rejects.toMatchObject({ code: "42501" });
  }, 300_000);
});

describe("0262: the copy's one Delete takes every dig debate of it under one confirmation", () => {
  it("marks every dig debate and stray in one transaction through 0247's prepare; the copy's rows go at once; 0247's resume names the others", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: first } = await reservedDig(bo, debate);
    const { run: second } = await reservedDig(bo, debate, debate.root, "c2");
    const { run: under } = await reservedDig(bo, debate, first, "a1");
    await ownRewrite(first, debate.root);
    await finished(first);
    // Every kind of row 0262 keeps for the person on the page: an end, a re-open, a round's trouble clock, a stray, a reservation never used.
    expect(await store().recordEnd(first, "PARTLY", "PATH_REWRITE_TRANSPORT_DEATH")).toBe("RECORDED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, first))).toBe("REOPENED");
    expect(await store().noteTrouble(first)).toBeInstanceOf(Date);
    const { run: readmittedFrom } = await reservedDig(bo, debate, debate.root, "c5");
    const strayRun = await readmitted(bo, readmittedFrom);
    expect(await store().joinBound(strayRun)).toBe("STRAYED");
    const unused = await reserve(bo, debate, debate.root, "c6");
    await database.pool.query("ALTER TABLE held_copy.reservation DISABLE TRIGGER guard_record");
    await database.pool.query("UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE reservation_id=$1", [unused.reservationId]);
    await database.pool.query("ALTER TABLE held_copy.reservation ENABLE TRIGGER guard_record");
    for (const table of ["held_copy.dig_end", "held_copy.reopen", "held_copy.trouble", "held_copy.stray", "held_copy.reservation"]) {
      expect(await count(table, "owner_ref=$1", [bo.ownerRef]), table).toBeGreaterThan(0);
    }
    // A dig paused at the month wall does not hold the Delete back, and goes with the rest: it can never join a later copy.
    await work(second, "READY");
    await seeded([["INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros) VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '1 day',1,1,1)",
      [second, bo.ownerRef]]]);
    // A running dig holds it back: nothing marked, the confirmation unused.
    const running = await work(under, "READY");
    const waitGrant = await deletionGrant(bo, first);
    expect((await eraseCopy(bo, debate, first, waitGrant)).outcome).toBe("RUNNING");
    expect((await database.pool.query("SELECT consumed_at FROM identity.step_up_grant WHERE token_hash=$1", [hashToken("step-up-grant", waitGrant)])).rows[0]!.consumed_at).toBeNull();
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE work_item_id=$1", [running]]]);
    // A confirmation for another person's run, or for a run of no copy of the page, finds nothing.
    expect((await eraseCopy(bo, debate, debate.root, await deletionGrant(bo, debate.root))).outcome).toBe("NOT_FOUND");
    const own = await digRun(bo);
    expect((await eraseCopy(bo, debate, own, await deletionGrant(bo, own))).outcome).toBe("NOT_FOUND");
    const grant = await deletionGrant(bo, first);
    const prepared = await eraseCopy(bo, debate, first, grant);
    expect(prepared.outcome).toBe("PREPARED");
    for (const run of [first, second, under]) {
      expect(await count("core.run_content_attestation_secret", "run_id=$1", [run]), run).toBe(0);
      expect(await count("serve.private_run_key_cleanup_intent", "run_id=$1", [run]), run).toBe(1);
    }
    // Everything goes but the reservation whose run is not made yet (its week is not out).
    expect(await leftOf(bo, [first, second, under, readmittedFrom, strayRun])).toEqual({ ...NOTHING_LEFT, "held_copy.reservation": 1 });
    // One confirmation, consumed once; each other dig marked under it at the same instant, so 0247's resume names them in turn.
    const bindings = (await database.pool.query<{ run_id: string; created_at: Date }>(
      "SELECT run_id, created_at FROM identity.private_erasure_audit_binding WHERE run_id = ANY($1::uuid[])", [[first, second, under]])).rows;
    expect(new Set(bindings.map((binding) => binding.created_at.getTime())).size).toBe(1);
    const resumed = (await erasure.query<{ outcome: string }>("SELECT * FROM erasure_digs.resume_private_run_erasure_with_digs($1,$2,$3,$4,$5)",
      [first, bo.userId, bo.ownerRef, bo.sessionId, hashToken("step-up-grant", grant)])).rows[0]!;
    expect(resumed.outcome).toBe("PREPARED");
    // Pressed again: nothing of the page is left to delete.
    expect((await eraseCopy(bo, debate, second, await deletionGrant(bo, second))).outcome).toBe("NOT_FOUND");
    // The public page is untouched.
    expect(await count("identity.public_contribution", "publication_ref=$1", [debate.ref])).toBe(0);
    // The run of that reservation, made late (its Start hung past the hour): it finds its reservation and is kept as a stray, reachable and
    // deleted by the next Delete, never on nothing.
    const late = await madeRun(bo, unused.runId);
    expect((await joinReserved(bo, unused.reservationId!, late)).outcome).toBe("STRAYED");
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.strays).toEqual([expect.objectContaining({ run_id: late, reason: "COPY_GONE" })]);
    expect((await deleteAll(bo, debate)).outcome).toBe("PREPARED");
    expect(await leftOf(bo, [late])).toEqual(NOTHING_LEFT);
  }, 300_000);

  it("the Delete is the erasure login's only", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const grant = await deletionGrant(bo, run);
    for (const pool of [request, runner, exporter]) {
      await expect(pool.query("SELECT * FROM erasure_held_copy.prepare_copy_erasure($1,$2,$3,$4,$5,$6)",
        [debate.ref, run, bo.userId, bo.ownerRef, bo.sessionId, hashToken("step-up-grant", grant)])).rejects.toMatchObject({ code: "42501" });
    }
  }, 300_000);
});

describe("0263: the public join refuses a dig of a copy", () => {
  it("a dig on a copy, joined by its reservation, is refused by the public join; an ordinary dig still joins", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const tree = new PostgresPublicTreeRepository(request);
    expect(await asOwner(bo, () => tree.join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: run, positionRef: PATH })))
      .toMatchObject({ outcome: "CONFLICT" });
    const open = await digRun(bo);
    expect(await asOwner(bo, () => tree.join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: open, positionRef: PATH })))
      .toMatchObject({ outcome: "JOINED" });
    // A run whose reservation still waits for its join (its Start stopped before it) is refused too, and then joins its copy.
    const reserved = await reserve(bo, debate, debate.root, "c2");
    const waiting = await madeRun(bo, reserved.runId);
    expect(await asOwner(bo, () => tree.join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: waiting, positionRef: "c2" })))
      .toMatchObject({ outcome: "CONFLICT" });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [waiting])).toBe(0);
    expect((await joinReserved(bo, reserved.reservationId!, waiting)).outcome).toBe("JOINED");
  }, 300_000);
});

describe("0262 and 0263 applied again", () => {
  // As 0255's and 0256's suites do: migrate() again replays each applied step by its receipt and postcondition; the SQL never runs twice.
  it("changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run, joined } = await reservedDig(bo, debate);
    await migrate(database.pool);
    for (const name of ["0262_private_copy_way_out.sql", "0263_public_join_refuses_a_private_dig.sql"]) {
      expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name=$1", [name])).rows).toEqual([{ steps: 1 }]);
    }
    expect((await store().readDig(run))?.copy_id).toBe(joined.copyId);
  }, 300_000);
});
