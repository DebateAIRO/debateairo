// tests/integration/private-copy-routes-e2e.test.ts
// A private copy from Start to Delete, on real PostgreSQL through the API's own routes and logins: kept-private digs started by
// POST /v1/asks (their places reserved before their runs are made), the owner's reads (what they keep private on the debate, the copy as a
// debate, whether they may keep a dig private), a dig's "try again", and the copy's one Delete through DELETE /v1/account/private-copies/{id}
// on the erasure login with a real key store: afterwards nothing of the copy remains anywhere (its rows, the digs' picks, materials, the dig
// debates and their keys) and nothing public changed. With the switch off every route answers as a site without private copies, and the
// public debate's own read is the same either way. The owner's list of their copies (0264) names each line with the public debate's
// question, and a private dig under a public dig's place is drawn under that row's public reference, never its own id. What a review of the
// public debate does to a copy reaches its owner's open page: every look at the list, the copy and its dig's own read is held against the
// marks an open page is told by (0276), and the line on a dig answers as that dig's read does. Debates, people and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PLAN_TIER_ROSTERS, PublicDebateSchema, PrivateCopyDebateSchema, PrivateCopyListSchema, PrivateCopyPageSchema, type AskRequest, type PublicDebate } from "@debateai/contract";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek } from "../../packages/crypto/src/index.js";
import {
  PostgresPathResultsRepository, PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository,
  PostgresPublicationRepository, configureContentEncryption, contentCipherFor, createPool, crossAccountPool, encryptAttestedContentForRun, migrate, type Pool,
  PostgresDigModelRepository, PostgresDigPicksRepository, PostgresInvestigationRepository
} from "@debateai/db";
import { PostgresOwnPageReader } from "@debateai/serve";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, type PlanId } from "@debateai/register";
import { PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { buildApi, PostgresAskApplication, type ApiOptions } from "../../apps/api/src/index.js";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { LiveLineEngine } from "../../apps/api/src/live/engine.js";
import { LIVE_LINE_LIMITS, LiveLineSlots } from "../../apps/api/src/live/limits.js";
import { PostgresLiveMarksRepository, PostgresLiveSessionReader } from "../../apps/api/src/live/marks.js";
import { liveTokenKeyFrom } from "../../apps/api/src/live/token.js";
import { privateCopyEraseOf, privateCopyPortsOf } from "../../apps/api/src/private-copy.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { openLiveLine } from "../support/live-line-reader.js";
import { watchMarks } from "../support/live-mark-watch.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";
import { provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { OLD_RELEASE } from "../support/debate-deletion-world.js";
import { waitingLineApi } from "../support/waitingLineApi.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const QUESTION = "Should Harbour Town build a second ferry pier?";
const PUBLIC_LINE = "PUBLIC-PAGE-LINE: a second pier would carry the summer queue.";
const PRIVATE_LINE = "PRIVATE-COPY-LINE: winter storms close the crossing for days.";
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);

let database: TestDatabase;
let logins: RlsLogins | undefined;
let request: Pool;
let runner: Pool;
let erasurePool: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const users = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));
const opened: Pool[] = [];
type Person = Readonly<{ owner: StoryEncryptedOwner; identity: TestHttpIdentity; token: string; plan: PlanId }>;
type Debate = Readonly<{ root: string; ref: string }>;

async function person(plan: PlanId = "PLUS"): Promise<Person> {
  const identity = testHttpIdentity(randomUUID());
  const { userId, ownerRef } = identity.authenticated;
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  await persistLiveSession(database.pool, identity);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  const owner = Object.freeze({ userId, ownerRef, sessionId: identity.authenticated.session.session_id, secretRoot, runKeys });
  return Object.freeze({ owner, identity, token: await seedLiveSession(database.pool, userId), plan });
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

/** A finished debate of `author`'s with two paths (b1, c2), published as the transition publishes it. */
async function publishedDebate(author: Person): Promise<Debate> {
  const root = await createEncryptedStoryRun(database.pool, author.owner, QUESTION);
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.owner.userId.slice(0, 8)}`, published_at: at.toISOString(), question: QUESTION,
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: [], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false },
    story_short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.", reviewer_note: null, change: { text: "What would change it.", node_refs: [] },
      paths: [{ position_ref: "b1", fate: "HELD_UP", line: PUBLIC_LINE, node_refs: [] }, { position_ref: "c2", fate: "FELL", line: "Ridership would not fill it.", node_refs: [] }] } });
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

/** Someone's dig on the page at `position`, allowed and copied onto it under the publication's key, as the page's sweep copies one. */
async function pageChange(who: Person, debate: Debate, position: string, line: string): Promise<void> {
  const run = await createEncryptedStoryRun(database.pool, who.owner, "Would a night ferry pay?");
  const row = randomUUID();
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  const prepared = await publicationCipher.open(debate.ref, debate.root);
  const content = prepared.encrypt({ v: 1, line, summary: "A summary.", fate: "HELD_UP", what_changed: ["It changed."], own_rewrite: true, written_at: new Date().toISOString(),
    on_ref: null, dig_paths: [{ position_ref: "x1", line: "A path the dig found.", fate: "HELD_UP", points: [] }] });
  prepared.close();
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,$5,'ALLOWED',$6,clock_timestamp())`, [run, who.owner.ownerRef, debate.ref, debate.root, position, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [row, run, who.owner.ownerRef, debate.root, position]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, row, position, run, JSON.stringify(content)]],
    ["INSERT INTO identity.public_update_ref (update_id,public_ref) VALUES ($1,$2)", [row, randomUUID()]]]);
}


/**
 * The run a Start makes, as the application's submit makes it inside the person's request: on the API's own logins (its system pool, and
 * the content-provision login for the run's key), marked a dig, with the id Start chose and reserved first.
 */
async function runMadeByStart(who: StoryEncryptedOwner, runId: string): Promise<string> {
  const pools = logins!.apiPools();
  for (const pool of [pools.system, pools.contentProvision]) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
  return createEncryptedStoryRun(pools.system, who, "Would winter ridership fill it?", undefined, { digRun: true, runId, provisionPool: pools.contentProvision });
}

