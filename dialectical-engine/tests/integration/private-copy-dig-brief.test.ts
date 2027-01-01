// tests/integration/private-copy-dig-brief.test.ts
// A dig's brief inside a person's private copy, on real PostgreSQL through the API's own routes and logins (POST /v1/asks/dig-brief with
// `keep_private`, then Start through POST /v1/asks), with a stand-in AI that keeps what it is sent. Ana keeps a dig private on a path of a
// public debate (her copy), and another on the path Dan's public dig found; that dig of hers also changed the path above it on her copy. A
// team review removes Dan's dig. Then the brief of another place of her copy holds no word of her hidden dig and none of Dan's removed text,
// which the same brief held before the review; a brief under her hidden dig, named by its debate or by its row, is the closed 404; and the
// candidates of a brief written before the review are out of date at Start, while a brief written after it starts. Debates, people and
// digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DigBriefResponseSchema, PublicDebateSchema, type AskRequest, type DigBriefCandidatePath, type StartPaths } from "@debateai/contract";
import type { DigBriefMaterial } from "@debateai/judgement";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek } from "../../packages/crypto/src/index.js";
import {
  PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository,
  PostgresPublicationRepository, configureContentEncryption, contentCipherFor, createPool, crossAccountPool, encryptAttestedContentForRun, migrate, type Pool
} from "@debateai/db";
import { PostgresOwnPageReader } from "@debateai/serve";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, debateShapePolicyStartValues, debateShapeStartStepStartValues,
  type DebateShapePolicy, type PlanId
} from "@debateai/register";
import { PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { buildApi, type AdmissionView, type ApiOptions } from "../../apps/api/src/index.js";
import type { AskBilling } from "../../apps/api/src/ask-billing.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { privateCopyPortsOf } from "../../apps/api/src/private-copy.js";
import { newStartStepKey, type BriefRunWriting } from "../../apps/api/src/start-step/signing.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const QUESTION = "Should Harbour Town build a second ferry pier?";
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
// What each part says, so the material sent to the AI can be searched for it.
const SHOWN_LINE = "SHOWN-ON-HER-COPY: a second pier would carry the summer queue.";
const DAN_LINE = "DAN-REMOVED-LINE: the old pier is enough.";
const DAN_CHANGE = "DAN-REMOVED-CHANGE: ridership was counted twice.";
const HIDDEN_LINE = "HER-HIDDEN-DIG-LINE: night crossings pay for themselves.";
const HIDDEN_CLIMB = "HER-HIDDEN-CLIMB-LINE: the pier pays off within ten years.";
const BRIEF = Object.freeze({
  goal_question: "Which of the pier's risks matters most, and what follows from it?",
  candidates: ["Winter storms close it", "The ferry company leaves", "The town cannot pay for repairs"],
  done_when: "Each risk has a likelihood with a reason.", already_found: [], questions: [], needs_facts: false,
  note_for_debaters: "Weigh the three risks against each other.",
  note_per_candidate: "Argue how likely your path's risk is, and what would follow from it."
});
const KEY = newStartStepKey();
const POLICY_ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const VIEW: AdmissionView = Object.freeze({ registerVersion: 31, debateShapePolicy: POLICY_ON, modelScorecardInForce: false });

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
type Person = Readonly<{ owner: StoryEncryptedOwner; identity: TestHttpIdentity; plan: PlanId }>;
type Debate = Readonly<{ root: string; ref: string }>;

async function person(plan: PlanId = "PLUS"): Promise<Person> {
  const identity = testHttpIdentity(randomUUID());
  const { userId, ownerRef } = identity.authenticated;
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  await persistLiveSession(database.pool, identity);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  await seedLiveSession(database.pool, userId);
  const owner = Object.freeze({ userId, ownerRef, sessionId: identity.authenticated.session.session_id, secretRoot, runKeys });
  return Object.freeze({ owner, identity, plan });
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
      paths: [{ position_ref: "b1", fate: "HELD_UP", line: "The summer queue is long.", node_refs: [] },
        { position_ref: "c2", fate: "FELL", line: "Ridership would not fill it.", node_refs: [] }] } });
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

