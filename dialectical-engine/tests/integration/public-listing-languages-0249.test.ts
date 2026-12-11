// tests/integration/public-listing-languages-0249.test.ts
// 0249 on real PostgreSQL: the list of public debates read by the language saved with each debate (core.run.argument_language_tag,
// its first part). The reference is 0232's own read (every public debate not held, newest first) filtered here by the language each
// debate was made with: after publishing, unpublishing, HIDE and REPUBLISH, each language's count and every page in some languages
// must say what that reference says. Then who may call the two reads, and the step applied twice. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ContentCipher, MemoryPublicationKeyStore, MemoryRunContentKeyStore, PublicationCipher, generateDek, hashToken, loadKek,
  type AuditContextHasher, type CryptoEnvelope, type ReadableUserDekStore
} from "../../packages/crypto/src/index.js";
import { PostgresPublicationRepository, RunRepository, configureContentEncryption, migrate } from "@debateai/db";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const source = Object.freeze({ ip: "192.0.2.49", userAgent: "Languages Browser", requestId: "request:languages" });
const noAudit = Object.freeze({ hashSourceIp: async () => "11".repeat(32), hashUserAgent: async () => "22".repeat(32) }) as unknown as AuditContextHasher;
const LANGUAGES_READ = "serve.read_public_listing_languages()";
const PAGE_READ = "serve.read_public_listing_in(text[],integer,integer)";

type Identity = Readonly<{ userId: string; ownerRef: string; pseudonym: string; sessionId: string }>;

let database: TestDatabase;
let repository: PostgresPublicationRepository;
let publicationCipher: PublicationCipher;
const userDeks = new Map<string, Buffer>();
const userIdsByOwnerRef = new Map<string, string>();
const users: ReadableUserDekStore = Object.freeze({
  async store(userId: string, dek: Uint8Array): Promise<void> { userDeks.set(userId, Buffer.from(dek)); },
  async load(userId: string): Promise<Buffer> {
    const dek = userDeks.get(userId);
    if (dek === undefined) throw new Error("USER_DEK_UNRESOLVED");
    return Buffer.from(dek);
  },
  async exists(userId: string): Promise<boolean> { return userDeks.has(userId); },
  async destroy(userId: string): Promise<"DESTROYED" | "ALREADY_ABSENT"> { return userDeks.delete(userId) ? "DESTROYED" : "ALREADY_ABSENT"; }
});

/** Each publication's language as this test made its debate: the first part of the tag the run was saved with. */
const languageOfRef = new Map<string, string>();

