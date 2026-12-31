// tests/integration/private-copy-runner.test.ts
// The runner's held branch (apps/runner/src/held-copy-dig.ts) on real PostgreSQL through the REAL gateway with scripted vendors on a fake
// fetch, in the style of public-tree-flow.test.ts: a dig a person on a paid plan kept on their private copy of a public debate (0256). Once its
// own debate settles, its rewrite, the climb through the paths above it on the copy (through earlier private digs too) and the copy's main
// answer are written onto the copy alone, each sealed under the dig's key, on the copy's newest text. What matters here is what does NOT
// happen: no turn on a shared line, nothing under the debate owner's key or in the page's rows, no contribution, no check call, and the
// page, its list, its card states, "ongoing" and its counts exactly as they were. Start is played here as the API's Start will do it
// (join, picks, material sealed under the dig's key); the API's own Start is another change. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import { PublicDebateSchema, StoryBodySchema, publicAddedPathRefOf, type PublicMaterial, type PublicDebate } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import {
  PostgresPathResultsRepository, PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository, PostgresPublicationRepository,
  RunRepository, configureContentEncryption, contentCipherFor, createPool, decryptContentForRun, encryptAttestedContentForRun, migrate, withRunContentLease, type Pool
} from "@debateai/db";
import { PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { createPostgresProviderGateway } from "@debateai/runner";
import { GraphRepository } from "@debateai/graph";
import { LedgerRepository } from "@debateai/ledger";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { parsePreviewProviderTestConfig, readPromptFrame, type PromptPacket, type ProviderGateway } from "@debateai/providers";
import { StoryRepository, type StoryWriteInput } from "@debateai/story";
import { buildApi, type ApiOptions } from "../../apps/api/src/index.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { readPageCounts } from "../../apps/api/src/public-page-counts.js";
import { privateCopyDebateOf, privateCopyPageOf, privateCopyPortsOf, privateCopyRetry } from "../../apps/api/src/private-copy.js";
import { joinPublicDigAtStart, publicMaterialOf, sweepPublicPage, type PublicDigAdmission } from "../../apps/api/src/public-tree.js";
import type { PublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { HELD_COPY_DIG_ENDED_UNWRITTEN, HELD_COPY_DIG_UNKNOWN_AT_SETTLE, advanceHeldDig, openHeldMaterial, readHeldInput, sweepHeldCopies } from "../../apps/runner/src/held-copy-dig.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { sweepEmptyDigs } from "../../apps/runner/src/empty-dig.js";
import { pathUpdateIdOf } from "../../apps/runner/src/path-climb.js";
import { runDigPathRewrite, runFirstDebateSuggestions } from "../../apps/runner/src/path-rewrite.js";
import { sweepPublicTree } from "../../apps/runner/src/public-contribution.js";
import { DIG_NODES, SATISFIED, digSnapshot, fittingRewrite, isChecker } from "../support/path-rewrite-world.js";
import { TEST_APP_ORIGIN, persistLiveSession, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { chargedDig, chargesOf as chargedAttemptsOf, quotaOf } from "../support/empty-dig-fixture.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { outcomeFixture } from "../support/branchesFixture.js";
import { refreshPublicListing } from "../support/public-listing.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let api: Pool;
let runner: Pool;
let request: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));

const QUESTION = "Should Harbour Town build a second ferry pier?";
const PATH_LINE = "Yes: a second pier would cut the queues.";
const POINT = "cccccccc-0000-4000-8000-000000000001";
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** A site that says who may ask. */
const MODELS = ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"];
const PREVIEW = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", free_model_ids: MODELS, premium_model_ids: MODELS, requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "fixture"
}))!;
type Debate = Readonly<{ root: string; ref: string; position: string }>;
type Logged = Array<readonly [string, Record<string, unknown>]>;

async function account(): Promise<StoryEncryptedOwner> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  const sessionId = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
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
  await refreshPublicListing(database.pool);
}

function node(id: string, claim: string) {
  const number = { value: 0.6, kind: "HONEST_SCORE", source: "REDACTED_OWNER_ONLY", producer: "fixture", provenance_ref: "REDACTED_OWNER_ONLY", replay_handle: "REDACTED_OWNER_ONLY" };
  return { node_id: id, claim, way_of_knowing: "REASONING", base_score: number, final_strength: null, provenance_ref: "REDACTED_OWNER_ONLY", maker_lineage: null, review: null, locator: null,
    stranger_restatement: { check_status: "NOT_SAMPLED" }, defeater_refs: [], defeater_exhaustion_marked: false, disagreement: null, condition_marks: [], abstention: null,
    staleness_state: "FRESH", relevant_as_of: "2026-01-01T00:00:00.000Z" };
}

/** A debate with its story, published as the transition publishes it. */
async function publishedDebate(author: StoryEncryptedOwner, objections: readonly string[] = []): Promise<Debate> {
  const root = await createEncryptedStoryRun(database.pool, author, QUESTION);
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const position = randomUUID();
  const ref = randomUUID();
  const at = new Date();
  const story = StoryBodySchema.parse({ shape_id: "general", short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.",
    paths: [{ position_ref: position, fate: "HELD_UP", line: PATH_LINE, node_refs: [position, POINT] }], change: { text: "What would change it.", node_refs: [position] } },
    why: { reasons: [{ text: "A paragraph.", node_refs: [position] }] }, long: { sections: ["One", "Two", "Three"].map((title) => ({ title, paragraphs: [{ text: "A paragraph.", node_refs: [position] }] })) }, reviewer_note: null });
  expect(await new StoryRepository(database.pool).insert({ runId: root, answerId, answerVersion: 1, outcome: "READY", failureCode: null, shapeId: "general", packVersion: "2026-09-26.1", packFingerprint: "f".repeat(64),
    storytellerLineage: { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" }, checkerLineage: { maker: "maker-b", model_id: "model-b", transport: "openai-compatible-http", provider_ref: "provider:b" },
    rounds: 1, artifactRefs: [randomUUID()], body: story, reservation: null, verdictBasis: null, pointNumbers: null, languageTag: "en", storytellerRepairs: 0 })).toBe("INSERTED");
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(), question: QUESTION,
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [], residual_objections: [...objections], reversal_point: "none",
      as_of: at.toISOString(), nodes: [node(POINT, "Queues at the pier run long at rush hour.")], edges: [], tree_included: true },
    story_short: { headline: story.short.headline, summary: story.short.summary, confidence: story.short.confidence, paths: story.short.paths, change: story.short.change, reviewer_note: null } });
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(snapshot);
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  return { root, ref, position };
}

const contractOf = (packet: PromptPacket): string => readPromptFrame({ messages: packet.messages.slice(0, 2) }).contractId;
const isRewriteWriter = (packet: PromptPacket): boolean => /^path-rewrite\.(?:writer\.v[345]|climb-writer\.v1)$/u.test(contractOf(packet));
/** The dig's own rewrite asks the v5 writer; a level above it asks a climb's writer. */
const isOwnWriter = (packet: PromptPacket): boolean => contractOf(packet) === "path-rewrite.writer.v5";
const isClimbWriter = (packet: PromptPacket): boolean => isRewriteWriter(packet) && !isOwnWriter(packet);
let texts = 0;

/**
 * The world's AIs behind the real gateway, each call charged on its own seam: Haiku writes, GLM checks. `rewriteCheckUnusable`: while it says
 * so, every reply to the rewrite's checker is unusable. `rewriteCheckOverLine`: while it says so, the 100K line refuses every call to a dig's
 * own rewrite's checker before anything is sent, as the rewrite's guard does on a packet over the line (that checker is never asked).
 * `beforeReply`: runs as each call reaches its vendor, before it is answered. Any call of the one check is answered and recorded, so a test
 * sees that none came.
 */
