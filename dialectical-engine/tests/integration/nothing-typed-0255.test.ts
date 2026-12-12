// tests/integration/nothing-typed-0255.test.ts
// Migration 0255 on real PostgreSQL, on the product's own logins: the API's decision at Start that the person typed nothing in a dig on a
// public debate, kept as one yes/no with the dig's picks. 0250's verdict refuses "nothing new" unless the fact is there and true (and,
// as before, unless every pick is an AI suggestion and no web row was kept); a text above such a dig is copied unchecked only while the dig
// still has no web row. The fact is written only by the API's join, inside the person's own request, once, and never changed; it goes with
// the dig and with the account. Debates and digs are made up; a dig's own rows on the path are written past their triggers, as 0250's are.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek
} from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate, PostgresDigCheckRunnerRepository, PostgresPublicDebateRepository,
  PostgresPublicTreeRepository, PostgresPublicTreeRunnerRepository, type Pool
} from "@debateai/db";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PATH = "b1";
/** A sealed value's shape; its bytes are never opened here. */
const ENVELOPE = Object.freeze({ v: "1", keyId: "run-content:fixture", nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
const sealed = Object.freeze({ envelope: ENVELOPE as never, attestation: Buffer.alloc(32, 7) });

let database: TestDatabase;
let logins: RlsLogins | undefined;
let request: Pool;
let runner: Pool;
let sweep: Pool;
let erasure: Pool;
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

/** A dig of `digger`'s joined on the path, its own debate finished, as the asks route joins every public dig. */
async function joinedDig(digger: StoryEncryptedOwner, debate: Debate): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, digger, "Would winter ridership fill it?");
  await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  expect(await inAccountRequest(tokens.get(digger.ownerRef)!, () => new PostgresPublicTreeRepository(request).join({ ownerRef: digger.ownerRef,
    publicationRef: debate.ref, parentRunId: debate.root, childRunId: run, positionRef: PATH }))).toEqual({ outcome: "JOINED", digLevel: 1 });
  return run;
}

/** A dig's step-0 turn at the end of the path's line (its first: attempt 1), as the runner takes it, and the row it writes on its base. */
async function firstRow(digger: StoryEncryptedOwner, debate: Debate, run: string): Promise<string> {
  const row = randomUUID();
  await seeded([[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
    VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [row, run, digger.ownerRef, debate.root, PATH]]]);
  await writtenRow(digger, debate, run, row);
  return row;
}
/** The row of a turn already taken, on the base the line gives it now. */
async function writtenRow(digger: StoryEncryptedOwner, debate: Debate, run: string, row: string): Promise<void> {
  const turn = await new PostgresPublicTreeRunnerRepository(runner).readTurn(row);
  expect(turn?.state).toBe("FRONT");
  await seeded([[`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,based_on_kind,based_on_id,outcome,changed,fate_before,fate_after,
      writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`,
  [row, run, digger.ownerRef, debate.root, PATH, turn!.base_kind, turn!.base_id]]]);
}
const outcomeOf = async (run: string): Promise<string | null> =>
  (await database.pool.query<{ outcome: string | null }>("SELECT outcome FROM identity.public_contribution WHERE dig_run_id=$1", [run])).rows[0]!.outcome;
const checks = () => new PostgresDigCheckRunnerRepository(runner);
const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
/** The runner's verdict on round `round`, judging `row`, on the base the line gave it. */
async function verdict(run: string, round: number, row: string, kind: "ALLOWED" | "REFUSED" | "NOTHING_NEW" | "OFFER_CHECKED",
  reason: "PERSONAL" | "CONTENT" | "OFF_TOPIC" | null = null, proposal = kind === "REFUSED" && reason !== "OFF_TOPIC", possiblyIllegal = false) {
  return checks().recordVerdict({ runId: run, round, verdict: kind, reason, checkRef: randomUUID(), judgedUpdateId: row,
    problem: kind === "REFUSED" ? ["dig_paths/0/points/1"] : [], proposal: proposal ? sealed : null, possiblyIllegal, settingsVersion: 7 });
}
/**
 * The dig's picks as the join stores them: `authors`, one pick each (none: a set with no picks), and Start's decision that nothing was
 * typed (0255), stored with the set.
 */