/** 0232's read, every public debate not held, newest first: the reference the two new reads are compared with. */
async function allPublic(): Promise<readonly string[]> {
  return (await database.pool.query<{ publication_ref: string | null }>(
    "SELECT listing.publication_ref FROM serve.read_public_listing(1000,0) WITH ORDINALITY AS listing(publication_ref,total,place) ORDER BY listing.place"))
    .rows.flatMap((row) => row.publication_ref === null ? [] : [row.publication_ref]);
}
async function expectedLanguages(): Promise<readonly Readonly<{ language: string; total: number }>[]> {
  const counts = new Map<string, number>();
  for (const ref of await allPublic()) {
    const language = languageOfRef.get(ref)!;
    counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return [...counts].map(([language, total]) => ({ language, total }))
    .sort((a, b) => b.total - a.total || (a.language < b.language ? -1 : a.language > b.language ? 1 : 0));
}
async function expectedPage(languages: readonly string[], limit: number, offset: number) {
  const inLanguages = (await allPublic()).filter((ref) => languages.includes(languageOfRef.get(ref)!));
  return { rows: inLanguages.slice(offset, offset + limit).map((ref) => ({ ref, language: languageOfRef.get(ref)! })), total: inLanguages.length };
}
async function languagesRead() {
  return (await database.pool.query<{ language: string; total: string }>(
    "SELECT counted.language,counted.total::text AS total FROM serve.read_public_listing_languages() WITH ORDINALITY AS counted(language,total,place) ORDER BY counted.place"))
    .rows.map((row) => ({ language: row.language, total: Number(row.total) }));
}
async function pageRead(languages: readonly string[] | null, limit: number, offset: number) {
  const rows = (await database.pool.query<{ publication_ref: string | null; language: string | null; total: string }>(
    "SELECT listing.publication_ref,listing.language,listing.total::text AS total FROM serve.read_public_listing_in($1::text[],$2,$3) WITH ORDINALITY AS listing(publication_ref,language,total,place) ORDER BY listing.place",
    [languages, limit, offset])).rows;
  return {
    rows: rows.flatMap((row) => row.publication_ref === null ? [] : [{ ref: row.publication_ref, language: row.language! }]),
    total: Number(rows[0]!.total)
  };
}

const SETS: readonly (readonly string[])[] = [["ro"], ["en"], ["de"], ["und"], ["ro", "en"], ["ro", "de", "und"], ["fr"], ["en", "ro", "de", "und", "fr"]];
const PAGES: readonly (readonly [number, number])[] = [[100, 0], [1, 0], [2, 1], [3, 2], [1, 9], [0, 0]];

/** Each language's count and every page in every set of languages say what the reference says; so does the repository's list. */
async function expectInLine(label: string): Promise<void> {
  expect(await languagesRead(), label).toEqual(await expectedLanguages());
  for (const languages of SETS) {
    for (const [limit, offset] of PAGES) {
      expect(await pageRead(languages, limit, offset), `${label} ${languages.join(",")} ${limit}/${offset}`).toEqual(await expectedPage(languages, limit, offset));
    }
  }
  expect(await pageRead([], 100, 0), label).toEqual({ rows: [], total: 0 });
  expect(await pageRead(null, 100, 0), label).toEqual({ rows: [], total: 0 });
  const listed = await repository.listPublicRefs(100, 0, ["ro", "und"]);
  const expected = await expectedPage(["ro", "und"], 100, 0);
  expect({ refs: [...listed.refs], total: listed.total }, label).toEqual({ refs: expected.rows.map((row) => row.ref), total: expected.total });
  expect(listed.languageOf, label).toEqual(Object.fromEntries(expected.rows.map((row) => [row.ref, row.language])));
  expect(listed.languages, label).toEqual((await expectedLanguages()).map(({ language, total }) => ({ code: language, total })));
}

async function createIdentity(label: string): Promise<Identity> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  const pseudonym = `languages-${label}-${randomUUID().slice(0, 8)}`;
  await database.pool.query(`
    INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), pseudonym, randomUUID(), ownerRef]);
  await users.store(userId, generateDek());
  userIdsByOwnerRef.set(ownerRef, userId);
  await database.pool.query(`
    INSERT INTO identity.mfa_factor (mfa_factor_id,user_id,factor_type,secret_ciphertext,credential_id,public_key,state,created_at,verified_at,last_accepted_step)
    VALUES ($1,$2,'totp','{}'::jsonb,NULL,NULL,'active',now(),now(),10)`, [randomUUID(), userId]);
  const sessionId = randomUUID();
  await database.pool.query(`
    INSERT INTO identity.session (session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now(),NULL)`,
  [sessionId, userId, hashToken("session", randomBytes(32).toString("base64url")), `sha256:${randomBytes(32).toString("hex")}`]);
  return Object.freeze({ userId, ownerRef, pseudonym, sessionId });
}

/** A debate saved with its language, as the ask saves it (core.create_encrypted_run's argumentLanguageTag). */
async function createRun(identity: Identity, label: string, tag: string): Promise<string> {
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: `Languages question ${label}`,
    principal: { kind: "server", userId: identity.userId, ownerRef: identity.ownerRef },
    sessionId: identity.sessionId, callerScope: "ASKER", asOf: new Date("2026-12-11T00:00:00.000Z"),
    askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: `languages:${label}`,
    compositionBudgetTier: "low", depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1,
    envelopeBasis: { source: "languages-integration" }, registerVersion: 1, batteryVersion: "languages-integration", batteryRows: [],
    argumentLanguageTag: tag, argumentLanguageName: `language ${tag}`
  });
  const saved = (await database.pool.query<{ tag: string }>("SELECT argument_language_tag AS tag FROM core.run WHERE run_id=$1", [runId])).rows;
  expect(saved, label).toEqual([{ tag }]);
  return runId;
}

async function grant(identity: Identity, runId: string, action: "PUBLISH" | "UNPUBLISH"): Promise<string> {
  const token = `languages-${randomUUID()}`;
  await database.pool.query(`
    INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,$5,$6,now()-interval '1 second',now()+interval '1 minute',NULL)`,
  [randomUUID(), hashToken("step-up-grant", token), identity.sessionId, identity.userId, action, runId]);
  return hashToken("step-up-grant", token);
}

async function encryptedSnapshot(publicationRef: string, runId: string, marker: string): Promise<CryptoEnvelope> {
  const candidate = (await database.pool.query<{ user_id: string; owner_ref: string; session_id: string; token_hash: string }>(`
    SELECT step_grant.user_id,identity_user.owner_ref,step_grant.session_id,step_grant.token_hash
    FROM identity.step_up_grant AS step_grant JOIN identity."user" AS identity_user ON identity_user.user_id=step_grant.user_id
    WHERE step_grant.action='PUBLISH' AND step_grant.target_run_id=$1 AND step_grant.consumed_at IS NULL
    ORDER BY step_grant.issued_at DESC LIMIT 1`, [runId])).rows[0]!;
  await database.pool.query("SELECT serve.prepare_publication_key_provision($1,$2,$3,$4,$5,$6)",
    [publicationRef, runId, candidate.user_id, candidate.owner_ref, candidate.session_id, candidate.token_hash]);
  const prepared = await publicationCipher.create(publicationRef, runId);
  try {
    return prepared.encrypt({
      public_ref: publicationRef, author_pseudonym: `public-${marker}`, question: `public question ${marker}`,
      published_at: "2026-12-11T00:00:00.000Z",
      answer: {
        terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate",
        summary_segments: [{ text: `public answer ${marker}` }], badges: [], residual_objections: [], reversal_point: "new evidence",
        as_of: "2026-12-11T00:00:00.000Z"
      }
    });
  } finally {
    prepared.close();
  }
}

/** The owner's Publish, through 0085's transition: a new publication of the debate, remembered with the debate's language. */
async function publish(identity: Identity, runId: string, marker: string, language: string): Promise<string> {
  const publicationRef = randomUUID();
  const grantTokenHash = await grant(identity, runId, "PUBLISH");
  expect(await repository.publish({
    runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId, grantTokenHash,
    occurredAt: new Date("2026-12-11T00:00:00.000Z"), source, publicationRef, expectedPseudonym: identity.pseudonym,
    contentCiphertext: await encryptedSnapshot(publicationRef, runId, marker)
  })).toBe(true);
  languageOfRef.set(publicationRef, language);
  return publicationRef;
}
async function unpublish(identity: Identity, runId: string): Promise<void> {
  const grantTokenHash = await grant(identity, runId, "UNPUBLISH");
  expect(await repository.unpublish({ runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId, grantTokenHash, occurredAt: new Date(), source }))
    .not.toBeNull();
}
/** A moderation step through 0150's writer (HIDE or REPUBLISH), at the publication's next revision. */
async function review(publicationRef: string, step: "HIDE" | "REPUBLISH"): Promise<void> {
  const revision = Number((await database.pool.query<{ revision: string }>(
    "SELECT COALESCE(max(revision),0)::text AS revision FROM identity.public_review_event WHERE publication_ref=$1", [publicationRef])).rows[0]!.revision);
  await database.pool.query("SELECT identity.public_review_apply($1,$2,$3,NULL,NULL,NULL,NULL,NULL,$4,$5,$6)",
    [randomUUID(), step, publicationRef, revision, randomUUID(), randomBytes(32).toString("hex")]);
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  const runKeys = new MemoryRunContentKeyStore(users, async (ownerRef) => {
    const userId = userIdsByOwnerRef.get(ownerRef);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  repository = new PostgresPublicationRepository(database.pool, noAudit);
  publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0x49))));
}, 300_000);

afterAll(async () => {
  await database?.stop();
});

describe("0249: the list of public debates read by the language saved with each debate", () => {
  it("counts each language and reads a page in some languages as the list holds them, through publish, unpublish, HIDE and REPUBLISH", async () => {
    await expectInLine("empty");
    const first = await createIdentity("first");
    const second = await createIdentity("second");
    // Romanian twice (one with a region: its first part counts), English, German, and one whose language was not told.
    const ro = await createRun(first, "ro", "ro");
    const roRegion = await createRun(second, "ro-region", "ro-RO");
    const en = await createRun(first, "en", "en");
    const de = await createRun(second, "de", "de");
    const unknown = await createRun(first, "und", "und");
    // A French debate never published: French has no public debate.
    await createRun(second, "private", "fr");
    const refRo = await publish(first, ro, "ro", "ro");
    await expectInLine("publish ro");
    const refEn = await publish(first, en, "en", "en");
    const refRoRegion = await publish(second, roRegion, "ro-region", "ro");
    const refDe = await publish(second, de, "de", "de");
    await publish(first, unknown, "und", "und");
    await expectInLine("five published, one private");
    expect(await languagesRead()).toEqual([
      { language: "ro", total: 2 }, { language: "de", total: 1 }, { language: "en", total: 1 }, { language: "und", total: 1 }]);
    // A held debate leaves its language's count and every page; its language goes when it was the only one.
    await review(refDe, "HIDE");
    await expectInLine("de held");
    expect((await languagesRead()).map((row) => row.language)).not.toContain("de");
    await review(refRo, "HIDE");
    await expectInLine("ro held");
    await review(refDe, "REPUBLISH");
    await expectInLine("de republished");
    // Unpublished, then published again: a new publication, still in its debate's language.
    await unpublish(first, en);
    await expectInLine("en unpublished");
    await publish(first, en, "en-again", "en");
    await expectInLine("en published again");
    expect(new Set([refRo, refEn, refRoRegion, refDe]).size).toBe(4);
  }, 300_000);

  it("is run only by the cross-account marker: the API's system login reads both, no other login runs them, and neither reads a table", async () => {
    for (const role of ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
      "debateai_data_export_worker", "debateai_publication_cleanup", "debateai_content_provision", "debateai_staff_security_owner"]) {
      for (const fn of [LANGUAGES_READ, PAGE_READ]) {
        expect((await database.pool.query<{ run: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS run", [role, fn])).rows[0]!.run, `${role} ${fn}`).toBe(false);
      }
    }
    const definers = (await database.pool.query<{ signature: string; definer: boolean; owner: string; volatility: string }>(`
      SELECT p.oid::regprocedure::text AS signature,p.prosecdef AS definer,pg_get_userbyid(p.proowner) AS owner,p.provolatile::text AS volatility
      FROM unnest($1::text[]) AS signature JOIN pg_proc AS p ON p.oid=to_regprocedure(signature) ORDER BY 1`, [[LANGUAGES_READ, PAGE_READ]])).rows;
    const listOwner = (await database.pool.query<{ owner: string }>(
      "SELECT pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid='serve.read_public_listing(integer,integer)'::regprocedure")).rows[0]!.owner;
    expect(definers).toEqual([
      { signature: "serve.read_public_listing_in(text[],integer,integer)", definer: true, owner: listOwner, volatility: "s" },
      { signature: "serve.read_public_listing_languages()", definer: true, owner: listOwner, volatility: "s" }]);
    const system = `languages_system_${randomUUID().replaceAll("-", "")}`;
    await database.pool.query(`CREATE ROLE ${system} NOLOGIN INHERIT NOSUPERUSER NOBYPASSRLS; GRANT debateai_billing_runtime, debateai_rls_all_accounts TO ${system}`);
    const client = await database.pool.connect();
    try {
      await client.query(`SET ROLE ${system}`);
      expect((await client.query("SELECT * FROM serve.read_public_listing_languages()")).rows.length).toBeGreaterThan(0);
      expect((await client.query("SELECT * FROM serve.read_public_listing_in(ARRAY['ro']::text[],100,0)")).rows.length).toBeGreaterThan(0);
      await expect(client.query("SELECT 1 FROM serve.public_listing")).rejects.toMatchObject({ code: "42501" });
      await client.query("RESET ROLE");
      await client.query("SET ROLE debateai_runtime");
      await expect(client.query("SELECT * FROM serve.read_public_listing_languages()")).rejects.toMatchObject({ code: "42501" });
      await expect(client.query("SELECT * FROM serve.read_public_listing_in(ARRAY['ro']::text[],100,0)")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.query("RESET ROLE").catch(() => undefined);
      client.release();
    }
  }, 120_000);

  it("applies twice to the same functions: the step's SQL run again leaves their body, owner and grants as they were", async () => {
    const measure = async () => (await database.pool.query<{ signature: string; owner: string; definition: string; acl: string | null }>(`
      SELECT signature,pg_get_userbyid(p.proowner) AS owner,pg_get_functiondef(p.oid) AS definition,p.proacl::text AS acl
      FROM unnest($1::text[]) AS signature JOIN pg_proc AS p ON p.oid=to_regprocedure(signature) ORDER BY signature`, [[LANGUAGES_READ, PAGE_READ]])).rows;
    const before = await measure();
    expect(before).toHaveLength(2);
    const sql = await readFile(new URL("../../migrations/0249_public_listing_languages.sql", import.meta.url), "utf8");
    await database.pool.query(sql);
    expect(await measure()).toEqual(before);
    expect((await languagesRead()).length).toBeGreaterThan(0);
  }, 120_000);
});