/** Dan's public dig on c2, allowed and copied onto the page under the publication's key, with the page's public reference of its row. */
async function publicDig(who: Person, debate: Debate): Promise<Readonly<{ run: string; publicRef: string }>> {
  const run = await createEncryptedStoryRun(database.pool, who.owner, "Would a night ferry pay?");
  const row = randomUUID();
  const publicRef = randomUUID();
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  const prepared = await publicationCipher.open(debate.ref, debate.root);
  const content = prepared.encrypt({ v: 1, line: DAN_LINE, summary: "A summary.", fate: "HELD_UP", what_changed: [DAN_CHANGE], own_rewrite: true,
    written_at: new Date().toISOString(), on_ref: null, dig_paths: [{ position_ref: "x1", line: "A path Dan's dig found.", fate: "HELD_UP", points: [] }] });
  prepared.close();
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,'c2','ALLOWED',$5,clock_timestamp())`, [run, who.owner.ownerRef, debate.ref, debate.root, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,'c2','PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [row, run, who.owner.ownerRef, debate.root]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH','c2',$4,$5::jsonb)`, [debate.ref, seq, row, run, JSON.stringify(content)]],
    ["INSERT INTO identity.public_update_ref (update_id,public_ref) VALUES ($1,$2)", [row, publicRef]]]);
  return { run, publicRef };
}

/** The run a Start makes, on the API's own logins, marked a dig, with the id Start chose and reserved first. */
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
const store = () => new PostgresHeldCopyRunnerRepository(runner);

/** The runner's row of a dig on the copy (its own rewrite, or a climb it caused on the path above), sealed under its key in the page row's shape. */
async function copyRow(run: string, input: Readonly<{ parentRunId: string; position: string; line: string; climbOf?: string }>): Promise<string> {
  const updateId = randomUUID();
  expect(await store().takeTurn({ updateId, runId: run, parentRunId: input.parentRunId, positionRef: input.position, kind: input.climbOf === undefined ? "DIG" : "CLIMB",
    climbStep: input.climbOf === undefined ? 0 : 1, causeKind: input.climbOf === undefined ? "DIG_SETTLED" : "PATH_UPDATE", causeId: input.climbOf ?? null, attempt: 1 })).toBe("TAKEN");
  const turn = await store().readTurn(updateId);
  const content = await encryptAttestedContentForRun(database.pool, run, "held_copy.line_update", updateId, { text: { line: input.line, summary: "On the copy only.",
    fate: "HELD_UP" }, what_changed: [`${input.line} (what changed)`] });
  expect(await store().recordUpdate({ updateId, basedOnKind: turn!.base_kind, basedOnId: turn!.base_id, outcome: "READY", failureCode: null, changed: true,
    fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: content! })).toBe("RECORDED");
  return updateId;
}
const removeDig = (debate: Debate, run: string) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [debate.ref, run, randomUUID(), randomUUID(), "e".repeat(64)]]]);

