// tests/integration/private-copy-loose-ends-0271.test.ts
// Migration 0271 on real PostgreSQL, on the product's own logins: a private copy's loose ends after the site's deletion. What the site keeps
// after deleting a closed copy goes twelve months later; a run its deletion cannot take is noted and the rest is still deleted; a person
// told of a closure keeps a mark after her own Delete, so what of hers turns up there later is taken with no new mail; no login reaches the
// step's tables or helpers; the step applied again by its receipt changes nothing. Debates and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate, PostgresSynthesisCheckErasureRepository, SynthesisCheckErasureCoordinator,
  type Pool } from "@debateai/db";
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

/** A run of the person's just made as a dig (its mark, as the run's creation writes it for a dig), with no work ended yet. */
async function digRun(who: StoryEncryptedOwner): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?");
  await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [run, who.ownerRef]]]);
  return run;
}
/** The dig's own debate finished (its work done). */
const finished = (run: string) => persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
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
/** The person's one-time confirmation for deleting a private debate, as the step-up writes it. */
async function deletionGrant(who: StoryEncryptedOwner, target: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hashToken("step-up-grant", raw), who.sessionId, who.userId, target]);
  return raw;
}
const eraseCopy = async (who: StoryEncryptedOwner, debate: Debate, target: string, grant: string) => (await erasure.query<{ outcome: string; erasure_id: string | null; failure_code: string | null }>(
  "SELECT * FROM erasure_held_copy.prepare_copy_erasure($1,$2,$3,$4,$5,$6)", [debate.ref, target, who.userId, who.ownerRef, who.sessionId, hashToken("step-up-grant", grant)])).rows[0]!;