function vendors(script: Readonly<{ rewriteCheckUnusable?: () => boolean; rewriteCheckOverLine?: () => boolean; beforeReply?: (packet: PromptPacket) => Promise<void> }> = {},
  logged: Logged = [], privateCopyOffered = true) {
  const sent: PromptPacket[] = [];
  const checks: PromptPacket[] = [];
  const guard = () => new CostEnvelopeGuard({ store: new PostgresModelSpendStore(runner), policy: { perRunCeilingMicros: 250_000, closingCeilingMicros: 440_000, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 100_000 } });
  const gateway = (name: string, model: string, maker: string) => createPostgresProviderGateway(runner, {
    endpoint: "http://fixture/v1", model, maker,
    buildPathRewriteCostEnvelopeSeam: (runId: string) => guard().pathRewriteSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildPathClimbCostEnvelopeSeam: (runId: string) => guard().pathClimbSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildAnswerUpdateCostEnvelopeSeam: (runId: string) => guard().answerUpdateSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildContributionCheckCostEnvelopeSeam: (runId: string) => guard().contributionCheckSeam({ runId, price: PRICE, requireReportedUsage: true }),
    buildPublicReportCostEnvelopeSeam: (runId: string) => guard().publicReportSeam({ runId, price: PRICE, requireReportedUsage: true }),
    fetchImplementation: async (_url, init) => {
      const packet = { messages: (JSON.parse(String(init?.body)) as { messages: PromptPacket["messages"] }).messages };
      sent.push(packet);
      await script.beforeReply?.(packet);
      const contract = contractOf(packet);
      if (contract === "public.dig-check.v1") checks.push(packet);
      const content = contract === "public.dig-check.v1" ? "not json"
        : isChecker(packet) && script.rewriteCheckUnusable?.() === true ? "not json"
        : contract.includes("check") || isChecker(packet) ? SATISFIED
        : contract.startsWith("answer-update.") ? JSON.stringify({ segments: [{ text: `The copy now points to version ${String(++texts)}.`, rests_on: [] }],
          moved: `The answer now weighs what the private dig found, version ${String(texts)}.`, settled: "", still_open: null })
        : contract.startsWith("report.") ? JSON.stringify({ segments: [{ text: `The copy now points to version ${String(++texts)}.`, rests_on: [] }] })
        : fittingRewrite(packet, { line: `Privately: draft ${String(++texts)} of what the pier does for the town.` });
      return new Response(JSON.stringify({ id: `${name}-${String(sent.length)}`, model, choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    }
  });
  // The line on a dig's own rewrite's checker, before the gateway: nothing is sent, nothing is charged.
  const overLine = (inner: ProviderGateway): ProviderGateway => ({ call: async (request) => {
    if (script.rewriteCheckOverLine?.() === true && contractOf(request.packet) === "path-rewrite.checker.v4") {
      throw new TypedDomainError("PATH_REWRITE_INPUT_OVER_LIMIT", "A path-rewrite call stays under 100,000 tokens");
    }
    return inner.call(request);
  } });
  const members = [{ provider: gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic"), providerRef: "ref-haiku", maker: "Anthropic" },
    { provider: overLine(gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI")), providerRef: "ref-glm", maker: "Z.AI" }];
  const targets = [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }];
  const composed = composePathRewrite({ pool: runner, members, targets, privateCopyOffered, log: (event, detail) => { logged.push([event, detail]); } })!;
  return { sent, checks, members, composed, logged };
}
type World = ReturnType<typeof vendors>;

function application(): PostgresPublicationApplication {
  const hasher = { hash: () => "sha256:0" } as never;
  return new PostgresPublicationApplication(new PostgresPublicationRepository(api, hasher), publicationCipher, undefined, undefined, undefined, undefined, null, {
    readUpdates: (ref) => new PostgresPublicDebateRunnerRepository(api).readPageUpdates(ref),
    readReports: (ref) => new PostgresPublicPageRepository(api).readReports(ref),
    readReportOutcomes: (ref) => new PostgresPublicPageRepository(api).readReportOutcomes(ref),
    readOverlay: (ref) => new PostgresPublicReviewRepository(api).readOverlay(ref),
    isHeld: (ref) => new PostgresPublicReviewRepository(api).isHeld(ref)
  });
}
const page = async (ref: string): Promise<PublicDebate> => (await application().readPublicDebate(ref))!;
const allowEverything: PublicationContentCheck = { check: async () => ({ outcome: "ALLOW" }) };
const pageCounts = async ({ publicationRef, digRunId }: Readonly<{ publicationRef: string; digRunId: string }>) => {
  const publication = await application().readPublicationRun(publicationRef);
  return publication === null ? null : readPageCounts(api, { publicationRef, rootRunId: publication.runId, publishedAt: publication.publishedAt, digRunId });
};
/** The page's own sweep, as the API runs it: it copies allowed digs onto the page. */
const pageSweep = () => sweepPublicPage({ pool: api, page: new PostgresPublicPageRepository(api), contributions: new PostgresPublicDebateRunnerRepository(api),
  tree: new PostgresPublicTreeRepository(api), contentCheck: allowEverything, reportContentCheck: allowEverything, pageCounts,
  withPublicationKey: (ref, use) => application().withPublicationKey(ref, use) });

const settledSnapshot = (run: string, world: World, workItemId: string): StoryWriteInput => ownNodes(digSnapshot(run, { resolve: (ref: string) => {
  const member = world.members.find((entry) => entry.providerRef === ref);
  return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef }; }, backups: world.members }, { workItemId }), run);
function ownNodes(snapshot: StoryWriteInput, runId: string): StoryWriteInput {
  const idOf = (name: string) => `${runId.slice(0, 8)}-0000-4000-8000-0000000000${name}`;
  const ids = { yes: idOf("01"), no: idOf("02"), queues: idOf("03"), bridge: idOf("04"), buses: idOf("05") };
  const to = new Map<string, string>(Object.entries(DIG_NODES).map(([name, id]) => [id, ids[name as keyof typeof ids]]));
  return { ...snapshot, nodes: snapshot.nodes.map((entry) => ({ ...entry, nodeId: to.get(entry.nodeId)! })),
    arrows: snapshot.arrows.map((arrow) => ({ ...arrow, sourceNodeId: to.get(arrow.sourceNodeId)!, targetNodeId: to.get(arrow.targetNodeId!)! })),
    verdictBasis: { ...snapshot.verdictBasis, winner_node_id: ids.no, runner_up_node_id: ids.yes } } as StoryWriteInput;
}

const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
const heldApi = () => new PostgresHeldCopyRepository(request);
const store = () => new PostgresHeldCopyRunnerRepository(runner);
const seal = (run: string, carrier: "held_copy.material" | "identity.dig_pick", id: string, value: unknown) =>
  encryptAttestedContentForRun(database.pool, run, carrier as never, id, value).then((sealed) => sealed!);
const rowsOf = async <T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): Promise<T[]> => (await database.pool.query<T>(sql, [...params])).rows;
const spentOf = async (runId: string, source: string): Promise<number> => Number((await rowsOf<{ total: string }>(
  "SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend WHERE run_id=$1 AND spend_source=$2", [runId, source]))[0]!.total);
/** What the person pays for a run's calls of one spend source: every charge but those the site took over (0165's call waiver). */
const personOf = async (runId: string, source: string): Promise<number> => Number((await rowsOf<{ total: string }>(
  `SELECT coalesce(sum(spend.charge_micros),0)::text AS total FROM ledger.model_spend AS spend WHERE spend.run_id=$1 AND spend.spend_source=$2
    AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id)`, [runId, source]))[0]!.total);
/** What the person pays for all of a run's calls: every charge but those the site took over. */
const personAllOf = async (runId: string): Promise<number> => Number((await rowsOf<{ total: string }>(
  `SELECT coalesce(sum(spend.charge_micros),0)::text AS total FROM ledger.model_spend AS spend WHERE spend.run_id=$1
    AND NOT EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id)`, [runId]))[0]!.total);
/** The charged attempts of a run the site took over. */
const waivedOf = async (runId: string): Promise<number> => Number((await rowsOf<{ n: string }>(
  "SELECT count(*)::text AS n FROM ledger.model_spend_call_waiver WHERE run_id=$1", [runId]))[0]!.n);
const chargesOf = async (runId: string): Promise<number> => Number((await rowsOf<{ n: string }>("SELECT count(*)::text AS n FROM ledger.model_spend WHERE run_id=$1", [runId]))[0]!.n);
/** A row of the copy's line, opened under the key of the dig that wrote it. */
async function textOfRow(run: string, updateId: string): Promise<string> {
  const row = (await rowsOf<{ content_ciphertext: unknown }>("SELECT content_ciphertext FROM held_copy.line_update WHERE update_id=$1", [updateId]))[0]!;
  const opened = await withRunContentLease(runner, [run], () => decryptContentForRun<{ text: { line: string } } | null>(runner, run, "held_copy.line_update" as never, updateId, row.content_ciphertext as never, null));
  return opened!.text.line;
}
const lineRowsOf = (run: string) => rowsOf<{ update_id: string; parent_run_id: string; position_ref: string; based_on_kind: string; based_on_id: string | null; outcome: string; changed: boolean | null }>(
  `SELECT turn.update_id, turn.parent_run_id, turn.position_ref, written.based_on_kind, written.based_on_id, written.outcome, written.changed
    FROM held_copy.turn AS turn LEFT JOIN held_copy.line_update AS written ON written.update_id = turn.update_id WHERE turn.run_id=$1 ORDER BY turn.climb_step, turn.taken_at`, [run]);
const answersOf = (copyOf: string) => rowsOf<{ update_id: string; run_id: string; answer_seq: number; based_on_update_id: string | null; outcome: string }>(
  "SELECT update_id, run_id, answer_seq, based_on_update_id, outcome FROM held_copy.answer WHERE copy_id=(SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1) ORDER BY answer_seq", [copyOf]);
const finishedMark = async (run: string): Promise<boolean> => (await rowsOf("SELECT 1 FROM held_copy.finished WHERE run_id=$1", [run])).length === 1;
/** 0262: each round's end of a dig's work on the copy, oldest first. */
const endsOf = (run: string) => rowsOf<{ round: number; outcome: string; failure_code: string | null }>(
  "SELECT round, outcome, failure_code FROM held_copy.dig_end WHERE run_id=$1 ORDER BY round", [run]);
/** 0262: the round's give-up clock, as the database keeps it. */
const troubleOf = (run: string) => rowsOf("SELECT round FROM held_copy.trouble WHERE run_id=$1", [run]);
const reviewStep = (debate: Debate, revision: number, action: "HIDE" | "REPUBLISH") => seeded([[`INSERT INTO identity.public_review_event
  (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256) VALUES ($1,$2,$3,$4,$5,$6)`, [debate.ref, revision, action, randomUUID(), randomUUID(), "a".repeat(64)]]]);
/** A review step that changes what the page shows: the team corrects the line of the debate's path, its new words sealed under the page's key. */
async function corrected(debate: Debate, revision: number, pointer: string, text: string): Promise<void> {
  const prepared = await publicationCipher.open(debate.ref, debate.root);
  const content = prepared.encrypt({ text });
  prepared.close();
  await seeded([
    [`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,pointer,text_sha256,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,$2,'CORRECT','SNAPSHOT',$1,$3,$4,$5,$6,$7)`, [debate.ref, revision, pointer, "e".repeat(64), randomUUID(), randomUUID(), "f".repeat(64)]],
    [`INSERT INTO identity.public_review_correction (publication_ref,revision,piece_kind,piece_id,pointer,content_ciphertext)
      VALUES ($1,$2,'SNAPSHOT',$1,$3,$4::jsonb)`, [debate.ref, revision, pointer, JSON.stringify(content)]]]);
}
const lineCorrected = (debate: Debate, revision: number, text: string) => corrected(debate, revision, "/story_short/paths/0/line", text);
/** Every read of a turn of this kind fails (a turn taken, then not read back), until restored. */
function turnReadsFail(kind: "CLIMB" | "DIG") {
  const original = PostgresHeldCopyRunnerRepository.prototype.readTurn;
  return vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "readTurn").mockImplementation(async function (this: PostgresHeldCopyRunnerRepository, updateId: string) {
    const turn = await original.call(this, updateId);
    if (turn?.kind === kind) throw new Error("turn unread");
    return turn;
  });
}
/** The dig's current round's give-up clock set back by `ago` (a Postgres interval), as if its first failed try had been that long ago. */
async function troubleSince(run: string, ago: string): Promise<void> {
  await database.pool.query("DELETE FROM held_copy.trouble WHERE run_id=$1", [run]);
  await database.pool.query(`INSERT INTO held_copy.trouble (run_id, round, copy_id, owner_ref, first_failed_at)
    SELECT dig.dig_run_id, COALESCE((SELECT max(reopen.round) FROM held_copy.reopen AS reopen WHERE reopen.run_id = dig.dig_run_id), 0), dig.copy_id, dig.owner_ref,
      now() - $2::interval FROM held_copy.dig AS dig WHERE dig.dig_run_id = $1`, [run, ago]);
}
const takenDown = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
/** The API's ports of the copy, as main.ts composes them, on the person's request login and the API's system login. */
const copyPorts = () => privateCopyPortsOf({ offered: true, pool: request, systemTarget: api, readPublicDebate: (ref) => application().readPublicDebate(ref),
  readPublicDebateAsOf: (ref, asOf, added) => application().readPublicDebateAsOf(ref, asOf, added),
  readPublicPageForDig: (ref, view) => application().readPublicPageForDig(ref, view), isUnderReview: (ref) => application().isUnderReview(ref) });

/**
 * The page as anyone sees it and everything the page, its sweep, its list, its card states, "ongoing" and its counts read: the page read
 * whole, the public list, the card states, the tree's ongoing mark, and every row of the shared lines, the page's copies, the contributions,
 * the checks and the main answer's versions for this debate or any dig of a copy of it. Compared as text, before and after.
 */
async function everythingShared(debate: Debate): Promise<string> {
  const copyDigs = "(SELECT dig.dig_run_id FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id WHERE copy.publication_ref = $1)";
  const shared = {
    page: await page(debate.ref),
    list: await rowsOf("SELECT * FROM serve.read_public_listing(500,0)", []),
    ongoing: await rowsOf("SELECT identity.public_tree_ongoing($1) AS ongoing", [debate.ref]),
    cards: [await rowsOf("SELECT identity.read_public_card_state($1,$2) AS state", [debate.ref, publicAddedPathRefOf("w")!]), await rowsOf("SELECT identity.read_public_cards($1) AS cards", [debate.ref])],
    turns: await rowsOf(`SELECT * FROM identity.path_update_turn WHERE parent_run_id = $2 OR run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref, debate.root]),
    rows: await rowsOf(`SELECT update_id, run_id, outcome FROM identity.path_update WHERE parent_run_id = $2 OR run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref, debate.root]),
    pageRows: await rowsOf("SELECT update_seq, update_id, kind, dig_run_id FROM identity.public_debate_update WHERE publication_ref = $1 ORDER BY update_seq", [debate.ref]),
    contributions: await rowsOf(`SELECT dig_run_id, outcome FROM identity.public_contribution WHERE publication_ref = $1 OR dig_run_id IN ${copyDigs} ORDER BY dig_run_id`, [debate.ref]),
    checks: await rowsOf(`SELECT dig_run_id, round, verdict FROM dig_check.verdict WHERE dig_run_id IN ${copyDigs} ORDER BY 1, 2`, [debate.ref]),
    answers: await rowsOf(`SELECT update_id, trigger_run_id FROM identity.main_answer_update WHERE run_id = $2 OR trigger_run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref, debate.root]),
    goneAnswers: await rowsOf(`SELECT update_id FROM identity.public_answer_update WHERE publication_ref = $1 OR run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref]),
    climbs: await rowsOf(`SELECT dig_run_id FROM identity.public_climb_done WHERE dig_run_id IN ${copyDigs}`, [debate.ref]),
    // What the private lane, the public lane's input, the suggestions, 0153's mark and the story would write for a run that fell to them.
    rewrites: await rowsOf(`SELECT rewrite_id, run_id FROM identity.path_rewrite WHERE parent_run_id = $2 OR run_id IN ${copyDigs} ORDER BY rewrite_id`, [debate.ref, debate.root]),
    publicInputs: await rowsOf(`SELECT dig_run_id FROM identity.public_dig_input WHERE dig_run_id IN ${copyDigs} ORDER BY 1`, [debate.ref]),
    suggestions: await rowsOf(`SELECT set_id, run_id FROM identity.path_suggestions WHERE debate_run_id = $2 OR run_id IN ${copyDigs} ORDER BY set_id`, [debate.ref, debate.root]),
    settled: await rowsOf(`SELECT run_id FROM identity.dig_tree_settled WHERE run_id IN ${copyDigs} ORDER BY 1`, [debate.ref]),
    stories: await rowsOf(`SELECT story_id, run_id FROM serve.answer_story WHERE run_id = $2 OR run_id IN ${copyDigs} ORDER BY story_id`, [debate.ref, debate.root])
  };
  return JSON.stringify(shared);
}

/**
 * What the dig's AIs read, as the API's Start seals it for a dig of a copy: the page as it reads now (the copy's moment), with the copy's own rows
 * on it: each path at its newest text on the copy, and each earlier dig of the copy with its own paths.
 */
async function copyMaterialOf(debate: Debate, run: string, card?: Readonly<{ place: string; text: string }>): Promise<PublicMaterial> {
  const base = publicMaterialOf(await page(debate.ref), { now: new Date(), ...(card === undefined ? {} : { card }) });
  const paths = base.paths.map((path) => ({ ...path }));
  const digs = [...base.digs];
  const line = (await store().readLine(run)) ?? [];
  const earlier = await rowsOf<{ dig_run_id: string; position_ref: string; dig_level: number }>(
    "SELECT dig_run_id, position_ref, dig_level FROM held_copy.dig WHERE copy_id=(SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1) AND dig_run_id<>$1 ORDER BY dig_order", [run]);
  for (const dig of earlier) {
    const own = line.find((entry) => entry.run_id === dig.dig_run_id && entry.kind === "DIG" && entry.state === "READY");
    const input = await readHeldInput(runner, dig.dig_run_id);
    if (own === undefined || input === null) continue;
    const opened = await withRunContentLease(runner, [dig.dig_run_id], () => decryptContentForRun<{ text: { line: string; summary: string; fate: "HELD_UP" } } | null>(runner, dig.dig_run_id,
      "held_copy.line_update" as never, own.update_id, own.content as never, null)).then((value) => value!);
    digs.push({ ref: own.update_id, parent_ref: null, position_ref: dig.position_ref, level: dig.dig_level, contributed_at: new Date(own.recorded_at!).toISOString(),
      line: opened.text.line, summary: opened.text.summary, fate: opened.text.fate, what_changed: [],
      paths: input.digPaths.map((path) => ({ ref: path.positionRef, story_line: path.statement, story_fate: "SET_ASIDE" as const, line: path.statement, summary: null, fate: "SET_ASIDE" as const,
        written_at: null, points: path.points.map((point) => ({ id: point.id, text: point.text, on_id: point.onId, side: point.side, disputed: point.disputed })), extracts: [] })) });
  }
  for (const entry of line) {
    if (entry.state !== "READY" || entry.content === null) continue;
    const opened = await withRunContentLease(runner, [entry.run_id], () => decryptContentForRun<{ text: { line: string; summary: string; fate: "HELD_UP" } } | null>(runner, entry.run_id,
      "held_copy.line_update" as never, entry.update_id, entry.content as never, null)).then((value) => value!);
    const path = paths.find((candidate) => candidate.ref === entry.position_ref) ?? digs.flatMap((dig) => dig.paths).find((candidate) => candidate.ref === entry.position_ref);
    if (path !== undefined) Object.assign(path, { line: opened.text.line, summary: opened.text.summary, fate: opened.text.fate, written_at: new Date(entry.recorded_at!).toISOString() });
  }
  return { ...base, paths, digs };
}

type Place = Readonly<{ parentRunId?: string; positionRef?: string; card?: Readonly<{ place: string; text: string }> }>;
/**
 * A dig kept private, as the API's Start will start it: a run made as a dig, joined to the person's copy, its picks kept (typed), what its
 * AIs read sealed under its key; then its own debate settles and the runner's after-settle branch runs. `beforeSettle` runs between the two.
 */
async function heldDig(digger: StoryEncryptedOwner, debate: Debate, world: World, place: Place = {},
  beforeSettle?: (run: string) => Promise<void>): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, digger, "Would winter ridership fill it?");
  await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [run, digger.ownerRef]]]);
  const positionRef = place.positionRef ?? debate.position;
  expect((await asOwner(digger, () => heldApi().joinDig({ ownerRef: digger.ownerRef, publicationRef: debate.ref, digRunId: run, parentRunId: place.parentRunId ?? debate.root,
    parentUpdateId: null, positionRef }))).outcome).toBe("JOINED");
  const pick = await seal(run, "identity.dig_pick", "1", { text: "My own view: tourists keep it full." });
  expect(await asOwner(digger, () => heldApi().recordPicks(digger.ownerRef, run, [{ kind: "OWN_VIEW", suggestion_id: null, place: `path:${positionRef}`, author: "PERSON_OWN_VIEW",
    content: pick.envelope, attestation: pick.attestation.toString("hex") }], false))).toBe("RECORDED");
  const materialId = randomUUID();
  const material = await seal(run, "held_copy.material", materialId, await copyMaterialOf(debate, run, place.card));
  const revision = (await asOwner(digger, () => heldApi().readOwnTextRevision(digger.ownerRef, run)))!;
  expect(await asOwner(digger, () => heldApi().recordMaterial(digger.ownerRef, materialId, run, material, revision))).toBe("RECORDED");
  await beforeSettle?.(run);
  const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId))).toBe(true);
  return run;
}