/** The site as main.ts composes it, with a stand-in AI for the brief that keeps every material it is sent, and the start step on. */
function site(who: Person, briefRunWriting?: BriefRunWriting) {
  const made: string[] = [];
  const sent: DigBriefMaterial[] = [];
  const submit = async (_ask: unknown, _session: unknown, _principal: unknown, _handOver: unknown, admitted?: Readonly<{ runId?: string }>) => {
    const run = admitted?.runId === undefined
      ? await createEncryptedStoryRun(database.pool, who.owner, "Would winter ridership fill it?", undefined, { digRun: true })
      : await runMadeByStart(who.owner, admitted.runId);
    made.push(run);
    return { run_ref: run, status: "QUEUED" };
  };
  const billing: AskBilling = Object.freeze({ plans: PLANS, coarseFit: {} as never, clock: () => new Date(),
    entitlements: { current: async () => ({ planId: who.plan, eventId: "3c1d5e7f-9a2b-4c6d-8e0f-1a3b5c7d9e2f" }) } });
  const reads = publications();
  const http = buildApi({
    application: { submit, readRunAnswer: async () => null } as unknown as ApiOptions["application"],
    sessions: { ...testSessionApplication([who.identity]), readSensitiveDataConsent: async () => "given" as const }, allowedOrigin: TEST_APP_ORIGIN,
    askBilling: billing, questionCheck: { check: async () => ({ outcome: "PASS" }) } as never, publications: reads as never,
    startStepKey: KEY, briefRunWriting, admissionView: async () => VIEW,
    digBrief: { read: async (_ownerRef: string, material: DigBriefMaterial) => { sent.push(material); return { source: "AI" as const, brief: BRIEF }; } },
    publicTree: { pool: request, tree: new PostgresPublicTreeRepository(request), contributions: new PostgresPublicDebateRepository(request), ownPage: new PostgresOwnPageReader(request),
      readPublicDebate: (ref: string) => reads.readPublicDebate(ref) },
    privateCopy: privateCopyPortsOf({ offered: true, pool: request, systemTarget: crossAccountPool(request, "X43"),
      readPublicDebate: (ref) => reads.readPublicDebate(ref), readPublicDebateAsOf: (ref, asOf, added) => reads.readPublicDebateAsOf(ref, asOf, added),
      readPublicPageForDig: (ref, view) => reads.readPublicPageForDig(ref, view),
      isUnderReview: (ref) => reads.isUnderReview(ref) })
  } as never);
  const headers = testSessionHeaders(who.identity, true);
  const ask = (parent: Pick<AskRequest, "public_parent" | "parent">, extra: Partial<AskRequest> = {}) => http.inject({ method: "POST", url: "/v1/asks", headers,
    payload: { question_line: "Would winter ridership fill it?", risk_tier: "standard", tier_source: "MACHINE_DEFAULT", tier_provenance_ref: "machine:deployment-floor",
      composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "test-layer scope", as_of: "2026-12-12T00:00:00.000Z", steering_presets: [],
      plan_tier: "premium", steering_annotations: [], ...parent, ...extra } });
  const brief = (payload: Readonly<Record<string, unknown>>) => http.inject({ method: "POST", url: "/v1/asks/dig-brief", headers, payload });
  return { http, ask, brief, made, sent };
}
const keptPrivate = (debate: Debate, place: string, digRef?: string) => ({ public_parent: { public_ref: debate.ref, ...(digRef === undefined ? {} : { dig_ref: digRef }),
  places: [place], mode: "quick" as const, keep_private: true } });
