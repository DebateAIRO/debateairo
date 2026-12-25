// tests/integration/private-copy-start.test.ts
// Start for a dig kept on the person's private copy of a public debate, on real PostgreSQL through POST /v1/asks with the API's own
// request login and its system target (X43), from the press to the rows of 0256: a paid person's dig with the box joins their copy and
// nothing of it joins the page; Free, the switch off, a hidden debate and a place newer than the copy are refused before anything starts;
// a page that sends no box digs publicly exactly as before; a second private dig reuses the copy and its AIs read the first one's rows; a
// dig under a place a private dig found is private with no box. And 0256's hard requirement, both halves: a run on a copy never joins the
// public tree, and the same person's later public dig reads the public page only, never their copy. Debates, people and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema, PublicMaterialSchema, endGamePlainTexts, publicAddedPathRefOf, publicAdvicePieceOf, type AskRequest, type EndGame, type PageEndGame, type PublicDebate } from "@debateai/contract";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek } from "../../packages/crypto/src/index.js";
import {
  PostgresDigModelRepository, PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository,
  PostgresPublicTreeRunnerRepository, PostgresPublicationRepository, configureContentEncryption, contentCipherFor, createPool, crossAccountPool, decryptContentForRun,
  encryptAttestedContentForRun, migrate, withRunContentLease, type Pool
} from "@debateai/db";
import { PostgresOwnPageReader, publicOpenPointPlaceOf } from "@debateai/serve";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, type PlanId } from "@debateai/register";
import { PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { buildApi, type ApiOptions } from "../../apps/api/src/index.js";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { publicMaterialOf } from "../../apps/api/src/public-tree.js";
import { joinPrivateCopyAtStart, privateCopyPortsOf } from "../../apps/api/src/private-copy.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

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

/**
 * A finished debate of `author`'s with two paths (b1, c2), and `objections` under its main question, published as the transition publishes it. `game`:
 * its answer is the thing the person asked for, beside the page's first copy as the publish writes it (0281).
 */
async function publishedDebate(author: Person, objections: readonly string[] = [], game?: EndGame): Promise<Debate> {
  const root = await createEncryptedStoryRun(database.pool, author.owner, QUESTION);
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.owner.userId.slice(0, 8)}`, published_at: at.toISOString(), question: QUESTION,
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: (game === undefined ? ["The first answer."] : endGamePlainTexts(game)).map((text) => ({ text })), badges: [],
      residual_objections: [...objections], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false },
    story_short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.", reviewer_note: null, change: { text: "What would change it.", node_refs: [] },
      paths: [{ position_ref: "b1", fate: "HELD_UP", line: PUBLIC_LINE, node_refs: [] }, { position_ref: "c2", fate: "FELL", line: "Ridership would not fill it.", node_refs: [] }] } });
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(snapshot);
  const pieces = game === undefined ? null : [prepared.encrypt({ v: 1, end_game: game, settled: {}, notebook: { v: 1, entries: [], rests_on: [], written: null } }),
    prepared.encrypt(publicAdvicePieceOf(false))] as const;
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  if (pieces !== null) expect(await new PostgresPublicPageRepository(logins!.apiPools().system).recordResult(ref, author.owner.ownerRef, ...pieces)).toBe("RECORDED");
  return { root, ref };
}

/** The page's answer written again since, by the dig that changed `position`: a version of its own, with no structure beside it. */
async function laterAnswer(debate: Debate, position: string): Promise<void> {
  const { rows: [dig] } = await database.pool.query<{ run: string; seq: number }>(`SELECT dig_run_id AS run, (SELECT count(*)::int + 1 FROM identity.public_debate_update WHERE publication_ref=$1) AS seq
    FROM identity.public_debate_update WHERE publication_ref=$1 AND position_ref=$2`, [debate.ref, position]);
  const prepared = await publicationCipher.open(debate.ref, debate.root);
  const content = prepared.encrypt({ v: 1, segments: ["A later answer of the page."], written_at: new Date().toISOString() });
  prepared.close();
  const row = randomUUID();
  await seeded([[`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'MAIN_ANSWER',NULL,$4,$5::jsonb)`, [debate.ref, dig!.seq, row, dig!.run, JSON.stringify(content)]],
    ["INSERT INTO identity.public_update_ref (update_id,public_ref) VALUES ($1,$2)", [row, randomUUID()]]]);
}

/** Someone's dig on the page at `position`, allowed and copied onto it under the publication's key, as the page's sweep copies one. */
async function pageChange(who: Person, debate: Debate, position: string, line: string): Promise<void> {
  const run = await createEncryptedStoryRun(database.pool, who.owner, "Would a night ferry pay?");
  const row = randomUUID();
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  const prepared = await publicationCipher.open(debate.ref, debate.root);
  const content = prepared.encrypt({ v: 1, line, summary: "A summary.", fate: "HELD_UP", what_changed: ["It changed."], own_rewrite: true, written_at: new Date().toISOString(),
    on_ref: null, dig_paths: [] });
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

/** A run of the person's made as a dig (its mark), with no work ended yet: what `submit` hands back at Start. */
const digRun = (who: Person) => createEncryptedStoryRun(database.pool, who.owner, "Would winter ridership fill it?", undefined, { digRun: true });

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
    readResult: (ref) => new PostgresPublicPageRepository(request).readResult(ref),
    readOverlay: (ref) => new PostgresPublicReviewRepository(request).readOverlay(ref),
    isHeld: (ref) => new PostgresPublicReviewRepository(request).isHeld(ref)
  });
};
const page = async (ref: string): Promise<PublicDebate> => (await publications().readPublicDebate(ref))!;

/** The site as main.ts composes it for these routes: the request pool, its system target for X43, the page's own reads. */
function site(who: Person, input: Readonly<{ offered?: boolean; runs: string[]; digModel?: true; leftOut?: readonly Readonly<{ more_id: string; question: string }>[] }>) {
  const submitted: string[] = [];
  const billing: AskBilling = Object.freeze({ plans: PLANS, coarseFit: {} as never, clock: () => new Date(),
    entitlements: { current: async () => ({ planId: who.plan, eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) } });
  const reads = publications();
  const http = buildApi({
    // A dig kept private is made with the id Start chose and reserved first, as the application's submit makes it; any other ask takes the
    // next prepared run.
    application: { submit: async (_ask: unknown, _session: unknown, _principal: unknown, _handOver: unknown, admitted?: Readonly<{ runId?: string }>) => {
      const run = admitted?.runId === undefined ? input.runs.shift()!
        : await runMadeByStart(who.owner, admitted.runId);
      submitted.push(run);
      return { run_ref: run, status: "QUEUED" };
    },
      // The debate's stored answer names the paths left out before Start, which only its owner's own map shows.
      readRunAnswer: async () => (input.leftOut === undefined ? null : { branches: { more: input.leftOut } }) } as unknown as ApiOptions["application"],
    sessions: { ...testSessionApplication([who.identity]), readSensitiveDataConsent: async () => "given" as const }, allowedOrigin: TEST_APP_ORIGIN,
    askBilling: billing, questionCheck: { check: async () => ({ outcome: "PASS" }) } as never, publications: reads as never,
    publicTree: { pool: request, tree: new PostgresPublicTreeRepository(request), contributions: new PostgresPublicDebateRepository(request), ownPage: new PostgresOwnPageReader(request),
      readPublicDebate: (ref) => reads.readPublicDebate(ref), readPublicPageForDig: (ref) => reads.readPublicPageForDig(ref) },
    // The author's own map reads whose a parent run is through the dig model's own reader, as main.ts composes it.
    ...(input.digModel === true ? { digModel: new PostgresDigModelRepository(request) as never } : {}),
    privateCopy: privateCopyPortsOf({ offered: input.offered ?? true, pool: request, systemTarget: crossAccountPool(request, "X43"),
      readPublicDebate: (ref) => reads.readPublicDebate(ref), readPublicDebateAsOf: (ref, asOf, added) => reads.readPublicDebateAsOf(ref, asOf, added),
      readPublicPageForDig: (ref, view) => reads.readPublicPageForDig(ref, view),
      isUnderReview: (ref) => reads.isUnderReview(ref) })
  });
  const ask = (parent: Pick<AskRequest, "public_parent" | "parent">) => http.inject({ method: "POST", url: "/v1/asks", headers: testSessionHeaders(who.identity, true),
    payload: { question_line: "Would winter ridership fill it?", risk_tier: "standard", tier_source: "MACHINE_DEFAULT", tier_provenance_ref: "machine:deployment-floor",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "test-layer scope", as_of: "2026-12-12T00:00:00.000Z", steering_presets: [],
      plan_tier: who.plan === "FREE" ? "free" : "premium", steering_annotations: [], ...parent } });
  const read = (ref: string) => http.inject({ method: "GET", url: `/v1/public/debates/${ref}` });
  return { http, ask, submitted, read };
}
const onPage = (debate: Debate, position: string, keepPrivate?: boolean) => ({ public_parent: { public_ref: debate.ref, places: [`path:${position}`], mode: "quick" as const,
  picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: `path:${position}`, text: "Storms close it for days." }],
  ...(keepPrivate === undefined ? {} : { keep_private: keepPrivate }) } });

const count = async (table: string, where: string, values: readonly unknown[]) =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, [...values])).rows[0]!.n;
const store = () => new PostgresHeldCopyRunnerRepository(runner);
/** What the dig's AIs read, opened as the runner opens it: its row, under its own key bound to the row's material id, read as the public material's shape. */
const copyMaterial = async (run: string) => {
  const material = await store().readMaterial(run);
  if (material === null) return null;
  expect(material.material_id).toBe(run);
  return PublicMaterialSchema.parse(await withRunContentLease(database.pool, [run], () =>
    decryptContentForRun<unknown>(database.pool, run, "held_copy.material", material.material_id, material.content, null)));
};
const publicMaterial = async (run: string) => {
  const material = await new PostgresPublicTreeRunnerRepository(runner).readMaterial(run);
  return material === null ? null : decryptContentForRun<Record<string, unknown> | null>(database.pool, run, "identity.public_material", run, material.content, null);
};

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

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-start-"));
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
  opened.push(runner);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("Start keeps a dig on the person's private copy of a public debate", () => {
  it("paid, with the box: joined to the copy, made now, its material the page as it is now; nothing of it in the public tree", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const { http, ask, submitted } = site(bo, { runs: [] });
    const answer = await ask(onPage(debate, "b1", true));
    expect(answer.statusCode, answer.body).toBe(202);
    const run = submitted[0]!;
    expect(answer.json()).toMatchObject({ run_ref: run, status: "QUEUED", on_private_copy: { private_copy: true, public_ref: debate.ref, state: "OPEN", dig_count: 1 } });
    expect(answer.json()).not.toHaveProperty("public_dig_not_joined");
    expect(await store().readDig(run)).toMatchObject({ publication_ref: debate.ref, owner_ref: bo.owner.ownerRef, dig_order: 1, parent_kind: "PUBLIC",
      parent_run_id: debate.root, position_ref: "b1", dig_level: 1, holds_private_text: false, state: "OPEN", deleted: false });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [run])).toBe(0);
    expect(await count("identity.public_material", "run_id=$1", [run])).toBe(0);
    const material = await copyMaterial(run);
    expect(material).toMatchObject({ publication_ref: debate.ref });
    expect(JSON.stringify(material)).toContain(PUBLIC_LINE);
    // The page's debate had no end game: the copy holds no new member.
    expect(material).not.toHaveProperty("end_game_base");
    // Its own view is the person's: kept as typed, sealed under the dig's own key.
    expect((await database.pool.query("SELECT nothing_typed, position_ref, parent_run_id FROM identity.dig_pick_set WHERE run_id=$1", [run])).rows)
      .toEqual([{ nothing_typed: false, position_ref: null, parent_run_id: debate.root }]);
    expect((await database.pool.query("SELECT author, kind FROM identity.dig_pick WHERE run_id=$1", [run])).rows).toEqual([{ author: "PERSON_OWN_VIEW", kind: "OWN_VIEW" }]);
    await http.close();
  }, 300_000);

  it("Free with the box, and the switch off with the box: refused before anything starts; nothing is made", async () => {
    const [ana, free, paid] = [await person(), await person("FREE"), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const freeSite = site(free, { runs: [await digRun(free)] });
    const refused = await freeSite.ask(onPage(debate, "b1", true));
    expect([refused.statusCode, refused.json()]).toEqual([403, { error: "KEEP_PRIVATE_NEEDS_PAID_PLAN", message: "KEEP_PRIVATE_NEEDS_PAID_PLAN" }]);
    expect(freeSite.submitted).toEqual([]);
    const offSite = site(paid, { offered: false, runs: [await digRun(paid)] });
    const off = await offSite.ask(onPage(debate, "b1", true));
    expect([off.statusCode, off.json()]).toEqual([409, { error: "KEEP_PRIVATE_NOT_OFFERED", message: "KEEP_PRIVATE_NOT_OFFERED" }]);
    expect(offSite.submitted).toEqual([]);
    expect(await count("held_copy.copy", "publication_ref=$1", [debate.ref])).toBe(0);
    expect(await count("identity.public_contribution", "publication_ref=$1", [debate.ref])).toBe(0);
    await freeSite.http.close();
    await offSite.http.close();
  }, 300_000);

  it("no box: today's public join, its material the page; no copy", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const run = await digRun(bo);
    const { http, ask } = site(bo, { runs: [run] });
    const answer = await ask(onPage(debate, "b1"));
    expect(answer.statusCode, answer.body).toBe(202);
    expect(answer.json()).toEqual({ run_ref: run, status: "QUEUED" });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [run])).toBe(1);
    expect(JSON.stringify(await publicMaterial(run))).toContain(PUBLIC_LINE);
    expect(await publicMaterial(run)).not.toHaveProperty("end_game_base");
    expect(await store().readDig(run)).toBeNull();
    expect(await count("held_copy.copy", "owner_ref=$1", [bo.owner.ownerRef])).toBe(0);
    await http.close();
  }, 300_000);

  it("a second private dig reuses the copy and its AIs read the first one's rows on the page as of the copy's moment; never \"nothing typed\"", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const { http, ask, submitted } = site(bo, { runs: [] });
    expect((await ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const first = submitted[0]!;
    await copyRewrite(first, debate.root, "b1", PRIVATE_LINE);
    const answer = await ask(onPage(debate, "c2", true));
    const second = submitted[1]!;
    expect(answer.statusCode, answer.body).toBe(202);
    expect(answer.json()).toMatchObject({ on_private_copy: { dig_count: 2 } });
    const [one, two] = [await store().readDig(first), await store().readDig(second)];
    expect(two).toMatchObject({ copy_id: one!.copy_id, dig_order: 2, holds_private_text: true, position_ref: "c2" });
    const material = JSON.stringify(await copyMaterial(second));
    expect(material).toContain(PRIVATE_LINE);
    expect((await database.pool.query("SELECT nothing_typed FROM identity.dig_pick_set WHERE run_id=$1", [second])).rows).toEqual([{ nothing_typed: false }]);
    // Nothing of the copy reached the page or the public tree.
    expect(JSON.stringify(await page(debate.ref))).not.toContain(PRIVATE_LINE);
    expect(await count("identity.public_contribution", "publication_ref=$1", [debate.ref])).toBe(0);
    await http.close();
  }, 300_000);

  it("a place the page changed after the copy's moment is refused; another place is not; a hidden debate is refused", async () => {
    const [ana, bo, cy] = [await person(), await person("PLUS"), await person()];
    const debate = await publishedDebate(ana);
    const { http, ask, submitted } = site(bo, { runs: [] });
    expect((await ask(onPage(debate, "c2", true))).statusCode).toBe(202);
    await pageChange(cy, debate, "b1", "Someone else's later change to b1.");
    const newer = await ask(onPage(debate, "b1", true));
    expect([newer.statusCode, newer.json()]).toEqual([409, { error: "KEEP_PRIVATE_PLACE_NEWER", message: "KEEP_PRIVATE_PLACE_NEWER" }]);
    expect(submitted).toHaveLength(1);
    // The same place may be dug publicly; another place of the copy privately.
    expect((await ask(onPage(debate, "c2", true))).statusCode).toBe(202);
    expect(submitted).toHaveLength(2);
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
    const hidden = await ask(onPage(debate, "c2", true));
    expect([hidden.statusCode, hidden.json()]).toEqual([409, { error: "KEEP_PRIVATE_DEBATE_HIDDEN", message: "KEEP_PRIVATE_DEBATE_HIDDEN" }]);
    expect(submitted).toHaveLength(2);
    await http.close();
  }, 300_000);

  it("a dig under a place the person's private dig found is private with no box: on the copy under that dig, one level deeper", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const { http, ask, submitted } = site(bo, { runs: [] });
    expect((await ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const first = submitted[0]!;
    const answer = await ask({ parent: { parent_run_id: first, places: ["path:x1"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:x1", text: "The night boat fills in summer." }] } });
    expect(answer.statusCode, answer.body).toBe(202);
    expect(answer.json()).toMatchObject({ on_private_copy: { dig_count: 2 } });
    const under = submitted[1]!;
    expect(await store().readDig(under)).toMatchObject({ parent_kind: "HELD", parent_run_id: first, position_ref: "x1", dig_level: 2, dig_order: 2 });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [under])).toBe(0);
    await http.close();
  }, 300_000);
});

describe("an open point of the copy's own answer (Task 31g)", () => {
  const [NO_PATH, ON_PATH] = ["Whether the storms close it is still argued.", "Nobody checked the winter fares."] as const;
  const GAME = publicEndGame({ open: [{ text: NO_PATH, mark: "STILL_OPEN", would_change: null }, { text: ON_PATH, mark: "NOT_CHECKED", would_change: null, dig: { ref: null, path_id: "b1" } }] });
  const POINT_REF = publicAddedPathRefOf(publicOpenPointPlaceOf(NO_PATH))!;
  const from = (debate: Debate, place: string, keepPrivate = true) => ({ public_parent: { public_ref: debate.ref, places: [place], mode: "quick" as const, ...(keepPrivate ? { keep_private: true } : {}) } });
  const copyRead = (http: ReturnType<typeof site>["http"], who: Person, debate: Debate, query = "?reads_points=1") =>
    http.inject({ method: "GET", url: `/v1/account/private-copies/${debate.ref}/debate${query}`, headers: testSessionHeaders(who.identity) });

  it("the page's answer changed since: the copy's page still names its own points, each is dug on the copy by that place, and nothing of it reaches the public tree", async () => {
    const [ana, bo, cy] = [await person(), await person("PLUS"), await person()];
    const debate = await publishedDebate(ana, [], GAME);
    const { http, ask, submitted } = site(bo, { runs: [] });
    // The box on the public page, from the page's own list: the database takes the place the server made, and the copy is made now.
    const first = await ask(from(debate, "eg:first:0"));
    expect(first.statusCode, first.body).toBe(202);
    expect(await store().readDig(submitted[0]!)).toMatchObject({ dig_order: 1, position_ref: POINT_REF });
    await pageChange(cy, debate, "c2", "Someone's later change to c2.");
    await laterAnswer(debate, "c2");
    const before = JSON.stringify(await page(debate.ref));
    expect(before).toContain("A later answer of the page.");
    expect(before).not.toContain("dig_place");
    const shown = (await copyRead(http, bo, debate)).json() as { debate: PublicDebate };
    expect((shown.debate.end_game as PageEndGame).open.map((item) => [item.text, item.dig_place, item.dig_lands_on])).toEqual([[NO_PATH, "eg:first:0", POINT_REF], [ON_PATH, "eg:first:1", "b1"]]);
    expect((await copyRead(http, bo, debate, "")).body).not.toMatch(/dig_place|dig_lands_on/u);
    // Each of its points, by the copy's list alone; and the first once more, as a card sent again is taken too.
    for (const [place, ref] of [["eg:first:0", POINT_REF], ["eg:first:1", "b1"], ["eg:first:0", POINT_REF]] as const) {
      const answer = await ask(from(debate, place));
      expect(answer.statusCode, answer.body).toBe(202);
      const run = submitted.at(-1)!;
      expect(await store().readDig(run)).toMatchObject({ position_ref: ref, parent_kind: "PUBLIC", parent_run_id: debate.root, dig_level: 1 });
      const material = await copyMaterial(run);
      expect(ref === "b1" ? material!.open_point : material!.card).toEqual(ref === "b1" ? { text: ON_PATH, path_id: "b1" } : { place: publicOpenPointPlaceOf(NO_PATH), text: NO_PATH });
      expect((await database.pool.query("SELECT nothing_typed FROM identity.dig_pick_set WHERE run_id=$1", [run])).rows).toEqual([{ nothing_typed: false }]);
      expect(await count("identity.public_contribution", "dig_run_id=$1", [run])).toBe(0);
      expect(await count("identity.public_material", "run_id=$1", [run])).toBe(0);
    }
    expect(submitted).toHaveLength(4);
    expect(await count("identity.public_card_hold", "publication_ref=$1", [debate.ref])).toBe(0);
    expect(JSON.stringify(await page(debate.ref))).toBe(before);
    await http.close();
  }, 300_000);

  it("without the box, from anybody else, on Free, or gone: refused with its own code; a point the public debate has dug since the copy was made too; nothing is made", async () => {
    const [ana, bo, cy, free] = [await person(), await person("PLUS"), await person("PLUS"), await person("FREE")];
    const debate = await publishedDebate(ana, [], GAME);
    const { http, ask, submitted } = site(bo, { runs: [] });
    expect((await ask(onPage(debate, "c2", true))).statusCode).toBe(202);
    await pageChange(cy, debate, POINT_REF, "The public debate's own path for that point.");
    await laterAnswer(debate, POINT_REF);
    const [others, frees] = [site(cy, { runs: [] }), site(free, { runs: [] })];
    for (const [send, place, box, said] of [[ask, "eg:first:1", false, [400, "DIG_OPEN_POINT_GONE"]], [ask, "eg:first:9", true, [400, "DIG_OPEN_POINT_GONE"]],
      [others.ask, "eg:first:1", true, [400, "DIG_OPEN_POINT_GONE"]], [frees.ask, "eg:first:1", true, [403, "KEEP_PRIVATE_NEEDS_PAID_PLAN"]],
      [ask, "eg:first:0", true, [409, "KEEP_PRIVATE_PLACE_NEWER"]]] as const) {
      const refused = await send(from(debate, place, box));
      expect([refused.statusCode, (refused.json() as { error: string }).error], `${place} ${String(box)}`).toEqual(said);
    }
    expect([submitted.length, others.submitted, frees.submitted]).toEqual([1, [], []]);
    expect(await count("held_copy.copy", "publication_ref=$1", [debate.ref])).toBe(1);
    for (const one of [http, others.http, frees.http]) await one.close();
  }, 300_000);
});

describe("the author's own map of their own public debate: the same box", () => {
  it("ticked: a dig of the author's own copy, under the public debate, nothing public; on another person's run or a private debate: refused, nothing made", async () => {
    const [ana, bo] = [await person("PLUS"), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const fromMap = (root: string, keepPrivate: boolean) => ({ parent: { parent_run_id: root, places: ["path:b1"], mode: "quick" as const,
      picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:b1", text: "Storms close it for days." }], keep_private: keepPrivate } });
    const author = site(ana, { runs: [], digModel: true });
    const answer = await author.ask(fromMap(debate.root, true));
    expect(answer.statusCode, answer.body).toBe(202);
    const run = author.submitted[0]!;
    expect(answer.json()).toMatchObject({ run_ref: run, on_private_copy: { private_copy: true, public_ref: debate.ref } });
    expect(await store().readDig(run)).toMatchObject({ publication_ref: debate.ref, owner_ref: ana.owner.ownerRef, parent_kind: "PUBLIC", parent_run_id: debate.root,
      position_ref: "b1" });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [run])).toBe(0);
    // Another person naming the author's run with the box: refused with its own code, nothing reserved or made.
    const stranger = site(bo, { runs: [await digRun(bo)], digModel: true });
    const refused = await stranger.ask(fromMap(debate.root, true));
    expect([refused.statusCode, refused.json()]).toEqual([400, { error: "KEEP_PRIVATE_PLACE_INVALID", message: "KEEP_PRIVATE_PLACE_INVALID" }]);
    expect(stranger.submitted).toEqual([]);
    expect(await count("held_copy.reservation", "owner_ref=$1", [bo.owner.ownerRef])).toBe(0);
    await author.http.close();
    await stranger.http.close();
  }, 300_000);
});

describe("several cards under the main question, each a dig of its own, kept private with one press on the author's map", () => {
  it("sent one after another, every one is taken: one copy, a path of its own for each card, nothing public; a card sent again is taken too", async () => {
    const ana = await person("PLUS");
    const debate = await publishedDebate(ana, ["The harbour floods in spring."]);
    const { http, ask, submitted } = site(ana, { runs: [], digModel: true, leftOut: [{ more_id: "more-kp07", question: "Would a winter timetable pay for itself?" }] });
    // Each as the map sends a ticked card: by its place, and a path left out before Start as the AIs' own words at its place.
    const card = (place: string) => ask({ parent: { parent_run_id: debate.root, places: [place], mode: "quick", keep_private: true,
      ...(place.startsWith("more-") ? { picks: [{ kind: "HELPS_MAIN_QUESTION" as const, suggestion_id: place, place, text: "Would a winter timetable pay for itself?" }] } : {}) } });
    const cards = ["w", "o:0", "more-kp07"];
    for (const [at, place] of cards.entries()) {
      const answer = await card(place);
      expect(answer.statusCode, `${place}: ${answer.body}`).toBe(202);
      expect(answer.json()).toMatchObject({ on_private_copy: { private_copy: true, public_ref: debate.ref, state: "OPEN", dig_count: at + 1 } });
    }
    const digs = await Promise.all(submitted.map((run) => store().readDig(run)));
    expect(new Set(digs.map((dig) => dig!.copy_id)).size).toBe(1);
    expect(digs.map((dig) => [dig!.dig_order, dig!.position_ref, dig!.dig_level])).toEqual(cards.map((place, at) => [at + 1, `added:${place}`, 1]));
    // What each dig's AIs read names its own card, and no reservation is left waiting for the next one to count.
    for (const [at, text] of ["What would change it.", "The harbour floods in spring.", "Would a winter timetable pay for itself?"].entries()) {
      expect((await copyMaterial(submitted[at]!))?.card).toEqual({ place: cards[at], text });
    }
    expect(await count("held_copy.reservation", "owner_ref=$1", [ana.owner.ownerRef])).toBe(0);
    expect(await count("identity.public_contribution", "publication_ref=$1", [debate.ref])).toBe(0);
    // A card of the copy is no card taken on the page: the same card again is one more dig of the copy.
    expect((await card("w")).statusCode).toBe(202);
    await http.close();
  }, 300_000);
});

describe("0256's hard requirement, through the real route", () => {
  it("a run that is a dig on a copy never joins the public tree, even when a Start sends no box", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    // The same run handed back twice (a Start sent again): first with the box, then without.
    const runs: string[] = [];
    const { http, ask, submitted } = site(bo, { runs });
    expect((await ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const run = submitted[0]!;
    runs.push(run);
    const again = await ask(onPage(debate, "b1"));
    expect(again.statusCode).toBe(202);
    expect(again.json()).toEqual({ run_ref: run, status: "QUEUED", public_dig_not_joined: true });
    expect(await count("identity.public_contribution", "dig_run_id=$1", [run])).toBe(0);
    expect(await count("identity.public_material", "run_id=$1", [run])).toBe(0);
    expect((await store().readDig(run))?.dig_order).toBe(1);
    await http.close();
  }, 300_000);

  it("the same person's later public dig reads the public page only, never their copy", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const open = await digRun(bo);
    const { http, ask, submitted } = site(bo, { runs: [open] });
    expect((await ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const held = submitted[0]!;
    await copyRewrite(held, debate.root, "b1", PRIVATE_LINE);
    const answer = await ask(onPage(debate, "b1"));
    expect(answer.statusCode, answer.body).toBe(202);
    expect(answer.json()).toEqual({ run_ref: open, status: "QUEUED" });
    const material = await publicMaterial(open);
    expect(JSON.stringify(material)).not.toContain(PRIVATE_LINE);
    expect(JSON.stringify(material)).toContain(PUBLIC_LINE);
    // Exactly the page as it reads now, as every public dig's material is.
    const { as_of: _at, ...expected } = publicMaterialOf(await page(debate.ref), { now: new Date() });
    const { as_of: _sealed, ...sealed } = material as Record<string, unknown>;
    expect(sealed).toEqual(JSON.parse(JSON.stringify(expected)));
    await http.close();
  }, 300_000);
});

describe("nothing of a copy reaches anyone else", () => {
  it("after a copy has rows, another person's public dig reads the page without them, and the public page never shows them", async () => {
    const [ana, bo, cy] = [await person(), await person("PLUS"), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const bos = site(bo, { runs: [] });
    expect((await bos.ask(onPage(debate, "b1", true))).statusCode).toBe(202);
    const first = bos.submitted[0]!;
    await copyRewrite(first, debate.root, "b1", PRIVATE_LINE);
    // A second private dig whose own material holds the copy's row: the copy has rows and has been read for a dig.
    expect((await bos.ask(onPage(debate, "c2", true))).statusCode).toBe(202);
    const second = bos.submitted[1]!;
    expect(JSON.stringify(await copyMaterial(second))).toContain(PRIVATE_LINE);
    const stranger = await digRun(cy);
    const cys = site(cy, { runs: [stranger] });
    const answer = await cys.ask(onPage(debate, "b1"));
    expect(answer.statusCode, answer.body).toBe(202);
    expect(answer.json()).toEqual({ run_ref: stranger, status: "QUEUED" });
    const material = await publicMaterial(stranger);
    expect(JSON.stringify(material)).toContain(PUBLIC_LINE);
    expect(JSON.stringify(material)).not.toContain(PRIVATE_LINE);
    // The public page, as the API serves it to anyone and as the page's own read gives it.
    const served = await cys.read(debate.ref);
    expect(served.statusCode, served.body).toBe(200);
    expect(served.body).toContain(PUBLIC_LINE);
    expect(served.body).not.toContain(PRIVATE_LINE);
    expect(JSON.stringify(await page(debate.ref))).not.toContain(PRIVATE_LINE);
    // The stranger's dig is nowhere in the copy.
    expect(await store().readDig(stranger)).toBeNull();
    await bos.http.close();
    await cys.http.close();
  }, 300_000);
});

describe("\"nothing typed\" is kept only for a copy's first dig", () => {
  it("the first dig keeps Start's decision; a later one is stored as typed, whatever Start decided", async () => {
    const [ana, bo] = [await person(), await person("PLUS")];
    const debate = await publishedDebate(ana);
    const [first, later] = [randomUUID(), randomUUID()];
    const reads = publications();
    const ports = privateCopyPortsOf({ offered: true, pool: request, systemTarget: crossAccountPool(request, "X43"),
      readPublicDebate: (ref) => reads.readPublicDebate(ref), readPublicDebateAsOf: (ref, asOf, added) => reads.readPublicDebateAsOf(ref, asOf, added),
      readPublicPageForDig: (ref, view) => reads.readPublicPageForDig(ref, view),
      isUnderReview: (ref) => reads.isUnderReview(ref) });
    // As Start does: the place reserved before the run is made, then the join by that reservation.
    const join = (run: string, position: string) => inAccountRequest(bo.token, async () => {
      const reserved = await ports.copies.reserveDig({ ownerRef: bo.owner.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, parentRef: null, positionRef: position,
        runId: run });
      expect(reserved.outcome).toBe("RESERVED");
      await runMadeByStart(bo.owner, run);
      return joinPrivateCopyAtStart(ports, { ownerRef: bo.owner.ownerRef, childRunId: run, publicationRef: debate.ref, reservationId: reserved.reservationId!,
        picks: [], kept: [], nothingTyped: true, now: new Date() });
    });
    expect((await join(first, "b1")).outcome).toBe("JOINED");
    expect((await join(later, "c2")).outcome).toBe("JOINED");
    expect((await database.pool.query("SELECT run_id, nothing_typed FROM identity.dig_pick_set WHERE run_id = ANY($1) ORDER BY nothing_typed DESC", [[first, later]])).rows)
      .toEqual([{ run_id: first, nothing_typed: true }, { run_id: later, nothing_typed: false }]);
  }, 300_000);
});
