// tests/integration/public-open-point-dig-0302.test.ts
// Migration 0302 on real PostgreSQL, on the product's own logins: one dig per open point of a public page. The state of an open point
// (identity.read_public_point_state, on the reference "added:op:" and 32 hexadecimal signs), asked on the API's request login; no
// route of the product asks it yet; the same answers as 0202's function for the three kinds of card; what a page that is hidden, taken down,
// erased or unknown answers; and who may call it. Debates and digs are made up; a dig's outcome, its own row on the path, the page's copy of it, a failed debate, a pause
// and a review's steps are written past their triggers, as public-card-dig-0202.test.ts writes them. No vendor is contacted.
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
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type DevPrincipalKey, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const READ = "identity.read_public_point_state(uuid,text)";
const OLD_READ = "identity.read_public_card_state(uuid,text)";
/** An open point's reference: "added:op:" and the 32 hexadecimal signs of the point. */
const POINT = `added:op:${"0123456789abcdef".repeat(2)}`;
/** Another open point of the same page. */
const pointOf = (digit: string): string => `added:op:${digit.repeat(32)}`;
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

/** As the asks route calls it: on the API's request login, inside the person's own request. */
const stateOf = (ref: string, positionRef: string, who: StoryEncryptedOwner) =>
  inAccountRequest(tokens.get(who.ownerRef)!, () => new PostgresPublicTreeRepository(runtime).readCardState(ref, positionRef));
/** 0202's function on the same login: what the release before this one asks. */
const oldStateOf = (ref: string, positionRef: string, who: StoryEncryptedOwner) => inAccountRequest(tokens.get(who.ownerRef)!, async () =>
  (await runtime.query<{ state: string | null }>("SELECT identity.read_public_card_state($1,$2) AS state", [ref, positionRef])).rows[0]!.state);
