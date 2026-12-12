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
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import { PublicDebateSchema, StoryBodySchema, publicAddedPathRefOf, type PublicMaterial, type PublicDebate } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import {
  PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository, PostgresPublicationRepository,
  configureContentEncryption, contentCipherFor, createPool, decryptContentForRun, encryptAttestedContentForRun, migrate, withRunContentLease, type Pool
} from "@debateai/db";
import { PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { createPostgresProviderGateway } from "@debateai/runner";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { StoryRepository, type StoryWriteInput } from "@debateai/story";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { readPageCounts } from "../../apps/api/src/public-page-counts.js";
import { publicMaterialOf, sweepPublicPage } from "../../apps/api/src/public-tree.js";
import type { PublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { advanceHeldDig, openHeldMaterial, readHeldInput, sweepHeldCopies } from "../../apps/runner/src/held-copy-dig.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { pathUpdateIdOf } from "../../apps/runner/src/path-climb.js";
import { runDigPathRewrite, runFirstDebateSuggestions } from "../../apps/runner/src/path-rewrite.js";
import { sweepPublicTree } from "../../apps/runner/src/public-contribution.js";
import { DIG_NODES, SATISFIED, digSnapshot, fittingRewrite, isChecker } from "../support/path-rewrite-world.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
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
async function publishedDebate(author: StoryEncryptedOwner): Promise<Debate> {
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
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [], residual_objections: [], reversal_point: "none",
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
 * so, every reply to the rewrite's checker is unusable. Any call of the one check is answered and recorded, so a test sees that none came.
 */
function vendors(script: Readonly<{ rewriteCheckUnusable?: () => boolean }> = {}, logged: Logged = []) {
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
  const members = [{ provider: gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic"), providerRef: "ref-haiku", maker: "Anthropic" },
    { provider: gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI"), providerRef: "ref-glm", maker: "Z.AI" }];
  const targets = [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }];
  const composed = composePathRewrite({ pool: runner, members, targets, log: (event, detail) => { logged.push([event, detail]); } })!;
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
const chargesOf = async (runId: string): Promise<number> => Number((await rowsOf<{ n: string }>("SELECT count(*)::text AS n FROM ledger.model_spend WHERE run_id=$1", [runId]))[0]!.n);
/** A row of the copy's line, opened under the key of the dig that wrote it. */
async function textOfRow(run: string, updateId: string): Promise<string> {
  const row = (await rowsOf<{ content_ciphertext: unknown }>("SELECT content_ciphertext FROM held_copy.line_update WHERE update_id=$1", [updateId]))[0]!;
  const opened = await withRunContentLease(runner, [run], () => decryptContentForRun<{ text: { line: string } } | null>(runner, run, "held_copy.line_update" as never, updateId, row.content_ciphertext as never, null));
  return opened!.text.line;
}
const lineRowsOf = (run: string) => rowsOf<{ update_id: string; parent_run_id: string; position_ref: string; based_on_kind: string; based_on_id: string | null; outcome: string; changed: boolean | null }>(
  `SELECT turn.update_id, turn.parent_run_id, turn.position_ref, written.based_on_kind, written.based_on_id, written.outcome, written.changed
    FROM held_copy.turn AS turn LEFT JOIN held_copy.line_update AS written ON written.update_id = turn.update_id WHERE turn.run_id=$1 ORDER BY turn.climb_step`, [run]);
const answersOf = (copyOf: string) => rowsOf<{ update_id: string; run_id: string; answer_seq: number; based_on_update_id: string | null; outcome: string }>(
  "SELECT update_id, run_id, answer_seq, based_on_update_id, outcome FROM held_copy.answer WHERE copy_id=(SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1) ORDER BY answer_seq", [copyOf]);
const finishedMark = async (run: string): Promise<boolean> => (await rowsOf("SELECT 1 FROM held_copy.finished WHERE run_id=$1", [run])).length === 1;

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
    cards: [await new PostgresPublicTreeRepository(api).readCardState(debate.ref, publicAddedPathRefOf("w")!), await new PostgresPublicTreeRepository(api).readCardState(debate.ref, debate.position)],
    turns: await rowsOf(`SELECT * FROM identity.path_update_turn WHERE parent_run_id = $2 OR run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref, debate.root]),
    rows: await rowsOf(`SELECT update_id, run_id, outcome FROM identity.path_update WHERE parent_run_id = $2 OR run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref, debate.root]),
    pageRows: await rowsOf("SELECT update_seq, update_id, kind, dig_run_id FROM identity.public_debate_update WHERE publication_ref = $1 ORDER BY update_seq", [debate.ref]),
    contributions: await rowsOf(`SELECT dig_run_id, outcome FROM identity.public_contribution WHERE publication_ref = $1 OR dig_run_id IN ${copyDigs} ORDER BY dig_run_id`, [debate.ref]),
    checks: await rowsOf(`SELECT dig_run_id, round, verdict FROM dig_check.verdict WHERE dig_run_id IN ${copyDigs} ORDER BY 1, 2`, [debate.ref]),
    answers: await rowsOf(`SELECT update_id, trigger_run_id FROM identity.main_answer_update WHERE run_id = $2 OR trigger_run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref, debate.root]),
    goneAnswers: await rowsOf(`SELECT update_id FROM identity.public_answer_update WHERE publication_ref = $1 OR run_id IN ${copyDigs} ORDER BY update_id`, [debate.ref]),
    climbs: await rowsOf(`SELECT dig_run_id FROM identity.public_climb_done WHERE dig_run_id IN ${copyDigs}`, [debate.ref])
  };
  return JSON.stringify(shared);
}

/**
 * What the dig's AIs read, as the API's Start seals it for a dig of a copy: the page as it reads now (the copy's moment), with the copy's own rows
 * on it: each path at its newest text on the copy, and each earlier dig of the copy with its own paths.
 */
async function copyMaterialOf(debate: Debate, run: string): Promise<PublicMaterial> {
  const base = publicMaterialOf(await page(debate.ref), { now: new Date() });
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

type Place = Readonly<{ parentRunId?: string; positionRef?: string }>;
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
  const material = await seal(run, "held_copy.material", materialId, await copyMaterialOf(debate, run));
  expect(await asOwner(digger, () => heldApi().recordMaterial(digger.ownerRef, materialId, run, material))).toBe("RECORDED");
  await beforeSettle?.(run);
  const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  expect(await runDigPathRewrite(world.composed.settings, settledSnapshot(run, world, workItemId))).toBe(true);
  return run;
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
    expect(await finishedMark(run)).toBe(true);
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

  it("a copy whose debate is hidden for a review lets a running dig finish on the copy", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const world = vendors();
    const run = await heldDig(bo, debate, world, {}, async () => {
      await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
        VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
    });
    expect((await store().readDig(run))?.state).toBe("UNDER_REVIEW");
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect((await answersOf(run)).map((answer) => answer.outcome)).toEqual(["READY"]);
    expect(await finishedMark(run)).toBe(true);
    expect(world.checks).toEqual([]);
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
    expect(await finishedMark(run)).toBe(false);
    expect(world.sent).toEqual([]);
    expect(await spentOf(run, "PATH_CLIMB")).toBe(0);
    expect(logged.filter(([event]) => event === "HELD_COPY_DIG_CLOSED").map(([, detail]) => detail.runId)).toEqual([run]);
    const closed = new Set<string>();
    expect(await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 }, closed)).toEqual({ listed: 1, advanced: 1 });
    expect(closed.has(run)).toBe(true);
    expect(await sweepHeldCopies({ ...world.composed.publicTree, staleMs: 0 }, closed)).toEqual({ listed: 1, advanced: 0 });
    expect(world.sent).toEqual([]);
    expect(await lineRowsOf(run)).toEqual([]);
  }, 300_000);

  it("a run on a copy that also got into the public tree: the public lane writes nothing for it, takes no turn on the shared line and asks no check", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const logged: Logged = [];
    const world = vendors({}, logged);
    // 0256 refuses a copy for a run already public; the other way round (the copy first) is the API's Start's to refuse. Here it was not.
    const run = await heldDig(bo, debate, world, {}, async (dig) => {
      expect(await asOwner(bo, () => new PostgresPublicTreeRepository(request).join({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root,
        childRunId: dig, positionRef: debate.position }))).toMatchObject({ outcome: "JOINED" });
    });
    const before = await everythingShared(debate);
    await sweepPublicTree({ ...world.composed.publicTree, staleMs: 0, log: (event, detail) => { logged.push([event, detail]); } });
    await pageSweep();
    expect(await everythingShared(debate)).toBe(before);
    expect(await rowsOf("SELECT 1 FROM identity.path_update_turn WHERE run_id=$1", [run])).toEqual([]);
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))?.outcome).toBeNull();
    expect(world.checks).toEqual([]);
    expect(logged.filter(([event]) => event === "PUBLIC_DIG_ON_A_PRIVATE_COPY").map(([, detail]) => detail.runId)).toEqual([run]);
    // Its work went onto the copy, as any dig of a copy's.
    expect((await lineRowsOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await finishedMark(run)).toBe(true);
  }, 300_000);
});
