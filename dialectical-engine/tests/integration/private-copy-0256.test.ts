// tests/integration/private-copy-0256.test.ts
// Migration 0256 on real PostgreSQL, on the product's own logins: a person's private copy of a public debate. The copy is made with its
// first dig and grows with each dig made on it; each dig keeps its order, parent, level and whether it holds private text. The runner
// writes the copy's own line and main answer, each row sealed under the key of the dig that wrote it. Only the owner reads the copy, only
// inside their own request; only the runner's marker writes the line; "nothing typed" is refused for a dig that holds private text. The
// one Delete takes the whole copy and waits while a dig of it runs; the rows go with each dig's run, with the account and with a
// take-down; the copy is closed while its debate is hidden; the export lists only the owner's rows. Debates and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import {
  PATH_RESULT_CARRIERS, PostgresPathResultsRepository, configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, endGamePartOf, migrate, notebookPartOf, type Pool
} from "@debateai/db";
import { PostgresHeldCopyExportRepository, PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { PostgresPublicTreeRepository } from "../../packages/db/src/public-tree.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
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

describe("0256: a person's private copy of a public debate", () => {
  it("the first dig makes the copy; a second dig is the next in order and holds private text; a dig under a private finding is one level deeper", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await digRun(bo);
    const made = await joinCopy(bo, debate, first);
    expect(made).toMatchObject({ outcome: "JOINED", digOrder: 1, digLevel: 1, holdsPrivateText: false });
    expect(await joinCopy(bo, debate, first)).toEqual({ ...made, outcome: "ALREADY" });
    const second = await digRun(bo);
    expect(await joinCopy(bo, debate, second, debate.root, "c2")).toEqual({ outcome: "JOINED", copyId: made.copyId, digOrder: 2, digLevel: 1, holdsPrivateText: true });
    // Under a place the first private dig found: its parent is that dig, one level deeper.
    const under = await digRun(bo);
    expect(await joinCopy(bo, debate, under, first, "a1")).toEqual({ outcome: "JOINED", copyId: made.copyId, digOrder: 3, digLevel: 2, holdsPrivateText: true });
    const dig = await store().readDig(under);
    expect(dig).toMatchObject({ copy_id: made.copyId, publication_ref: debate.ref, root_run_id: debate.root, parent_kind: "HELD", parent_run_id: first,
      position_ref: "a1", dig_level: 2, dig_order: 3, holds_private_text: true, state: "OPEN", deleted: false, rests_on_seq: 0 });
    expect(await store().readClimbNext(under)).toEqual({ parent_run_id: first, position_ref: "a1", root_run_id: debate.root, kind: "HELD" });
    expect(await store().readClimbNext(first)).toEqual({ parent_run_id: debate.root, position_ref: PATH, root_run_id: debate.root, kind: "HELD" });
    // A parent that is neither the debate, a dig on its page nor a dig of this copy is refused; so is the debate itself as a dig.
    const stray = await digRun(bo);
    expect((await joinCopy(bo, debate, stray, await digRun(bo), "a1")).outcome).toBe("PARENT_UNKNOWN");
    expect(await joinCopy(bo, debate, stray, debate.root, "d4")).toMatchObject({ outcome: "JOINED", digOrder: 4 });
    // Another person's dig on the same page starts a copy of their own.
    const cyRun = await digRun(ana);
    const cy = await joinCopy(ana, debate, cyRun);
    expect(cy).toMatchObject({ outcome: "JOINED", digOrder: 1, holdsPrivateText: false });
    expect(cy.copyId).not.toBe(made.copyId);
    // Someone else's run, and another person's request, are refused.
    expect((await asOwner(bo, () => api().joinDig({ ownerRef: bo.ownerRef, publicationRef: debate.ref, digRunId: cyRun, parentRunId: debate.root,
      parentUpdateId: null, positionRef: PATH }))).outcome).toBe("NOT_OWNED");
    await expect(asOwner(ana, () => api().joinDig({ ownerRef: bo.ownerRef, publicationRef: debate.ref, digRunId: stray, parentRunId: debate.root,
      parentUpdateId: null, positionRef: PATH }))).rejects.toMatchObject({ code: "42501", message: "REQUEST_OWNER_MISMATCH" });
  }, 300_000);

  it("a place the page changed after the copy's moment cannot be dug on the copy; another place can", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    expect((await joinCopy(bo, debate, await digRun(bo))).outcome).toBe("JOINED");
    // The page rewrites path b1 of the debate after the copy was made.
    const turn = randomUUID();
    const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
    await seeded([
      [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
        VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [turn, randomUUID(), ana.ownerRef, debate.root, PATH]],
      [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
        VALUES ($1,1,$2,'PATH',$3,$4,$5::jsonb)`, [debate.ref, turn, PATH, randomUUID(), JSON.stringify(envelope)]]]);
    expect((await joinCopy(bo, debate, await digRun(bo))).outcome).toBe("NEWER_THAN_COPY");
    expect((await joinCopy(bo, debate, await digRun(bo), debate.root, "c2")).outcome).toBe("JOINED");
  }, 300_000);

  it("\"nothing typed\" is refused for a dig that holds private text and allowed for the copy's first dig with no typed pick", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await digRun(bo);
    expect((await joinCopy(bo, debate, first)).outcome).toBe("JOINED");
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, first, [], true))).toBe("RECORDED");
    expect((await database.pool.query("SELECT nothing_typed, position_ref, parent_run_id FROM identity.dig_pick_set WHERE run_id=$1", [first])).rows)
      .toEqual([{ nothing_typed: true, position_ref: null, parent_run_id: debate.root }]);
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, first, [], false))).toBe("ALREADY");
    const second = await digRun(bo);
    expect((await joinCopy(bo, debate, second)).outcome).toBe("JOINED");
    await expect(asOwner(bo, () => api().recordPicks(bo.ownerRef, second, [], true))).rejects.toMatchObject({ code: "22023", message: "HELD_COPY_NOTHING_TYPED_REFUSED" });
    expect(await count("identity.dig_pick_set", "run_id=$1", [second])).toBe(0);
    // The same dig with Start's decision that something was typed: kept, with its pick sealed under the dig's own key.
    const pick = await seal(second, "identity.dig_pick", "1", { text: "Ask Ion at the harbour office." });
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, second, [{ kind: "OWN_VIEW", suggestion_id: null, place: PATH, author: "PERSON_OWN_VIEW",
      content: pick.envelope, attestation: pick.attestation.toString("hex") }], false))).toBe("RECORDED");
    expect((await database.pool.query("SELECT nothing_typed FROM identity.dig_pick_set WHERE run_id=$1", [second])).rows).toEqual([{ nothing_typed: false }]);
    // "Nothing typed" beside a pick of the person's: refused, as 0255's writer refuses it.
    const third = await digRun(bo);
    const otherFirst = await publishedDebate(ana);
    expect((await joinCopy(bo, otherFirst, third)).outcome).toBe("JOINED");
    const own = await seal(third, "identity.dig_pick", "1", { text: "My own view." });
    await expect(asOwner(bo, () => api().recordPicks(bo.ownerRef, third, [{ kind: "OWN_VIEW", suggestion_id: null, place: PATH, author: "PERSON_OWN_VIEW",
      content: own.envelope, attestation: own.attestation.toString("hex") }], true))).rejects.toMatchObject({ code: "22023", message: "DIG_PICKS_INVALID" });
    // Not a dig of a copy: NOT_A_DIG.
    const loose = await digRun(bo);
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, loose, [], false))).toBe("NOT_A_DIG");
  }, 300_000);

  it("the runner writes the copy's line and main answer, each row sealed under its dig's key, in turn and on the newest text", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await digRun(bo);
    const second = await digRun(bo);
    const { copyId } = await joinCopy(bo, debate, first);
    expect((await joinCopy(bo, debate, second)).outcome).toBe("JOINED");
    // The material and the input, each under the dig's own key.
    const materialId = randomUUID();
    const material = await seal(first, "held_copy.material", materialId, { page: "as of the copy" });
    expect(await asOwner(bo, () => api().recordMaterial(bo.ownerRef, materialId, first, material, 0))).toBe("RECORDED");
    expect((await store().readMaterial(first))?.material_id).toBe(materialId);
    expect(await store().recordInput(first, "work-1", await seal(first, "held_copy.input", first, { paths: [] }))).toBe("RECORDED");
    expect((await store().readInput(first))?.work_item_id).toBe("work-1");
    // A row sealed under another dig's key, or bound to another id, is refused by 0132's check.
    const wrong = randomUUID();
    expect(await store().takeTurn({ updateId: wrong, runId: first, parentRunId: debate.root, positionRef: PATH, kind: "DIG", climbStep: 0, causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN");
    await expect(store().recordUpdate({ updateId: wrong, basedOnKind: "PAGE", basedOnId: null, outcome: "READY", failureCode: null, changed: true, fateBefore: "SET_ASIDE",
      fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: await seal(second, "held_copy.line_update", wrong, { line: "x" }) }))
      .rejects.toMatchObject({ message: "CONTENT_ATTESTATION_INVALID" });
    // The second dig's turn on the same path waits for the first's row, then writes on it.
    const secondTurn = randomUUID();
    expect(await store().takeTurn({ updateId: secondTurn, runId: second, parentRunId: debate.root, positionRef: PATH, kind: "DIG", climbStep: 0, causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN");
    expect((await store().readTurn(secondTurn))).toMatchObject({ state: "WAITING", waiting_for: 1 });
    expect(await store().recordUpdate({ updateId: wrong, basedOnKind: "PAGE", basedOnId: null, outcome: "READY", failureCode: null, changed: true, fateBefore: "SET_ASIDE",
      fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: await seal(first, "held_copy.line_update", wrong, { line: "Its first rewrite." }) })).toBe("RECORDED");
    const front = await store().readTurn(secondTurn);
    expect(front).toMatchObject({ state: "FRONT", base_kind: "HELD", base_id: wrong });
    const update = (basedOnKind: "PAGE" | "HELD", basedOnId: string | null) => store().recordUpdate({ updateId: secondTurn, basedOnKind, basedOnId, outcome: "READY",
      failureCode: null, changed: true, fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: null });
    expect(await update("PAGE", null)).toBe("BASE_MOVED");
    expect(await store().recordUpdate({ updateId: secondTurn, basedOnKind: "HELD", basedOnId: wrong, outcome: "READY", failureCode: null, changed: true, fateBefore: "SET_ASIDE",
      fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: await seal(second, "held_copy.line_update", secondTurn, { line: "On top of it." }) })).toBe("RECORDED");
    // A climb of the second dig needs a changed row of its own below it.
    const climb = randomUUID();
    expect(await store().takeTurn({ updateId: climb, runId: second, parentRunId: debate.root, positionRef: "a1", kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE", causeId: wrong, attempt: 1 })).toBe("NO_CAUSE");
    expect(await store().takeTurn({ updateId: climb, runId: second, parentRunId: debate.root, positionRef: "a1", kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE", causeId: secondTurn, attempt: 1 })).toBe("TAKEN");
    // The main answer: the first version on the page's answer, the next on it; a stale base is refused.
    const answer = async (run: string, trigger: string, basedOn: string | null) => {
      const updateId = randomUUID();
      return store().recordAnswer({ updateId, runId: run, basedOnUpdateId: basedOn, triggerId: trigger, outcome: "READY", failureCode: null, writerLineage: {},
        checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: await seal(run, "held_copy.answer", updateId, { answer: "The copy's answer." }) })
        .then((written) => ({ ...written, updateId }));
    };
    const v1 = await answer(first, wrong, null);
    expect(v1).toMatchObject({ outcome: "RECORDED", answerSeq: 1 });
    expect((await answer(second, secondTurn, null)).outcome).toBe("BASE_MOVED");
    expect(await answer(second, secondTurn, v1.updateId)).toMatchObject({ outcome: "RECORDED", answerSeq: 2 });
    const line = await store().readLine(first);
    // In order of path, then of turn: the climb's path a1 first, then b1's two rows.
    expect(line?.map((entry) => [entry.run_id, entry.state])).toEqual([[second, "WRITING"], [first, "READY"], [second, "READY"]]);
    expect((await store().readAnswers(second))?.map((entry) => entry.answer_seq)).toEqual([1, 2]);
    // The owner reads the copy with its rows; the line rows open under their own runs.
    const own = await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref));
    expect(own).toMatchObject({ copy_id: copyId, state: "OPEN", rests_on_seq: 0 });
    expect(own!.digs.map((dig) => [dig.dig_order, dig.holds_private_text])).toEqual([[1, false], [2, true]]);
    expect(own!.line.filter((entry) => entry.content !== null).map((entry) => entry.run_id).sort()).toEqual([first, second].sort());
    expect(own!.answers.map((entry) => entry.answer_seq)).toEqual([1, 2]);
    expect(await store().markFinished(first)).toBe("RECORDED");
    expect(await store().markFinished(first)).toBe("ALREADY");
  }, 300_000);

  it("a version of the copy's answer and its two parts are kept together under the dig's run, or not at all", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const dig = await digRun(bo);
    expect((await joinCopy(bo, debate, dig)).outcome).toBe("JOINED");
    const trigger = await ownRewrite(dig, debate.root);
    const notebook = { v: 1 as const, rests_on: [], written: null, entries: [] };
    const answer = async (basedOnUpdateId: string | null, partsUnder: string) => {
      const updateId = randomUUID();
      const part = (id: string, value: unknown) => encryptAttestedContentForRun(database.pool, partsUnder, PATH_RESULT_CARRIERS.part, id, value).then((sealed) => sealed!);
      return { updateId, written: () => part(endGamePartOf(updateId), publicEndGame()).then(async (endGame) => store().recordAnswer({ updateId, runId: dig, basedOnUpdateId, triggerId: trigger,
        outcome: "READY", failureCode: null, writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: await seal(dig, "held_copy.answer", updateId, { answer: "The copy's answer." }),
        endGameParts: { endGame, notebook: await part(notebookPartOf(updateId), notebook) } })) };
    };
    // Refused by the copy (its base is not the newest), or sealed under another run's key: neither the version nor a part.
    expect((await (await answer(randomUUID(), dig)).written()).outcome).toBe("BASE_MOVED");
    await expect((await answer(null, await digRun(bo))).written()).rejects.toThrow();
    expect([await count("core.path_result_part", "run_id=$1", [dig]), await count("held_copy.answer", "run_id=$1", [dig])]).toEqual([0, 0]);
    const kept = await answer(null, dig);
    expect(await kept.written()).toEqual({ outcome: "RECORDED", answerSeq: 1 });
    const results = new PostgresPathResultsRepository(database.pool);
    expect([await results.readEndGame(dig, kept.updateId), await results.readNotebook(dig, kept.updateId)]).toEqual([publicEndGame(), notebook]);
    // The page's own debate holds none of it.
    expect(await count("core.path_result_part", "run_id=$1", [debate.root])).toBe(0);
  }, 300_000);

  it("only the owner reads the copy, only inside their own request; no other login reads or writes its tables; only the runner's marker writes the line", async () => {
    const [ana, bo, eve] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await digRun(bo);
    expect((await joinCopy(bo, debate, run)).outcome).toBe("JOINED");
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).not.toBeNull();
    // Another account, and every call outside a request, read nothing.
    expect(await asOwner(eve, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toBeNull();
    expect(await asOwner(eve, () => api().readOwnCopy(eve.ownerRef, debate.ref))).toBeNull();
    expect(await api().readOwnCopy(bo.ownerRef, debate.ref)).toBeNull();
    expect(await new PostgresHeldCopyRepository(sweep).readOwnCopy(bo.ownerRef, debate.ref)).toBeNull();
    await expect(asOwner(eve, () => api().deleteCopy(bo.ownerRef, debate.ref))).rejects.toMatchObject({ code: "42501", message: "REQUEST_OWNER_MISMATCH" });
    // No login holds a right on a table of the schema.
    for (const pool of [request, runner, sweep, erasure, exporter]) {
      for (const table of ["copy", "dig", "turn", "line_update", "answer", "input", "material", "finished"]) {
        await expect(pool.query(`SELECT 1 FROM held_copy.${table} LIMIT 1`), table).rejects.toMatchObject({ code: "42501" });
      }
      await expect(pool.query("DELETE FROM held_copy.copy")).rejects.toMatchObject({ code: "42501" });
    }
    // The runner's writers: the marker's only. The request login inside a person's request (outside one the API's pool hands such a call to
    // its system login, which holds the marker), the erasure login and the export worker may not run them.
    const take = "SELECT held_copy.take_turn($1,$2,$3,$4,'DIG',0::smallint,'DIG_SETTLED',NULL,1::smallint)";
    const ran: string[] = [];
    for (const [label, pool] of [["request", request], ["erasure", erasure], ["export", exporter]] as const) {
      for (const [sql, values] of [[take, [randomUUID(), run, debate.root, PATH]], ["SELECT held_copy.read_line($1)", [run]]] as const) {
        const call = () => pool.query(sql, [...values]).then(() => "RAN", (error: { code?: string }) => error.code);
        const outcome = label === "request" ? await asOwner(bo, call) : await call();
        if (outcome !== "42501") ran.push(`${label}: ${String(outcome)}`);
      }
    }
    expect(ran).toEqual([]);
    for (const key of ["AUTHORIZATION_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query(take, [randomUUID(), run, debate.root, PATH]), key).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.read_own_copy($1,$2)", [bo.ownerRef, debate.ref]), key).rejects.toMatchObject({ code: "42501" });
    }
    // The owner's doors are not the runner's either.
    await expect(runner.query("SELECT held_copy.read_own_copy($1,$2)", [bo.ownerRef, debate.ref])).rejects.toMatchObject({ code: "42501" });
    const grantees = async (signature: string) => (await database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee);
    expect(await grantees("held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)")).toEqual(["debateai_rls_all_accounts"]);
    expect(await grantees("held_copy.delete_copy(uuid,uuid)")).toEqual(["debateai_billing_runtime"]);
    expect(await grantees("held_copy.read_data_export(uuid,uuid)")).toEqual(["debateai_data_export_worker"]);
    expect(await grantees("held_copy.mark_deleted(uuid)")).toEqual([]);
    // Even the table's owner and a superuser cannot change a row or take one away directly.
    await expect(database.pool.query("UPDATE held_copy.dig SET dig_level = 9 WHERE dig_run_id=$1", [run])).rejects.toThrow("HELD_COPY_APPEND_ONLY");
    await expect(database.pool.query("DELETE FROM held_copy.dig WHERE dig_run_id=$1", [run])).rejects.toThrow("HELD_COPY_APPEND_ONLY");
  }, 300_000);

  it("the one Delete takes the whole copy with every dig, waits while a dig of it runs, and the rows go with each dig's run", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await digRun(bo);
    const second = await digRun(bo);
    const { copyId } = await joinCopy(bo, debate, first);
    expect((await joinCopy(bo, debate, second)).outcome).toBe("JOINED");
    await ownRewrite(first, debate.root);
    const pick = await seal(second, "identity.dig_pick", "1", { text: "Ask Ion at the harbour office." });
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, first, [], true))).toBe("RECORDED");
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, second, [{ kind: "OWN_VIEW", suggestion_id: null, place: PATH, author: "PERSON_OWN_VIEW",
      content: pick.envelope, attestation: pick.attestation.toString("hex") }], false))).toBe("RECORDED");
    // A dig still running: Delete waits, nothing is taken.
    const working = randomUUID();
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
      VALUES ($1,$2,'row','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [working, second, randomUUID()]]]);
    expect(await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).toEqual({ outcome: "RUNNING", digs: [first, second] });
    expect(await count("held_copy.line_update", "copy_id=$1", [copyId])).toBe(1);
    await seeded([["UPDATE core.work_item SET state='DONE' WHERE work_item_id=$1", [working]]]);
    expect(await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).toEqual({ outcome: "DELETED", digs: [first, second] });
    // Every text of the copy went at once; the copy is gone for its owner and its runner; the marks wait for the runs' deletion.
    for (const table of ["held_copy.turn", "held_copy.line_update", "held_copy.answer", "held_copy.input", "held_copy.material", "held_copy.finished"]) {
      expect(await count(table, "copy_id=$1", [copyId]), table).toBe(0);
    }
    // The digs' picks went too, with their sealed text.
    expect(await count("identity.dig_pick_set", "run_id = ANY($1::uuid[])", [[first, second]])).toBe(0);
    expect(await count("identity.dig_pick", "run_id = ANY($1::uuid[])", [[first, second]])).toBe(0);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toBeNull();
    expect(await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).toEqual({ outcome: "NOT_FOUND", digs: [] });
    expect((await store().readDig(second))?.deleted).toBe(true);
    expect(await store().readLine(second)).toBeNull();
    expect(await store().takeTurn({ updateId: randomUUID(), runId: second, parentRunId: debate.root, positionRef: PATH, kind: "DIG", climbStep: 0,
      causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("DELETED");
    // A new dig on the page starts a new copy.
    const again = await digRun(bo);
    const fresh = await joinCopy(bo, debate, again);
    expect(fresh).toMatchObject({ outcome: "JOINED", digOrder: 1 });
    expect(fresh.copyId).not.toBe(copyId);
    // Each run's deletion removes its attestation secret, and its row goes; the first dig's takes the copy.
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [second]);
    expect(await count("held_copy.dig", "dig_run_id=$1", [second])).toBe(0);
    expect(await count("held_copy.copy", "copy_id=$1", [copyId])).toBe(1);
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [first]);
    expect(await count("held_copy.copy", "copy_id=$1", [copyId])).toBe(0);
    expect(await count("held_copy.dig", "copy_id=$1", [copyId])).toBe(0);
  }, 300_000);

  it("a dig's rows go with its run, the whole copy with the account, and a copy of a page taken down stays for its owner's Delete", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await digRun(bo);
    const second = await digRun(bo);
    const { copyId } = await joinCopy(bo, debate, first);
    expect((await joinCopy(bo, debate, second, debate.root, "c2")).outcome).toBe("JOINED");
    await ownRewrite(first, debate.root);
    await ownRewrite(second, debate.root, "c2");
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, first, [], true))).toBe("RECORDED");
    // One dig's run deleted: its rows go, the first dig's stay.
    await database.pool.query("DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [second]);
    expect(await count("held_copy.line_update", "run_id=$1", [second])).toBe(0);
    expect(await count("held_copy.line_update", "run_id=$1", [first])).toBe(1);
    expect(await count("held_copy.copy", "copy_id=$1", [copyId])).toBe(1);
    // The account closed: every row of its copy goes.
    const cyRun = await digRun(cy);
    const cyCopy = (await joinCopy(cy, debate, cyRun)).copyId;
    await ownRewrite(cyRun, debate.root);
    await database.pool.query('DELETE FROM identity."user" WHERE owner_ref=$1', [cy.ownerRef]);
    expect(await count("held_copy.copy", "copy_id=$1", [cyCopy])).toBe(0);
    expect(await count("held_copy.line_update", "copy_id=$1", [cyCopy])).toBe(0);
    // A take-down: since 0265 no login may run held_copy.take_down (it would wipe every copy at once); the copy stays, closed, with its texts,
    // for its owner to delete.
    for (const pool of [runner, sweep]) {
      await expect(pool.query("SELECT held_copy.take_down($1)", [debate.ref])).rejects.toMatchObject({ code: "42501" });
    }
    await seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
    expect(await count("held_copy.line_update", "copy_id=$1", [copyId])).toBe(1);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toMatchObject({ state: "TAKEN_DOWN", line: [], answers: [] });
    expect((await joinCopy(bo, debate, await digRun(bo))).outcome).toBe("NOT_PUBLIC");
    expect(await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).toEqual({ outcome: "DELETED", digs: [first] });
    expect(await count("held_copy.line_update", "copy_id=$1", [copyId])).toBe(0);
    expect(await count("identity.dig_pick_set", "run_id=$1", [first])).toBe(0);
  }, 300_000);

  it("while the debate is hidden for a review the copy is closed: no new dig joins, its rows are not served, and since 0265 no runner door writes on it", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const first = await digRun(bo);
    expect((await joinCopy(bo, debate, first)).outcome).toBe("JOINED");
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
    const own = await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref));
    expect(own).toMatchObject({ state: "UNDER_REVIEW", line: [], answers: [] });
    expect(own!.digs).toHaveLength(1);
    expect((await store().readDig(first))?.state).toBe("UNDER_REVIEW");
    expect((await joinCopy(bo, debate, await digRun(bo))).outcome).toBe("HIDDEN");
    // 0265: no work goes on for the copy during the review. A turn is not taken, and none taken before the hide is answered ALREADY or
    // written; nothing of the dig's own paths is stored either.
    const turn = { updateId: randomUUID(), runId: first, parentRunId: debate.root, positionRef: PATH, kind: "DIG" as const, climbStep: 0,
      causeKind: "DIG_SETTLED" as const, causeId: null, attempt: 1 };
    expect(await store().takeTurn(turn)).toBe("HIDDEN");
    expect(await store().recordInput(first, "work-1", await seal(first, "held_copy.input", first, { paths: [] }))).toBe("HIDDEN");
    expect(await count("held_copy.turn", "run_id=$1", [first])).toBe(0);
    expect(await count("held_copy.input", "run_id=$1", [first])).toBe(0);
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,2,'REPUBLISH',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "b".repeat(64)]]]);
    expect((await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))?.state).toBe("OPEN");
    // Once the review ends the dig goes on.
    await ownRewrite(first, debate.root);
  }, 300_000);

  it("the export reader lists only the leased account's copies and the rows its digs wrote, behind the lease gate", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const mine = await digRun(bo);
    const theirs = await digRun(cy);
    const { copyId } = await joinCopy(bo, debate, mine);
    expect((await joinCopy(cy, debate, theirs)).outcome).toBe("JOINED");
    const row = await ownRewrite(mine, debate.root);
    await ownRewrite(theirs, debate.root);
    expect(await store().recordInput(mine, "work-1", await seal(mine, "held_copy.input", mine, { paths: [] }))).toBe("RECORDED");
    const exportId = randomUUID(), workerId = randomUUID();
    await database.pool.query(`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
      VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '1 minute')`, [exportId, bo.userId, randomUUID(), workerId]);
    const reader = new PostgresHeldCopyExportRepository(exporter);
    await expect(reader.read(exportId, randomUUID())).rejects.toThrow("DATA_EXPORT_LEASE_INVALID");
    const held = await reader.read(exportId, workerId);
    expect(held.copies.map((copy) => [copy.copy_id, copy.digs.map((dig) => dig.run_id)])).toEqual([[copyId, [mine]]]);
    expect(held.line_updates.map((entry) => entry.update_id)).toEqual([row]);
    expect(held.inputs.map((entry) => entry.run_id)).toEqual([mine]);
    expect(held.answers).toEqual([]);
    expect(JSON.stringify(held)).not.toContain(theirs);
  }, 300_000);

  it("only a fresh run made as a dig may join: a run with no dig mark, one whose work ended and one with picks are refused", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    // A debate of the person's that is no dig: 0248's rule would let it be deleted alone, so it never joins.
    const plain = await createEncryptedStoryRun(database.pool, bo, "A debate of my own");
    expect((await joinCopy(bo, debate, plain)).outcome).toBe("NOT_A_DIG");
    // A dig whose work already ended may carry text of its own (say, from a copy deleted before): never a copy's dig, least of all the first.
    const ran = await digRun(bo);
    await finished(ran);
    expect((await joinCopy(bo, debate, ran)).outcome).toBe("NOT_FRESH");
    const picked = await digRun(bo);
    await seeded([["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count) VALUES ($1,$2,$3,NULL,0)", [picked, bo.ownerRef, debate.root]]]);
    expect((await joinCopy(bo, debate, picked)).outcome).toBe("NOT_FRESH");
    expect(await count("held_copy.copy", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    // A fresh dig whose first work is queued (Start joins right after the run is made) joins.
    const fresh = await digRun(bo);
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
      VALUES ($1,$2,'row','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [randomUUID(), fresh, randomUUID()]]]);
    expect(await joinCopy(bo, debate, fresh)).toMatchObject({ outcome: "JOINED", digOrder: 1, holdsPrivateText: false });
  }, 300_000);

  it("a dig staff took off the page can be no parent: neither for a new dig of a copy nor for a climb", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const onPage = await allowedPublicDig(cy, debate);
    // Under the public dig's place: one level deeper; and two digs under that one's finding, which climb to the public dig's path.
    const under = await digRun(bo);
    expect(await joinCopy(bo, debate, under, onPage.run, PATH, onPage.pageRow)).toMatchObject({ outcome: "JOINED", digLevel: 2 });
    const [deeper, later] = [await digRun(bo), await digRun(bo)];
    expect((await joinCopy(bo, debate, deeper, under, "a1")).outcome).toBe("JOINED");
    expect((await joinCopy(bo, debate, later, under, "a2")).outcome).toBe("JOINED");
    const climb = async (run: string, cause: string) => store().takeTurn({ updateId: randomUUID(), runId: run, parentRunId: onPage.run, positionRef: PATH,
      kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE", causeId: cause, attempt: 1 });
    expect(await climb(deeper, await ownRewrite(deeper, under, "a1"))).toBe("TAKEN");
    const laterRow = await ownRewrite(later, under, "a2");
    // Staff take the public dig off the page.
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [debate.ref, onPage.run, randomUUID(), randomUUID(), "c".repeat(64)]]]);
    expect((await joinCopy(bo, debate, await digRun(bo), onPage.run, PATH, onPage.pageRow)).outcome).toBe("PARENT_UNKNOWN");
    // Since 0269 a dig under a part a review removed is hidden, and every writing door refuses it as reviewed before anything else.
    expect(await climb(later, laterRow)).toBe("REVIEWED");
  }, 300_000);

  it("a dig of a copy is never also a public contribution: a public dig cannot join a copy, and the public join refuses a dig of a copy (0263)", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const tree = new PostgresPublicTreeRepository(request);
    // Public first: the copy refuses it.
    const publicFirst = await digRun(bo);
    expect(await asOwner(bo, () => tree.join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: publicFirst, positionRef: PATH })))
      .toMatchObject({ outcome: "JOINED" });
    expect((await joinCopy(bo, debate, publicFirst)).outcome).toBe("CONFLICT");
    // Copy first: the public join itself refuses it (0263 restated 0150's join to look at the copies), and writes nothing.
    const copyFirst = await digRun(bo);
    expect((await joinCopy(bo, debate, copyFirst)).outcome).toBe("JOINED");
    expect((await new PostgresHeldCopyRunnerRepository(sweep).readDig(copyFirst))?.publication_ref).toBe(debate.ref);
    expect(await asOwner(bo, () => tree.join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: copyFirst, positionRef: PATH })))
      .toMatchObject({ outcome: "CONFLICT" });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [copyFirst])).toBe(0);
  }, 300_000);

  it("once the page is no longer public nothing more is written on a copy and its material is not read", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const [first, second] = [await digRun(bo), await digRun(bo)];
    expect((await joinCopy(bo, debate, first)).outcome).toBe("JOINED");
    expect((await joinCopy(bo, debate, second, debate.root, "c2")).outcome).toBe("JOINED");
    const materialId = randomUUID();
    const material = await seal(first, "held_copy.material", materialId, { page: "as of the copy" });
    expect(await asOwner(bo, () => api().recordMaterial(bo.ownerRef, materialId, first, material, 0))).toBe("RECORDED");
    const waiting = randomUUID();
    expect(await store().takeTurn({ updateId: waiting, runId: first, parentRunId: debate.root, positionRef: PATH, kind: "DIG", climbStep: 0,
      causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN");
    await seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
    expect(await store().readMaterial(first)).toBeNull();
    expect(await store().takeTurn({ updateId: randomUUID(), runId: second, parentRunId: debate.root, positionRef: "c2", kind: "DIG", climbStep: 0,
      causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN_DOWN");
    expect(await store().recordUpdate({ updateId: waiting, basedOnKind: "PAGE", basedOnId: null, outcome: "READY", failureCode: null, changed: true,
      fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [],
      content: await seal(first, "held_copy.line_update", waiting, { line: "x" }) })).toBe("TAKEN_DOWN");
    expect(await store().recordInput(second, "work-1", await seal(second, "held_copy.input", second, { paths: [] }))).toBe("TAKEN_DOWN");
    const secondMaterial = randomUUID();
    const sealedSecond = await seal(second, "held_copy.material", secondMaterial, { page: "x" });
    expect(await asOwner(bo, () => api().recordMaterial(bo.ownerRef, secondMaterial, second, sealedSecond, 0))).toBe("TAKEN_DOWN");
    expect(await asOwner(bo, () => api().recordPicks(bo.ownerRef, second, [], false))).toBe("TAKEN_DOWN");
    expect(await count("held_copy.line_update", "copy_id=(SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1)", [first])).toBe(0);
  }, 300_000);

  it("no function outside the schema names it but the public join's refusal and the copy's Delete, so no public reader, sweep, card state, count or report can reach it", async () => {
    const naming = (await database.pool.query<{ name: string }>(`SELECT n.nspname || '.' || p.proname AS name FROM pg_proc AS p
      JOIN pg_namespace AS n ON n.oid = p.pronamespace WHERE n.nspname <> 'held_copy' AND p.prosrc ILIKE '%held\\_copy%' ORDER BY 1`)).rows.map((row) => row.name);
    // 0262's Delete of the copy's dig debates (on the erasure login), 0269's site deletion of a copy closed for good and the run set both
    // Deletes read (the erasure side's), and 0263's public join, which only refuses a dig of a copy: none returns anything of a copy.
    // 0276's marks of a person's own list and own debate, with two of their helpers: they read the asked account's own copies (states,
    // versions, counts, ids and what a review did, never a text) and give back one digest, so that person's open page is told to read again.
    // 0279's read of a waiting dig's place asks the copy's own system read whether the dig may still start, and returns a code, to its owner.
    expect(naming).toEqual(["erasure_held_copy.copy_erasure_runs", "erasure_held_copy.prepare_closed_copy_erasures", "erasure_held_copy.prepare_copy_erasure",
      "identity.join_public_tree", "identity.live_private_page", "identity.live_private_things", "identity.read_live_debate_marks",
      "identity.read_live_own_marks", "identity.read_waiting_dig"]);
    const views = (await database.pool.query<{ name: string }>(`SELECT schemaname || '.' || viewname AS name FROM pg_views
      WHERE schemaname <> 'held_copy' AND definition ILIKE '%held\\_copy%'`)).rows;
    expect(views).toEqual([]);
  }, 300_000);

  // As 0255's suite does: migrate() again replays the applied step by its receipt and postcondition (its SQL never runs twice in the chain), and
  // the step's own SQL is replay-safe in the repository's form (IF NOT EXISTS, OR REPLACE, DROP TRIGGER IF EXISTS), which the n1 audit reads.
  it("the step applied again changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await digRun(bo);
    const { copyId } = await joinCopy(bo, debate, run);
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0256_private_copy.sql'")).rows).toEqual([{ steps: 1 }]);
    expect((await store().readDig(run))?.copy_id).toBe(copyId);
  }, 300_000);
});