const HIDE = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,$2,'HIDE',$3,$4,$5)`, [debate.ref, revision, randomUUID(), randomUUID(), "a".repeat(64)]]]);
const REPUBLISH = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,$2,'REPUBLISH',$3,$4,$5)`, [debate.ref, revision, randomUUID(), randomUUID(), "b".repeat(64)]]]);
/** The team's decision that the hidden debate stays hidden (0157's DECIDE), at the review's revision then: no review row is written. */
const DECIDE = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.moderation_decision (publication_ref,revision,grounds,source,facts_sha256,facts_ciphertext,
  facts_deleted_at,actor_staff_id,operation_id,request_sha256) VALUES ($1,$2,ARRAY['PERSONAL_DATA'],'OWN_INITIATIVE',$3,NULL,now(),$4,$5,$3)`,
  [debate.ref, revision, "c".repeat(64), randomUUID(), randomUUID()]]]);
/** A review step that changes what the page shows: a report hidden. */
const HIDE_REPORT = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,$2,'HIDE_REPORT','REPORT',$3,$4,$5,$6)`, [debate.ref, revision, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
const TAKE_DOWN = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
const stateOf = async (debate: Debate) => (await database.pool.query<{ state: string }>("SELECT held_copy.page_state($1) AS state", [debate.ref])).rows[0]!.state;
const runningOf = async (run: string) => (await database.pool.query<{ running: boolean }>(
  "SELECT held_copy.copy_running((SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1)) AS running", [run])).rows[0]!.running;
const turnOf = (run: string, updateId = randomUUID()) => ({ updateId, runId: run, parentRunId: "", positionRef: PATH, kind: "DIG" as const, climbStep: 0,
  causeKind: "DIG_SETTLED" as const, causeId: null, attempt: 1 });
/** The dig's material, as Start keeps it. */
async function material(who: StoryEncryptedOwner, run: string): Promise<string> {
  const materialId = randomUUID();
  const sealed = await seal(run, "held_copy.material", materialId, { page: "as of the copy" });
  const revision = (await asOwner(who, () => api().readOwnTextRevision(who.ownerRef, run)))!;
  expect(await asOwner(who, () => api().recordMaterial(who.ownerRef, materialId, run, sealed, revision))).toBe("RECORDED");
  return materialId;
}


const settle = async () => (await runner.query<{ settled: { pages: number; dropped: number; queued: number } }>("SELECT held_copy.settle_copy_pages(100) AS settled")).rows[0]!.settled;
const noticesOf = async (debate: Debate) => (await database.pool.query<{ owner_ref: string; kind: string; delete_on: string | null; hidden_count: number | null }>(
  "SELECT owner_ref, kind, to_char(delete_on, 'YYYY-MM-DD') AS delete_on, hidden_count FROM held_copy.notice WHERE publication_ref=$1 ORDER BY created_at, kind", [debate.ref])).rows;
const PUBLISH_AGAIN = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
const reviewStep = (debate: Debate, revision: number, action: "REMOVE_DIG" | "PUT_BACK", pieceKind: "DIG" | "UPDATE", pieceId: string) => seeded([[
  `INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [debate.ref, revision, action, pieceKind, pieceId, randomUUID(), randomUUID(), "e".repeat(64)]]]);
/** An allowed public dig of `who`'s on the page at PATH, with its page row and the row's public reference. */
async function publicDig(who: StoryEncryptedOwner, debate: Debate, position = PATH): Promise<Readonly<{ run: string; pageRow: string; publicRef: string }>> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would a night ferry pay?");
  const pageRow = randomUUID();
  const publicRef = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,$5,'ALLOWED',$6,clock_timestamp())`, [run, who.ownerRef, debate.ref, debate.root, PATH, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [pageRow, run, who.ownerRef, debate.root, position]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, pageRow, position, run, JSON.stringify(envelope)]],
    ["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [pageRow, publicRef]]]);
  return { run, pageRow, publicRef };
}
/** A climb row of `run` on the debate's own line at PATH, built on whatever the line's front is now. */
async function climbRow(run: string, root: string, cause: string, position = PATH): Promise<string> {
  const updateId = randomUUID();
  expect(await store().takeTurn({ updateId, runId: run, parentRunId: root, positionRef: position, kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE",
    causeId: cause, attempt: 1 })).toBe("TAKEN");
  const turn = (await store().readTurn(updateId))!;
  expect(await store().recordUpdate({ updateId, basedOnKind: turn.base_kind, basedOnId: turn.base_id, outcome: "READY", failureCode: null, changed: true,
    fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [],
    content: await seal(run, "held_copy.line_update", updateId, { line: "A climb's line." }) })).toBe("RECORDED");
  return updateId;
}
/** A main-answer version of `run`'s, caused by its row `trigger`, built on `basedOn` (null: the public answer). */
async function answerOf(run: string, trigger: string, basedOn: string | null): Promise<string> {
  const updateId = randomUUID();
  expect((await store().recordAnswer({ updateId, runId: run, basedOnUpdateId: basedOn, triggerId: trigger, outcome: "READY", failureCode: null,
    writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: await seal(run, "held_copy.answer", updateId, { answer: "An answer." }) })).outcome)
    .toBe("RECORDED");
  return updateId;
}

/**
 * One pass of the mail loop over the notices of `debate`'s page, as the API's sender settles them: SENT for each notice to be sent (or the
 * outcome `send` names), WAIT or DROPPED as the read says. Other pages' notices claimed meanwhile are released with no try used.
 */
async function mailPass(debate: Debate, send: (kind: string) => "SENT" | "RETRY" = () => "SENT"): Promise<Record<string, string>> {
  const done: Record<string, string> = {};
  for (const claim of (await sweep.query<{ notice_id: string; claim_token: string }>("SELECT * FROM held_copy.claim_notices(100)")).rows) {
    const row = (await database.pool.query<{ kind: string; publication_ref: string }>("SELECT kind, publication_ref FROM held_copy.notice WHERE notice_id=$1",
      [claim.notice_id])).rows[0]!;
    const read = (await sweep.query<{ value: { wait?: true } | null }>("SELECT held_copy.read_notice($1::uuid,$2::uuid) AS value", [claim.notice_id, claim.claim_token])).rows[0]!.value;
    const outcome = row.publication_ref !== debate.ref || read?.wait === true ? "WAIT" : read === null ? "DROPPED" : send(row.kind);
    const settled = (await sweep.query<{ value: string | null }>("SELECT held_copy.complete_notice($1::uuid,$2::uuid,$3) AS value", [claim.notice_id, claim.claim_token, outcome])).rows[0]!.value;
    if (row.publication_ref === debate.ref) done[row.kind] = settled === "GAVE_UP" ? "GAVE_UP" : outcome;
  }
  return done;
}
/** The page's notices as they stand: kind, whether delivered, and why not sent. */
const sentOf = async (debate: Debate) => (await database.pool.query<{ kind: string; delivered: boolean; dropped_reason: string | null; attempts: number }>(
  "SELECT kind, delivered_at IS NOT NULL AS delivered, dropped_reason, attempts FROM held_copy.notice WHERE publication_ref=$1 ORDER BY created_at, kind", [debate.ref])).rows;
/** Every claimable notice of the page made due now (as if its wait were over). */
const dueNow = (debate: Debate) => seeded([["UPDATE held_copy.notice SET next_try_at = NULL WHERE publication_ref=$1", [debate.ref]]]);
const rowOff = async (debate: Debate, row: string, dig: string) => (await database.pool.query<{ off: boolean }>(
  "SELECT identity.public_review_row_off($1,$2,$3,(SELECT update_seq FROM identity.public_debate_update WHERE update_id=$2)) AS off", [debate.ref, row, dig])).rows[0]!.off;

/** The page's visibility moved `days` ago (a take-down, or published again), as its event's own moment. */
const visibilityAgo = (debate: Debate, state: "PRIVATE" | "PUBLISHED", days: number) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,$4,$5,2,$6,now() - make_interval(days => $7::integer),ledger.allocate_sequence())`,
  [randomUUID(), debate.root, debate.ref, state, randomUUID(), state === "PRIVATE" ? "COPIES_MAY_PERSIST_V1" : "PUBLIC_INDEXED_V1", days]]]);
/** One pass of the site's deletion as the API runs it: calls until no candidate is left, each from the last candidate looked at. */
type SiteRow = { outcome: string; copy_id: string | null; failure_code: string | null; notice_id: string | null; notice_at: string | null };
async function siteDeletes(look = 200): Promise<SiteRow[]> {
  const all: SiteRow[] = [];
  let after: { at: string; id: string } | null = null;
  for (let call = 0; call < 50; call += 1) {
    const rows: SiteRow[] = (await erasure.query<SiteRow>(
      "SELECT * FROM erasure_held_copy.prepare_closed_copy_erasures($1,$2,$3)", [look, after?.at ?? null, after?.id ?? null])).rows;
    all.push(...rows);
    const looked: SiteRow[] = rows.filter((row: SiteRow) => row.notice_id !== null);
    if (looked.length === 0) break;
    after = { at: looked[looked.length - 1]!.notice_at!, id: looked[looked.length - 1]!.notice_id! };
  }
  return all;
}
/** The page's closed notices queued `days` ago: she was told then. */
const toldAgo = (debate: Debate, days: number) => seeded([["UPDATE held_copy.notice SET created_at = now() - make_interval(days => $2::integer) WHERE publication_ref=$1 AND kind='COPY_CLOSED'",
  [debate.ref, days]]]);
/** The page taken down `days` ago, its people told by the sweep, and that told moment moved back as far. */
const closedFor = async (debate: Debate, days: number) => { await visibilityAgo(debate, "PRIVATE", days); await settle(); await toldAgo(debate, days); };
/** D for a person told `days` ago: the UTC day of that moment plus 30 days and 12 hours. */
const dayFor = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000 + 30 * 24 * 60 * 60_000 + 12 * 60 * 60_000).toISOString().slice(0, 10);
const copyOf = async (who: StoryEncryptedOwner, debate: Debate) => (await database.pool.query<{ copy_id: string }>(
  "SELECT copy_id FROM held_copy.copy WHERE owner_ref=$1 AND publication_ref=$2 AND deleted_at IS NULL", [who.ownerRef, debate.ref])).rows[0]?.copy_id ?? null;
/** A run of the person's kept as a stray of the page: reserved, then the page closed before its join. */
async function strayOf(who: StoryEncryptedOwner, debate: Debate): Promise<string> {
  const reserved = await reserve(who, debate, debate.root, "c9");
  expect(reserved.outcome).toBe("RESERVED");
  return reserved.runId;
}

const runsLeft = (runs: readonly string[]) => count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [runs]);
const closedNoticesOf = (who: StoryEncryptedOwner) => database.pool.query<{ dropped_reason: string | null; site_deleted: boolean; delivered: boolean }>(
  "SELECT dropped_reason, site_deleted_at IS NOT NULL AS site_deleted, delivered_at IS NOT NULL AS delivered FROM held_copy.notice WHERE owner_ref=$1 AND kind='COPY_CLOSED' ORDER BY created_at",
  [who.ownerRef]).then((result) => result.rows);

describe("0271: what the site keeps after deleting a closed copy goes twelve months later", () => {
  it("the twelve months at the edge, in UTC: one second before, everything is there; at the edge, the record, her notice and the mark go, by the runner's sweep; a note of a run left behind goes once that run is no longer there", async () => {
    const edge = (await database.pool.query<{ before: boolean; at: boolean }>(`SELECT
      held_copy.site_record_expired(((clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months' + interval '1 second') AT TIME ZONE 'UTC') AS before,
      held_copy.site_record_expired(((clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months') AT TIME ZONE 'UTC') AS at`)).rows[0]!;
    expect(edge).toEqual({ before: false, at: true });
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await closedFor(debate, 31);
    expect((await siteDeletes()).some((row) => row.outcome === "PREPARED")).toBe(true);
    await seeded([["INSERT INTO held_copy.closure_told (owner_ref, publication_ref, happened_at, told_at) VALUES ($1,$2,now(),now())", [bo.ownerRef, debate.ref]],
      ["INSERT INTO held_copy.left_behind (owner_ref, publication_ref, run_id, reason) VALUES ($1,$2,$3,'NOT_A_DIG')", [bo.ownerRef, debate.ref, randomUUID()]]]);
    const kept = () => Promise.all([count("held_copy.site_deletion", "owner_ref=$1", [bo.ownerRef]), count("held_copy.notice", "owner_ref=$1", [bo.ownerRef]),
      count("held_copy.closure_told", "owner_ref=$1", [bo.ownerRef])]);
    const moveTo = (shift: string) => seeded([
      [`UPDATE held_copy.site_deletion SET deleted_at = ((clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months' + $2::interval) AT TIME ZONE 'UTC' WHERE owner_ref=$1`, [bo.ownerRef, shift]],
      [`UPDATE held_copy.notice SET site_deleted_at = ((clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months' + $2::interval) AT TIME ZONE 'UTC' WHERE owner_ref=$1`, [bo.ownerRef, shift]],
      [`UPDATE held_copy.closure_told SET marked_at = ((clock_timestamp() AT TIME ZONE 'UTC') - interval '12 months' + $2::interval) AT TIME ZONE 'UTC' WHERE owner_ref=$1`, [bo.ownerRef, shift]],
    ]);
    await moveTo("2 seconds");
    await settle();
    expect(await kept()).toEqual([1, 1, 1]);
    // The note of a run no longer kept on the page is gone already.
    expect(await count("held_copy.left_behind", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    await moveTo("-1 second");
    // The runner's sweep alone (it runs with the API's switch off too).
    await settle();
    expect(await kept()).toEqual([0, 0, 0]);
  }, 300_000);

  it("everything of hers in these tables goes with her account", async () => {
    const rules = (await database.pool.query<{ table_name: string; rule: string }>(`SELECT c.conrelid::regclass::text AS table_name, c.confdeltype::text AS rule
      FROM pg_constraint AS c WHERE c.contype = 'f' AND c.confrelid = 'identity."user"'::regclass
        AND c.conrelid IN ('held_copy.notice'::regclass, 'held_copy.site_deletion'::regclass, 'held_copy.closure_told'::regclass, 'held_copy.left_behind'::regclass)
      ORDER BY 1`)).rows;
    expect(rules).toEqual([{ table_name: "held_copy.closure_told", rule: "c" }, { table_name: "held_copy.left_behind", rule: "c" },
      { table_name: "held_copy.notice", rule: "c" }, { table_name: "held_copy.site_deletion", rule: "c" }]);
  }, 300_000);
});

describe("0271: told of a closure once, whatever deleted her notices", () => {
  it("after her own Delete, and after the site found nothing of hers left, a run of hers that turns up later is taken with no new mail and no new 30 days", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const boLater = await reserve(bo, debate, debate.root, "c6");
    const cyStray = await strayOf(cy, debate);
    const cyLater = await reserve(cy, debate, debate.root, "c5");
    await closedFor(debate, 31);
    // Cy's stray, kept after the take-down.
    const stray = await madeRun(cy, cyStray);
    const reservation = (await database.pool.query<{ reservation_id: string }>("SELECT reservation_id FROM held_copy.reservation WHERE run_id=$1", [cyStray])).rows[0]!.reservation_id;
    expect((await joinReserved(cy, reservation, stray)).outcome).toBe("STRAYED");
    await finished(stray);
    await settle();
    await toldAgo(debate, 31);
    // (Reserved over an hour ago: a younger reservation may still be joining, and holds a Delete back.)
    await seeded([["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE publication_ref=$1", [debate.ref]]]);
    // Bo deletes her copy herself: her notices go, the mark stays.
    const grant = await deletionGrant(bo, run);
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
    expect(await count("held_copy.notice", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    expect(await count("held_copy.closure_told", "owner_ref=$1", [bo.ownerRef])).toBe(1);
    // Cy deletes her stray herself; the site then finds nothing of hers: GONE, her notices go, the mark stays.
    const cyGrant = await deletionGrant(cy, stray);
    expect((await eraseCopy(cy, debate, stray, cyGrant)).outcome).toBe("PREPARED");
    await siteDeletes();
    expect(await count("held_copy.notice", "owner_ref=$1", [cy.ownerRef])).toBe(0);
    expect(await count("held_copy.closure_told", "owner_ref=$1", [cy.ownerRef])).toBe(1);
    // Their reserved runs are made only now, and kept as strays on the still-closed page.
    const late: string[] = [];
    for (const [who, reserved] of [[bo, boLater], [cy, cyLater]] as const) {
      const made = await madeRun(who, reserved.runId);
      expect((await joinReserved(who, reserved.reservationId!, made)).outcome).toBe("STRAYED");
      await finished(made);
      late.push(made);
    }
    await seeded([["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE publication_ref=$1", [debate.ref]]]);
    await settle();
    // Neither is mailed again: each has one closed notice, not to be sent (TOLD_BEFORE), counted from when she was told.
    for (const who of [bo, cy]) expect(await closedNoticesOf(who)).toEqual([{ dropped_reason: "TOLD_BEFORE", site_deleted: false, delivered: false }]);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toHaveLength(2);
    expect(await runsLeft(late)).toBe(0);
    await settle();
    for (const who of [bo, cy]) expect(await count("held_copy.notice", "owner_ref=$1 AND kind='COPY_CLOSED' AND site_deleted_at IS NULL", [who.ownerRef])).toBe(0);
  }, 300_000);
});

describe("0271: what the site cannot take no longer keeps the rest", () => {
  it("a copy with ten digs and one stray that changed hands: the ten go, her notice is marked done, the code names the one left, and nothing brings it back", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const digs: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      const { run } = await reservedDig(bo, debate, debate.root, `d${index}`);
      await finished(run);
      digs.push(run);
    }
    await closedFor(debate, 31);
    const kept = await createEncryptedStoryRun(database.pool, bo, "Would a ferry pay later?", undefined, { digRun: true });
    await seeded([["INSERT INTO held_copy.stray (run_id, owner_ref, publication_ref, reason, recorded_at) VALUES ($1,$2,$3,'PAGE_TAKEN_DOWN',now())", [kept, bo.ownerRef, debate.ref]],
      ["INSERT INTO core.run_ownership_event (run_id, owner_ref, at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [kept, randomUUID()]]]);
    const answered = (await siteDeletes()).filter((row) => row.outcome === "PREPARED" && row.copy_id !== null);
    expect(answered).toHaveLength(1);
    expect(answered[0]!.failure_code).toBe("CLOSED_COPY_ERASURE_LEFT_BEHIND_0_NOT_A_DIG_1_OWNER_CHANGED_0_PUBLIC");
    expect(await runsLeft(digs)).toBe(0);
    expect(await runsLeft([kept])).toBe(1);
    expect(await closedNoticesOf(bo)).toEqual([expect.objectContaining({ site_deleted: true })]);
    expect((await database.pool.query("SELECT reason FROM held_copy.left_behind WHERE run_id=$1", [kept])).rows).toEqual([{ reason: "OWNER_CHANGED" }]);
    expect((await database.pool.query("SELECT run_count FROM held_copy.site_deletion WHERE owner_ref=$1", [bo.ownerRef])).rows).toEqual([{ run_count: 10 }]);
    // The leftover neither brings her notice back nor is looked for again.
    await settle();
    expect(await closedNoticesOf(bo)).toEqual([expect.objectContaining({ site_deleted: true })]);
    expect((await siteDeletes()).filter((row) => row.copy_id === answered[0]!.copy_id)).toEqual([]);
  }, 300_000);
});

describe("0271: nobody is told of a deletion that cannot come", () => {
  it("with only a leftover there, twelve months on and on a new closure: no mail, no candidate, no empty record; a leftover reserved run is noted, and a run whose first owner was not her is OWNER_CHANGED", async () => {
    const [ana, bo, other] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const waiting = await reserve(bo, debate, debate.root, "c4");
    expect(waiting.outcome).toBe("RESERVED");
    await closedFor(debate, 31);
    // A stray of hers that another person made first; a reserved run of hers that changed hands.
    const firstNotHers = await createEncryptedStoryRun(database.pool, other, "Would a ferry pay later?", undefined, { digRun: true });
    await seeded([["INSERT INTO core.run_ownership_event (run_id, owner_ref, at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [firstNotHers, bo.ownerRef]],
      ["INSERT INTO held_copy.stray (run_id, owner_ref, publication_ref, reason, recorded_at) VALUES ($1,$2,$3,'PAGE_TAKEN_DOWN',now())", [firstNotHers, bo.ownerRef, debate.ref]]]);
    const reserved = await madeRun(bo, waiting.runId);
    await seeded([["INSERT INTO core.run_ownership_event (run_id, owner_ref, at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [reserved, randomUUID()]],
      ["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE run_id=$1", [reserved]]]);
    expect((await siteDeletes()).some((row) => row.outcome === "PREPARED")).toBe(true);
    expect((await database.pool.query("SELECT run_id, reason FROM held_copy.left_behind WHERE owner_ref=$1 ORDER BY run_id", [bo.ownerRef])).rows)
      .toEqual([{ run_id: firstNotHers, reason: "OWNER_CHANGED" }, { run_id: reserved, reason: "OWNER_CHANGED" }].sort((a, b) => a.run_id.localeCompare(b.run_id)));
    // Twelve months on: her notice and the record go; the leftover stray is still there, and nobody tells her anything about it.
    await seeded([["UPDATE held_copy.site_deletion SET deleted_at = now() - interval '13 months' WHERE owner_ref=$1", [bo.ownerRef]],
      ["UPDATE held_copy.notice SET site_deleted_at = now() - interval '13 months' WHERE owner_ref=$1", [bo.ownerRef]]]);
    await settle();
    await settle();
    expect(await count("held_copy.notice", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    expect(await count("held_copy.site_deletion", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    expect(await count("held_copy.left_behind", "run_id=$1", [firstNotHers])).toBe(1);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toEqual([]);
    // Open again, then closed again: a new closure, still nothing to tell her.
    await PUBLISH_AGAIN(debate);
    await settle();
    await TAKE_DOWN(debate);
    await settle();
    expect(await count("held_copy.notice", "owner_ref=$1 AND kind='COPY_CLOSED'", [bo.ownerRef])).toBe(0);
    expect(await count("held_copy.site_deletion", "owner_ref=$1", [bo.ownerRef])).toBe(0);
  }, 300_000);

  it("a notice re-made from the mark counts as delivered exactly when her first closed mail was, so she is told it is open again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const later = await reserve(bo, debate, debate.root, "c3");
    await closedFor(debate, 31);
    expect(await mailPass(debate)).toEqual({ COPY_CLOSED: "SENT" });
    await seeded([["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE owner_ref=$1", [bo.ownerRef]]]);
    const grant = await deletionGrant(bo, run);
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
    const made = await madeRun(bo, later.runId);
    expect((await joinReserved(bo, later.reservationId!, made)).outcome).toBe("STRAYED");
    await finished(made);
    await settle();
    expect(await closedNoticesOf(bo)).toEqual([{ dropped_reason: null, site_deleted: false, delivered: true }]);
    await PUBLISH_AGAIN(debate);
    await settle();
    expect((await noticesOf(debate)).filter((notice) => notice.owner_ref === bo.ownerRef).map((notice) => notice.kind)).toEqual(["COPY_CLOSED", "COPY_OPEN_AGAIN"]);
    expect(await mailPass(debate)).toEqual({ COPY_OPEN_AGAIN: "SENT" });
  }, 300_000);
});

describe("0271: what the step promises", () => {
  it("no login reaches its tables or helpers, and the step applied again changes nothing", async () => {
    for (const pool of [request, runner, sweep, erasure, exporter]) {
      await expect(pool.query("SELECT 1 FROM held_copy.closure_told")).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.site_record_expired(now())")).rejects.toMatchObject({ code: "42501" });
    }
    // Applied again as the chain applies it: migrate() replays each applied step by its receipt and postcondition, and the step's SQL never
    // runs twice. (Its closing block pins the schema as it was at 0271, so its raw text cannot run again on a database a later step added to.)
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0271_private_copy_loose_ends.sql'")).rows)
      .toEqual([{ steps: 1 }]);
  }, 300_000);
});