/** A dig's join as the asks route joins every public dig, an open point's too: 0147's join, under the debate itself, on the point's reference. */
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
/** A review step on the debate (0150's log), next in its order: a dig taken out, one row put back, or the whole page hidden or shown again. */
async function reviewed(debate: Readonly<{ ref: string }>, action: "REMOVE_DIG" | "PUT_BACK" | "HIDE" | "REPUBLISH", piece: string | null = null): Promise<void> {
  await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
    SELECT $1, COALESCE(max(revision),0)+1, $2, $3, $4, $5, $6, $7 FROM identity.public_review_event WHERE publication_ref=$1`,
  [debate.ref, action, piece === null ? null : action === "REMOVE_DIG" ? "DIG" : "UPDATE", piece, randomUUID(), randomUUID(), randomBytes(32).toString("hex")]]]);
}

/** The debate goes private, as the owner's Unpublish writes it (0040): its newest visibility event. */
const takenDown = (debate: Readonly<{ ref: string; root: string }>) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-public-point-"));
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

describe("0302: one dig per open point of a public page", () => {
  it("an open point is free until a dig joins on it, being dug while it runs, and dug once its path is about to be on the page, then on it; the public join (0263) takes the reference as it stands", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    expect(await stateOf(debate.ref, POINT, bo)).toBe("FREE");
    const running = await digRun(bo);
    expect(await joinOn(bo, debate, running, POINT)).toEqual({ outcome: "JOINED", digLevel: 1 });
    expect(await stateOf(debate.ref, POINT, cy)).toBe("DIGGING");
    // Another point of the same page, and the page's cards, stay free.
    for (const other of [pointOf("a"), "added:w", "added:o:0", "added:more-kp07"]) expect(await stateOf(debate.ref, other, cy), other).toBe("FREE");
    const landed = await landedDig(cy, debate, pointOf("b"), false);
    expect(await stateOf(debate.ref, pointOf("b"), bo)).toBe("DUG");
    await copiedRow(debate, landed.run, pointOf("b"), landed.row);
    expect(await stateOf(debate.ref, pointOf("b"), bo)).toBe("DUG");
    // The same point of another page is that page's own.
    expect(await stateOf((await publishedDebate(ana)).ref, pointOf("b"), bo)).toBe("FREE");
  }, 300_000);

  it("a dig the check kept private, one a review took out, one whose debate failed and one paused at the month wall free the point; a freed point takes a new dig", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await joinedDig(bo, debate, pointOf("1"), "REFUSED");
    expect(await stateOf(debate.ref, pointOf("1"), bo)).toBe("FREE");
    const takenOut = await landedDig(bo, debate, pointOf("2"), true);
    expect(await stateOf(debate.ref, pointOf("2"), bo)).toBe("DUG");
    await reviewed(debate, "REMOVE_DIG", takenOut.run);
    expect(await stateOf(debate.ref, pointOf("2"), bo)).toBe("FREE");
    // Taken out before the page had its copy: the review's word alone frees the point.
    const takenOutEarly = await landedDig(bo, debate, pointOf("5"), false);
    expect(await stateOf(debate.ref, pointOf("5"), bo)).toBe("DUG");
    await reviewed(debate, "REMOVE_DIG", takenOutEarly.run);
    expect(await stateOf(debate.ref, pointOf("5"), bo)).toBe("FREE");
    const failed = await joinedDig(bo, debate, pointOf("3"));
    expect(await stateOf(debate.ref, pointOf("3"), bo)).toBe("DIGGING");
    await seeded([["UPDATE core.work_item SET state='FAILED', terminal_reason='TEST_FAILED' WHERE run_id=$1", [failed]]]);
    expect(await stateOf(debate.ref, pointOf("3"), bo)).toBe("FREE");
    const paused = await joinedDig(bo, debate, pointOf("4"));
    expect(await stateOf(debate.ref, pointOf("4"), bo)).toBe("DIGGING");
    await seeded([[`INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
      VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)`, [paused, bo.ownerRef]]]);
    expect(await stateOf(debate.ref, pointOf("4"), bo)).toBe("FREE");
    await joinedDig(bo, debate, pointOf("1"));
    expect(await stateOf(debate.ref, pointOf("1"), bo)).toBe("DIGGING");
  }, 300_000);

  it("a reference that names neither a card nor an open point has no state", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    for (const wrong of ["added:op:", POINT.slice(0, -1), `${POINT}0`, POINT.toUpperCase(), `added:op:${"ABCDEF01".repeat(4)}`, "added:op:zz", "op:w", "b1", "added:op", `${POINT}\n`, ` ${POINT}`,
      `added:${POINT}`, `op:${"a".repeat(32)}`, `added:o:${"a".repeat(32)}`, "added:b1", "added:o:01", "added:more-kp60", ""]) {
      expect(await stateOf(debate.ref, wrong, bo), JSON.stringify(wrong)).toBeNull();
    }
    const nulls = await runtime.query<{ a: string | null; b: string | null }>("SELECT identity.read_public_point_state(NULL,$2) AS a, identity.read_public_point_state($1,NULL) AS b", [debate.ref, POINT]);
    expect(nulls.rows[0]).toEqual({ a: null, b: null });
  }, 300_000);

  // An erased account's pages, on the real erasure: tests/integration/s8-publication-database.test.ts.
  it("a page hidden for a review, one taken down and one that never was answer nothing, whatever was dug there; shown again, it answers", async () => {
    const [ana, bo] = [await account(), await account()];
    const held = await publishedDebate(ana);
    await landedDig(bo, held, pointOf("1"), true);
    await joinedDig(bo, held, pointOf("2"));
    const states = async (ref: string) => [await stateOf(ref, pointOf("1"), bo), await stateOf(ref, pointOf("2"), bo), await stateOf(ref, pointOf("3"), bo)];
    expect(await states(held.ref)).toEqual(["DUG", "DIGGING", "FREE"]);
    await reviewed(held, "HIDE");
    expect(await states(held.ref)).toEqual([null, null, null]);
    // Nothing for its own author, or for the person whose dig it is, either: it is the public page's question alone.
    expect(await stateOf(held.ref, pointOf("1"), ana)).toBeNull();
    await reviewed(held, "REPUBLISH");
    expect(await states(held.ref)).toEqual(["DUG", "DIGGING", "FREE"]);
    await takenDown(held);
    expect(await states(held.ref)).toEqual([null, null, null]);
    // An unknown page, and a debate's own id in the place of a page's.
    expect(await states(randomUUID())).toEqual([null, null, null]);
    expect(await states(held.root)).toEqual([null, null, null]);
  }, 300_000);

  it("answers as 0202's function does for the three kinds of card, free, being dug and dug; the release before still asks that one, which knows no open point", async () => {
    const [ana, bo] = [await account(), await account()];
    for (const ref of ["added:w", "added:o:0", "added:more-kp07"]) {
      const [free, digging, dug] = [await publishedDebate(ana), await publishedDebate(ana), await publishedDebate(ana)];
      await joinedDig(bo, digging, ref);
      await landedDig(bo, dug, ref, true);
      for (const [debate, expected] of [[free, "FREE"], [digging, "DIGGING"], [dug, "DUG"]] as const) {
        expect(await stateOf(debate.ref, ref, bo), `${ref} ${expected}`).toBe(expected);
        expect(await oldStateOf(debate.ref, ref, bo), `${ref} ${expected}`).toBe(expected);
      }
    }
    // A page with a path from an open point: the old function answers for its cards as before, and nothing for the point.
    const mixed = await publishedDebate(ana);
    await landedDig(bo, mixed, POINT, true);
    expect([await stateOf(mixed.ref, POINT, bo), await oldStateOf(mixed.ref, POINT, bo), await oldStateOf(mixed.ref, "added:w", bo)]).toEqual(["DUG", null, "FREE"]);
    for (const wrong of ["added:b1", "added:o:01", "added:more-kp60", "b1", ""]) expect(await stateOf(mixed.ref, wrong, bo), wrong).toBe(await oldStateOf(mixed.ref, wrong, bo));
  }, 300_000);

  it("only the API's billing role may call it: every other role and every login without that role is refused, and it is owned, pinned and granted as 0202's", async () => {
    const shape = async (signature: string) => (await database.pool.query(`SELECT p.prosecdef AS definer, p.proconfig AS config, p.provolatile AS volatility, pg_get_userbyid(p.proowner) AS owner,
        pg_get_function_result(p.oid) AS result, (SELECT array_agg(coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') ORDER BY 1) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
          WHERE a.grantee<>p.proowner)::text[] AS grantees FROM pg_proc AS p WHERE p.oid=$1::regprocedure`, [signature])).rows[0];
    expect(await shape(READ)).toMatchObject({ definer: true, config: ["search_path=pg_catalog"], volatility: "s", result: "text", grantees: ["debateai_billing_runtime"] });
    expect(await shape(READ)).toEqual(await shape(OLD_READ));
    // Every role of ours that is neither the billing role, one that inherits it, the owner nor a superuser.
    const others = (await database.pool.query<{ name: string }>(`SELECT r.rolname AS name FROM pg_roles AS r WHERE r.rolname LIKE 'debateai\\_%' AND NOT r.rolsuper
      AND NOT pg_has_role(r.oid,'debateai_billing_runtime','USAGE') AND NOT pg_has_role(r.oid,(SELECT p.proowner FROM pg_proc AS p WHERE p.oid=$1::regprocedure),'USAGE') ORDER BY 1`, [READ])).rows.map((row) => row.name);
    expect(others).toEqual(expect.arrayContaining(["debateai_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker"]));
    const client = await database.pool.connect();
    try {
      for (const role of others) {
        await client.query("BEGIN");
        await client.query(`SET LOCAL ROLE "${role}"`);
        await expect(client.query("SELECT identity.read_public_point_state($1,$2)", [randomUUID(), POINT]), role).rejects.toMatchObject({ code: "42501" });
        await client.query("ROLLBACK");
      }
    } finally { client.release(); }
    // The product's own logins, connected as themselves.
    const refused: readonly DevPrincipalKey[] = ["AUTHORIZATION_DATABASE_URL", "RUNNER_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL", "PUBLICATION_CLEANUP_DATABASE_URL"];
    for (const key of refused) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.read_public_point_state($1,$2)", [randomUUID(), POINT]), key).rejects.toMatchObject({ code: "42501" });
    }
  }, 120_000);
});