const publications = () => {
  const hasher = { hash: () => "sha256:0" } as never;
  return new PostgresPublicationApplication(new PostgresPublicationRepository(request, hasher), publicationCipher, undefined, undefined, undefined, undefined, null, {
    readUpdates: (ref) => new PostgresPublicDebateRunnerRepository(request).readPageUpdates(ref),
    readReports: (ref) => new PostgresPublicPageRepository(request).readReports(ref),
    readReportOutcomes: (ref) => new PostgresPublicPageRepository(request).readReportOutcomes(ref),
    readOverlay: (ref) => new PostgresPublicReviewRepository(request).readOverlay(ref),
    isHeld: (ref) => new PostgresPublicReviewRepository(request).isHeld(ref)
  });
};
const page = async (ref: string): Promise<PublicDebate> => (await publications().readPublicDebate(ref))!;

const count = async (table: string, where: string, values: readonly unknown[]) =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, [...values])).rows[0]!.n;
const store = () => new PostgresHeldCopyRunnerRepository(runner);

/** The runner's rewrite of a private dig's own path on the copy, sealed under its key in the page row's shape. */
async function copyRewrite(run: string, parentRunId: string, position: string, line: string): Promise<void> {
  const updateId = randomUUID();
  expect(await store().takeTurn({ updateId, runId: run, parentRunId, positionRef: position, kind: "DIG", climbStep: 0, causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN");
  const turn = await store().readTurn(updateId);
  const content = await encryptAttestedContentForRun(database.pool, run, "held_copy.line_update", updateId, { text: { line, summary: "On the copy only.", fate: "HELD_UP" },
    what_changed: ["The private dig changed it."] });
  expect(await store().recordUpdate({ updateId, basedOnKind: turn!.base_kind, basedOnId: turn!.base_id, outcome: "READY", failureCode: null, changed: true,
    fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: content! })).toBe("RECORDED");
}

/** The site as main.ts composes it: the request pool, its system target for X43, the page's own reads, and the copy's Delete on the erasure login. */
function site(who: Person, input: Readonly<{ offered?: boolean; pool?: Pool;
  /** Start makes its runs as the site does, all of it, in place of this file's own short way; and what happens while the question check runs. */
  start?: Pick<ApiOptions["application"], "submit">; atCheck?: () => Promise<void> }> = {}) {
  // As the application's submit makes a dig's run: marked a dig, with the id Start chose and reserved first when it kept the dig private.
  const made: string[] = [];
  const submit = input.start?.submit.bind(input.start) ?? (async (_ask: unknown, _session: unknown, _principal: unknown, _handOver: unknown, admitted?: Readonly<{ runId?: string }>) => {
    const run = admitted?.runId === undefined
      ? await createEncryptedStoryRun(database.pool, who.owner, "Would winter ridership fill it?", undefined, { digRun: true })
      : await runMadeByStart(who.owner, admitted.runId);
    made.push(run);
    return { run_ref: run, status: "QUEUED" };
  });
  const billing: AskBilling = Object.freeze({ plans: PLANS, coarseFit: {} as never, clock: () => new Date(),
    entitlements: { current: async () => ({ planId: who.plan, eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) } });
  const reads = publications();
  // The run's own read and the lines of open pages, on the same logins.
  const pools = logins!.apiPools();
  const runs = new PostgresAskApplication(request, {} as never, { releaseKey: TEST_RELEASE_KEY, registerVersion: 1 } as never, undefined,
    pools.contentProvision, { server: pools.serverAskAdmission, legacy: pools.legacyAskAdmission });
  const [marks, signIns] = [new PostgresLiveMarksRepository(pools.system), new PostgresLiveSessionReader(pools.authorizationSystem)];
  const engine = new LiveLineEngine({ key: liveTokenKeyFrom(Buffer.alloc(32, 9)), timing: { lookMs: 60, heartbeatMs: 300, sessionMs: 5_000 },
    source: { publicMarks: (refs) => marks.publicMarks(refs), ownMarks: (refs) => marks.ownMarks(refs), debateMarks: (pairs) => marks.debateMarks(pairs),
      sessions: (hashes) => signIns.read(hashes) } });
  const http = buildApi({
    application: { submit, readRunAnswer: async () => null, readRun: runs.readRun.bind(runs), resolveRunRef: runs.resolveRunRef.bind(runs) } as unknown as ApiOptions["application"],
    liveLine: { engine, slots: new LiveLineSlots({ ...LIVE_LINE_LIMITS, openingsPerAddress: 1_000 }), readSession: async (hash) => (await signIns.read([hash])).get(hash) ?? null },
    sessions: { ...testSessionApplication([who.identity]), readSensitiveDataConsent: async () => "given" as const }, allowedOrigin: TEST_APP_ORIGIN,
    askBilling: billing, questionCheck: { check: async () => { await input.atCheck?.(); return { outcome: "PASS" }; } } as never, publications: reads as never,
    publicTree: { pool: request, tree: new PostgresPublicTreeRepository(request), contributions: new PostgresPublicDebateRepository(request), ownPage: new PostgresOwnPageReader(request),
      readPublicDebate: (ref) => reads.readPublicDebate(ref), readPublicPageForDig: (ref) => reads.readPublicPageForDig(ref) },
    ...(input.start === undefined ? {} : { digModel: new PostgresDigModelRepository(request) as never, digPicks: new PostgresDigPicksRepository(request),
      investigations: new PostgresInvestigationRepository(request) }),
    privateCopy: privateCopyPortsOf({ offered: input.offered ?? true, pool: input.pool ?? request, systemTarget: crossAccountPool(input.pool ?? request, "X43"),
      readPublicDebate: (ref) => reads.readPublicDebate(ref), readPublicDebateAsOf: (ref, asOf, added) => reads.readPublicDebateAsOf(ref, asOf, added),
      readPublicPageForDig: (ref, view) => reads.readPublicPageForDig(ref, view),
      isUnderReview: (ref) => reads.isUnderReview(ref),
      erase: privateCopyEraseOf({ erasurePool, auditContext: {} as never, runKeys, publications: publicationCipher }) })
  });
  const headers = testSessionHeaders(who.identity, true);
  const ask = (parent: Pick<AskRequest, "public_parent" | "parent">) => http.inject({ method: "POST", url: "/v1/asks", headers,
    payload: { question_line: "Would winter ridership fill it?", risk_tier: "standard", tier_source: "MACHINE_DEFAULT", tier_provenance_ref: "machine:deployment-floor",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "test-layer scope", as_of: "2026-12-12T00:00:00.000Z", steering_presets: [],
      plan_tier: who.plan === "FREE" ? "free" : "premium", steering_annotations: [], ...parent } });
  const get = (url: string) => http.inject({ method: "GET", url, headers });
  const remove = (ref: string, grant: string) => http.inject({ method: "DELETE", url: `/v1/account/private-copies/${ref}`, headers, payload: { step_up_grant: grant } });
  const retry = (ref: string, run: string) => http.inject({ method: "POST", url: `/v1/account/private-copies/${ref}/digs/${run}/retry`, headers });
  return { http, ask, get, remove, retry, made, headers };
}
const onPage = (debate: Debate, position: string, keepPrivate?: boolean) => ({ public_parent: { public_ref: debate.ref, places: [`path:${position}`], mode: "quick" as const,
  picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: `path:${position}`, text: "Storms close it for days." }],
  ...(keepPrivate === undefined ? {} : { keep_private: keepPrivate }) } });
async function deletionGrant(who: Person, target: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`,
  [randomUUID(), hashToken("step-up-grant", raw), who.owner.sessionId, who.owner.userId, target]);
  return raw;
}
const finished = (run: string) => persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
/** Everything public about the debate, as text: its page as the API serves it, and its rows in the public tree. */
async function publicState(debate: Debate, read: (url: string) => ReturnType<ReturnType<typeof site>["get"]>): Promise<string> {
  const served = await read(`/v1/public/debates/${debate.ref}`);
  const rows = await Promise.all(["identity.public_debate_update", "identity.public_contribution"].map((table) =>
    database.pool.query(`SELECT * FROM ${table} WHERE publication_ref=$1 ORDER BY 1,2`, [debate.ref]).then((result) => result.rows)));
  const turns = (await database.pool.query("SELECT * FROM identity.path_update_turn WHERE parent_run_id=$1 ORDER BY update_id", [debate.root])).rows;
  return JSON.stringify({ status: served.statusCode, body: served.json(), rows, turns });
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-e2e-"));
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
  erasurePool = createPool(logins.url("ERASURE_DATABASE_URL"));
  opened.push(runner, erasurePool);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("a private copy from Start to its one Delete", () => {
  it("started, read by its owner only, tried again, and deleted in one press: nothing of it remains anywhere and nothing public changed", async () => {
    const [ana, bo, cy] = [await person(), await person("PLUS"), await person("PLUS")];
    const debate = await publishedDebate(ana);
    // Someone else's public dig on c2, whose own place another private dig is kept under, named by the page's public reference.
    await pageChange(cy, debate, "c2", "Someone else's change to c2.");
    const { ask, get, remove, retry, http, made } = site(bo);
    const before = await publicState(debate, get);
    expect((await ask(onPage(debate, "b1", true))).json()).toMatchObject({ on_private_copy: { private_copy: true, public_ref: debate.ref } });
    const first = made[0]!;
    const publicDig = (await database.pool.query<{ public_ref: string; dig_run_id: string }>(`SELECT reference.public_ref, update_row.dig_run_id FROM identity.public_update_ref AS reference
      JOIN identity.public_debate_update AS update_row ON update_row.update_id = reference.update_id WHERE update_row.publication_ref=$1`, [debate.ref])).rows[0]!;
    const onPublicDig = await ask({ public_parent: { public_ref: debate.ref, dig_ref: publicDig.public_ref, places: ["path:x1"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:x1", text: "Ice on the ramp." }], keep_private: true } });
    expect(onPublicDig.statusCode, onPublicDig.body).toBe(202);
    const underFirst = await ask({ parent: { parent_run_id: first, places: ["path:y1"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:y1", text: "The night boat fills in summer." }] } });
    expect(underFirst.json()).toMatchObject({ on_private_copy: { dig_count: 3 } });
    const [second, under] = [made[1]!, made[2]!];
    expect(await store().readDig(second)).toMatchObject({ parent_kind: "PUBLIC", parent_run_id: publicDig.dig_run_id });
    // The runner's work, played here: the first dig's rewrite on the copy, and its whole answer's two parts under its own run; each dig's own debate ended.
    await copyRewrite(first, debate.root, "b1", PRIVATE_LINE);
    const [results, version] = [new PostgresPathResultsRepository(database.pool), randomUUID()];
    expect(await results.recordEndGame({ runId: first, version, endGame: publicEndGame(),
      notebook: { v: 1, rests_on: [], written: null, entries: [] } })).toBe("RECORDED");
    expect(await results.readEndGame(first, version)).toEqual(publicEndGame());
    for (const run of [first, second, under]) await finished(run);
    expect(await store().recordEnd(first, "WRITTEN", null)).toBe("RECORDED");
    expect(await store().recordEnd(second, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");

    // The owner's reads.
    const own = await get(`/v1/account/private-copies/${debate.ref}`);
    expect(own.statusCode, own.body).toBe(200);
    expect(own.headers["cache-control"]).toBe("no-store");
    expect(PrivateCopyPageSchema.parse(own.json())).toMatchObject({ page_state: "OPEN", copy: { private_copy: true, public_ref: debate.ref, state: "OPEN", dig_count: 3 },
      digs: [{ run_ref: first, state: "WRITTEN", can_retry: false }, { run_ref: second, state: "NOT_WRITTEN", code: "HELD_COPY_DIG_GAVE_UP", can_retry: true },
        { run_ref: under, state: "RUNNING", can_retry: false }], strays: [], waiting: false, delete_target: first });
    const asDebate = await get(`/v1/account/private-copies/${debate.ref}/debate`);
    expect(asDebate.statusCode).toBe(200);
    const read = PrivateCopyDebateSchema.parse(asDebate.json());
    expect(read.private_copy).toMatchObject({ private_copy: true, public_ref: debate.ref, state: "OPEN", dig_count: 3 });
    const copyDebate = PublicDebateSchema.parse(read.debate);
    expect(JSON.stringify(copyDebate)).toContain(PRIVATE_LINE);
    expect(JSON.stringify(copyDebate)).toContain(PUBLIC_LINE.slice(0, 20));
    expect((await get("/v1/account/private-copy-offer")).json()).toEqual({ offered: true });
    // The owner's list for "My questions": one line for this debate, titled with its question.
    const listed = await get("/v1/account/private-copies");
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.headers["cache-control"]).toBe("no-store");
    expect(PrivateCopyListSchema.parse(listed.json())).toMatchObject({ more: false,
      copies: [{ public_ref: debate.ref, page_state: "OPEN", copy: "LIVE", dig_count: 3, stray_count: 0, left_count: 0, question: QUESTION }] });
    // Nobody else learns anything of it, not even someone with a copy of the same public debate: their reads show their own copy only, and
    // each press on one of this person's digs answers, status and body, exactly as the same press on a dig nobody has.
    const other = site(cy);
    expect((await other.ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const theirs = other.made[0]!;
    const theirPage = PrivateCopyPageSchema.parse((await other.get(`/v1/account/private-copies/${debate.ref}`)).json());
    expect(theirPage).toMatchObject({ copy: { dig_count: 1 }, digs: [{ run_ref: theirs }], strays: [], delete_target: theirs });
    expect(JSON.stringify(theirPage)).not.toContain(first);
    expect(JSON.stringify((await other.get(`/v1/account/private-copies/${debate.ref}/debate`)).json())).not.toContain(PRIVATE_LINE);
    // Their list names their own copy of the same debate, with their own count only.
    expect(PrivateCopyListSchema.parse((await other.get("/v1/account/private-copies")).json()).copies).toEqual([expect.objectContaining({ public_ref: debate.ref, dig_count: 1 })]);
    const nobodys = randomUUID();
    const [onTheirs, onNobodys] = [await other.retry(debate.ref, second), await other.retry(debate.ref, nobodys)];
    expect([onTheirs.statusCode, onTheirs.json()]).toEqual([onNobodys.statusCode, onNobodys.json()]);
    expect(onTheirs.statusCode).toBe(404);
    const [deleteTheirs, deleteNobodys] = [await other.remove(debate.ref, await deletionGrant(cy, first)), await other.remove(debate.ref, await deletionGrant(cy, nobodys))];
    expect([deleteTheirs.statusCode, deleteTheirs.json()]).toEqual([deleteNobodys.statusCode, deleteNobodys.json()]);
    expect(await count("held_copy.dig", "dig_run_id = ANY($1::uuid[])", [[first, theirs]])).toBe(2);
    await other.http.close();
    // The public page never shows the copy.
    expect(JSON.stringify(await page(debate.ref))).not.toContain(PRIVATE_LINE);

    // A dig that ended with nothing on the copy is tried again; one written is not.
    const reopened = await retry(debate.ref, second);
    expect([reopened.statusCode, reopened.json()]).toEqual([202, { state: "REOPENED" }]);
    expect(reopened.headers["cache-control"]).toBe("no-store");
    const twice = await retry(debate.ref, second);
    expect([twice.statusCode, twice.json()]).toEqual([409, { state: "NOT_ENDED" }]);
    expect(await store().readReopened(new Date(Date.now() + 60_000), 500)).toContain(second);
    expect((await retry(debate.ref, first)).json()).toEqual({ state: "WRITTEN" });

    // The one Delete: every dig debate of the copy under one confirmation, finished now.
    const grant = await deletionGrant(bo, first);
    const deleted = await remove(debate.ref, grant);
    expect([deleted.statusCode, deleted.json()]).toEqual([200, { state: "DELETED", dig_count: 3 }]);
    expect(deleted.headers["cache-control"]).toBe("no-store");
    const runs = [first, second, under];
    for (const table of ["held_copy.copy", "held_copy.dig", "held_copy.turn", "held_copy.line_update", "held_copy.answer", "held_copy.input", "held_copy.material",
      "held_copy.finished", "held_copy.reservation", "held_copy.stray", "held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"]) {
      expect(await count(table, "owner_ref=$1", [bo.owner.ownerRef]), table).toBe(0);
    }
    for (const run of runs) {
      expect(await count("identity.dig_pick_set", "run_id=$1", [run]), run).toBe(0);
      expect(await count("identity.dig_pick", "run_id=$1", [run]), run).toBe(0);
      expect(await count("core.run_content_attestation_secret", "run_id=$1", [run]), run).toBe(0);
      expect(await count("serve.private_run_erasure_tombstone", "run_id=$1", [run]), run).toBe(1);
      expect(await count("serve.private_run_key_cleanup_intent", "run_id=$1", [run]), run).toBe(0);
      expect(await runKeys.exists(run), run).toBe(false);
    }
    // Its answer's two parts open no more: their key is gone, and the reader answers nothing for an erased run.
    expect([await results.readEndGame(first, version), await results.readNotebook(first, version)]).toEqual([null, null]);
    // Pressed again: nothing left of it; the owner's reads answer as for a debate they never kept anything private on.
    expect((await remove(debate.ref, await deletionGrant(bo, second))).json()).toEqual({ state: "NOT_FOUND", dig_count: 0 });
    expect((await get(`/v1/account/private-copies/${debate.ref}`)).statusCode).toBe(404);
    expect((await get("/v1/account/private-copies")).json()).toEqual({ copies: [], more: false });
    // Nothing public changed, from before the first Start to after the Delete.
    expect(await publicState(debate, get)).toBe(before);
    await http.close();
  }, 600_000);

  it("a private dig under a place a public dig found is drawn under that row's public reference; the row's own id is in no answer", async () => {
    const [ana, bo, cy] = [await person(), await person("PLUS"), await person("PLUS")];
    const debate = await publishedDebate(ana);
    await pageChange(cy, debate, "c2", "Someone else's change to c2.");
    const row = (await database.pool.query<{ public_ref: string; update_id: string; dig_run_id: string }>(`SELECT reference.public_ref, update_row.update_id,
      update_row.dig_run_id FROM identity.public_update_ref AS reference JOIN identity.public_debate_update AS update_row ON update_row.update_id = reference.update_id
      WHERE update_row.publication_ref=$1`, [debate.ref])).rows[0]!;
    expect(row.public_ref).not.toBe(row.update_id);
    const { ask, get, http, made } = site(bo);
    const started = await ask({ public_parent: { public_ref: debate.ref, dig_ref: row.public_ref, places: ["path:x1"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:x1", text: "Ice on the ramp." }], keep_private: true } });
    expect(started.statusCode, started.body).toBe(202);
    const run = made[0]!;
    expect(await store().readDig(run)).toMatchObject({ parent_kind: "PUBLIC", parent_run_id: row.dig_run_id, parent_update_id: row.update_id, position_ref: "x1" });
    await copyRewrite(run, row.dig_run_id, "x1", PRIVATE_LINE);
    await finished(run);
    expect(await store().recordEnd(run, "WRITTEN", null)).toBe("RECORDED");
    const asDebate = await get(`/v1/account/private-copies/${debate.ref}/debate`);
    expect(asDebate.statusCode, asDebate.body).toBe(200);
    const drawn = PublicDebateSchema.parse(PrivateCopyDebateSchema.parse(asDebate.json()).debate).contributions ?? [];
    expect(drawn.find((contribution) => contribution.update_ref === row.public_ref)).toBeDefined();
    expect(drawn.find((contribution) => contribution.line === PRIVATE_LINE)).toMatchObject({ on_ref: row.public_ref, position_ref: "x1", own_rewrite: true });
    const own = await get(`/v1/account/private-copies/${debate.ref}`);
    const listed = await get("/v1/account/private-copies");
    for (const answer of [asDebate, own, listed]) {
      expect(answer.statusCode, answer.body).toBe(200);
      expect(answer.body).not.toContain(row.update_id);
    }
    await http.close();
  }, 300_000);

  it("waits while a dig of the copy runs: nothing deleted, the confirmation unused", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const { ask, remove, http, made } = site(bo);
    expect((await ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const run = made[0]!;
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
      VALUES ($1,$2,'row','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [randomUUID(), run, randomUUID()]]]);
    const grant = await deletionGrant(bo, run);
    expect([(await remove(debate.ref, grant)).statusCode, (await remove(debate.ref, grant)).json()]).toEqual([409, { state: "WAIT_RUNNING", dig_count: 0 }]);
    expect(await count("held_copy.dig", "dig_run_id=$1", [run])).toBe(1);
    expect(await runKeys.exists(run)).toBe(true);
    await http.close();
  }, 300_000);

  it("a dig whose AIs' material was never kept is tried again with its material kept now", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const run = randomUUID();
    const { retry, http } = site(bo);
    // Joined by its reservation as Start does, with Start stopped before the material was sealed.
    const ports = privateCopyPortsOf({ offered: true, pool: request, systemTarget: crossAccountPool(request, "X43"), readPublicDebate: async () => null,
      readPublicDebateAsOf: async () => null, readPublicPageForDig: async () => null, isUnderReview: async () => false });
    const { inAccountRequest } = await import("../support/rls-logins.js");
    await inAccountRequest(bo.token, async () => {
      const reserved = await ports.copies.reserveDig({ ownerRef: bo.owner.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, parentRef: null, positionRef: "b1",
        runId: run });
      await runMadeByStart(bo.owner, run);
      expect((await ports.copies.joinReserved(bo.owner.ownerRef, reserved.reservationId!, run)).outcome).toBe("JOINED");
    });
    await finished(run);
    expect(await store().readMaterial(run)).toBeNull();
    expect(await store().recordEnd(run, "UNWRITTEN", "HELD_COPY_MATERIAL_UNREAD")).toBe("RECORDED");
    const again = await retry(debate.ref, run);
    expect([again.statusCode, again.json()]).toEqual([202, { state: "REOPENED" }]);
    expect((await store().readMaterial(run))?.material_id).toBe(run);
    await http.close();
  }, 300_000);
});

describe("with the switch off the routes answer as a site without private copies", () => {
  it("each of the six answers, status and body, as an unknown route does, signed in or not, reading nothing of the copies", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    // A person who keeps a copy of the debate.
    const on = site(bo);
    expect((await on.ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const run = on.made[0]!;
    expect(await count("held_copy.dig", "dig_run_id=$1", [run])).toBe(1);
    // With the switch off, every query the copy's ports could make is counted.
    let asked = 0;
    const counted = new Proxy(request, { get: (target, key, receiver) => key === "query"
      ? (...args: unknown[]) => { if (/held_copy/u.test(String(typeof args[0] === "string" ? args[0] : (args[0] as { text?: string }).text))) asked += 1;
        return (target.query as (...rest: unknown[]) => unknown).apply(target, args); }
      : Reflect.get(target, key, receiver) }) as Pool;
    const off = site(bo, { offered: false, pool: counted });
    const grant = await deletionGrant(bo, run);
    const presses = [
      { method: "GET" as const, url: `/v1/account/private-copies/${debate.ref}` },
      { method: "GET" as const, url: `/v1/account/private-copies/${debate.ref}/debate` },
      { method: "GET" as const, url: "/v1/account/private-copy-offer" },
      { method: "GET" as const, url: "/v1/account/private-copies" },
      { method: "DELETE" as const, url: `/v1/account/private-copies/${debate.ref}`, payload: { step_up_grant: grant } },
      { method: "POST" as const, url: `/v1/account/private-copies/${debate.ref}/digs/${run}/retry` }];
    for (const press of presses) {
      const unknown = { ...press, url: press.url.replace("/v1/account/private-cop", "/v1/account/no-such-cop") };
      for (const headers of [off.headers, {}]) {
        const [answer, plain] = [await off.http.inject({ ...press, headers }), await off.http.inject({ ...unknown, headers })];
        expect([answer.statusCode, answer.json()], `${press.method} ${press.url}`).toEqual([plain.statusCode, plain.json()]);
      }
    }
    expect(asked).toBe(0);
    // Nothing of the copy changed, and the grant was not used.
    expect(await count("held_copy.dig", "dig_run_id=$1", [run])).toBe(1);
    expect((await database.pool.query("SELECT consumed_at FROM identity.step_up_grant WHERE token_hash=$1", [hashToken("step-up-grant", grant)])).rows[0]!.consumed_at).toBeNull();
    const [publicOn, publicOff] = [await on.get(`/v1/public/debates/${debate.ref}`), await off.get(`/v1/public/debates/${debate.ref}`)];
    expect([publicOn.statusCode, publicOn.json()]).toEqual([publicOff.statusCode, publicOff.json()]);
    // A Free person is not offered it.
    const free = site(await person("FREE"));
    expect((await free.get("/v1/account/private-copy-offer")).json()).toEqual({ offered: false });
    for (const one of [on, off, free]) await one.http.close();
  }, 300_000);
});

describe("what a review does to a private copy reaches its owner's open page", () => {
  type PublicRow = Readonly<{ public_ref: string; dig_run_id: string; update_id: string }>;
  /** One step of a review, written as the team's door writes it. */
  const review = async (debate: Debate, action: "HIDE" | "REPUBLISH" | "REMOVE_DIG" | "PUT_BACK", piece?: Readonly<{ kind: "DIG" | "UPDATE"; id: string }>) => {
    const revision = await count("identity.public_review_event", "publication_ref=$1", [debate.ref]) + 1;
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [debate.ref, revision, action, piece?.kind ?? null, piece?.id ?? null, randomUUID(), randomUUID(), "a".repeat(64)]]]);
    return revision;
  };
  async function corrected(debate: Debate, pointer: string, text: string): Promise<void> {
    const revision = await count("identity.public_review_event", "publication_ref=$1", [debate.ref]) + 1;
    const prepared = await publicationCipher.open(debate.ref, debate.root);
    const content = prepared.encrypt({ text });
    prepared.close();
    await seeded([
      [`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,pointer,text_sha256,actor_staff_id,operation_id,request_sha256)
        VALUES ($1,$2,'CORRECT','SNAPSHOT',$1,$3,$4,$5,$6,$7)`, [debate.ref, revision, pointer, "e".repeat(64), randomUUID(), randomUUID(), "f".repeat(64)]],
      [`INSERT INTO identity.public_review_correction (publication_ref,revision,piece_kind,piece_id,pointer,content_ciphertext)
        VALUES ($1,$2,'SNAPSHOT',$1,$3,$4::jsonb)`, [debate.ref, revision, pointer, JSON.stringify(content)]]]);
  }
  /** The team's decision that the hidden debate stays hidden (0157): no review step is written. */
  const decided = async (debate: Debate) => seeded([[`INSERT INTO identity.moderation_decision (publication_ref,revision,grounds,source,facts_sha256,facts_deleted_at,
      actor_staff_id,operation_id,request_sha256) VALUES ($1,$2,ARRAY['PERSONAL_DATA'],'OWN_INITIATIVE',$3,now(),$4,$5,$3)`,
    [debate.ref, await count("identity.public_review_event", "publication_ref=$1", [debate.ref]), "d".repeat(64), randomUUID(), randomUUID()]]]);
  const madePrivate = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
  const settle = () => runner.query("SELECT held_copy.settle_copy_pages(100)");

  /**
   * A copy of `debate` with one dig that stands on a public dig of it, written, and one on a path of its own, not written; with what its
   * owner's three pages read held against the two marks: the list, and the copy (its facts, its debate and the first dig's own read). The
   * public dig it stands on came after another one: taking that one off the page takes it off too, until the team puts it back.
   */
  async function world() {
    const [ana, bo, cy, dan] = [await person(), await person(), await person(), await person()];
    const debate = await publishedDebate(ana);
    await pageChange(cy, debate, "c2", "Someone else's change to c2.");
    await pageChange(cy, debate, "c2", "A second change to c2.");
    const [earlier, under] = (await database.pool.query<PublicRow>(`SELECT reference.public_ref, update_row.dig_run_id, update_row.update_id
      FROM identity.public_update_ref AS reference JOIN identity.public_debate_update AS update_row ON update_row.update_id = reference.update_id
      WHERE update_row.publication_ref=$1 ORDER BY update_row.update_seq`, [debate.ref])).rows as [PublicRow, PublicRow];
    const own = site(bo);
    const started = await own.ask({ public_parent: { public_ref: debate.ref, dig_ref: under.public_ref, places: ["path:x1"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:x1", text: "Ice on the ramp." }], keep_private: true } });
    expect(started.statusCode, started.body).toBe(202);
    expect((await own.ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const [standing, apart] = [own.made[0]!, own.made[1]!];
    await copyRewrite(standing, under.dig_run_id, "x1", PRIVATE_LINE);
    for (const run of [standing, apart]) await finished(run);
    await store().recordEnd(standing, "WRITTEN", null);
    await store().recordEnd(apart, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP");
    // Another person with a copy of the same debate, whose own reads and marks are held together as well.
    const other = site(dan);
    expect((await other.ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    await finished(other.made[0]!);
    const marks = new PostgresLiveMarksRepository(logins!.apiPools().system);
    const textOf = (answers: Readonly<Record<string, Readonly<{ statusCode: number; body: string }>>>) => ({ value: null,
      text: JSON.stringify(Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, [answer.statusCode, answer.body]]))) });
    const watched = [[bo, own, standing], [dan, other, other.made[0]!]] as const;
    const lists = watched.map(([who, at]) => watchMarks({ mark: async () => (await marks.ownMarks([who.owner.ownerRef])).get(who.owner.ownerRef)!,
      read: async () => textOf({ list: await at.get("/v1/account/private-copies") }) }));
    const pages = watched.map(([who, at, run]) => watchMarks({ mark: async () => (await marks.debateMarks([{ ownerRef: who.owner.ownerRef, runId: run }]))[0]?.mark ?? "NONE",
      read: async () => textOf({ page: await at.get(`/v1/account/private-copies/${debate.ref}`), debate: await at.get(`/v1/account/private-copies/${debate.ref}/debate`),
        run: await at.get(`/v1/runs/${run}`) }) }));
    /** Takes a step, looks at every page with its mark, and says which of the owner's own two changed, by the reads (the marks agree, or the watch throws). */
    const step = async (change: () => Promise<unknown>): Promise<string> => {
      await change();
      const before = [lists[0]!.moves.length, pages[0]!.moves.length];
      for (const watch of [...lists, ...pages]) await watch.look("own");
      return [lists[0]!.moves.length > before[0]! ? "LIST" : null, pages[0]!.moves.length > before[1]! ? "DEBATE" : null].filter((name) => name !== null).join("+") || "NOTHING";
    };
    await step(async () => undefined);
    return { debate, earlier, under, own, other, standing, apart, ana, bo, cy, dan, step, close: async () => { await own.http.close(); await other.http.close(); } };
  }

  it("a page hidden, corrected, a dig taken off it, shown, settled, put back, and made private: the marks move exactly when the owner's pages read differently", async () => {
    const { debate, earlier, under, own, standing, cy, dan, step, close } = await world();
    // What the copy does not show moves nothing: a later dig on the public page, and a vote.
    expect(await step(() => pageChange(cy, debate, "b1", "A later change to b1."))).toBe("NOTHING");
    expect(await step(() => seeded([["INSERT INTO identity.public_debate_upvote(publication_ref,owner_ref) VALUES ($1,$2)", [debate.ref, dan.owner.ownerRef]]]))).toBe("NOTHING");
    expect(await step(() => review(debate, "HIDE"))).toBe("LIST+DEBATE");
    expect(await step(() => review(debate, "REMOVE_DIG", { kind: "DIG", id: earlier.dig_run_id }))).toBe("LIST+DEBATE");
    expect((await own.get(`/v1/runs/${standing}`)).statusCode).toBe(404);
    expect(await step(() => review(debate, "REPUBLISH"))).toBe("LIST+DEBATE");
    await step(settle);
    // The words the list and the copy show of the debate.
    await step(() => review(debate, "HIDE"));
    await step(() => corrected(debate, "/question", "Should Harbour Town build a pier?"));
    expect(await step(() => review(debate, "REPUBLISH"))).toBe("LIST+DEBATE");
    expect((await own.get("/v1/account/private-copies")).body).toContain("Should Harbour Town build a pier?");
    await step(() => review(debate, "HIDE"));
    await step(() => corrected(debate, "/story_short/paths/0/line", "A corrected line."));
    expect(await step(() => review(debate, "REPUBLISH"))).toBe("LIST+DEBATE");
    await step(() => review(debate, "HIDE"));
    expect(await step(() => review(debate, "PUT_BACK", { kind: "UPDATE", id: under.update_id }))).toBe("LIST+DEBATE");
    expect((await own.get(`/v1/runs/${standing}`)).statusCode).toBe(200);
    expect(await step(() => review(debate, "REPUBLISH"))).toBe("LIST+DEBATE");
    await step(settle);
    expect(await step(() => madePrivate(debate))).toBe("LIST+DEBATE");
    // The day the copy will be deleted is set when its owner is to be told.
    expect(await step(settle)).toBe("LIST+DEBATE");
    expect((await own.get("/v1/account/private-copies")).body).toContain("delete_on");
    await close();
  }, 600_000);

  it("a page the team decides to keep hidden, a dig tried again, and the copy deleted: the same", async () => {
    const { debate, own, standing, apart, bo, step, close } = await world();
    await step(async () => { expect((await own.retry(debate.ref, apart)).json()).toEqual({ state: "REOPENED" }); });
    await step(async () => { expect(await store().recordEnd(apart, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED"); });
    expect(await step(() => review(debate, "HIDE"))).toBe("LIST+DEBATE");
    expect(await step(() => decided(debate))).toBe("LIST+DEBATE");
    await step(settle);
    expect(await step(async () => { expect((await own.remove(debate.ref, await deletionGrant(bo, standing))).json()).toEqual({ state: "DELETED", dig_count: 2 }); })).toBe("LIST+DEBATE");
    await close();
  }, 600_000);

  it("the line on a dig answers as the dig's own read does, at the opening and while it is open: hidden by a review, taken back, under review, deleted, another account's", async () => {
    const { debate, earlier, under, own, other, standing, apart, bo, step, close } = await world();
    const closing: (() => Promise<unknown>)[] = [];
    try {
      const [base, theirs] = [await own.http.listen({ port: 0, host: "127.0.0.1" }), await other.http.listen({ port: 0, host: "127.0.0.1" })];
      const live = (more = "") => `/v1/live?run=${standing}${more}`;
      const line = () => openLiveLine(closing, base, live(), own.headers);
      const agrees = async (served: boolean) => {
        const [read, once, opened] = [await own.get(`/v1/runs/${standing}`), await own.get(live("&once=1")), await line()];
        opened.leave();
        expect([read.statusCode === 200, once.statusCode, opened.response.status]).toEqual(served ? [true, 200, 200] : [false, 404, 404]);
        if (!served) expect(once.json()).toEqual({ error: "RUN_NOT_FOUND" });
      };
      await agrees(true);
      // Another account's, though that person keeps a copy of the same debate.
      expect((await fetch(`${theirs}${live()}`, { headers: other.headers })).status).toBe(404);
      const first = await line();
      await first.until((text) => text.includes("id: "));
      // Under review: the copy's facts change, the dig's own read still answers, and the line stays.
      await review(debate, "HIDE");
      await first.until(() => first.events().includes("DEBATE"));
      await agrees(true);
      expect(first.ended()).toBe(false);
      // Hidden: told once more, and the line ends; it opens no more.
      const said = first.events().filter((event) => event === "DEBATE").length;
      await review(debate, "REMOVE_DIG", { kind: "DIG", id: earlier.dig_run_id });
      await first.until((_text, ended) => ended);
      expect(first.events().filter((event) => event === "DEBATE")).toHaveLength(said + 1);
      await agrees(false);
      // Even when a newer run that is not hidden stands for it: the read asks about the id it was given first.
      expect((await own.get(`/v1/runs/${apart}`)).statusCode).toBe(200);
      await seeded([["INSERT INTO core.run_supersession(old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [standing, apart]]]);
      await agrees(false);
      await seeded([["DELETE FROM core.run_supersession WHERE old_run_id=$1", [standing]]]);
      await review(debate, "REPUBLISH");
      await agrees(false);
      // Taken back: it opens again.
      await review(debate, "HIDE");
      await review(debate, "PUT_BACK", { kind: "UPDATE", id: under.update_id });
      await agrees(true);
      const second = await line();
      await second.until((text) => text.includes("id: "));
      await review(debate, "REPUBLISH");
      await second.until(() => second.events().includes("DEBATE"));
      expect(second.ended()).toBe(false);
      // Deleted with its copy, its key destroyed.
      expect((await own.remove(debate.ref, await deletionGrant(bo, standing))).json()).toEqual({ state: "DELETED", dig_count: 2 });
      await second.until((_text, ended) => ended);
      expect(second.events().at(-1)).toMatch(/^(?:DEBATE|LIST)$/u);
      await agrees(false);
      await step(async () => undefined);
    } finally {
      for (const leave of closing) await leave();
      await close();
    }
  }, 600_000);
});

describe("a private copy deleted while a dig on it is being started, through the whole of Start", () => {
  const PLACE = (parent: string) => ({ parent: { parent_run_id: parent, places: ["path:y1"], mode: "quick" as const,
    picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:y1", text: "The night boat fills in summer." }] } });
  let start: Pick<ApiOptions["application"], "submit">;
  /** Another device: its request is no part of the one it is pressed beside. */
  const elsewhere = AsyncLocalStorage.snapshot();
  beforeAll(async () => {
    const pools = logins!.apiPools(), far = new Date("2034-05-01T10:00:00.000Z");
    for (const pool of new Set(Object.values(pools))) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
    await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [OLD_RELEASE]);
    await database.pool.query("SELECT core.record_release_switch($1,NULL,now(),'test',NULL)", [OLD_RELEASE]);
    start = waitingLineApi(pools, { release: OLD_RELEASE, now: () => far, month: () => [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: 1_000_000_000,
      periodStart: new Date(far.getTime() - 86_400_000), resetsAt: new Date(far.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })] }, {
      extra: { resolveDiscoveredPanel: async () => PLAN_TIER_ROSTERS.premium.map((modelId, no) => Object.freeze({ provider_ref: `provider:h:${String(no)}`,
        maker: `maker:h:${String(no)}`, model_id: modelId, probe_evidence_ref: randomUUID(), probed_at: "2026-10-22T00:00:00.000Z" })) } });
  });
  /** Bo's copy of a new public debate, with one dig on it that has ended. */
  async function copyOfBo(): Promise<Readonly<{ bo: Person; debate: Debate; first: string }>> {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana), before = site(bo);
    expect((await before.ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const first = before.made[0]!;
    await copyRewrite(first, debate.root, "b1", PRIVATE_LINE);
    await finished(first);
    expect(await store().recordEnd(first, "WRITTEN", null)).toBe("RECORDED");
    return { bo, debate, first };
  }
  const digsOf = async (who: Person) => (await database.pool.query<{ run: string }>("SELECT run_id::text AS run FROM identity.dig_run WHERE owner_ref=$1 ORDER BY 1", [who.owner.ownerRef])).rows
    .map((row) => row.run);
  const erased = (run: string) => count("serve.private_run_erasure_tombstone", "run_id=$1", [run]);

  it("the Delete pressed while the dig's question is checked deletes nothing and says so; the dig joins the copy, and goes with it later", async () => {
    const { bo, debate, first } = await copyOfBo();
    let said: unknown;
    const { ask, remove } = site(bo, { start, atCheck: async () => { said = (await elsewhere(async () => remove(debate.ref, await deletionGrant(bo, first)))).json(); } });
    const started = await ask(PLACE(first));
    expect(said).toEqual({ state: "WAIT_RUNNING", dig_count: 0 });
    expect(started.statusCode, started.body).toBe(202);
    const dig = started.json<{ run_ref: string; on_private_copy: unknown }>();
    expect(dig.on_private_copy).toMatchObject({ private_copy: true, dig_count: 2 });
    expect((await remove(debate.ref, await deletionGrant(bo, first))).json()).toEqual({ state: "WAIT_RUNNING", dig_count: 0 });
    await database.pool.query("UPDATE core.work_item SET state='DONE',claimed_by=NULL,claim_deadline=NULL WHERE run_id=$1", [dig.run_ref]);
    expect((await remove(debate.ref, await deletionGrant(bo, first))).json()).toEqual({ state: "DELETED", dig_count: 2 });
    expect([await erased(first), await erased(dig.run_ref), await runKeys.exists(dig.run_ref)]).toEqual([1, 1, false]);
  }, 180_000);

  it("a dig of a private dig whose copy was just deleted does not start", async () => {
    const { bo, debate, first } = await copyOfBo();
    const { ask, remove } = site(bo, { start });
    expect((await remove(debate.ref, await deletionGrant(bo, first))).json()).toEqual({ state: "DELETED", dig_count: 1 });
    const before = await digsOf(bo), started = await ask(PLACE(first));
    expect([started.statusCode, started.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect(await digsOf(bo)).toEqual(before);
  }, 180_000);

  it("a dig whose start failed on our side after its run was made goes with the copy, once its place is no longer held", async () => {
    const { bo, debate, first } = await copyOfBo();
    const { ask, get, remove } = site(bo, { start });
    const before = await digsOf(bo);
    vi.spyOn((await import("@debateai/serve")).ServeRepository.prototype, "recordMemoryQuestion").mockRejectedValueOnce(new Error("DATABASE_AWAY"));
    expect((await ask(PLACE(first))).statusCode).toBeGreaterThanOrEqual(500);
    const [failed] = (await digsOf(bo)).filter((run) => !before.includes(run));
    expect(failed).toBeDefined();
    expect((await remove(debate.ref, await deletionGrant(bo, first))).json()).toEqual({ state: "WAIT_RUNNING", dig_count: 0 });
    await seeded([["UPDATE held_copy.reservation SET reserved_at=reserved_at-interval '2 hours' WHERE run_id=$1", [failed]]]);
    expect((await remove(debate.ref, await deletionGrant(bo, first))).json()).toMatchObject({ state: "DELETED" });
    expect([await erased(first), await erased(failed!), await runKeys.exists(failed!)]).toEqual([1, 1, false]);
    expect((await get(`/v1/account/private-copies/${debate.ref}`)).statusCode).toBe(404);
  }, 180_000);
});
