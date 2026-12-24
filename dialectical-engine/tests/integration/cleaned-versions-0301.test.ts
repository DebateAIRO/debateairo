// tests/integration/cleaned-versions-0301.test.ts
// Migration 0301 on real PostgreSQL: a cleaned version of a debate, kept until its owner answers. The rows are written by the shipped
// repository: the site's work on the API's system login, the owner's read and answer on the request login inside the owner's own request,
// the erasure by the shipped coordinator on the erasure login. The texts are sealed under the debate's own key by the shipped functions.
// Set by hand: what a dig or a new answer writes on the debate, a page that is public, an account's end, and the lease of an export. No AI
// is asked anything. Data is made up.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool as PgPool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryPublicationKeyStore, PublicationCipher, hashToken, loadKek, type AuditContextHasher, type ContentCarrier, type CryptoEnvelope } from "../../packages/crypto/src/index.js";
import {
  CLEANED_VERSION_CARRIERS, CLEANED_VERSION_LIVE_MARKS, PostgresCleanedVersionRepository, PostgresPrivateRunErasureRepository, PrivateRunErasureCoordinator,
  cleanedPartSealIdOf, configureContentEncryption, contentCipherFor, createPool, decryptContentForRun, encryptAttestedContentForRun, migrate,
  type CleanedVersionAnswer, type CleanedVersionRefusal, type Pool, type SealedCleanedText
} from "@debateai/db";
import { assertAccountErasureDatabaseRole } from "../../packages/db/src/account-erasure.js";
import { runRecordsOpener } from "../../apps/api/src/data-export/run-content.js";
import { PostgresLiveMarksRepository } from "../../apps/api/src/live/marks.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const HASHER = Object.freeze({ hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) }) as unknown as AuditContextHasher;
const PAGES = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xb9))));
const STEP = "0301_cleaned_versions.sql";
const TABLES = ["cleaned_version.proposal", "cleaned_version.part_answer", "cleaned_version.answer", "cleaned_version.public_mark"] as const;
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts"] as const;
/** A private person's name the site must never keep in the clear, in every text these tests seal. */
const NAME = "Ilinca Vrabiescu";
const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");
const PERSONAL: readonly CleanedVersionRefusal[] = [{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"] }];

let database: TestDatabase;
let logins: RlsLogins;
let owner: StoryEncryptedOwner;
let ownerToken: string;
let other: RlsTestAccount;
let system: Pool;
let request: Pool;
let erasure: Pool;
let site: PostgresCleanedVersionRepository;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  logins = await provisionRlsLogins(database);
  other = await seedSessionAccount(database.pool, "cleaned-version-other");
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  configureContentEncryption(system, contentCipherFor(database.pool)!);
  request = logins.apiPools().runtime;
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
  site = new PostgresCleanedVersionRepository(system);
}, 600_000);