const words = (material: DigBriefMaterial | undefined): string => JSON.stringify(material ?? null);
const asPaths = (list: readonly DigBriefCandidatePath[]): StartPaths => ({ source: "DIG_PICKS", width: list.length, chosen_by: "PERSON",
  paths: list.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-brief-"));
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

/** Ana's copy: her dig on b1 (shown), and her dig on the path Dan's public dig found, whose climb also rewrote c2 on her copy. */
async function anasCopy(briefRunWriting?: BriefRunWriting) {
  const [author, dan, ana] = [await person(), await person(), await person("PLUS")];
  const debate = await publishedDebate(author);
  const danDig = await publicDig(dan, debate);
  const anas = site(ana, briefRunWriting);
  expect((await anas.ask(keptPrivate(debate, "path:b1"))).statusCode).toBe(202);
  const shown = anas.made[0]!;
  await copyRow(shown, { parentRunId: debate.root, position: "b1", line: SHOWN_LINE });
  const onDan = await anas.ask(keptPrivate(debate, "path:x1", danDig.publicRef));
  expect(onDan.statusCode, onDan.body).toBe(202);
  const hidden = anas.made[1]!;
  const hiddenRow = await copyRow(hidden, { parentRunId: danDig.run, position: "x1", line: HIDDEN_LINE });
  await copyRow(hidden, { parentRunId: debate.root, position: "c2", line: HIDDEN_CLIMB, climbOf: hiddenRow });
  return { debate, danDig, anas, hidden, hiddenRow };
}

describe("a dig's brief inside the copy, after a review removed a part of the public debate", () => {
  it("never sends the AI her hidden dig or the removed text, which the same brief sent before the review; nothing under the hidden dig is briefed", async () => {
    const { debate, danDig, anas, hidden, hiddenRow } = await anasCopy();
    // Before the review: the brief of what would change the answer reads her copy, her dig's climb on c2 included.
    const before = await anas.brief({ public_ref: debate.ref, place: "w", keep_private: true, reads_words_ref: true });
    expect(before.statusCode, before.body).toBe(200);
    expect(words(anas.sent.at(-1))).toContain(SHOWN_LINE);
    expect(words(anas.sent.at(-1))).toContain(HIDDEN_CLIMB);
    // The team removes Dan's dig: her dig made on it is hidden, with the climb it caused.
    await removeDig(debate, danDig.run);
    expect(await store().readDig(hidden)).toMatchObject({ hidden_by_review: true });
    const after = await anas.brief({ public_ref: debate.ref, place: "w", keep_private: true, reads_words_ref: true });
    expect(after.statusCode, after.body).toBe(200);
    const material = words(anas.sent.at(-1));
    expect(material).toContain(SHOWN_LINE);
    for (const gone of [HIDDEN_LINE, HIDDEN_CLIMB, DAN_LINE, DAN_CHANGE, hiddenRow]) expect(material, gone).not.toContain(gone.slice(0, 24));
    // Under her hidden dig: the closed 404, by its debate and by its row, and the AI is asked nothing more.
    const asked = anas.sent.length;
    const byRun = await anas.brief({ parent_run_id: hidden, place: "path:y1", reads_words_ref: true });
    expect([byRun.statusCode, byRun.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    const byRow = await anas.brief({ public_ref: debate.ref, dig_ref: hiddenRow, place: "path:y1", keep_private: true, reads_words_ref: true });
    expect(byRow.statusCode, byRow.body).toBe(404);
    expect(anas.sent.length).toBe(asked);
    await anas.http.close();
  }, 600_000);

  it.each(["IN_CLEAR", "KEYED"] as const)("a brief written before the review is out of date at Start (nothing started); one written after it starts (the run written %s)", async (written) => {
    const { debate, danDig, anas } = await anasCopy(written);
    const candidatesOf = async (): Promise<readonly DigBriefCandidatePath[]> => {
      const answer = DigBriefResponseSchema.parse((await anas.brief({ public_ref: debate.ref, place: "path:b1", keep_private: true, reads_words_ref: true })).json());
      if (answer.source !== "AI" || answer.candidate_paths === undefined) throw new Error("signed candidates were expected");
      return answer.candidate_paths;
    };
    const old = await candidatesOf();
    await removeDig(debate, danDig.run);
    const made = anas.made.length;
    const stale = await anas.ask(keptPrivate(debate, "path:b1"), { start_paths: asPaths(old) });
    expect([stale.statusCode, stale.json()]).toEqual([400, { error: "START_PATHS_INVALID", message: "START_PATHS_INVALID" }]);
    expect(anas.made.length).toBe(made);
    const fresh = await anas.ask(keptPrivate(debate, "path:b1"), { start_paths: asPaths(await candidatesOf()) });
    expect(fresh.statusCode, fresh.body).toBe(202);
    expect(fresh.json()).toMatchObject({ on_private_copy: { private_copy: true, public_ref: debate.ref } });
    await anas.http.close();
  }, 600_000);
});