async function picked(digger: StoryEncryptedOwner, debate: Debate, run: string, authors: readonly ("AI_SUGGESTION" | "PERSON_EDITED")[],
  nothingTyped = false): Promise<void> {
  await seeded([["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count,nothing_typed) VALUES ($1,$2,$3,$4,$5,$6)",
    [run, digger.ownerRef, debate.root, PATH, authors.length, nothingTyped]],
  ...authors.map((author, at) => [`INSERT INTO identity.dig_pick (run_id,pick_no,owner_ref,kind,suggestion_id,place,author,content_ciphertext)
    VALUES ($1,$2,$3,'CONTRADICTING','s${String(at)}','b1',$4,'{}'::jsonb)`, [run, at + 1, digger.ownerRef, author]] as const)]);
}
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-nothing-typed-"));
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
  opened.push(runner, sweep, erasure);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});


/** The API's join writing the dig's picks and Start's decision, inside the digger's own request (0255's writer). */
const joinWith = (who: StoryEncryptedOwner, run: string, picks: readonly Readonly<Record<string, unknown>>[], nothingTyped: boolean) =>
  asOwner(who, () => new PostgresPublicDebateRepository(request).recordPicks(who.ownerRef, run, picks as never, nothingTyped));
/** One pick as the join seals it, under the dig's own key. */
const pickOf = async (run: string, author: "AI_SUGGESTION" | "PERSON_EDITED", text = "Would winter ridership fill a second pier?") => {
  const content = await encryptAttestedContentForRun(database.pool, run, "identity.dig_pick" as never, "1", { text });
  return { kind: "UNDOCUMENTED", suggestion_id: author === "AI_SUGGESTION" ? "sg-1" : "not-offered", place: PATH, author,
    content: content!.envelope, attestation: content!.attestation.toString("hex") };
};
const factOf = async (run: string): Promise<boolean> => checks().readNothingTyped(run);
const webRow = (who: StoryEncryptedOwner, run: string) => seeded([[`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,
    outcome,charge_micros,result_count,content_ciphertext) VALUES ($1,$2,$3,'b1','dig','english','en','none','EMPTY',0,0,'{}'::jsonb)`, [randomUUID(), run, who.ownerRef]]]);