afterAll(async () => {
  await Promise.all([system?.end(), erasure?.end()]);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

/** Rows only the product's other writers make, set by hand: their own triggers and keys stand aside for these statements alone. */
async function byHand(client: Pool | PoolClient, statements: readonly (readonly [string, readonly unknown[]])[]): Promise<void> {
  const own = "release" in client ? null : await (client as Pool).connect();
  const on = own ?? (client as PoolClient);
  try {
    if (own !== null) await on.query("BEGIN");
    await on.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await on.query(sql, [...values]);
    await on.query("SET LOCAL session_replication_role = 'origin'");
    if (own !== null) await on.query("COMMIT");
  } catch (error) { if (own !== null) await on.query("ROLLBACK"); throw error; } finally { own?.release(); }
}

const newDebate = (label: string, digRun = false) => createEncryptedStoryRun(database.pool, owner, `cleaned-version ${label} ${randomUUID()}`, undefined,
  { planTier: "free", ...(digRun ? { digRun: true as const } : {}) });
async function seal(runId: string, carrier: ContentCarrier, key: string, value: unknown, on: Pool = system): Promise<SealedCleanedText> {
  const sealed = (await encryptAttestedContentForRun(on, runId, carrier, key, value))!;
  return { envelope: sealed.envelope, attestation: sealed.attestation };
}
const open = (runId: string, carrier: ContentCarrier, key: string, envelope: CryptoEnvelope | null) => decryptContentForRun<unknown>(system, runId, carrier, key, envelope, null);
const versionOf = (runId: string, proposalId: string) => seal(runId, CLEANED_VERSION_CARRIERS.proposal, proposalId,
  { parts: [{ path: "claim-1", before: `${NAME} lives at number 4.`, after: "A neighbour lives nearby." }] });

type Asked = Readonly<{ runId: string; copyDigest: string; debateStand: string; proposalId: string }>;
async function begin(runId: string, over: Partial<Parameters<PostgresCleanedVersionRepository["begin"]>[0]> = {}) {
  const debateStand = (await site.readStand(runId))!;
  return site.begin({ runId, newProposalId: randomUUID(), answerId: `answer-${runId}`, answerVersion: 1, copyDigest: digestOf(runId), debateStand, refused: PERSONAL,
    possiblyIllegal: false, madeWith: "publication.debate-clean.v1@0123456789abcdef+publication.debate-clean-check.v1@0123456789abcdef", ...over });
}
/** A debate whose version is being prepared, or is with its owner. */
async function preparing(label: string): Promise<Asked> {
  const runId = await newDebate(label);
  const begun = await begin(runId);
  expect(begun).toMatchObject({ outcome: "NEW", round: 1 });
  return { runId, copyDigest: digestOf(runId), debateStand: (await site.readStand(runId))!, proposalId: (begun as { proposal_id: string }).proposal_id };
}
async function offered(label: string, outcome: "READY" | "INCOMPLETE" = "READY"): Promise<Asked> {
  const asked = await preparing(label);
  expect(await site.finish(asked.proposalId, { outcome, content: await versionOf(asked.runId, asked.proposalId) })).toBe("STORED");
  return asked;
}
const inOwnersRequest = <T>(work: (own: PostgresCleanedVersionRepository) => Promise<T>) => inAccountRequest(ownerToken, () => work(new PostgresCleanedVersionRepository(request)));
const readOwn = (runId: string) => inOwnersRequest((own) => own.readOwn(owner.ownerRef, runId));
const answer = (asked: Asked, said: CleanedVersionAnswer, answerId: string = randomUUID(), copyDigest = asked.copyDigest) => inOwnersRequest((own) => own.answerOwn({
  ownerRef: owner.ownerRef, runId: asked.runId, proposalId: asked.proposalId, answerId, copyDigest, answer: said }));
const TAKEN: CleanedVersionAnswer = { kind: "TAKEN", cleanedDigest: digestOf("cleaned") };
async function ownWords(asked: Asked, text: string) {
  const answerId = randomUUID();
  const words = await seal(asked.runId, CLEANED_VERSION_CARRIERS.ownWords, answerId, { "claim-1": text });
  return { answerId, outcome: await answer(asked, { kind: "OWN_WORDS", cleanedDigest: digestOf(text), words }, answerId) };
}
const result = (asked: Asked, answerId: string, refused: readonly CleanedVersionRefusal[] | null) => site.recordWordsResult({ proposalId: asked.proposalId, answerId, refused,
  calls: 1, sends: 1, spentMicros: 40 });
/** What a landed dig writes on the debate it was dug from. */
const aDigLands = (runId: string): Promise<void> => byHand(database.pool, [["INSERT INTO identity.main_answer_update SELECT (jsonb_populate_record(NULL::identity.main_answer_update, $1::jsonb)).*",
  [JSON.stringify({ update_id: randomUUID(), run_id: runId, owner_ref: owner.ownerRef, answer_seq: 1, trigger_kind: "PATH_REWRITE", trigger_id: randomUUID(), trigger_run_id: randomUUID(),
    outcome: "FAILED", failure_code: "TEST_ROW", rounds: 0, artifact_refs: [], spent_micros: 0, recorded_at: new Date().toISOString() })]]]);
const held = async (runId: string) => (await database.pool.query<{ proposals: number; texts: number; parts: number; answers: number; words: number }>(`SELECT
    (SELECT count(*)::int FROM cleaned_version.proposal WHERE run_id=$1) AS proposals,
    (SELECT count(*)::int FROM cleaned_version.proposal WHERE run_id=$1 AND content_ciphertext IS NOT NULL) AS texts,
    (SELECT count(*)::int FROM cleaned_version.part_answer WHERE run_id=$1) AS parts, (SELECT count(*)::int FROM cleaned_version.answer WHERE run_id=$1) AS answers,
    (SELECT count(*)::int FROM cleaned_version.answer WHERE run_id=$1 AND content_ciphertext IS NOT NULL) AS words`, [runId])).rows[0]!;
const NOTHING = { proposals: 0, texts: 0, parts: 0, answers: 0, words: 0 };

/** The debate public under `ref`, or no longer public: what the shipped publish and take-back write, on `client`. */
const pageOf = (runId: string, ref: string, state: "PUBLISHED" | "PRIVATE"): readonly (readonly [string, readonly unknown[]])[] => [
  ...(state === "PRIVATE" ? [] : [["INSERT INTO serve.publication_snapshot SELECT (jsonb_populate_record(NULL::serve.publication_snapshot, $1::jsonb)).*",
    [JSON.stringify({ publication_ref: ref, run_id: runId, format_version: 1, created_at: new Date().toISOString(),
      content_ciphertext: { v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "a", ct: "a", tag: "a" } })]] as const]),
  [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
    VALUES ($1,$2,$3,$4,$5,2,$6,now(),ledger.allocate_sequence())`, [randomUUID(), runId, ref, state, randomUUID(), state === "PUBLISHED" ? "PUBLIC_INDEXED_V1" : "COPIES_MAY_PERSIST_V1"]]];
/** One publishing transaction, as the publisher will write it: its own publish, then markPublished on the same client, then COMMIT. */
async function publish(asked: Asked, cleanedDigest = digestOf("cleaned"), copyDigest = asked.copyDigest): Promise<string> {
  const ref = randomUUID();
  await PAGES.create(ref, asked.runId);
  const mark = (await PAGES.open(ref, asked.runId))!.encrypt({ changed: [{ path: "claim-1", by: "AI" }] });
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await byHand(client, pageOf(asked.runId, ref, "PUBLISHED"));
    await new PostgresCleanedVersionRepository(client).markPublished({ proposalId: asked.proposalId, publicationRef: ref, copyDigest, cleanedDigest, mark });
    await client.query("COMMIT");
    return ref;
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
const isPublic = async (runId: string) => (await database.pool.query<{ ref: string | null }>("SELECT core.current_publication_of_run($1) AS ref", [runId])).rows[0]!.ref;

describe("0301: a cleaned version kept until its owner answers", () => {
  it("is prepared across a restart with nothing bought twice, what it cost kept, and is then there for its owner alone", async () => {
    const asked = await preparing("prepared");
    const part = { task: "PROPOSE", reply: `{"from":"${NAME}"}`, company: "one" };
    const keep = async (key: string) => site.recordPartAnswer({ proposalId: asked.proposalId, callKey: key, sends: 2, spentMicros: 300,
      content: await seal(asked.runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(asked.proposalId, key), part) });
    expect(await keep("propose:1")).toBe("RECORDED");
    expect(await keep("propose:1")).toBe("ALREADY");
    expect(await site.noteUnanswered(asked.proposalId, 3, 2, 50)).toBe(true);
    // The server went down and comes back: the same proposal, with the answer it already paid for.
    expect(await begin(asked.runId)).toEqual({ outcome: "RESUMED", proposal_id: asked.proposalId, round: 1 });
    const again = (await site.readCurrent(asked.runId))!;
    expect(again).toMatchObject({ state: "PREPARING", calls: 1, sends: 5, useless_answers: 2, made_before: false, spent_micros: 350, changed: false, content: null, owner_ref: owner.ownerRef, words: null });
    expect(again.part_answers.map((one) => one.call_key)).toEqual(["propose:1"]);
    expect(await open(asked.runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(asked.proposalId, "propose:1"), again.part_answers[0]!.content)).toEqual(part);
    expect(await readOwn(asked.runId)).toMatchObject({ state: "PREPARING", content: null });
    expect(await answer(asked, TAKEN)).toBe("NOT_OPEN");

    expect(await site.finish(asked.proposalId, { outcome: "READY", content: await versionOf(asked.runId, asked.proposalId) })).toBe("STORED");
    expect(await site.finish(asked.proposalId, { outcome: "CANNOT" })).toBe("NOT_OPEN");
    expect(await keep("check:1")).toBe("NOT_OPEN");
    expect(await held(asked.runId)).toEqual({ ...NOTHING, proposals: 1, texts: 1 });
    const shown = (await readOwn(asked.runId))!;
    expect(shown).toMatchObject({ proposal_id: asked.proposalId, state: "OFFERED", outcome: "READY", tries_left: 3, words: null, copy_digest: asked.copyDigest, spent_micros: 350 });
    expect(await open(asked.runId, CLEANED_VERSION_CARRIERS.proposal, asked.proposalId, shown.content)).toEqual({ parts: [{ path: "claim-1", before: `${NAME} lives at number 4.`, after: "A neighbour lives nearby." }] });
    // Asked again, it is the same one: nothing is prepared anew. Another wording of ours does not take away what is ready.
    expect(await begin(asked.runId, { madeWith: "other@1" })).toEqual({ outcome: "OFFERED", proposal_id: asked.proposalId, round: 1 });
    // Somebody else, or nobody signed in, reads and answers nothing.
    const asOther = <T>(work: (on: PostgresCleanedVersionRepository) => Promise<T>) => inAccountRequest(other.token, () => work(new PostgresCleanedVersionRepository(request)));
    expect(await asOther((on) => on.readOwn(owner.ownerRef, asked.runId))).toBeNull();
    expect(await asOther((on) => on.readOwn(other.ownerRef, asked.runId))).toBeNull();
    const theirs = (ownerRef: string) => ({ ownerRef, runId: asked.runId, proposalId: asked.proposalId, answerId: randomUUID(), copyDigest: asked.copyDigest, answer: TAKEN });
    await expect(asOther((on) => on.answerOwn(theirs(owner.ownerRef)))).rejects.toMatchObject({ code: "42501" });
    expect(await asOther((on) => on.answerOwn(theirs(other.ownerRef)))).toBe("NOT_OPEN");
    expect((await readOwn(asked.runId))!.state).toBe("OFFERED");
  }, 180_000);

  it("one server at a time prepares it; a server that went down leaves a hold that runs out, and a deleted or changed debate stops the next call", async () => {
    const asked = await preparing("tries");
    const due = async () => (await site.readDue(100)).includes(asked.runId);
    expect(await due()).toBe(true);
    const first = (await site.takeTry(asked.runId, 60))!;
    expect(first).toMatchObject({ proposal_id: asked.proposalId, owner_ref: owner.ownerRef, user_id: owner.userId, tries: 1 });
    expect(await due()).toBe(false);
    expect(await site.takeTry(asked.runId, 60)).toBeNull();
    expect(await site.holdTry(asked.proposalId, first.try_id, 60)).toBe(true);
    expect(await site.holdTry(asked.proposalId, randomUUID(), 60)).toBe(false);
    // The server went down: its hold ran out, and another takes over. The first may do no more.
    await byHand(database.pool, [["UPDATE cleaned_version.proposal SET try_until = clock_timestamp() - interval '1 second' WHERE proposal_id = $1", [asked.proposalId]]]);
    const second = (await site.takeTry(asked.runId, 60))!;
    expect(second.tries).toBe(2);
    expect(await site.holdTry(asked.proposalId, first.try_id, 60)).toBe(false);
    expect(await site.endTry(asked.proposalId, first.try_id, 0)).toBe(false);
    expect(await site.endTry(asked.proposalId, second.try_id, 600)).toBe(true);
    expect(await due()).toBe(false);
    expect(await site.takeTry(asked.runId, 60)).toBeNull();
    const moving = await preparing("tries-moving");
    const held = (await site.takeTry(moving.runId, 60))!;
    await aDigLands(moving.runId);
    expect(await site.holdTry(moving.proposalId, held.try_id, 60)).toBe(false);
    expect(await site.readDue(100)).not.toContain(moving.runId);
  }, 180_000);

  it("a cleaned copy the check refuses is made again with what it named, once; a narrower refusal later buys nothing new", async () => {
    const asked = await preparing("again");
    const wider: readonly CleanedVersionRefusal[] = [{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"] }, { kind: "STORY", refusedFor: ["PERSONAL", "UNSURE"] }];
    const second = await begin(asked.runId, { refused: wider, refusedVersion: digestOf("cleaned once") });
    expect(second).toMatchObject({ outcome: "NEW", round: 2 });
    expect(await site.holdTry(asked.proposalId, randomUUID(), 60)).toBe(false);
    expect(await begin(asked.runId)).toMatchObject({ outcome: "RESUMED", round: 2 });
    expect(await begin(asked.runId, { refused: wider, refusedVersion: digestOf("cleaned once") })).toMatchObject({ outcome: "NOT_POSSIBLE", round: 3 });
    expect(await readOwn(asked.runId)).toMatchObject({ state: "NOT_POSSIBLE", outcome: "CANNOT", content: null });
    expect(await begin(asked.runId)).toMatchObject({ outcome: "NOT_POSSIBLE", round: 3 });
    expect(await site.readDue(100)).not.toContain(asked.runId);
    expect(await begin(asked.runId, { possiblyIllegal: true })).toMatchObject({ outcome: "NEW", round: 4 });
  }, 180_000);

  it("a round for the same text adds to the answers of no use, and knows the cleaned copies refused before; another text starts with neither", async () => {
    const asked = await preparing("rounds");
    expect(await site.noteUnanswered(asked.proposalId, 5, 5, 0)).toBe(true);
    const second = await begin(asked.runId, { refusedVersion: digestOf("cleaned once") }) as { proposal_id: string };
    expect(await site.noteUnanswered(second.proposal_id, 3, 3, 0)).toBe(true);
    expect(await site.readCurrent(asked.runId)).toMatchObject({ round: 2, sends: 3, useless_answers: 8, made_before: true, refused_versions: [digestOf("cleaned once")] });
    await begin(asked.runId, { copyDigest: digestOf("another text") });
    expect(await site.readCurrent(asked.runId)).toMatchObject({ round: 3, useless_answers: 0, made_before: false, refused_versions: [] });
  }, 180_000);

  it("a version refused as possibly illegal covers the first refusal, which did not say so, and not the other way round", async () => {
    const asked = await preparing("illegal");
    const refusedVersion = digestOf("cleaned once");
    expect(await begin(asked.runId, { possiblyIllegal: true, refusedVersion })).toMatchObject({ outcome: "NEW", round: 2 });
    expect(await begin(asked.runId)).toMatchObject({ outcome: "RESUMED", round: 2 });
    expect(await begin(asked.runId, { possiblyIllegal: true, refusedVersion })).toMatchObject({ outcome: "NOT_POSSIBLE", round: 3 });
    expect(await begin(asked.runId)).toMatchObject({ outcome: "NOT_POSSIBLE", round: 3 });
    const milder = await preparing("milder");
    expect(await begin(milder.runId, { possiblyIllegal: true })).toMatchObject({ outcome: "NEW", round: 2 });
  }, 180_000);

  it("their own list knows which debates wait for their answer, and nobody else's list does", async () => {
    const waits = await offered("list-waits"), prepares = await preparing("list-prepares"), incomplete = await offered("list-incomplete", "INCOMPLETE");
    const asked = [waits.runId, prepares.runId, incomplete.runId];
    expect(await inOwnersRequest((own) => own.readOwnList(owner.ownerRef, asked))).toEqual([waits.runId]);
    expect(await inAccountRequest(other.token, () => new PostgresCleanedVersionRepository(request).readOwnList(owner.ownerRef, asked))).toEqual([]);
    expect(await answer(waits, TAKEN)).toBe("RECORDED");
    expect(await inOwnersRequest((own) => own.readOwnList(owner.ownerRef, asked))).toEqual([]);
  }, 180_000);

  it("keeps nothing in the clear: no table holds a word of a text, a text without its seal is refused, and a reason is a code or is refused", async () => {
    const asked = await offered("sealed");
    await ownWords(asked, `${NAME}, said kindly`);
    const half = await preparing("sealed-half");
    await site.recordPartAnswer({ proposalId: half.proposalId, callKey: "propose:1", sends: 1, spentMicros: 1,
      content: await seal(half.runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(half.proposalId, "propose:1"), { reply: `${NAME} is the neighbour` }) });
    const shown = await offered("sealed-public");
    await answer(shown, TAKEN);
    await publish(shown);
    for (const table of TABLES) {
      const rows = (await database.pool.query<{ row: string }>(`SELECT to_jsonb(kept)::text AS row FROM ${table} AS kept`)).rows.map(({ row }) => row).join("\n");
      expect(rows, table).not.toBe("");
      expect(rows, table).not.toMatch(/Ilinca|Vrabiescu|neighbour|number 4/u);
    }
    const next = await preparing("unsealed");
    const good = await versionOf(next.runId, next.proposalId);
    const finish = (content: SealedCleanedText) => site.finish(next.proposalId, { outcome: "READY", content });
    await expect(finish({ ...good, envelope: { text: NAME } as unknown as CryptoEnvelope })).rejects.toMatchObject({ code: "22023" });
    await expect(finish({ ...good, attestation: Buffer.alloc(32) })).rejects.toMatchObject({ code: "22023", message: "CONTENT_ATTESTATION_INVALID" });
    // Sealed for another row of the same debate, or by another debate's key.
    await expect(finish(await versionOf(next.runId, randomUUID()))).rejects.toMatchObject({ message: "CONTENT_ATTESTATION_INVALID" });
    await expect(finish(await versionOf(asked.runId, next.proposalId))).rejects.toMatchObject({ code: "22023" });
    for (const refused of [[{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"], note: NAME }], [{ kind: NAME, refusedFor: ["PERSONAL"] }], [{ kind: "STORY", refusedFor: [NAME] }], [], [{ kind: "STORY" }]]) {
      await expect(begin(next.runId, { refused: refused as never }), JSON.stringify(refused)).rejects.toMatchObject({ code: "22023", message: "CLEANED_VERSION_INVALID" });
    }
    expect(await finish(good)).toBe("STORED");
  }, 180_000);

  it("the person says yes: exactly that copy may go public, once, and the page keeps its mark while it is public", async () => {
    const asked = await offered("yes");
    await expect(publish(asked)).rejects.toMatchObject({ message: "CLEANED_VERSION_NOT_PUBLISHABLE" });
    expect(await isPublic(asked.runId)).toBeNull();
    const press = randomUUID();
    expect(await answer(asked, TAKEN, press)).toBe("RECORDED");
    expect(await answer(asked, TAKEN, press)).toBe("ALREADY");
    expect(await answer(asked, TAKEN)).toBe("NOT_OPEN");
    expect(await site.mayPublish(asked.proposalId, asked.copyDigest, digestOf("cleaned"))).toBe(true);
    // Another copy than the one said yes to, whoever builds it, is never public.
    expect(await site.mayPublish(asked.proposalId, asked.copyDigest, digestOf("another"))).toBe(false);
    await expect(publish(asked, digestOf("another"))).rejects.toMatchObject({ code: "55000", message: "CLEANED_VERSION_NOT_PUBLISHABLE" });
    await expect(publish(asked, digestOf("cleaned"), digestOf("moved"))).rejects.toMatchObject({ message: "CLEANED_VERSION_NOT_PUBLISHABLE" });
    expect(await isPublic(asked.runId)).toBeNull();
    const ref = await publish(asked);
    expect(await isPublic(asked.runId)).toBe(ref);
    expect(await readOwn(asked.runId)).toMatchObject({ state: "PUBLISHED", publication_ref: ref });
    await expect(publish(asked)).rejects.toMatchObject({ message: "CLEANED_VERSION_NOT_PUBLISHABLE" });
    // Anybody's page reads the mark, sealed under the page's key.
    const anybody = new PostgresCleanedVersionRepository(request);
    const mark = (await anybody.readPublicMark(ref))!;
    expect((await PAGES.open(ref, asked.runId))!.decrypt(mark)).toEqual({ changed: [{ path: "claim-1", by: "AI" }] });
    expect(await anybody.readPublicMark(randomUUID())).toBeNull();
    expect(await begin(asked.runId)).toEqual({ outcome: "NOT_ALLOWED" });
    // Taken back: the mark is nobody's any more, and asking again offers the same version with no new call.
    await byHand(database.pool, pageOf(asked.runId, ref, "PRIVATE"));
    expect(await anybody.readPublicMark(ref)).toBeNull();
    expect(await begin(asked.runId)).toMatchObject({ outcome: "OFFERED", proposal_id: asked.proposalId });
    expect(await readOwn(asked.runId)).toMatchObject({ state: "OFFERED", publication_ref: null, tries_left: 3 });
    // A review that changed the page is a change of the debate: the version from before it is not offered again.
    const review = (revision: number, action: string) => byHand(database.pool, [["INSERT INTO identity.public_review_event SELECT (jsonb_populate_record(NULL::identity.public_review_event, $1::jsonb)).*",
      [JSON.stringify({ event_id: randomUUID(), publication_ref: ref, revision, action, ...(action === "HIDE" ? {} : { piece_kind: "DIG", piece_id: randomUUID() }), actor_staff_id: randomUUID(),
        operation_id: randomUUID(), request_sha256: digestOf("r"), recorded_at: new Date().toISOString() })]]]);
    await review(1, "HIDE");
    expect(await readOwn(asked.runId)).toMatchObject({ state: "OFFERED" });
    await review(2, "REMOVE_DIG");
    expect(await readOwn(asked.runId)).toMatchObject({ state: "OUT_OF_DATE", content: null });
    expect(await begin(asked.runId)).toMatchObject({ outcome: "NEW", round: 2 });
  }, 180_000);

  it("the person says no: nothing can be published; asked again, the same version is offered. A yes can be taken back until the debate is public", async () => {
    const asked = await offered("no");
    expect(await answer(asked, { kind: "KEPT_PRIVATE" })).toBe("RECORDED");
    expect(await readOwn(asked.runId)).toMatchObject({ state: "KEPT_PRIVATE" });
    expect(await site.mayPublish(asked.proposalId, asked.copyDigest, digestOf("cleaned"))).toBe(false);
    expect(await answer(asked, TAKEN)).toBe("NOT_OPEN");
    expect(await begin(asked.runId)).toMatchObject({ outcome: "OFFERED", proposal_id: asked.proposalId });
    expect(await answer(asked, TAKEN)).toBe("RECORDED");
    expect(await answer(asked, { kind: "KEPT_PRIVATE" })).toBe("RECORDED");
    await expect(publish(asked)).rejects.toMatchObject({ message: "CLEANED_VERSION_NOT_PUBLISHABLE" });
  }, 120_000);

  it("own words wait for their check: refused ones come back with codes, three times at most, while the version can still be taken; passed ones are the yes", async () => {
    const asked = await offered("words");
    for (const left of [2, 1, 0]) {
      const { answerId, outcome } = await ownWords(asked, `try ${left}`);
      expect(outcome).toBe("RECORDED");
      expect(await site.mayPublish(asked.proposalId, asked.copyDigest, digestOf(`try ${left}`))).toBe(false);
      const waiting = (await site.readCurrent(asked.runId))!;
      expect(waiting).toMatchObject({ state: "WORDS_CHECKING", words: { answer_id: answerId, cleaned_digest: digestOf(`try ${left}`), result: null } });
      expect(await open(asked.runId, CLEANED_VERSION_CARRIERS.ownWords, answerId, waiting.words!.content)).toEqual({ "claim-1": `try ${left}` });
      expect(await result(asked, randomUUID(), null)).toBe("NOT_OPEN");
      expect(await result(asked, answerId, PERSONAL)).toBe("REFUSED");
      expect(await result(asked, answerId, null)).toBe("NOT_OPEN");
      expect(await readOwn(asked.runId)).toMatchObject({ state: "OFFERED", tries_left: left, words: { result: "REFUSED", refused: PERSONAL } });
    }
    expect((await ownWords(asked, "a fourth")).outcome).toBe("NO_TRIES_LEFT");
    expect(await answer(asked, TAKEN)).toBe("RECORDED");
    expect((await site.readCurrent(asked.runId))!).toMatchObject({ state: "ACCEPTED", accepted_digest: digestOf("cleaned"), words: null, calls: 3, spent_micros: 120 });

    // Places left open: the version cannot be taken as it is; the person's own words can close them.
    const partly = await offered("words-open", "INCOMPLETE");
    expect(await answer(partly, TAKEN)).toBe("NOT_READY");
    const { answerId } = await ownWords(partly, "mine");
    expect(await result(partly, answerId, null)).toBe("ACCEPTED");
    expect(await site.mayPublish(partly.proposalId, partly.copyDigest, digestOf("mine"))).toBe(true);
    expect((await site.readCurrent(partly.runId))!.words).toMatchObject({ answer_id: answerId, result: "PASSED" });
    await publish(partly, digestOf("mine"));
  }, 180_000);

  it("a debate that moved past it is noticed at every step: nothing is offered, accepted or published, and its texts go", async () => {
    const gone = async (asked: Asked) => {
      expect(await held(asked.runId)).toMatchObject({ proposals: 1, texts: 0, parts: 0, words: 0 });
      expect(await readOwn(asked.runId)).toMatchObject({ state: "OUT_OF_DATE", content: null, words: null });
      expect(await site.readCurrent(asked.runId)).toBeNull();
      expect(await answer(asked, TAKEN)).toBe("OUT_OF_DATE");
    };
    // While the copy is built, and while the version is prepared.
    const early = await newDebate("moved-early");
    const before = (await site.readStand(early))!;
    await aDigLands(early);
    expect(await begin(early, { debateStand: before })).toEqual({ outcome: "CHANGED" });
    const made = await preparing("moved-preparing");
    await aDigLands(made.runId);
    expect((await site.readCurrent(made.runId))!.changed).toBe(true);
    expect(await site.finish(made.proposalId, { outcome: "READY", content: await versionOf(made.runId, made.proposalId) })).toBe("NOT_OPEN");
    await gone(made);
    // While the person reads it: their page is told before anything marked it, and their yes is refused.
    const read = await offered("moved-read");
    await aDigLands(read.runId);
    expect(await readOwn(read.runId)).toMatchObject({ state: "OUT_OF_DATE", content: null });
    expect(await answer(read, TAKEN)).toBe("OUT_OF_DATE");
    await gone(read);
    // A copy that differs for any other reason (a changed pen name, a new text of ours) counts as much.
    const copied = await offered("moved-copy");
    expect(await answer(copied, TAKEN, randomUUID(), digestOf("the copy now"))).toBe("OUT_OF_DATE");
    await gone(copied);
    const told = await offered("moved-told");
    expect(await site.markOutOfDate(told.runId, told.copyDigest)).toBe(false);
    expect(await site.markOutOfDate(told.runId, digestOf("the copy now"))).toBe(true);
    await gone(told);
    // While their own words are checked.
    const checked = await offered("moved-words");
    const { answerId } = await ownWords(checked, "mine");
    await aDigLands(checked.runId);
    expect(await result(checked, answerId, null)).toBe("NOT_OPEN");
    await gone(checked);
    // After the yes, and in the very moment of the publish: the publish is undone with it.
    const accepted = await offered("moved-yes");
    expect(await answer(accepted, TAKEN)).toBe("RECORDED");
    await aDigLands(accepted.runId);
    await expect(publish(accepted)).rejects.toMatchObject({ code: "55000", message: "CLEANED_VERSION_NOT_PUBLISHABLE" });
    expect(await isPublic(accepted.runId)).toBeNull();
    expect(await site.mayPublish(accepted.proposalId, accepted.copyDigest, digestOf("cleaned"))).toBe(false);
    await gone(accepted);
    // Asked again, the debate as it is now gets a round of its own.
    expect(await begin(accepted.runId, { copyDigest: digestOf("the copy now") })).toMatchObject({ outcome: "NEW", round: 2 });
  }, 240_000);

  it("a debate's stand moves with each row a landed dig, its climb, a new answer, a story and a new main answer write, and with no other debate's", async () => {
    const [runId, another] = [await newDebate("stand"), await newDebate("stand-other")];
    const [one, two, was, others] = [randomUUID(), randomUUID(), await site.readStand(runId), await site.readStand(another)];
    for (const [table, row] of [["serve.answer", { answer_id: one, answer_version: 1, run_id: runId }], ["serve.answer_story", { story_id: one, answer_id: two, run_id: runId, outcome: "SERVED" }],
      ["identity.path_rewrite", { rewrite_id: one, run_id: two, parent_run_id: runId }], ["identity.path_update", { update_id: one, run_id: two, parent_run_id: runId }],
      ["identity.main_answer_update", { update_id: one, run_id: runId }]] as const) {
      const client = await database.pool.connect();
      try {
        // Undone at the end: only which debate the row is of matters here, so its table's other rules stand aside for this transaction.
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = 'replica'");
        await client.query(`DO $$ DECLARE r record; BEGIN
          FOR r IN SELECT conname FROM pg_constraint WHERE conrelid='${table}'::regclass AND contype='c' LOOP EXECUTE format('ALTER TABLE ${table} DROP CONSTRAINT %I', r.conname); END LOOP;
          FOR r IN SELECT attname FROM pg_attribute WHERE attrelid='${table}'::regclass AND attnum>0 AND attnotnull AND NOT attisdropped
            AND attnum <> ALL (SELECT unnest(conkey) FROM pg_constraint WHERE conrelid='${table}'::regclass AND contype='p') LOOP EXECUTE format('ALTER TABLE ${table} ALTER COLUMN %I DROP NOT NULL', r.attname); END LOOP; END $$`);
        await client.query(`INSERT INTO ${table} SELECT (jsonb_populate_record(NULL::${table}, $1::jsonb)).*`, [JSON.stringify(row)]);
        const stand = async (run: string) => (await client.query<{ stand: string }>("SELECT cleaned_version.stand_of($1) AS stand", [run])).rows[0]!.stand;
        expect(await stand(runId), table).not.toBe(was);
        expect(await stand(another), table).toBe(others);
      } finally { await client.query("ROLLBACK"); client.release(); }
    }
    expect(await site.readStand(runId)).toBe(was);
  }, 120_000);

  it("a refusal it does not cover opens a new round; one that can go nowhere says so; a dig and a debate of no person's take none", async () => {
    const asked = await offered("refusals");
    const wider: readonly CleanedVersionRefusal[] = [...PERSONAL, { kind: "STORY", refusedFor: ["PERSONAL"] }];
    expect(await begin(asked.runId, { refused: wider })).toMatchObject({ outcome: "NEW", round: 2 });
    const second = (await site.readCurrent(asked.runId))!.proposal_id;
    // Prepared with another wording: the answers kept do not fit it.
    expect(await begin(asked.runId, { refused: wider, madeWith: "other@1" })).toMatchObject({ outcome: "NEW", round: 3 });
    expect(await site.noteUnanswered(second, 1, 1, 1)).toBe(false);
    const third = (await site.readCurrent(asked.runId))!.proposal_id;
    expect(await site.finish(third, { outcome: "NOTHING_TO_CHANGE" })).toBe("STORED");
    expect(await readOwn(asked.runId)).toMatchObject({ state: "NOT_POSSIBLE", outcome: "NOTHING_TO_CHANGE", content: null });
    expect(await site.mayPublish(third, asked.copyDigest, asked.copyDigest)).toBe(false);
    expect(await begin(asked.runId, { refused: wider, madeWith: "other@1" })).toMatchObject({ outcome: "NOT_POSSIBLE" });
    const dig = await newDebate("a-dig", true);
    expect(await begin(dig)).toEqual({ outcome: "NOT_ALLOWED" });
    const nobody = randomUUID();
    expect(await site.readStand(nobody)).toBeNull();
    expect(await begin(nobody, { debateStand: digestOf("x") })).toEqual({ outcome: "NOT_ALLOWED" });
  }, 180_000);

  it("the person's deletion of the debate takes every proposal with it, on the shipped path; an erased debate is read by nobody", async () => {
    const asked = await offered("deleted");
    await ownWords(asked, "mine");
    const grant = randomBytes(32).toString("base64url");
    await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
      VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hashToken("step-up-grant", grant), owner.sessionId, owner.userId, asked.runId]);
    const deletion = new PrivateRunErasureCoordinator(new PostgresPrivateRunErasureRepository(erasure, HASHER), owner.runKeys, undefined, () => undefined);
    expect(await deletion.execute({ runId: asked.runId, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: owner.sessionId, grantTokenHash: hashToken("step-up-grant", grant),
      source: { ip: "", userAgent: "", requestId: "cleaned-version-test" } as never })).toBe("CLEANED");
    expect(await held(asked.runId)).toEqual(NOTHING);
    expect(await readOwn(asked.runId)).toBeNull();
    expect(await begin(asked.runId, { debateStand: asked.debateStand })).toEqual({ outcome: "NOT_ALLOWED" });
  }, 180_000);

  it("the erasure's forget refuses a debate that is not erased; one the release before erased is read by nobody and tidied; a page that stays keeps its mark", async () => {
    const asked = await offered("tombstone");
    const forget = async (runId: string) => (await erasure.query<{ rows: number }>("SELECT erasure_cleaned_version.forget_erased_debate($1) AS rows", [runId])).rows[0]!.rows;
    await expect(forget(asked.runId)).rejects.toMatchObject({ code: "55000", message: "PUBLIC_DEBATE_NOT_ERASED" });
    const erase = (runId: string) => byHand(database.pool, [["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [runId]],
      ["DELETE FROM core.run_content_attestation_secret WHERE run_id=$1", [runId]]]);
    await erase(asked.runId);
    // As the release before leaves it: the row is there, and no reader gives it.
    expect(await held(asked.runId)).toMatchObject({ proposals: 1, texts: 1 });
    expect(await site.readCurrent(asked.runId)).toBeNull();
    expect(await readOwn(asked.runId)).toBeNull();
    expect(await answer(asked, TAKEN)).toBe("NOT_OPEN");
    expect(await site.mayPublish(asked.proposalId, asked.copyDigest, digestOf("cleaned"))).toBe(false);
    // Nor can a yes from before be published, or a version still being prepared be finished.
    const [saidYes, half] = [await offered("erased-yes"), await preparing("erased-half")];
    await answer(saidYes, TAKEN);
    const late = await versionOf(half.runId, half.proposalId);
    await erase(saidYes.runId);
    await erase(half.runId);
    expect(await site.mayPublish(saidYes.proposalId, saidYes.copyDigest, digestOf("cleaned"))).toBe(false);
    expect(await site.finish(half.proposalId, { outcome: "READY", content: late })).toBe("NOT_OPEN");
    const stale = await offered("tidied");
    await aDigLands(stale.runId);
    const fresh = await offered("left-alone");
    const all: { moved: number; last: string | null }[] = [];
    for (let after: string | null = null, first = true; first || after !== null; first = false) { all.push(await site.settle(after, 2)); after = all.at(-1)!.last; }
    expect(all.length).toBeGreaterThan(2);
    expect(await held(asked.runId)).toEqual(NOTHING);
    expect(await held(stale.runId)).toMatchObject({ proposals: 1, texts: 0 });
    expect(await held(fresh.runId)).toMatchObject({ proposals: 1, texts: 1 });
    expect((await site.settle(null, 1000)).moved).toBe(0);
    // Public in a cleaned version, then its private side is erased while the page stays: the proposal goes, the page's mark stays.
    const stays = await offered("page-stays");
    await answer(stays, TAKEN);
    const ref = await publish(stays);
    await erase(stays.runId);
    expect(await forget(stays.runId)).toBe(1);
    expect(await held(stays.runId)).toEqual(NOTHING);
    expect(await new PostgresCleanedVersionRepository(request).readPublicMark(ref)).not.toBeNull();
    await byHand(database.pool, pageOf(stays.runId, ref, "PRIVATE"));
    expect(await forget(stays.runId)).toBe(1);
    expect((await database.pool.query("SELECT 1 FROM cleaned_version.public_mark WHERE run_id=$1", [stays.runId])).rowCount).toBe(0);
  }, 240_000);

  it("is in the account's export, each text opened under its debate's key, without digests, counts or charges; a stranger's worker reads nothing", async () => {
    const asked = await offered("export");
    const { answerId } = await ownWords(asked, "my own words");
    const [exportId, worker] = [randomUUID(), randomUUID()];
    await byHand(database.pool, [["DELETE FROM identity.data_export WHERE user_id=$1", [owner.userId]],
      [`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
        VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '5 minutes')`, [exportId, owner.userId, owner.sessionId, worker]]]);
    const read = async (workerId: string) => {
      const client = await database.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE debateai_data_export_worker");
        return (await client.query<{ value: { proposals: Record<string, unknown>[]; answers: Record<string, unknown>[] } }>("SELECT cleaned_version.read_data_export($1,$2) AS value", [exportId, workerId])).rows[0]!.value;
      } finally { await client.query("ROLLBACK"); client.release(); }
    };
    await expect(read(randomUUID())).rejects.toThrow();
    const found = await read(worker);
    const proposal = found.proposals.find((one) => one.proposal_id === asked.proposalId)!;
    expect(Object.keys(proposal).sort()).toEqual(["content", "opened_at", "outcome", "proposal_id", "publication_ref", "refused", "round", "run_id", "state", "state_since"]);
    const said = found.answers.find((one) => one.answer_id === answerId)!;
    expect(said).toMatchObject({ kind: "OWN_WORDS", proposal_id: asked.proposalId, run_id: asked.runId });
    expect(JSON.stringify(found)).not.toMatch(/digest|spent|"calls"|"sends"|made_with/u);
    expect(await runRecordsOpener(system)(asked.runId, [{ carrier: "cleaned_version.proposal", primaryKey: asked.proposalId, envelope: proposal.content },
      { carrier: "cleaned_version.answer", primaryKey: answerId, envelope: said.content }])).toMatchObject([{ opened: true, value: { parts: [{ path: "claim-1" }] } }, { opened: true, value: { "claim-1": "my own words" } }]);
  }, 180_000);

  it("moves its owner's open pages when it moves, and nobody else's", async () => {
    const asked = await preparing("marks");
    const beside = new PostgresLiveMarksRepository(request, { list: [CLEANED_VERSION_LIVE_MARKS.list], debate: [CLEANED_VERSION_LIVE_MARKS.debate] });
    const marks = async () => [(await beside.debateMarks([{ ownerRef: owner.ownerRef, runId: asked.runId }]))[0]!.mark, (await beside.ownMarks([owner.ownerRef])).get(owner.ownerRef)!,
      (await beside.debateMarks([{ ownerRef: other.ownerRef, runId: asked.runId }]))[0]?.mark ?? "NONE"];
    const first = await marks();
    expect(await marks()).toEqual(first);
    await site.finish(asked.proposalId, { outcome: "READY", content: await versionOf(asked.runId, asked.proposalId) });
    const second = await marks();
    expect(second.map((mark, at) => mark !== first[at])).toEqual([true, true, false]);
    await answer(asked, TAKEN);
    expect((await marks()).map((mark, at) => mark !== second[at])).toEqual([true, true, false]);
  }, 120_000);

  it("a proposal, an AI's answer, a person's answer and a mark are never rewritten", async () => {
    const asked = await preparing("fixed");
    const content = await seal(asked.runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(asked.proposalId, "propose:1"), { reply: "x" });
    await site.recordPartAnswer({ proposalId: asked.proposalId, callKey: "propose:1", sends: 1, spentMicros: 1, content });
    const refuses = (sql: string, id: string) => expect(database.pool.query(sql, [id]), sql).rejects.toMatchObject({ code: "55000", message: "CLEANED_VERSION_FIXED" });
    await refuses("UPDATE cleaned_version.part_answer SET recorded_at=now() WHERE proposal_id=$1", asked.proposalId);
    for (const change of ["copy_digest=repeat('0',64)", "debate_stand=repeat('0',64)", "owner_ref=gen_random_uuid()", "spent_micros=0", "useless_answers=-1", "refused='[{\"kind\":\"STORY\",\"refusedFor\":[\"UNSURE\"]}]'"]) {
      await refuses(`UPDATE cleaned_version.proposal SET ${change} WHERE proposal_id=$1`, asked.proposalId);
    }
    await site.finish(asked.proposalId, { outcome: "READY", content: await versionOf(asked.runId, asked.proposalId) });
    const press = randomUUID();
    await answer(asked, TAKEN, press);
    await refuses("UPDATE cleaned_version.answer SET cleaned_digest=repeat('0',64) WHERE answer_id=$1", press);
    const ref = await publish(asked);
    await refuses("UPDATE cleaned_version.public_mark SET recorded_at=now() WHERE publication_ref=$1", ref);
    await expect(database.pool.query("TRUNCATE cleaned_version.proposal CASCADE")).rejects.toThrow();
  }, 120_000);

  it("an account's end takes its proposals with it", async () => {
    // Keys of its own: a pool holds one account's cipher.
    const keyed = createPool(database.connectionString, { max: 2 });
    const leaving = await provisionStoryEncryptedOwner(keyed);
    try {
      const runId = await createEncryptedStoryRun(keyed, leaving, `cleaned-version leaving ${randomUUID()}`, undefined, { planTier: "free" });
      const begun = await begin(runId) as { proposal_id: string };
      await site.recordPartAnswer({ proposalId: begun.proposal_id, callKey: "propose:1", sends: 1, spentMicros: 1,
        content: await seal(runId, CLEANED_VERSION_CARRIERS.partAnswer, cleanedPartSealIdOf(begun.proposal_id, "propose:1"), { reply: NAME }, keyed) });
      expect(await held(runId)).toMatchObject({ proposals: 1, parts: 1 });
      await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
      expect(await held(runId)).toEqual(NOTHING);
    } finally {
      await keyed.end();
      await releaseStoryEncryptedOwner(leaving);
    }
  }, 120_000);

  it("each function runs on the one login it is for, no login touches a table, and the site's work never runs inside a person's request", async () => {
    const functions = (await database.pool.query<{ fn: string }>(`SELECT p.oid::regprocedure::text AS fn FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('cleaned_version','erasure_cleaned_version')`)).rows.map(({ fn }) => fn);
    expect(functions).toHaveLength(32);
    const allowed: Record<string, string[]> = {};
    for (const role of ROLES) for (const fn of functions) {
      if ((await database.pool.query<{ may: boolean }>("SELECT has_function_privilege($1,$2::regprocedure,'EXECUTE') AS may", [role, fn])).rows[0]!.may) (allowed[role] ??= []).push(fn.slice(0, fn.indexOf("(")));
    }
    expect(Object.fromEntries(Object.entries(allowed).map(([role, names]) => [role, names.sort()]))).toEqual({
      // The request and sign-in logins are members of the runtime role, so what anybody may read they may too.
      debateai_runtime: ["cleaned_version.read_public_mark"], debateai_authorization_runtime: ["cleaned_version.read_public_mark"],
      debateai_billing_runtime: ["cleaned_version.answer_own", "cleaned_version.read_own", "cleaned_version.read_own_list", "cleaned_version.read_public_mark"],
      debateai_erasure_runtime: ["erasure_cleaned_version.forget_erased_debate"], debateai_data_export_worker: ["cleaned_version.read_data_export"],
      debateai_rls_all_accounts: ["begin", "end_try", "finish", "hold_try", "mark_out_of_date", "mark_published", "may_publish", "note_unanswered", "read_current", "read_debate_marks", "read_due",
        "read_list_marks", "read_stand", "record_part_answer", "record_words_result", "settle", "take_try"].map((name) => `cleaned_version.${name}`) });
    for (const role of ROLES) for (const table of TABLES) {
      expect((await database.pool.query<{ may: boolean }>("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') AS may", [role, table])).rows[0]!.may, `${role} ${table}`).toBe(false);
    }
    const asked = await offered("logins");
    await expect(inOwnersRequest((own) => own.readCurrent(asked.runId))).rejects.toMatchObject({ code: "42501" });
    await expect(inOwnersRequest((own) => own.settle(null, 1))).rejects.toMatchObject({ code: "42501" });
  }, 120_000);

  it("lets the release before start beside it: the erasure login gains nothing in the schemas that release counts, and this release counts the new one", async () => {
    const counted = ["identity", "core", "serve", "erasure_reconcile", "erasure_digs", "erasure_dig_rule", "erasure_held_copy"];
    expect((await database.pool.query(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ANY($1::text[])
      AND has_function_privilege('debateai_erasure_runtime', p.oid, 'EXECUTE') AND p.prosrc LIKE '%cleaned\\_version%'`, [counted])).rows).toEqual([]);
    const suffix = randomBytes(5).toString("hex"), password = "cleaned-version-test-only";
    const login = { runtime: `cleaned_version_runtime_${suffix}`, erasure: `cleaned_version_erasure_${suffix}` };
    const poolOf = (user: string) => {
      const url = new URL(database.connectionString);
      url.username = user; url.password = password;
      return new PgPool({ connectionString: url.toString(), max: 1 });
    };
    await database.pool.query(`CREATE ROLE ${login.runtime} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      CREATE ROLE ${login.erasure} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      GRANT debateai_runtime TO ${login.runtime}; GRANT debateai_erasure_runtime TO ${login.erasure}`);
    const [runtimePool, erasurePool] = [poolOf(login.runtime), poolOf(login.erasure)];
    try {
      await expect(assertAccountErasureDatabaseRole(runtimePool, erasurePool)).resolves.toBeUndefined();
    } finally {
      await runtimePool.end();
      await erasurePool.end();
      await database.pool.query(`DROP ROLE ${login.runtime}; DROP ROLE ${login.erasure}`);
    }
  }, 120_000);

  it("the step applied again changes nothing", async () => {
    const asked = await offered("twice");
    const shape = async () => JSON.stringify((await database.pool.query(`SELECT p.oid::regprocedure::text AS fn, md5(p.prosrc) AS body, p.proacl::text AS acl, pg_get_userbyid(p.proowner) AS owner
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('cleaned_version','erasure_cleaned_version') ORDER BY 1`)).rows);
    const before = await shape();
    await database.pool.query(await readFile(new URL(`../../migrations/${STEP}`, import.meta.url), "utf8"));
    expect(await shape()).toBe(before);
    expect(await readOwn(asked.runId)).toMatchObject({ state: "OFFERED" });
    await migrate(database.pool);
  }, 300_000);
});