/** A run made as a dig and joined to the person's copy, with its picks and what its AIs read, before its own debate ends. */
async function joinedHeldDig(digger: StoryEncryptedOwner, debate: Debate, material?: unknown): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, digger, "Would winter ridership fill it?");
  await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [run, digger.ownerRef]]]);
  expect((await asOwner(digger, () => heldApi().joinDig({ ownerRef: digger.ownerRef, publicationRef: debate.ref, digRunId: run, parentRunId: debate.root,
    parentUpdateId: null, positionRef: debate.position }))).outcome).toBe("JOINED");
  const pick = await seal(run, "identity.dig_pick", "1", { text: "My own view: tourists keep it full." });
  expect(await asOwner(digger, () => heldApi().recordPicks(digger.ownerRef, run, [{ kind: "OWN_VIEW", suggestion_id: null, place: `path:${debate.position}`, author: "PERSON_OWN_VIEW",
    content: pick.envelope, attestation: pick.attestation.toString("hex") }], false))).toBe("RECORDED");
  const materialId = randomUUID();
  const sealed = await seal(run, "held_copy.material", materialId, material ?? await copyMaterialOf(debate, run));
  const revision = (await asOwner(digger, () => heldApi().readOwnTextRevision(digger.ownerRef, run)))!;
  expect(await asOwner(digger, () => heldApi().recordMaterial(digger.ownerRef, materialId, run, sealed, revision))).toBe("RECORDED");
  return run;
}
/** The dig as a path debate of one path, b1, whose answer so far is READY: what its run stored of its result. */
async function oneReadyPath(run: string): Promise<void> {
  const artifactId = randomUUID();
  await new LedgerRepository(database.pool).appendRawArtifact({
    artifactId, attemptId: randomUUID(), runId: run, providerRef: "provider:house-a", provider: "test-layer", model: "model:house-a",
    maker: "house-a", modelVersion: "model:house-a", rawText: "{}", metadata: {}, parseStatus: "PARSED",
    inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64)
  });
  const node = (writer: Parameters<Parameters<GraphRepository["withGraphWrite"]>[1]>[0], text: string, parent: string | null) => writer.addNode({
    runId: run, claimType: "unknown", generationStatus: "complete", pathStatus: "active", explorationDecision: "continue", wayOfKnowing: "REASONING",
    locator: null, valueLaden: false, statementText: text, parentNodeId: parent, childKind: parent === null ? null : "support", siblingOrdinal: parent === null ? 0 : 1, provenanceRef: artifactId });
  const root = await new GraphRepository(database.pool).withGraphWrite(run, async (writer) => {
    const top = await node(writer, "Yes: tourists keep the second pier full all year.", null);
    await node(writer, "Summer ferries already run full.", top);
    return top;
  });
  const results = new PostgresPathResultsRepository(runner);
  expect(await results.writePathRoot({ runId: run, pathId: "b1", rootIndex: 0, rootNodeId: root, maker: "house-a" })).toBe("INSERTED");
  expect(await results.recordPathOutcome({ runId: run, pathId: "b1", outcome: outcomeFixture("READY") })).toBe("RECORDED");
}
/**
 * A run owed a place on its copy: the sweep places it; with nothing sealed for it the round ends at once, UNWRITTEN, and nothing of the copy
 * waits on it (the copy's Delete is not held back); its owner's Try again (the re-open, then the material kept as the route keeps it) runs
 * the next round to WRITTEN from its stored result, with no picks (read as typed), its own writer bought once and nothing bought twice.
 */
async function placedThenWritten(owner: StoryEncryptedOwner, debate: Debate, world: ReturnType<typeof vendors>, run: string): Promise<void> {
  const later = () => new Date(Date.now() + 2 * 60_000);
  await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0, now: later });
  expect(world.logged).toContainEqual(["HELD_COPY_DIG_PLACED_BY_SWEEP", { runId: run, outcome: "JOINED" }]);
  await alarmsWhile(async () => { await advanceHeldDig(world.composed.publicTree, run); });
  expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_MATERIAL_UNREAD" }]);
  const copyId = (await store().readDig(run))!.copy_id;
  expect((await rowsOf<{ running: boolean }>("SELECT held_copy.copy_running($1) AS running", [copyId]))[0]!.running).toBe(false);
  expect(await asOwner(owner, () => heldApi().readOwnPage(owner.ownerRef, debate.ref))).toMatchObject({ ends: [{ run_id: run, ended: true, reopenable: true }],
    delete_target: run });
  expect(world.sent.filter(isRewriteWriter)).toEqual([]);
  // Try again: re-opened, then what its AIs read kept as the route keeps it.
  expect(await asOwner(owner, () => heldApi().reopenDig(owner.ownerRef, debate.ref, run))).toBe("REOPENED");
  const materialId = run.toLowerCase();
  const material = await seal(run, "held_copy.material", materialId, await copyMaterialOf(debate, run));
  const revision = (await asOwner(owner, () => heldApi().readOwnTextRevision(owner.ownerRef, run)))!;
  expect(await asOwner(owner, () => heldApi().recordMaterial(owner.ownerRef, materialId, run, material, revision))).toBe("RECORDED");
  expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
  expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_MATERIAL_UNREAD" }, { round: 1, outcome: "WRITTEN", failure_code: null }]);
  expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
  expect(world.sent.filter(isOwnWriter)).toHaveLength(1);
  const sent = world.sent.length;
  expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
  expect(world.sent.length).toBe(sent);
}

/** The team alarm lines written while `use` runs. */
async function alarmsWhile(use: () => Promise<void>): Promise<Array<Record<string, unknown>>> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    await use();
    return warn.mock.calls.map(([line]) => { try { return JSON.parse(String(line)) as Record<string, unknown>; } catch { return {}; } })
      .filter((line) => line.kind === TEAM_ALARM_KIND);
  } finally {
    warn.mockRestore();
  }
}