describe("0255: the database keeps Start's decision that nothing was typed, and the one check's verdict requires it", () => {
  it("NOTHING_NEW is refused with no decision kept, with it false, and for a dig from before the step; allowed with it true, AI picks only and no web row", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    // No picks written at all: no set, no fact.
    const none = await joinedDig(bo, debate);
    expect(await factOf(none)).toBe(false);
    const noneRow = await firstRow(bo, debate, none);
    expect(await verdict(none, 1, noneRow, "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await verdict(none, 1, noneRow, "ALLOWED")).toBe("RECORDED");
    // Start found something typed: false.
    const typed = await joinedDig(bo, debate);
    expect(await joinWith(bo, typed, [], false)).toBe("RECORDED");
    expect(await factOf(typed)).toBe(false);
    const typedRow = await firstRow(bo, debate, typed);
    expect(await verdict(typed, 1, typedRow, "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await verdict(typed, 1, typedRow, "ALLOWED")).toBe("RECORDED");
    // A set written before this step, or by the release before (0137's writer names no fact): false.
    const before = await joinedDig(bo, debate);
    await seeded([["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count) VALUES ($1,$2,$3,NULL,0)",
      [before, bo.ownerRef, debate.root]]]);
    expect(await factOf(before)).toBe(false);
    const beforeRow = await firstRow(bo, debate, before);
    expect(await verdict(before, 1, beforeRow, "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await verdict(before, 1, beforeRow, "ALLOWED")).toBe("RECORDED");
    const older = await joinedDig(bo, debate);
    expect(await asOwner(bo, async () => (await request.query("SELECT identity.record_public_dig_picks($1,$2,'[]'::jsonb) AS outcome",
      [bo.ownerRef, older])).rows[0].outcome)).toBe("RECORDED");
    expect(await factOf(older)).toBe(false);
    const olderRow = await firstRow(bo, debate, older);
    expect(await verdict(older, 1, olderRow, "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await verdict(older, 1, olderRow, "ALLOWED")).toBe("RECORDED");
    // Start found nothing typed: allowed with no check, with no pick and with an AI suggestion as it was.
    const quiet = await joinedDig(bo, debate);
    expect(await joinWith(bo, quiet, [], true)).toBe("RECORDED");
    expect(await factOf(quiet)).toBe(true);
    expect(await verdict(quiet, 1, await firstRow(bo, debate, quiet), "NOTHING_NEW")).toBe("RECORDED");
    expect(await outcomeOf(quiet)).toBe("ALLOWED");
    const picked = await joinedDig(bo, debate);
    expect(await joinWith(bo, picked, [await pickOf(picked, "AI_SUGGESTION")], true)).toBe("RECORDED");
    expect(await verdict(picked, 1, await firstRow(bo, debate, picked), "NOTHING_NEW")).toBe("RECORDED");
    // The fact true does not outweigh a web row the dig kept: refused, as 0250 refused it.
    const browsed = await joinedDig(bo, debate);
    expect(await joinWith(bo, browsed, [], true)).toBe("RECORDED");
    await webRow(bo, browsed);
    expect(await verdict(browsed, 1, await firstRow(bo, debate, browsed), "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
  }, 300_000);

  it("the writer refuses \"nothing typed\" beside a pick of the person's, and a second write changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    await expect(joinWith(bo, run, [await pickOf(run, "PERSON_EDITED", "Ask Ion at the harbour office.")], true)).rejects.toMatchObject({ code: "22023", message: "DIG_PICKS_INVALID" });
    expect(await factOf(run)).toBe(false);
    expect(await joinWith(bo, run, [], false)).toBe("RECORDED");
    // A second write, the decision changed: ALREADY, and the first decision stays.
    expect(await joinWith(bo, run, [], true)).toBe("ALREADY");
    expect(await factOf(run)).toBe(false);
  }, 300_000);

  it("the fact is never changed after the join, by any login; only the API's join writes it, inside the digger's own request", async () => {
    const [ana, bo, eve] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await joinWith(bo, run, [], false)).toBe("RECORDED");
    // Even the table's owner and a superuser are refused by 0135's guard.
    await expect(database.pool.query("UPDATE identity.dig_pick_set SET nothing_typed=true WHERE run_id=$1", [run])).rejects.toThrow("DIG_PICKS_APPEND_ONLY");
    for (const pool of [request, runner, sweep, erasure]) {
      await expect(pool.query("UPDATE identity.dig_pick_set SET nothing_typed=true WHERE run_id=$1", [run])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count,nothing_typed) VALUES ($1,$2,$3,NULL,0,true)",
        [randomUUID(), bo.ownerRef, debate.root])).rejects.toMatchObject({ code: "42501" });
    }
    expect(await factOf(run)).toBe(false);
    // The writer: the API's billing role only; the runner's, the sweep's, the erasure's and the other logins may not run it.
    const grantees = async (signature: string) => (await database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee);
    expect(await grantees("identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)")).toEqual(["debateai_billing_runtime"]);
    expect(await grantees("dig_check.read_nothing_typed(uuid)")).toEqual(["debateai_rls_all_accounts"]);
    expect(await grantees("dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)")).toEqual(["debateai_rls_all_accounts"]);
    expect(await grantees("dig_check.record_page_unchecked(uuid,uuid,text)")).toEqual(["debateai_rls_all_accounts"]);
    const other = await joinedDig(eve, debate);
    // The runner's and the erasure's logins may not run it. (The API's own system login holds the API's role, as it holds 0137's writer.)
    for (const pool of [runner, erasure]) {
      await expect(pool.query("SELECT identity.record_public_dig_picks($1,$2,'[]'::jsonb,true)", [eve.ownerRef, other])).rejects.toMatchObject({ code: "42501" });
    }
    for (const key of ["AUTHORIZATION_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.record_public_dig_picks($1,$2,'[]'::jsonb,true)", [eve.ownerRef, other]), key).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT dig_check.read_nothing_typed($1)", [other]), key).rejects.toMatchObject({ code: "42501" });
    }
    // On the API's role, never inside another person's request (0171's owner rule, as for 0137's writer).
    await expect(asOwner(bo, () => request.query("SELECT identity.record_public_dig_picks($1,$2,'[]'::jsonb,true)", [eve.ownerRef, other])))
      .rejects.toMatchObject({ code: "42501", message: "REQUEST_OWNER_MISMATCH" });
    expect(await asOwner(bo, () => new PostgresPublicDebateRepository(request).recordPicks(bo.ownerRef, other, [], true))).toBe("NOT_A_DIG");
    expect(await factOf(other)).toBe(false);
    expect(await joinWith(eve, other, [], true)).toBe("RECORDED");
    expect(await factOf(other)).toBe(true);
  }, 300_000);

  it("a web row kept after the verdict is never passed over: no text above the dig is recorded as copied unchecked from then on", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await joinWith(bo, run, [], true)).toBe("RECORDED");
    const row = await firstRow(bo, debate, run);
    expect(await verdict(run, 1, row, "NOTHING_NEW")).toBe("RECORDED");
    const store = new PostgresDigCheckRunnerRepository(sweep);
    const climbOf = async (step: number) => {
      const climb = randomUUID();
      await seeded([[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
        VALUES ($1,$2,$3,$4,'a1','CLIMB',$6,'PATH_UPDATE',$5,clock_timestamp())`, [climb, run, bo.ownerRef, debate.root, row, step]]]);
      return climb;
    };
    expect(await store.recordPageUnchecked(await climbOf(1), run, "PATH")).toBe("RECORDED");
    await webRow(bo, run);
    // The API's sweep then sends the text through the publication check.
    expect(await store.recordPageUnchecked(await climbOf(2), run, "PATH")).toBe("NOT_NOTHING_NEW");
  }, 300_000);

  it("the fact goes with the dig when it is erased, and with the account", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const erased = await joinedDig(bo, debate);
    expect(await joinWith(bo, erased, [], true)).toBe("RECORDED");
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [erased]]]);
    await erasure.query("SELECT identity.forget_erased_debate_dig_picks($1)", [erased]);
    expect((await database.pool.query("SELECT count(*)::int AS left FROM identity.dig_pick_set WHERE run_id=$1", [erased])).rows).toEqual([{ left: 0 }]);
    expect(await factOf(erased)).toBe(false);
    const closed = await joinedDig(cy, debate);
    expect(await joinWith(cy, closed, [], true)).toBe("RECORDED");
    await database.pool.query('DELETE FROM identity."user" WHERE owner_ref=$1', [cy.ownerRef]);
    expect((await database.pool.query("SELECT count(*)::int AS left FROM identity.dig_pick_set WHERE run_id=$1", [closed])).rows).toEqual([{ left: 0 }]);
  }, 300_000);

  it("the step applied again changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await joinWith(bo, run, [], true)).toBe("RECORDED");
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0255_nothing_typed_at_start.sql'")).rows).toEqual([{ steps: 1 }]);
    expect(await factOf(run)).toBe(true);
  }, 300_000);
});