/** Every sweep of the public lane, on the page and in the runner, as they run in production. */
async function everySweep(world: World): Promise<void> {
  await pageSweep();
  await sweepPublicTree({ ...world.composed.publicTree, staleMs: 0 });
  await pageSweep();
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-private-copy-runner-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  const cipher = new ContentCipher(runKeys);
  configureContentEncryption(database.pool, cipher);
  logins = await provisionRlsLogins(database);
  api = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  configureContentEncryption(api, cipher);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, cipher);
  request = logins.apiPools().runtime;
  if (contentCipherFor(request) === undefined) configureContentEncryption(request, cipher);
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end()]);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("a dig kept private lands on the person's own copy of the public debate, and nowhere else", () => {
  it("a first private dig writes its rewrite and the copy's main answer only on the copy, paid by the digger, with no check; the page and everything it reads stay as they were", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const before = await everythingShared(debate);
    const world = vendors();
    const run = await heldDig(bo, debate, world);
    // The dig's own rewrite, step 0 of the copy's line, on the page's text as of the copy's moment.
    const own = pathUpdateIdOf(run, 0);
    expect(await lineRowsOf(run)).toEqual([{ update_id: own, parent_run_id: debate.root, position_ref: debate.position, based_on_kind: "PAGE", based_on_id: null, outcome: "READY", changed: true }]);
    expect(await textOfRow(run, own)).toContain("Privately: draft");
    // The path hangs from the debate itself: the copy's main answer is next, its first version on the page's answer.
    expect(await answersOf(run)).toEqual([expect.objectContaining({ run_id: run, answer_seq: 1, based_on_update_id: null, outcome: "READY" })]);
    // A debate that never had an end game: the version is its text alone, no part beside it.
    expect((await database.pool.query("SELECT part FROM core.path_result_part WHERE run_id=$1", [run])).rows).toEqual([]);
    expect(await finishedMark(run)).toBe(true);
    // 0262: how its round ended, which its owner reads.
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "WRITTEN", failure_code: null }]);
    // The writer read the page's path as the copy holds it.
    expect(world.sent.filter(isOwnWriter).map((packet) => JSON.stringify(packet.messages)).join("")).toContain(PATH_LINE);
    // The digger pays for the rewrite and the main answer on the never-walled seams; no check is asked or paid; the author's run pays nothing.
    expect(await spentOf(run, "PATH_CLIMB")).toBeGreaterThan(0);
    expect(await spentOf(run, "ANSWER_UPDATE")).toBeGreaterThan(0);
    expect(await spentOf(run, "CONTRIBUTION_CHECK")).toBe(0);
    expect(await chargesOf(debate.root)).toBe(0);
    expect(world.checks).toEqual([]);
    // The page's sweep and the public tree's sweep run as in production: nothing of the copy reaches what they read or write.
    await everySweep(world);
    expect(await everythingShared(debate)).toBe(before);
    expect(world.checks).toEqual([]);
    // A held dig buys no first debate's suggestions: it is a dig, with no path on its pick set.
    const asked = world.sent.length;
    await runFirstDebateSuggestions(world.composed.settings, settledSnapshot(run, world, "item-held"));
    expect(world.sent.length).toBe(asked);
    // The held sweep finds nothing owed: the dig is finished, and nothing is asked again.
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect(world.sent.length).toBe(asked);
  }, 300_000);

  it("a second private dig on the same path builds on the first: its base is the copy's newest text, its material holds the first one's rows, its answer the first one's version", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const before = await everythingShared(debate);
    const world = vendors();
    const first = await heldDig(bo, debate, world);
    const firstRow = pathUpdateIdOf(first, 0);
    const firstText = await textOfRow(first, firstRow);
    const asked = world.sent.length;
    const second = await heldDig(bo, debate, world);
    // Its own rewrite is written on the first one's row, the copy's newest text of the path.
    expect(await lineRowsOf(second)).toEqual([{ update_id: pathUpdateIdOf(second, 0), parent_run_id: debate.root, position_ref: debate.position, based_on_kind: "HELD",
      based_on_id: firstRow, outcome: "READY", changed: true }]);
    expect(world.sent.slice(asked).filter(isOwnWriter).map((packet) => JSON.stringify(packet.messages)).join("")).toContain(firstText);
    // What its AIs read holds the first dig's rows: its path at the first one's text, and the first dig with its own paths.
    const material = (await openHeldMaterial(runner, second))!;
    expect(material.paths.find((path) => path.ref === debate.position)?.line).toBe(firstText);
    expect(material.digs.map((dig) => dig.ref)).toEqual([firstRow]);
    // The copy's main answer: the second version on the first.
    const answers = await answersOf(second);
    expect(answers.map((answer) => [answer.run_id, answer.answer_seq, answer.outcome])).toEqual([[first, 1, "READY"], [second, 2, "READY"]]);
    expect(answers[1]!.based_on_update_id).toBe(answers[0]!.update_id);
    expect(await finishedMark(second)).toBe(true);
    await everySweep(world);
    expect(await everythingShared(debate)).toBe(before);
    expect(world.checks).toEqual([]);
  }, 300_000);

  it("a dig under a place a private dig found climbs through that private dig on the copy, then writes the copy's main answer", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const before = await everythingShared(debate);
    const world = vendors();
    const above = await heldDig(bo, debate, world);
    const found = (await readHeldInput(runner, above))!.digPaths[0]!.positionRef;
    const asked = world.sent.length;
    const under = await heldDig(bo, debate, world, { parentRunId: above, positionRef: found });
    expect((await store().readDig(under))).toMatchObject({ parent_kind: "HELD", parent_run_id: above, dig_level: 2 });
    // Its own rewrite of the place the dig above found, then the climb: the path of the debate that dig was dug from, written on that dig's row.
    expect(await lineRowsOf(under)).toEqual([
      { update_id: pathUpdateIdOf(under, 0), parent_run_id: above, position_ref: found, based_on_kind: "PAGE", based_on_id: null, outcome: "READY", changed: true },
      { update_id: pathUpdateIdOf(under, 1), parent_run_id: debate.root, position_ref: debate.position, based_on_kind: "HELD", based_on_id: pathUpdateIdOf(above, 0), outcome: "READY", changed: true }]);
    expect(world.sent.slice(asked).filter(isClimbWriter)).toHaveLength(1);
    expect(world.sent.slice(asked).filter(isClimbWriter).map((packet) => JSON.stringify(packet.messages)).join("")).toContain(await textOfRow(above, pathUpdateIdOf(above, 0)));
    const answers = await answersOf(under);
    expect(answers.map((answer) => [answer.run_id, answer.answer_seq])).toEqual([[above, 1], [under, 2]]);
    expect(await finishedMark(under)).toBe(true);
    expect(await spentOf(under, "PATH_CLIMB")).toBeGreaterThan(0);
    expect(await spentOf(under, "ANSWER_UPDATE")).toBeGreaterThan(0);
    expect(await spentOf(under, "CONTRIBUTION_CHECK")).toBe(0);
    await everySweep(world);
    expect(await everythingShared(debate)).toBe(before);
    expect(world.checks).toEqual([]);
  }, 300_000);

  it("a runner stopped mid-climb: the held sweep goes on from the rows there, buys nothing already answered, and charges nothing once it is done", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const above = await heldDig(bo, debate, vendors());
    const found = (await readHeldInput(runner, above))!.digPaths[0]!.positionRef;
    // The climb's checker cannot answer: the dig's own rewrite is written, the level above is kept for a later try (nothing stored), and
    // the runner stops there.
    let stopped = true;
    const logged: Logged = [];
    const failing: World = vendors({ rewriteCheckUnusable: () => stopped && failing.sent.some(isClimbWriter) }, logged);
    const under = await heldDig(bo, debate, failing, { parentRunId: above, positionRef: found });
    expect((await lineRowsOf(under)).map((row) => row.outcome)).toEqual(["READY", null]);
    expect(await finishedMark(under)).toBe(false);
    expect(logged.filter(([event]) => event === "PATH_CLIMB_DELAYED").map(([, detail]) => detail.runId)).toEqual([under]);
    const ownCharges = await rowsOf<{ n: string }>("SELECT count(*)::text AS n FROM ledger.ledger_entry WHERE run_id=$1 AND subject_item_id LIKE $2",
      [under, `path-climb:${pathUpdateIdOf(under, 0)}%`]);
    // A new runner (nothing in its memory) picks it up from the store: the dig's own rewrite is walked free, the climb's written draft is
    // checked again (never written again), then the main answer.
    stopped = false;
    const resumed = vendors();
    expect(await sweepHeldCopies({ ...resumed.composed.publicTree, staleMs: 0 })).toEqual({ listed: 1, advanced: 1 });
    expect((await lineRowsOf(under)).map((row) => row.outcome)).toEqual(["READY", "READY"]);
    expect(await finishedMark(under)).toBe(true);
    expect(resumed.sent.filter(isOwnWriter)).toHaveLength(0);
    expect(resumed.sent.filter(isClimbWriter)).toHaveLength(0);
    expect(await rowsOf<{ n: string }>("SELECT count(*)::text AS n FROM ledger.ledger_entry WHERE run_id=$1 AND subject_item_id LIKE $2",
      [under, `path-climb:${pathUpdateIdOf(under, 0)}%`])).toEqual(ownCharges);
    expect((await answersOf(under)).map((answer) => answer.run_id)).toEqual([above, under]);
    // Once done, nothing is listed or bought again.
    const charges = await chargesOf(under);
    const sent = resumed.sent.length;
    expect(await sweepHeldCopies({ ...resumed.composed.publicTree, staleMs: 0 })).toEqual({ listed: 0, advanced: 0 });
    expect(await advanceHeldDig(resumed.composed.publicTree, under)).toBe("FINISHED");
    expect(resumed.sent.length).toBe(sent);
    expect(await chargesOf(under)).toBe(charges);
    expect(resumed.checks).toEqual([]);
  }, 300_000);

  it("hidden for a review while its rewrite is being written: nothing is written during the hide, nothing fails and no clock starts; put back, it finishes and nothing is bought twice", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const logged: Logged = [];
    // The team hides the debate while the dig's own writer is answering.
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } }, logged);
    const run = await heldDig(bo, debate, world);
    expect((await store().readDig(run))?.state).toBe("UNDER_REVIEW");
    // The writer's and the checker's calls were made and paid; their row is not written, and the dig neither failed nor ended.
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual([null]);
    expect(await answersOf(run)).toEqual([]);
    expect(await endsOf(run)).toEqual([]);
    expect(await finishedMark(run)).toBe(false);
    expect(await troubleOf(run)).toEqual([]);
    expect(logged.filter(([event]) => event === "HELD_COPY_DIG_WAITS_FOR_REVIEW").map(([, detail]) => detail.runId)).toContain(run);
    expect(logged.filter(([event]) => event === "HELD_COPY_DIG_DELAYED" || event === "HELD_COPY_DIG_ENDED_UNWRITTEN")).toEqual([]);
    const paid = await chargesOf(run);
    const paidSteps = await spentOf(run, "PATH_CLIMB");
    const asked = world.sent.length;
    // While the review lasts the held sweep buys nothing and writes nothing, however often it passes.
    for (let pass = 0; pass < 2; pass += 1) await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect(world.sent.length).toBe(asked);
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual([null]);
    expect(await troubleOf(run)).toEqual([]);
    // Put back: the dig goes on from what is paid. Nothing the dig read changed, so the writer's and the checker's answers are replayed
    // free and only the main answer is bought.
    await reviewStep(debate, 2, "REPUBLISH");
    expect((await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 })).advanced).toBe(1);
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect((await answersOf(run)).map((answer) => answer.outcome)).toEqual(["READY"]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "WRITTEN", failure_code: null }]);
    expect(world.sent.filter(isOwnWriter)).toHaveLength(1);
    expect(world.sent.slice(asked).filter(isRewriteWriter)).toEqual([]);
    // The checker's answer too was replayed, never asked again.
    expect(world.sent.filter((packet) => isChecker(packet))).toHaveLength(1);
    expect(world.sent.slice(asked).filter((packet) => isChecker(packet))).toEqual([]);
    // Exactly: the rewrite's charges are what they were, and the only new charges are the main answer's calls just sent.
    expect(await spentOf(run, "PATH_CLIMB")).toBe(paidSteps);
    expect(world.sent.length - asked).toBeGreaterThan(0);
    expect(await chargesOf(run)).toBe(paid + (world.sent.length - asked));
    expect(await waivedOf(run)).toBe(0);
    expect(world.checks).toEqual([]);
  }, 300_000);

  it("a review that changed the page while the dig waited: its round closes with the review's code, never written from the old text; its Try again seals the page as it reads now", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const logged: Logged = [];
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } }, logged);
    const run = await heldDig(bo, debate, world);
    const first = (await store().readNewestMaterial(run))!;
    const personBefore = await personOf(run, "PATH_CLIMB");
    const paidBefore = Number((await rowsOf<{ n: string }>("SELECT count(*)::text AS n FROM ledger.model_spend WHERE run_id=$1 AND spend_source='PATH_CLIMB' AND charge_micros > 0", [run]))[0]!.n);
    expect(personBefore).toBeGreaterThan(0);
    // The review corrects the line of the path the dig was dug on, then puts the debate back: what the dig's AIs read is out of date.
    await lineCorrected(debate, 2, "Yes: CORRECTED-LINE of the second pier.");
    await reviewStep(debate, 3, "REPUBLISH");
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: first.material_id, reviewed: true });
    const asked = world.sent.length;
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    // Nothing is bought or written from the old material: the turn left with no row is closed with the code, the round ends, re-openable.
    expect(world.sent.length).toBe(asked);
    expect(await lineRowsOf(run)).toEqual([expect.objectContaining({ outcome: "FAILED", changed: null })]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    expect(logged.filter(([event]) => event === "HELD_COPY_DIG_PAGE_REVIEWED").map(([, detail]) => detail.runId)).toEqual([run]);
    const ports = copyPorts();
    expect(await asOwner(bo, () => privateCopyPageOf(ports, bo.ownerRef, debate.ref))).toMatchObject({
      digs: [{ run_ref: run, state: "NOT_WRITTEN", code: "HELD_COPY_PAGE_REVIEWED", can_retry: true }] });
    // The sweep deleted the page text the dig kept (it was read before the review), with its drop record (0269).
    expect(await rowsOf("SELECT kind, reason FROM held_copy.material_drop WHERE run_id=$1", [run])).toEqual([{ kind: "FIRST", reason: "PAGE_REVIEWED" }]);
    // Try again: what its AIs read is kept again from the page as it reads now, then the dig is re-opened.
    expect(await asOwner(bo, () => privateCopyRetry(ports, { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    const fresh = (await store().readNewestMaterial(run))!;
    expect(fresh).toMatchObject({ fresh: false, reviewed: false });
    expect(fresh.material_id).not.toBe(first.material_id);
    expect(await rowsOf("SELECT 1 FROM held_copy.material WHERE run_id=$1", [run])).toHaveLength(1);
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED", "READY"]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" },
      { round: 1, outcome: "WRITTEN", failure_code: null }]);
    // The new round's writer read the page as it reads now: the corrected line, never the old one. The one step whose answer came during
    // the hide was written on the old line, so it is bought again on the person's Try again (a step whose words the review left as they
    // were is replayed from the record instead).
    const writers = world.sent.filter(isOwnWriter).map((packet) => JSON.stringify(packet.messages));
    expect(writers).toHaveLength(2);
    expect(writers[0]).toContain(PATH_LINE);
    expect(writers[1]).toContain("CORRECTED-LINE");
    expect(writers[1]).not.toContain(PATH_LINE);
    // The step bought again is the site's (0165's call waiver): the earlier round's paid calls are taken over, so the person pays for the
    // step once, as before the review, and the site carries the repeat.
    // Exactly the earlier round's paid calls of the step (its writer and its checker) are waived, for exactly what the person paid for them.
    expect(await waivedOf(run)).toBe(paidBefore);
    expect(Number((await rowsOf<{ total: string }>(`SELECT coalesce(sum(spend.charge_micros),0)::text AS total FROM ledger.model_spend AS spend
      JOIN ledger.model_spend_call_waiver AS waiver ON waiver.attempt_id = spend.attempt_id WHERE spend.run_id=$1`, [run]))[0]!.total)).toBe(personBefore);
    expect(await personOf(run, "PATH_CLIMB")).toBe(personBefore);
    expect(await spentOf(run, "PATH_CLIMB")).toBeGreaterThan(personBefore);
    // The round the review ended used up none of the person's retries.
    expect((await rowsOf<{ used: number }>("SELECT held_copy.retries_used($1, 2::smallint) AS used", [run]))[0]!.used).toBe(0);
  }, 300_000);

  it("while only the team may ask, Try again on a private dig is refused to a person outside it, and the dig stays as it is; the team's goes on; open to her again, hers runs", async () => {
    const team: string[] = [];
    /** A private dig a review ended, with its owner's Try again pressed through the site's own route. */
    const stopped = async () => {
      const [ana, owner] = [await account(), await account()];
      const debate = await publishedDebate(ana);
      let hidden = false;
      const world = vendors({ beforeReply: async (packet) => {
        if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
      } });
      const run = await heldDig(owner, debate, world);
      await lineCorrected(debate, 2, "Yes: CORRECTED-LINE of the second pier.");
      await reviewStep(debate, 3, "REPUBLISH");
      await advanceHeldDig(world.composed.publicTree, run);
      expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
      const made = testHttpIdentity(`private-copy-closed-${randomUUID()}`);
      const identity = Object.freeze({ ...made, authenticated: Object.freeze({ ...made.authenticated, userId: owner.userId, ownerRef: owner.ownerRef,
        session: Object.freeze({ ...made.authenticated.session, asker_id: `owner:${owner.ownerRef}` }) }) });
      await persistLiveSession(database.pool, identity);
      const site = buildApi({ application: { readRunAnswer: async () => null } as unknown as ApiOptions["application"], sessions: testSessionApplication([identity]),
        allowedOrigin: TEST_APP_ORIGIN, privateCopy: copyPorts(), previewProviderTestConfig: PREVIEW, previewTeamUserIds: team });
      const press = async () => {
        const answer = await site.inject({ method: "POST", url: `/v1/account/private-copies/${debate.ref}/digs/${run}/retry`, headers: testSessionHeaders(identity, true) });
        return [answer.statusCode, answer.json() as unknown];
      };
      /** The dig's rounds, what it wrote, what its AIs read, and every AI call asked or charged for it. */
      const kept = async () => ({ asked: world.sent.length, charges: await chargesOf(run), ends: await endsOf(run), lines: await lineRowsOf(run),
        material: await store().readNewestMaterial(run), reopened: await rowsOf("SELECT * FROM held_copy.reopen WHERE run_id=$1", [run]) });
      const runsToItsEnd = async () => {
        const before = await kept();
        expect(await press()).toEqual([202, { state: "REOPENED" }]);
        expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
        expect((await endsOf(run)).at(-1)).toEqual({ round: 1, outcome: "WRITTEN", failure_code: null });
        expect(world.sent.length).toBeGreaterThan(before.asked);
      };
      return { owner, press, kept, runsToItsEnd, runner: () => advanceHeldDig(world.composed.publicTree, run) };
    };
    const [bo, mia] = [await stopped(), await stopped()];
    team.push(mia.owner.userId);
    const before = await bo.kept();
    const answer = await bo.press();
    await bo.runner();
    expect({ answer, after: await bo.kept() }).toEqual({ answer: [403, { error: "PREVIEW_TEAM_ONLY", message: "PREVIEW_TEAM_ONLY" }], after: before });
    await mia.runsToItsEnd();
    team.push(bo.owner.userId);
    await bo.runsToItsEnd();
  }, 300_000);

  it("a review that changed nothing the dig reads: its Try again finds the page says the same, seals nothing, and replays what was paid", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } });
    const run = await heldDig(bo, debate, world);
    const first = (await store().readNewestMaterial(run))!;
    // A report the page does not show is hidden: a review step that can change text, but nothing the dig reads changed.
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,2,'HIDE_REPORT','REPORT',$2,$3,$4,$5)`, [debate.ref, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
    await reviewStep(debate, 3, "REPUBLISH");
    // Ended by the dig's own pass, before the sweep could delete its page text: the Try again compares, as it does after a review.
    await advanceHeldDig(world.composed.publicTree, run);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    const asked = world.sent.length;
    const ports = copyPorts();
    expect(await asOwner(bo, () => privateCopyRetry(ports, { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    // No fresh material: the page was checked and found the same; the material counts as read now.
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: first.material_id, fresh: false, reviewed: false });
    expect(await rowsOf("SELECT 1 FROM held_copy.fresh_material WHERE run_id=$1", [run])).toEqual([]);
    expect(await rowsOf("SELECT 1 FROM held_copy.material_check WHERE run_id=$1", [run])).toHaveLength(1);
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED", "READY"]);
    // The writer's and the checker's answers are replayed; only the main answer is bought.
    expect(world.sent.slice(asked).filter(isRewriteWriter)).toEqual([]);
    expect(world.sent.slice(asked).filter((packet) => isChecker(packet))).toEqual([]);
    expect(await waivedOf(run)).toBe(0);
  }, 300_000);

  it("the sweep deletes the page text first, the words the dig's AIs read are the same: its Try again seals the page again, and she pays nothing again for the steps redone", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } });
    const run = await heldDig(bo, debate, world);
    const first = (await store().readNewestMaterial(run))!;
    // The text revision moves (a report the page does not show is hidden), and nothing the dig reads changed.
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,2,'HIDE_REPORT','REPORT',$2,$3,$4,$5)`, [debate.ref, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
    await reviewStep(debate, 3, "REPUBLISH");
    // The sweep comes first: it deletes the page text, then ends the round as reviewed.
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect(await store().readNewestMaterial(run)).toEqual({ material_id: null, dropped: true, reviewed: true });
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    const charged = await personOf(run, "PATH_CLIMB");
    const whole = await personAllOf(run);
    const asked = world.sent.length;
    const ports = copyPorts();
    expect(await asOwner(bo, () => privateCopyRetry(ports, { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    expect((await store().readNewestMaterial(run))?.material_id).not.toBe(first.material_id);
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    // The redone rewrite is hers for nothing: the writer's and the checker's answers are replayed from the record (the words are the same),
    // so no AI is asked again and nothing more is charged to her for it.
    expect(world.sent.slice(asked).filter((packet) => isRewriteWriter(packet) || isChecker(packet))).toEqual([]);
    expect(await personOf(run, "PATH_CLIMB")).toBe(charged);
    // Her whole spend for the dig grew only by the main answer, which the first round never reached: nothing redone is charged again.
    expect(await personAllOf(run) - whole).toBe(await personOf(run, "ANSWER_UPDATE"));
  }, 300_000);

  it("a review step landing while Try again reads the page: nothing is confirmed or re-opened, the answer is \"try again in a moment\", and the next read goes on", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } });
    const run = await heldDig(bo, debate, world);
    const hideReport = (revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,
      operation_id,request_sha256) VALUES ($1,$2,'HIDE_REPORT','REPORT',$3,$4,$5,$6)`, [debate.ref, revision, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
    await hideReport(2);
    await reviewStep(debate, 3, "REPUBLISH");
    // Ended by the dig's own pass, before the sweep could delete its page text: the Try again compares, as it does after a review.
    await advanceHeldDig(world.composed.publicTree, run);
    const ports = copyPorts();
    let landed = false;
    const racing = { ...ports, readPublicPageForDig: async (...args: Parameters<typeof ports.readPublicPageForDig>) => {
      const read = await ports.readPublicPageForDig(...args);
      if (!landed) { landed = true; await hideReport(4); }
      return read;
    } };
    const retry = (with_: typeof ports) => asOwner(bo, () => privateCopyRetry(with_, { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }));
    expect(await retry(racing)).toBe("UNAVAILABLE");
    expect(await rowsOf("SELECT 1 FROM held_copy.material_check WHERE run_id=$1", [run])).toEqual([]);
    expect(await rowsOf("SELECT 1 FROM held_copy.reopen WHERE run_id=$1", [run])).toEqual([]);
    expect(await retry(racing)).toEqual({ state: "REOPENED" });
    expect(await rowsOf("SELECT 1 FROM held_copy.material_check WHERE run_id=$1", [run])).toHaveLength(1);
  }, 300_000);

  it("a hide, a correction and the put-back during one composition: the row is refused at the door and the round ends as reviewed", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const logged: Logged = [];
    let changed = false;
    // Between the writer's answer and the row: hidden, corrected, put back; the runner never sees the hide at a door.
    const world = vendors({ beforeReply: async (packet) => {
      if (!changed && isChecker(packet)) {
        changed = true;
        await reviewStep(debate, 1, "HIDE");
        await lineCorrected(debate, 2, "Yes: CORRECTED-LINE while it was being written.");
        await reviewStep(debate, 3, "REPUBLISH");
      }
    } }, logged);
    const run = await heldDig(bo, debate, world);
    expect(await lineRowsOf(run)).toEqual([expect.objectContaining({ outcome: "FAILED", changed: null })]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    expect(logged.filter(([event]) => event === "HELD_COPY_DIG_PAGE_REVIEWED").map(([, detail]) => detail.runId)).toEqual([run]);
    expect(await rowsOf("SELECT 1 FROM held_copy.line_update WHERE run_id=$1 AND outcome <> 'FAILED'", [run])).toEqual([]);
  }, 300_000);

  it("closed by the team's decision while its rewrite was being written, then opened again: Try again places the paid work and buys nothing twice", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    let decided = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!decided && isChecker(packet)) {
        decided = true;
        await reviewStep(debate, 1, "HIDE");
        await seeded([[`INSERT INTO identity.moderation_decision (publication_ref,revision,grounds,source,facts_sha256,facts_ciphertext,facts_deleted_at,actor_staff_id,
          operation_id,request_sha256) VALUES ($1,1,ARRAY['PERSONAL_DATA'],'OWN_INITIATIVE',$2,NULL,now(),$3,$4,$2)`, [debate.ref, "c".repeat(64), randomUUID(), randomUUID()]]]);
      }
    } });
    const run = await heldDig(bo, debate, world);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_CLOSED" }]);
    const ports = copyPorts();
    expect(await asOwner(bo, () => privateCopyPageOf(ports, bo.ownerRef, debate.ref))).toMatchObject({ digs: [{ run_ref: run, can_retry: false }] });
    const asked = world.sent.length;
    const paid = await spentOf(run, "PATH_CLIMB");
    await reviewStep(debate, 2, "REPUBLISH");
    expect(await asOwner(bo, () => privateCopyPageOf(ports, bo.ownerRef, debate.ref))).toMatchObject({ digs: [{ run_ref: run, can_retry: true }] });
    expect(await asOwner(bo, () => privateCopyRetry(ports, { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED", "READY"]);
    expect(world.sent.slice(asked).filter(isRewriteWriter)).toEqual([]);
    expect(world.sent.slice(asked).filter((packet) => isChecker(packet))).toEqual([]);
    expect(await spentOf(run, "PATH_CLIMB")).toBe(paid);
    expect((await rowsOf<{ used: number }>("SELECT held_copy.retries_used($1, 1::smallint) AS used", [run]))[0]!.used).toBe(0);
  }, 300_000);

  it("a dig on a card through a review that changes nothing it reads: the card is kept, the same words confirmed, and what was paid replayed", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const card = { place: "w", text: "What would change it." };
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } });
    const run = await heldDig(bo, debate, world, { positionRef: publicAddedPathRefOf("w")!, card });
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
      VALUES ($1,2,'HIDE_REPORT','REPORT',$2,$3,$4,$5)`, [debate.ref, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
    await reviewStep(debate, 3, "REPUBLISH");
    // Ended by the dig's own pass, before the sweep could delete its page text: the Try again compares, as it does after a review.
    await advanceHeldDig(world.composed.publicTree, run);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    const asked = world.sent.length;
    expect(await asOwner(bo, () => privateCopyRetry(copyPorts(), { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    expect(await rowsOf("SELECT 1 FROM held_copy.fresh_material WHERE run_id=$1", [run])).toEqual([]);
    expect(await rowsOf("SELECT 1 FROM held_copy.material_check WHERE run_id=$1", [run])).toHaveLength(1);
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }, { round: 1, outcome: "WRITTEN", failure_code: null }]);
    expect(world.sent.slice(asked).filter(isRewriteWriter)).toEqual([]);
  }, 300_000);

  it("a dig on a card through a review that changes what it reads: fresh material keeps the card, and the dig finishes", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const card = { place: "w", text: "What would change it." };
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } });
    const run = await heldDig(bo, debate, world, { positionRef: publicAddedPathRefOf("w")!, card });
    await lineCorrected(debate, 2, "Yes: CORRECTED-LINE beside the card.");
    await reviewStep(debate, 3, "REPUBLISH");
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect(await asOwner(bo, () => privateCopyRetry(copyPorts(), { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    const fresh = (await openHeldMaterial(runner, run))!;
    expect(fresh.card).toEqual(card);
    expect(fresh.paths.map((path) => path.line)).toContain("Yes: CORRECTED-LINE beside the card.");
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect((await endsOf(run)).at(-1)).toEqual({ round: 1, outcome: "WRITTEN", failure_code: null });
  }, 300_000);

  it("after a round the review ended, a failure of ours is ended with its own code and uses up a retry; past the two retries Try again answers NO_MORE", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const above = await heldDig(bo, debate, vendors());
    const found = (await readHeldInput(runner, above))!.digPaths[0]!.positionRef;
    // Round 0: when the climb's writer is asked, the page is hidden, corrected and put back, and the climb's writer never answers: the
    // climb is refused as reviewed, nothing of it is paid for, and the round ends with the page's code.
    let reviewed = false;
    const first: World = vendors({ beforeReply: async (packet) => {
      if (!isClimbWriter(packet)) return;
      if (!reviewed) {
        reviewed = true;
        await reviewStep(debate, 1, "HIDE");
        await lineCorrected(debate, 2, "Yes: CORRECTED-LINE above the climb.");
        await reviewStep(debate, 3, "REPUBLISH");
      }
      throw new Error("unreachable");
    } });
    const run = await heldDig(bo, debate, first, { parentRunId: above, positionRef: found });
    // Its writer did not answer, so the climb waits; its next turn finds the page reviewed.
    expect(await endsOf(run)).toEqual([]);
    expect(await advanceHeldDig(first.composed.publicTree, run)).toBe("FINISHED");
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "PARTLY", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    const ports = copyPorts();
    const retry = () => asOwner(bo, () => privateCopyRetry(ports, { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }));
    expect(await retry()).toEqual({ state: "REOPENED" });
    // Round 1: the AIs it has to ask anew cannot be reached, and a failure of ours is final at once.
    const failing = vendors({ beforeReply: () => Promise.reject(new Error("unreachable")) });
    expect(await advanceHeldDig({ ...failing.composed.publicTree, giveUpMs: 0 }, run)).toBe("FINISHED");
    const roundOne = (await endsOf(run))[1]!;
    expect(roundOne.outcome).toBe("PARTLY");
    expect(roundOne.failure_code).toBe("PATH_REWRITE_TRANSPORT_DEATH");
    expect((await rowsOf<{ used: number }>("SELECT held_copy.retries_used($1, 2::smallint) AS used", [run]))[0]!.used).toBe(1);
    // As without a review: the first try of ours and two retries. The round the page ended was free.
    expect(await retry()).toEqual({ state: "REOPENED" });
    expect(await advanceHeldDig({ ...failing.composed.publicTree, giveUpMs: 0 }, run)).toBe("FINISHED");
    expect((await endsOf(run))[2]!.failure_code).toBe("PATH_REWRITE_TRANSPORT_DEATH");
    expect(await retry()).toEqual({ state: "REOPENED" });
    expect(await advanceHeldDig({ ...failing.composed.publicTree, giveUpMs: 0 }, run)).toBe("FINISHED");
    expect((await endsOf(run))[3]!.failure_code).toBe("PATH_REWRITE_TRANSPORT_DEATH");
    expect(await retry()).toEqual({ state: "NO_MORE" });
    expect((await endsOf(run)).map((ended) => ended.round)).toEqual([0, 1, 2, 3]);
  }, 300_000);

  it("a turn taken before a hide does not fail for good at its first failure after the put-back: its give-up clock starts at the REPUBLISH", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedHeldDig(bo, debate);
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const dig = (await store().readDig(run))!;
    // Its own turn was taken two days ago, then the debate was hidden; it is put back now.
    await database.pool.query(`INSERT INTO held_copy.turn (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, kind, climb_step, attempt, cause_kind,
      cause_id, copy_version, taken_at) VALUES ($1,$2,$3,$4,$5,$6,'DIG',0,1,'DIG_SETTLED',NULL,1, now() - interval '2 days')`,
      [pathUpdateIdOf(run, 0), run, dig.copy_id, bo.ownerRef, debate.root, debate.position]);
    await reviewStep(debate, 1, "HIDE");
    await reviewStep(debate, 2, "REPUBLISH");
    // Its checker cannot answer: a failure of ours, which waits its turn within a day.
    const failing = vendors({ rewriteCheckUnusable: () => true });
    expect(await advanceHeldDig({ ...failing.composed.publicTree, giveUpMs: 24 * 60 * 60_000 }, run)).toBe("LEFT");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual([null]);
    expect(await endsOf(run)).toEqual([]);
  }, 300_000);

  it("a close the page no longer calls for (put back between the read and the close) leaves the dig to the next pass", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedHeldDig(bo, debate);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    await takenDown(debate);
    const answering = vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "closeDig").mockResolvedValue({ outcome: "OPEN", failureCode: null, ended: null });
    const remembered = new Set<string>();
    try {
      expect(await advanceHeldDig(vendors().composed.publicTree, run)).toBe("LEFT");
      await sweepHeldCopies({ ...vendors().composed.publicTree, staleMs: 0 }, remembered);
    } finally {
      answering.mockRestore();
    }
    expect(remembered.has(run.toLowerCase())).toBe(false);
  }, 300_000);

  it.each([
    ["what would change the answer", "w", [] as string[], "/story_short/change/text"],
    ["an objection", "o:1", ["The first objection.", "Ferries already queue in winter."], "/answer/residual_objections/1"]
  ] as const)("a dig on %s whose sentence a review corrected: fresh material carries the corrected card, and its writer reads it", async (_kind, place, objections, pointer) => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana, objections);
    const card = { place, text: place === "w" ? "What would change it." : objections[1]! };
    let hidden = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!hidden && isOwnWriter(packet)) { hidden = true; await reviewStep(debate, 1, "HIDE"); }
    } });
    const run = await heldDig(bo, debate, world, { positionRef: publicAddedPathRefOf(place)!, card });
    await corrected(debate, 2, pointer, "CORRECTED-CARD: the corrected sentence.");
    await reviewStep(debate, 3, "REPUBLISH");
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    const asked = world.sent.length;
    expect(await asOwner(bo, () => privateCopyRetry(copyPorts(), { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    const fresh = (await openHeldMaterial(runner, run))!;
    expect(fresh.card).toEqual({ place, text: "CORRECTED-CARD: the corrected sentence." });
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect(world.sent.slice(asked).filter(isOwnWriter).some((packet) => JSON.stringify(packet).includes("CORRECTED-CARD"))).toBe(true);
    expect(world.sent.slice(asked).filter(isOwnWriter).some((packet) => JSON.stringify(packet).includes(card.text))).toBe(false);
  }, 300_000);

  it("a climb's turn a round gave up on with no row, taken up by the next round and failed there for a reason of ours: that round ends with its code, a retry is used, Try again is still offered", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const above = await heldDig(bo, debate, vendors());
    const found = (await readHeldInput(runner, above))!.digPaths[0]!.positionRef;
    const unreachable = () => vendors({ beforeReply: async (packet) => { if (isClimbWriter(packet)) throw new Error("unreachable"); } });
    // Round 0: the climb's turn is taken, but reading it back fails, and the round's give-up clock is moved two days back: the round gives
    // up, the climb's turn taken, no row, nothing of the climb asked.
    const down = vendors();
    const failing = turnReadsFail("CLIMB");
    let run: string;
    try {
      run = await heldDig(bo, debate, down, { parentRunId: above, positionRef: found });
      await troubleSince(run, "2 days");
      expect(await advanceHeldDig(down.composed.publicTree, run)).toBe("FINISHED");
    } finally {
      failing.mockRestore();
    }
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "PARTLY", failure_code: "HELD_COPY_DIG_GAVE_UP" }]);
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY", null]);
    const retry = () => asOwner(bo, () => privateCopyRetry(copyPorts(), { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }));
    expect(await retry()).toEqual({ state: "REOPENED" });
    // Round 1 takes the same turn up again; its writer still cannot be reached, and a failure of ours is final at once.
    expect(await advanceHeldDig({ ...unreachable().composed.publicTree, giveUpMs: 0 }, run)).toBe("FINISHED");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY", "FAILED"]);
    expect((await endsOf(run))[1]).toEqual({ round: 1, outcome: "PARTLY", failure_code: "PATH_REWRITE_TRANSPORT_DEATH" });
    expect((await rowsOf<{ used: number }>("SELECT held_copy.retries_used($1, 2::smallint) AS used", [run]))[0]!.used).toBe(2);
    expect(await asOwner(bo, () => heldApi().readOwnPage(bo.ownerRef, debate.ref))).toMatchObject({ ends: expect.arrayContaining([expect.objectContaining({ run_id: run, reopenable: true })]) });
    expect(await retry()).toEqual({ state: "REOPENED" });
  }, 300_000);

  it("a dig's own turn a round gave up on with no row, failed in the next round for a reason of ours: that round ends UNWRITTEN with its real code", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const unreachable = () => vendors({ beforeReply: async (packet) => { if (isOwnWriter(packet)) throw new Error("unreachable"); } });
    const down = vendors();
    const failing = turnReadsFail("DIG");
    let run: string;
    try {
      run = await heldDig(bo, debate, down);
      await troubleSince(run, "2 days");
      await alarmsWhile(async () => { await advanceHeldDig(down.composed.publicTree, run); });
    } finally {
      failing.mockRestore();
    }
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_GAVE_UP" }]);
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual([null]);
    expect(await asOwner(bo, () => privateCopyRetry(copyPorts(), { ownerRef: bo.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }))).toEqual({ state: "REOPENED" });
    await alarmsWhile(async () => { await advanceHeldDig({ ...unreachable().composed.publicTree, giveUpMs: 0 }, run); });
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED"]);
    expect((await endsOf(run))[1]).toEqual({ round: 1, outcome: "UNWRITTEN", failure_code: "PATH_REWRITE_TRANSPORT_DEATH" });
  }, 300_000);

  it("a dig on a path left out before Start whose material was never kept: Try again keeps it with the owner's own text first; a card nobody can read ends with its final reason; a read that fails re-opens nothing", async () => {
    const ana = await account();
    const cardDig = async (debate: Debate): Promise<string> => {
      const run = await createEncryptedStoryRun(database.pool, ana, "Would winter ridership fill it?");
      await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [run, ana.ownerRef]]]);
      expect((await asOwner(ana, () => heldApi().joinDig({ ownerRef: ana.ownerRef, publicationRef: debate.ref, digRunId: run, parentRunId: debate.root,
        parentUpdateId: null, positionRef: publicAddedPathRefOf("more-kp01")! }))).outcome).toBe("JOINED");
      await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
      await alarmsWhile(async () => { await advanceHeldDig(vendors().composed.publicTree, run); });
      expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_MATERIAL_UNREAD" }]);
      return run;
    };
    const retry = (debate: Debate, run: string, leftOutText?: (rootRunId: string, place: string) => Promise<string | null>) => asOwner(ana, () =>
      privateCopyRetry(copyPorts(), { ownerRef: ana.ownerRef, publicationRef: debate.ref, runId: run, now: new Date(), ...(leftOutText === undefined ? {} : { leftOutText }) }));
    // The owner's own list gives the question: kept before the re-open, with the card.
    const first = await publishedDebate(ana);
    const kept = await cardDig(first);
    const asked: Array<readonly [string, string]> = [];
    expect(await retry(first, kept, async (root, place) => { asked.push([root, place]); return "Would a winter timetable change it?"; })).toEqual({ state: "REOPENED" });
    expect(asked).toEqual([[first.root, "more-kp01"]]);
    expect((await openHeldMaterial(runner, kept))!.card).toEqual({ place: "more-kp01", text: "Would a winter timetable change it?" });
    // Nobody can read the card (the owner's list no longer has it): the material is kept without it, and the round ends with its final reason.
    const second = await publishedDebate(ana);
    const lost = await cardDig(second);
    expect(await retry(second, lost, async () => null)).toEqual({ state: "REOPENED" });
    await alarmsWhile(async () => { await advanceHeldDig(vendors().composed.publicTree, lost); });
    expect((await endsOf(lost))[1]).toMatchObject({ round: 1, failure_code: "HELD_COPY_CARD_UNREAD" });
    expect(await asOwner(ana, () => heldApi().readOwnPage(ana.ownerRef, second.ref))).toMatchObject({ ends: [expect.objectContaining({ run_id: lost, reopenable: false })] });
    // The owner's list cannot be read just now: nothing kept, nothing re-opened, no retry used; "try again in a moment".
    const third = await publishedDebate(ana);
    const waiting = await cardDig(third);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await retry(third, waiting, async () => { throw new Error("down"); })).toBe("UNAVAILABLE");
    expect(await rowsOf("SELECT 1 FROM held_copy.material WHERE run_id=$1", [waiting])).toEqual([]);
    expect(await rowsOf("SELECT 1 FROM held_copy.reopen WHERE run_id=$1", [waiting])).toEqual([]);
  }, 300_000);

  it("a turn the next round takes up again counts its give-up time from that round's opening: its first failure there waits, only one past the give-up time is final", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedHeldDig(bo, debate);
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const dig = (await store().readDig(run))!;
    // Round 0 took its own turn two days ago, wrote no row and gave up; its owner presses Try again.
    await database.pool.query(`INSERT INTO held_copy.turn (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, kind, climb_step, attempt, cause_kind,
      cause_id, copy_version, taken_at) VALUES ($1,$2,$3,$4,$5,$6,'DIG',0,1,'DIG_SETTLED',NULL,1, now() - interval '2 days')`,
      [pathUpdateIdOf(run, 0), run, dig.copy_id, bo.ownerRef, debate.root, debate.position]);
    expect(await store().recordEnd(run, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    expect(await asOwner(bo, () => heldApi().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    // Round 1: its checker cannot answer, a failure of ours a later try may get past.
    const failing = vendors({ rewriteCheckUnusable: () => true });
    const day = 24 * 60 * 60_000;
    expect(await advanceHeldDig({ ...failing.composed.publicTree, giveUpMs: day }, run)).toBe("LEFT");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual([null]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_GAVE_UP" }]);
    // Past the give-up time since the round opened: final.
    const later = () => new Date(Date.now() + day + 60 * 60_000);
    await alarmsWhile(async () => { await advanceHeldDig({ ...failing.composed.publicTree, giveUpMs: day, now: later }, run); });
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED"]);
    expect((await endsOf(run))[1]).toMatchObject({ round: 1, outcome: "UNWRITTEN" });
    expect((await endsOf(run))[1]!.failure_code).toMatch(/^PATH_REWRITE_/u);
  }, 300_000);

  it.each([["fails", "the pass's own failure: its code logged, a growing wait"], ["answers nothing", "nothing ended, and the next pass looks again"]] as const)(
    "a round whose read %s when the round is ended: %s", async (how, _why) => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedHeldDig(bo, debate);
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const original = PostgresHeldCopyRunnerRepository.prototype.readRound;
    // Only the read that ends the round answers so; the pass's other reads of its round are as always.
    const reading = vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "readRound").mockImplementation(async function (this: PostgresHeldCopyRunnerRepository, runId: string) {
      if (new Error().stack?.includes("roundEndOf") === true) {
        if (how === "fails") throw Object.assign(new Error("HELD_COPY_ROUND_DOWN"), { code: "HELD_COPY_ROUND_DOWN" });
        return null;
      }
      return original.call(this, runId);
    });
    const world = vendors();
    try {
      expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("LEFT");
    } finally {
      reading.mockRestore();
    }
    const events = world.logged.map(([event]) => event);
    expect(await endsOf(run)).toEqual([]);
    if (how === "fails") {
      expect(events).toContain("HELD_COPY_DIG_NOT_ADVANCED");
      expect(events).toContain("HELD_COPY_DIG_DELAYED");
      expect(events).not.toContain("HELD_COPY_DIG_ROUND_UNREAD");
    } else {
      expect(events).toContain("HELD_COPY_DIG_ROUND_UNREAD");
      expect(events).not.toContain("HELD_COPY_DIG_NOT_ADVANCED");
    }
  }, 300_000);

  it("sixty digs waiting on a hidden debate never keep a dig of another debate from its turn", async () => {
    const [ana, bo] = [await account(), await account()];
    const hiddenDebate = await publishedDebate(ana);
    const waitingDigs: string[] = [];
    for (let at = 0; at < 60; at += 1) {
      const waiting = await joinedHeldDig(bo, hiddenDebate);
      await persistTerminalRun({ pool: database.pool, runId: waiting, fixtureKey: randomUUID(), factBundle: FACTS });
      waitingDigs.push(waiting);
    }
    await reviewStep(hiddenDebate, 1, "HIDE");
    const other = await publishedDebate(ana);
    const runnable = await joinedHeldDig(bo, other);
    await oneReadyPath(runnable);
    await persistTerminalRun({ pool: database.pool, runId: runnable, fixtureKey: randomUUID(), factBundle: FACTS });
    const world = vendors();
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect((await lineRowsOf(runnable)).map((row) => row.outcome)).toEqual(["READY"]);
    // The waiting digs are not on the sweep's list at all while the review lasts.
    const listed = (await rowsOf<{ runs: string[] }>("SELECT held_copy.read_unfinished(now(), 500) AS runs", []))[0]!.runs;
    expect(listed.filter((runId) => waitingDigs.includes(runId))).toEqual([]);
  }, 300_000);

  it("a copy whose page was taken down: nothing is written or bought for its dig, and the held sweep leaves it", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const logged: Logged = [];
    const world = vendors({}, logged);
    const run = await heldDig(bo, debate, world, {}, async () => {
      await seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
        VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
    });
    expect(await lineRowsOf(run)).toEqual([]);
    expect(await rowsOf("SELECT 1 FROM held_copy.answer WHERE run_id=$1", [run])).toEqual([]);
    expect(await rowsOf("SELECT 1 FROM held_copy.input WHERE run_id=$1", [run])).toEqual([]);
    expect(world.sent).toEqual([]);
    expect(await spentOf(run, "PATH_CLIMB")).toBe(0);
    expect(logged.filter(([event]) => event === "HELD_COPY_DIG_CLOSED").map(([, detail]) => detail.runId)).toEqual([run]);
    // The held sweep reads it once: its end mark (no text) is written, and it is never listed again.
    expect(await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 })).toEqual({ listed: 1, advanced: 1 });
    expect(await finishedMark(run)).toBe(true);
    expect(await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 })).toEqual({ listed: 0, advanced: 0 });
    expect(world.sent).toEqual([]);
    expect(await lineRowsOf(run)).toEqual([]);
  }, 300_000);

  it("a run on a copy that also got into the public tree: the public lane writes nothing for it, takes no turn on the shared line and asks no check", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const logged: Logged = [];
    const world = vendors({}, logged);
    // 0256 refuses a copy for a run already public, and since 0263 the public join refuses a run on a copy: no door makes such a run now.
    // One left from before 0263 is put in place by hand; the runner must still keep it off the public lane.
    const intoTheTree = (dig: string) => seeded([[`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref)
      VALUES ($1,$2,$3,$4,$4,$5)`, [dig, bo.ownerRef, debate.ref, debate.root, debate.position]]]);
    const run = await heldDig(bo, debate, world, {}, async (dig) => {
      expect(await asOwner(bo, () => new PostgresPublicTreeRepository(request).join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root,
        childRunId: dig, positionRef: debate.position }))).toMatchObject({ outcome: "CONFLICT" });
      await intoTheTree(dig);
    });
    const before = await everythingShared(debate);
    await sweepPublicTree({ ...world.composed.publicTree, staleMs: 0, log: (event, detail) => { logged.push([event, detail]); } });
    await pageSweep();
    expect(await everythingShared(debate)).toBe(before);
    expect(await rowsOf("SELECT 1 FROM identity.path_update_turn WHERE run_id=$1", [run])).toEqual([]);
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))?.outcome).toBeNull();
    expect(world.checks).toEqual([]);
    expect([...new Set(logged.filter(([event]) => event === "PUBLIC_DIG_ON_A_PRIVATE_COPY").map(([, detail]) => detail.runId))]).toEqual([run]);
    // Its work went onto the copy, as any dig of a copy's.
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await finishedMark(run)).toBe(true);
    // Such a run whose own debate failed: the public sweep, which settles a failed public dig at once, leaves it unsettled.
    const failed = await joinedHeldDig(bo, debate);
    await intoTheTree(failed);
    await seeded([[`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,'row-1','[]'::jsonb,$2,'FAILED','PROVIDER_UNAVAILABLE',ledger.allocate_sequence())`, [failed, `failed-${failed}`]]]);
    await sweepPublicTree({ ...world.composed.publicTree, staleMs: 0 });
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(failed))?.outcome).toBeNull();
    // Its end on the copy is the held sweep's: nothing to write from, so it ends at once.
    await alarmsWhile(async () => { await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 }); });
    expect(await finishedMark(failed)).toBe(true);
  }, 300_000);

  it("the copy cannot be read when a private dig settles: no story, nothing bought, its paths not lost; the held sweep writes it later from its stored result", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const before = await everythingShared(debate);
    const world = vendors();
    const run = await joinedHeldDig(bo, debate);
    await oneReadyPath(run);
    const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const failing = vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "readDig").mockRejectedValue(Object.assign(new Error("down"), { code: "57P01" }));
    try {
      // 0262: its own row says it is a dig of a copy (read apart from the failing read): the story's place is kept, and nothing is asked.
      expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId))).toBe(true);
      await runFirstDebateSuggestions(world.composed.settings, settledSnapshot(run, world, workItemId));
    } finally {
      failing.mockRestore();
    }
    expect(world.sent).toEqual([]);
    expect(await chargesOf(run)).toBe(0);
    expect(world.logged.filter(([event]) => event === "HELD_COPY_DIG_LEFT_TO_SWEEP").map(([, detail]) => detail.runId)).toEqual([run]);
    expect(await lineRowsOf(run)).toEqual([]);
    // The held sweep: its paths rebuilt from what its run stored, its rewrite and the copy's main answer written.
    expect((await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 })).advanced).toBeGreaterThanOrEqual(1);
    expect((await lineRowsOf(run)).map((row) => [row.outcome, row.position_ref])).toEqual([["READY", debate.position]]);
    expect((await answersOf(run)).map((answer) => answer.run_id)).toEqual([run]);
    expect(await finishedMark(run)).toBe(true);
    expect(world.sent.filter(isOwnWriter).map((packet) => JSON.stringify(packet.messages)).join("")).toContain("Yes: tourists keep the second pier full all year.");
    await everySweep(world);
    expect(await everythingShared(debate)).toBe(before);
    expect(world.checks).toEqual([]);
  }, 300_000);

  it("a dig whose own debate failed takes no turn on the copy: it ends at once, the team is alarmed, and the copy's Delete is not held up", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const run = await joinedHeldDig(bo, debate);
    await seeded([[`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,'row-1','[]'::jsonb,$2,'FAILED','PROVIDER_UNAVAILABLE',ledger.allocate_sequence())`, [run, `failed-${run}`]]]);
    const alarms = await alarmsWhile(async () => {
      expect(await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 })).toMatchObject({ advanced: 1 });
    });
    expect(alarms).toEqual([{ kind: TEAM_ALARM_KIND, alarm: HELD_COPY_DIG_ENDED_UNWRITTEN, code: "HELD_COPY_DIG_INPUT_EMPTY", runId: run,
      copyId: (await store().readDig(run))!.copy_id }]);
    expect(await lineRowsOf(run)).toEqual([]);
    expect(await finishedMark(run)).toBe(true);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_INPUT_EMPTY" }]);
    expect(world.sent).toEqual([]);
    expect(await rowsOf("SELECT held_copy.copy_running((SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1)) AS running", [run])).toEqual([{ running: false }]);
    // A later dig on the same path is not held behind it.
    const later = await heldDig(bo, debate, world);
    expect((await lineRowsOf(later)).map((row) => [row.based_on_kind, row.outcome])).toEqual([["PAGE", "READY"]]);
  }, 300_000);

  it("a dig on the copy none of whose paths has an answer takes nothing from its person's quota; one written on the copy is charged as before", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const pass = () => sweepEmptyDigs({ ...world.composed.emptyDigs, now: () => new Date(Date.now() + 60 * 60_000) });
    const noAnswer = async (run: string) => {
      expect(await new PostgresPathResultsRepository(runner).recordPathOutcome({ runId: run, pathId: "b1", outcome: outcomeFixture("FAILED") })).toBe("RECORDED");
      return chargedDig(database.pool, run, bo.ownerRef);
    };
    const empty = await joinedHeldDig(bo, debate);
    const took = await noAnswer(empty);
    // Its own debate is not done yet: nothing is given back.
    await pass();
    expect(await quotaOf(database.pool, bo.ownerRef)).toBe(took);
    await persistTerminalRun({ pool: database.pool, runId: empty, fixtureKey: randomUUID(), factBundle: FACTS });
    await pass();
    expect(await quotaOf(database.pool, bo.ownerRef)).toBe(took);
    await alarmsWhile(async () => { await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0, now: () => new Date(Date.now() + 60_000) }); });
    expect(await endsOf(empty)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_INPUT_EMPTY" }]);
    await pass();
    expect(await quotaOf(database.pool, bo.ownerRef)).toBe(0);
    expect(await chargedAttemptsOf(database.pool, empty)).toEqual({ rows: 4, micros: took, waived: 4 });
    // Its rewrite stands on the copy, whatever its paths say: its person reads it, so it is charged.
    const written = await heldDig(bo, debate, world);
    await noAnswer(written);
    const paid = await quotaOf(database.pool, bo.ownerRef);
    await pass();
    expect(await quotaOf(database.pool, bo.ownerRef)).toBe(paid);
    expect((await chargedAttemptsOf(database.pool, written)).waived).toBe(0);
  }, 300_000);

  it("a dig written on the copy, its page taken down before the quota is looked at: its text cannot be read, which is not 'no text', so it stays charged", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const run = await heldDig(bo, debate, world);
    expect(await lineRowsOf(run)).toContainEqual(expect.objectContaining({ outcome: "READY" }));
    expect(await new PostgresPathResultsRepository(runner).recordPathOutcome({ runId: run, pathId: "b1", outcome: outcomeFixture("FAILED") })).toBe("RECORDED");
    await chargedDig(database.pool, run, bo.ownerRef);
    const paid = await quotaOf(database.pool, bo.ownerRef);
    await takenDown(debate);
    expect(await new PostgresHeldCopyRunnerRepository(runner).readLine(run)).toBeNull();
    await sweepEmptyDigs({ ...world.composed.emptyDigs, now: () => new Date(Date.now() + 60 * 60_000) });
    expect(await quotaOf(database.pool, bo.ownerRef)).toBe(paid);
    expect((await chargedAttemptsOf(database.pool, run)).waived).toBe(0);
  }, 60_000);

  it("what Start sealed is not of the page's shape: the dig ends at once with nothing written, the team alarmed, never read again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const run = await joinedHeldDig(bo, debate, { page: "not the page's shape" });
    const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const ended = await alarmsWhile(async () => {
      expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId))).toBe(true);
    });
    expect(ended.map((line) => [line.alarm, line.code, line.runId])).toEqual([[HELD_COPY_DIG_ENDED_UNWRITTEN, "HELD_COPY_MATERIAL_MALFORMED", run]]);
    expect(await lineRowsOf(run)).toEqual([]);
    expect(await finishedMark(run)).toBe(true);
    const sent = world.sent.length;
    expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("FINISHED");
    expect(world.sent.length).toBe(sent);
  }, 300_000);

  it("a step that keeps failing on our side waits its growing turn and, past its give-up, ends with the team alarmed; many such digs never keep a newer one from its turn", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const settings = world.composed.publicTree;
    // Fifty-one digs whose after-settle branch never ran and whose every try fails on our side (their ask cannot be read), oldest first.
    const stuck: string[] = [];
    for (let at = 0; at < 51; at += 1) {
      const otherDebate = at === 0 ? debate : await publishedDebate(ana);
      const run = await joinedHeldDig(bo, otherDebate);
      await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
      stuck.push(run);
    }
    const realAsk = RunRepository.prototype.readStoredAsk;
    const askOf = vi.spyOn(RunRepository.prototype, "readStoredAsk").mockImplementation(function (this: RunRepository, runId: string) {
      return stuck.includes(runId) ? Promise.resolve(null) : realAsk.call(this, runId);
    });
    try {
      // Each first try fails and waits its turn; nothing is bought.
      expect(await sweepHeldCopies({ ...settings, staleMs: 0 })).toMatchObject({ advanced: 50 });
      expect(await sweepHeldCopies({ ...settings, staleMs: 0 })).toMatchObject({ advanced: 1 });
      expect(world.sent).toEqual([]);
      expect(world.logged.filter(([event]) => event === "HELD_COPY_DIG_DELAYED")).toHaveLength(51);
      // A newer, healthy dig behind them (its after-settle branch never ran either): the next pass reaches it, past the 51 waiting.
      const healthy = await joinedHeldDig(bo, await publishedDebate(ana));
      await oneReadyPath(healthy);
      await persistTerminalRun({ pool: database.pool, runId: healthy, fixtureKey: randomUUID(), factBundle: FACTS });
      expect(await sweepHeldCopies({ ...settings, staleMs: 0 })).toMatchObject({ advanced: 1 });
      expect(await finishedMark(healthy)).toBe(true);
      expect((await lineRowsOf(healthy)).map((row) => row.outcome)).toEqual(["READY"]);
      // 0262: the give-up counts from each dig's first failed try as the database keeps it: a new runner process (nothing in its memory)
      // inside the day tries again and does not end them; past the day it ends them, though it never saw their first try fail.
      const fresh = vendors().composed.publicTree;
      expect(await sweepHeldCopies({ ...fresh, staleMs: 0, now: () => new Date(Date.now() + 23 * 60 * 60_000), limit: 100 })).toMatchObject({ advanced: 51 });
      for (const run of stuck) expect(await finishedMark(run)).toBe(false);
      const restarted = vendors().composed.publicTree;
      const alarms = await alarmsWhile(async () => {
        await sweepHeldCopies({ ...restarted, staleMs: 0, now: () => new Date(Date.now() + 25 * 60 * 60_000), limit: 100 });
      });
      expect(alarms.filter((line) => line.code === "HELD_COPY_DIG_GAVE_UP").map((line) => line.runId).sort()).toEqual([...stuck].sort());
      for (const run of stuck) {
        expect(await finishedMark(run)).toBe(true);
        expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_GAVE_UP" }]);
      }
      expect(await sweepHeldCopies({ ...settings, staleMs: 0 })).toEqual({ listed: 0, advanced: 0 });
    } finally {
      askOf.mockRestore();
    }
  }, 600_000);

  it("when the dig's full read fails at settle, only a dig of a copy is left to the sweep: an ordinary private dig and a public dig not joined keep their story", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    // An ordinary private dig of the person's own debate on a card under its main question: a pick set with no path, no contribution.
    const own = await createEncryptedStoryRun(database.pool, bo, QUESTION);
    await persistTerminalRun({ pool: database.pool, runId: own, fixtureKey: randomUUID(), factBundle: FACTS });
    const ordinary = await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?");
    await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [ordinary, bo.ownerRef]],
      ["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count) VALUES ($1,$2,$3,NULL,0)", [ordinary, bo.ownerRef, own]]]);
    // A public dig whose join failed: its mark only, no contribution.
    const notJoined = await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?");
    await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [notJoined, bo.ownerRef]],
      ["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count) VALUES ($1,$2,$3,NULL,0)", [notJoined, bo.ownerRef, debate.root]]]);
    const held = await joinedHeldDig(bo, debate);
    const failing = vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "readDig").mockRejectedValue(Object.assign(new Error("down"), { code: "57P01" }));
    try {
      for (const run of [ordinary, notJoined]) {
        const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
        // Not a dig of a copy: the story is written as for any debate (false), and its suggestions are not refused as a copy's.
        expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId)), run).toBe(false);
        expect(await world.composed.settings.isPublicDig!(run), run).toBe(false);
      }
      const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: held, fixtureKey: randomUUID(), factBundle: FACTS });
      expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(held, world, workItemId))).toBe(true);
      expect(await world.composed.settings.isPublicDig!(held)).toBe(true);
      // When not even the dig's own row can be read, the story is written too (a debate's story is never lost on a guess), and the team hears of it.
      const rowFails = vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "isCopyDig").mockRejectedValue(Object.assign(new Error("down"), { code: "57P01" }));
      try {
        const unknown = await joinedHeldDig(bo, await publishedDebate(ana));
        const settled = await persistTerminalRun({ pool: database.pool, runId: unknown, fixtureKey: randomUUID(), factBundle: FACTS });
        const alarms = await alarmsWhile(async () => {
          expect(await runDigPathRewrite(vendors().composed.settings, settledSnapshot(unknown, world, settled.workItemId))).toBe(false);
        });
        expect(alarms.map((line) => [line.alarm, line.runId])).toEqual([[HELD_COPY_DIG_UNKNOWN_AT_SETTLE, unknown]]);
      } finally {
        rowFails.mockRestore();
      }
    } finally {
      failing.mockRestore();
    }
    expect(world.logged.filter(([event]) => event === "HELD_COPY_DIG_LEFT_TO_SWEEP").map(([, detail]) => detail.runId)).toEqual([held]);
  }, 300_000);

  it("a dig whose rewrite failed for a day is re-opened by its owner: the next round goes on from what was paid, writes it, and buys nothing twice", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    // The rewrite's checker cannot answer; past the day the rewrite's turn ends FAILED and the round ends UNWRITTEN.
    const failing = vendors({ rewriteCheckUnusable: () => true });
    const run = await joinedHeldDig(bo, debate);
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    // (Advanced one by one: other tests' digs share the database's lists.)
    expect(await advanceHeldDig(failing.composed.publicTree, run)).toBe("LEFT");
    const later = () => new Date(Date.now() + 25 * 60 * 60_000);
    await alarmsWhile(async () => { expect(await advanceHeldDig({ ...failing.composed.publicTree, now: later }, run)).toBe("ENDED_UNWRITTEN"); });
    const [ended] = await endsOf(run);
    expect(ended).toMatchObject({ round: 0, outcome: "UNWRITTEN" });
    expect(ended!.failure_code).toMatch(/^PATH_REWRITE_/u);
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED"]);
    expect(failing.sent.filter(isOwnWriter).length).toBeGreaterThan(0);
    // Nothing is listed for it until its owner presses "Try again".
    const soon = new Date(Date.now() + 60_000);
    expect([...await store().readUnfinished(soon, 500), ...await store().readReopened(soon, 500)]).not.toContain(run);
    expect(await asOwner(bo, () => heldApi().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    expect(await store().readReopened(soon, 500)).toContain(run);
    const working = vendors();
    expect(await advanceHeldDig(working.composed.publicTree, run)).toBe("FINISHED");
    // A second attempt at the rewrite, at the end of the path's line: written; the draft the first round paid for is read again, not bought.
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["FAILED", "READY"]);
    expect(working.sent.filter(isOwnWriter)).toHaveLength(0);
    expect((await answersOf(run)).map((answer) => answer.outcome)).toEqual(["READY"]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: ended!.failure_code }, { round: 1, outcome: "WRITTEN", failure_code: null }]);
    // Done: nothing listed or bought again.
    expect(await store().readReopened(soon, 500)).not.toContain(run);
    const sent = working.sent.length;
    expect(await advanceHeldDig(working.composed.publicTree, run)).toBe("FINISHED");
    expect(working.sent.length).toBe(sent);
    expect(working.checks).toEqual([]);
  }, 300_000);

  it("a run made for a reservation whose Start never joined it: placed on its copy at its settle, nothing bought as an ordinary debate; one not settled yet is placed by the sweep", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const reservedRun = async (position: string): Promise<string> => {
      const runId = randomUUID();
      expect((await asOwner(bo, () => heldApi().reserveDig({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, parentRef: null,
        positionRef: position, runId }))).outcome).toBe("RESERVED");
      return createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true, runId });
    };
    const run = await reservedRun(debate.position);
    await oneReadyPath(run);
    const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    await alarmsWhile(async () => { expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId))).toBe(true); });
    expect(world.logged).toContainEqual(["HELD_COPY_DIG_PLACED_AT_SETTLE", { runId: run, outcome: "JOINED" }]);
    expect((await store().readDig(run))?.publication_ref).toBe(debate.ref);
    // Its settle went the copy's way (true: no story or suggestions bought as for an ordinary debate). Its Start never sealed what its AIs
    // read: it ends with that code, which its owner may try again (the "try again" keeps it then).
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_MATERIAL_UNREAD" }]);
    // A run still working when the sweep passes: placed by the sweep once the API has had its minute.
    const working = await reservedRun("c2");
    expect(await store().readDig(working)).toBeNull();
    await sweepHeldCopies({ ...world.composed.publicTree, now: () => new Date(Date.now() + 2 * 60_000) });
    expect(world.logged).toContainEqual(["HELD_COPY_DIG_PLACED_BY_SWEEP", { runId: working, outcome: "JOINED" }]);
    expect((await store().readDig(working))?.position_ref).toBe("c2");
  }, 300_000);

  it("a dig placed by the runner after Start died (no join, no material, no picks) ends at once without holding the Delete, and its Try again writes it", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    // Start reserved the place and made the run, then stopped: no join, nothing sealed, no picks kept.
    const runId = randomUUID();
    expect((await asOwner(bo, () => heldApi().reserveDig({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, parentRef: null,
      positionRef: debate.position, runId }))).outcome).toBe("RESERVED");
    const run = await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true, runId });
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    await placedThenWritten(bo, debate, world, run);
  }, 300_000);

  it("a dig whose three reads all failed at its settle (its story written, the team alarmed): the sweep places it, it ends at once, and its Try again writes it", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const runId = randomUUID();
    expect((await asOwner(bo, () => heldApi().reserveDig({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, parentRef: null,
      positionRef: debate.position, runId }))).outcome).toBe("RESERVED");
    const run = await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true, runId });
    await oneReadyPath(run);
    const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const down = () => Promise.reject(Object.assign(new Error("down"), { code: "57P01" }));
    const spies = (["readDig", "isCopyDig", "joinBound"] as const).map((name) => vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, name).mockImplementation(down));
    try {
      const alarms = await alarmsWhile(async () => {
        expect(await runDigPathRewrite(vendors().composed.settings, settledSnapshot(run, world, workItemId))).toBe(false);
      });
      expect(alarms.map((line) => line.alarm)).toContain(HELD_COPY_DIG_UNKNOWN_AT_SETTLE);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await store().readDig(run)).toBeNull();
    await placedThenWritten(bo, debate, world, run);
  }, 300_000);

  it("the give-up clock: a wait for the dig's own result never starts it, and a pass that writes more starts it again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const troubleOf = async (run: string) => rowsOf<{ first_failed_at: Date }>("SELECT first_failed_at FROM held_copy.trouble WHERE run_id=$1", [run]);
    // Its path is answered but its paths are not stored yet: the dig waits for its result, and no clock is started.
    const waiting = await joinedHeldDig(bo, debate);
    expect(await new PostgresPathResultsRepository(runner).recordPathOutcome({ runId: waiting, pathId: "b1", outcome: outcomeFixture("READY") })).toBe("RECORDED");
    expect(await advanceHeldDig(world.composed.publicTree, waiting)).toBe("LEFT");
    expect(world.logged).toContainEqual(["HELD_COPY_DIG_DELAYED", expect.objectContaining({ runId: waiting, code: "HELD_COPY_DIG_INPUT_NOT_YET" })]);
    expect(await troubleOf(waiting)).toEqual([]);
    // A dig whose clock started two days ago: this pass writes its own rewrite on the copy, then fails on our side before the main answer.
    const run = await joinedHeldDig(bo, await publishedDebate(ana));
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    expect(await store().noteTrouble(run)).toBeInstanceOf(Date);
    await database.pool.query("ALTER TABLE held_copy.trouble DISABLE TRIGGER guard_record");
    await database.pool.query("UPDATE held_copy.trouble SET first_failed_at = now() - interval '2 days' WHERE run_id=$1", [run]);
    await database.pool.query("ALTER TABLE held_copy.trouble ENABLE TRIGGER guard_record");
    const answerFails = vi.spyOn(PostgresHeldCopyRunnerRepository.prototype, "recordAnswer").mockRejectedValue(Object.assign(new Error("down"), { code: "57P01" }));
    try {
      expect(await advanceHeldDig(world.composed.publicTree, run)).toBe("LEFT");
    } finally {
      answerFails.mockRestore();
    }
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await endsOf(run)).toEqual([]);
    const [clock] = await troubleOf(run);
    expect(Date.now() - clock!.first_failed_at.getTime()).toBeLessThan(60 * 60_000);
  }, 300_000);

  it("a round its owner re-opens is listed at once, not after the sweep's quiet time, and only calls since the re-open hold it back", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedHeldDig(bo, debate);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    expect(await store().recordEnd(run, "UNWRITTEN", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    // Re-opened a moment after its round ended: the sweep's quiet time (twenty minutes) has not passed.
    expect(await asOwner(bo, () => heldApi().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    expect(await store().readReopened(new Date(Date.now() + 1_000), 500)).toContain(run);
    const world = vendors();
    const advanced = vi.fn(async () => undefined);
    await sweepHeldCopies({ ...world.composed.publicTree, mapRun: async (id) => { if (id === run) await advanced(); } });
    expect(advanced).toHaveBeenCalled();
  }, 300_000);

  it("taken down while its rewrite is being written: the turn left with no row is closed, the round ends with the page's code and no Try again, and the copy is not running", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    let down = false;
    const world = vendors({ beforeReply: async (packet) => {
      if (!down && isOwnWriter(packet)) { down = true; await takenDown(debate); }
    } });
    const run = await heldDig(bo, debate, world);
    expect(await lineRowsOf(run)).toEqual([expect.objectContaining({ outcome: "FAILED", changed: null })]);
    expect(await rowsOf("SELECT failure_code FROM held_copy.line_update WHERE run_id=$1", [run])).toEqual([{ failure_code: "HELD_COPY_PAGE_CLOSED" }]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_CLOSED" }]);
    expect(await finishedMark(run)).toBe(true);
    // The copy is not running, so its Delete is not held up; the owner reads the dig as not written, with the code and no Try again.
    expect(await rowsOf("SELECT held_copy.copy_running((SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1)) AS running", [run])).toEqual([{ running: false }]);
    const ports = copyPorts();
    expect(await asOwner(bo, () => privateCopyPageOf(ports, bo.ownerRef, debate.ref))).toMatchObject({ page_state: "TAKEN_DOWN",
      digs: [{ run_ref: run, state: "NOT_WRITTEN", code: "HELD_COPY_PAGE_CLOSED", can_retry: false }] });
    expect((await asOwner(bo, () => heldApi().listOwnCopies(bo.ownerRef)))?.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, running: false })]);
    // Nothing is bought or written for it again.
    const asked = world.sent.length;
    await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 });
    expect(world.sent.length).toBe(asked);
    expect(await lineRowsOf(run)).toHaveLength(1);
    expect(await endsOf(run)).toHaveLength(1);
  }, 300_000);

  it("two runner processes sweep the same dig at once: only the one that holds it composes; the other leaves it, and nothing is bought twice", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedHeldDig(bo, debate);
    await oneReadyPath(run);
    await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    // The first runner's writer answers only once the second runner's pass is over.
    let writing: () => void = () => undefined;
    const started = new Promise<void>((resolve) => { writing = resolve; });
    let letGo: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { letGo = resolve; });
    const firstLog: Logged = [];
    const secondLog: Logged = [];
    const first = vendors({ beforeReply: async (packet) => { if (isOwnWriter(packet)) { writing(); await gate; } } }, firstLog);
    const second = vendors({}, secondLog);
    const otherPool = createPool(logins!.url("RUNNER_DATABASE_URL"));
    configureContentEncryption(otherPool, contentCipherFor(runner)!);
    try {
      const firstPass = sweepHeldCopies({ ...first.composed.publicTree, staleMs: 0 });
      await started;
      expect(await sweepHeldCopies({ ...second.composed.publicTree, pool: otherPool, staleMs: 0 })).toMatchObject({ advanced: 0 });
      letGo();
      expect(await firstPass).toMatchObject({ advanced: 1 });
    } finally {
      letGo();
      await otherPool.end();
    }
    expect(secondLog.filter(([event]) => event === "HELD_COPY_DIG_HELD_ELSEWHERE").map(([, detail]) => detail.runId)).toEqual([run]);
    expect(second.sent).toEqual([]);
    expect(first.sent.filter(isOwnWriter)).toHaveLength(1);
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "WRITTEN", failure_code: null }]);
    // The hold is given back once the pass is done.
    expect(await rowsOf("SELECT 1 FROM held_copy.dig_hold WHERE run_id=$1", [run])).toEqual([]);
  }, 300_000);

  it("a dig's own rewrite whose checker could never be asked is kept on the copy, marked not checked, and the copy's debate shows the mark", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors({ rewriteCheckOverLine: () => true });
    const run = await heldDig(bo, debate, world);
    expect(await rowsOf("SELECT outcome, not_checked, checker_lineage IS NULL AS unchecked FROM held_copy.line_update WHERE run_id=$1", [run]))
      .toEqual([{ outcome: "READY_WITH_RESERVATION", not_checked: "PATH_REWRITE_INPUT_OVER_LIMIT", unchecked: true }]);
    expect(await endsOf(run)).toEqual([{ round: 0, outcome: "WRITTEN", failure_code: null }]);
    // The copy's own debate read draws it with the mark, from its sealed text.
    const read = await asOwner(bo, () => privateCopyDebateOf(copyPorts(), bo.ownerRef, debate.ref));
    expect(read.kind).toBe("DEBATE");
    expect(read.kind === "DEBATE" ? read.debate.contributions : []).toEqual([expect.objectContaining({ own_rewrite: true, not_checked: true })]);
  }, 300_000);

  it("with the runner's switch off: a public dig and a first debate run as before, and nothing reads the copy at all", async () => {
    const [ana, dan] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const methods = Object.getOwnPropertyNames(PostgresHeldCopyRunnerRepository.prototype).filter((name) => name !== "constructor");
    const spies = methods.map((name) => vi.spyOn(PostgresHeldCopyRunnerRepository.prototype as unknown as Record<string, (...args: unknown[]) => unknown>, name));
    const queries = vi.spyOn(runner, "query");
    try {
      const world = vendors({}, [], false);
      expect(world.composed.publicTree.privateCopy).toBeUndefined();
      // A public dig, joined and settled as the asks route does it: its own row on the path's shared line, as before.
      const run = await createEncryptedStoryRun(database.pool, dan, "Would winter ridership fill it?");
      const parent = (await new PostgresPublicTreeRepository(api).readDigParent(debate.ref, null))!.parent_run_id;
      const admission: Extract<PublicDigAdmission, { kind: "ADMIT" }> = { kind: "ADMIT", positionRef: debate.position, parentRunId: parent, publicationRef: debate.ref,
        places: [`path:${debate.position}`], mode: "quick", picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: `path:${debate.position}`, text: "My own view." }] };
      expect(await joinPublicDigAtStart({ ownerRef: dan.ownerRef, childRunId: run, admission, now: new Date(), pool: api, tree: new PostgresPublicTreeRepository(api),
        contributions: new PostgresPublicDebateRepository(api), readPublicPageForDig: (ref) => application().readPublicPageForDig(ref), log: () => undefined })).toBe("JOINED");
      const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
      expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId))).toBe(true);
      expect(await rowsOf("SELECT 1 FROM identity.public_dig_input WHERE dig_run_id=$1", [run])).toHaveLength(1);
      expect(await rowsOf("SELECT 1 FROM identity.path_update_turn WHERE run_id=$1", [run])).toHaveLength(1);
      // A first debate is no dig: the story's place is left to it, and its suggestions are asked.
      expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(debate.root, world, "item-first"))).toBe(false);
      await runFirstDebateSuggestions(world.composed.settings, settledSnapshot(debate.root, world, "item-first"));
      await everySweep(world);
      expect(spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)).toBe(0);
      expect(queries.mock.calls.filter(([sql]) => String(typeof sql === "string" ? sql : (sql as { text?: string }).text).includes("held_copy"))).toEqual([]);
    } finally {
      for (const spy of spies) spy.mockRestore();
      queries.mockRestore();
    }
  }, 300_000);
});
