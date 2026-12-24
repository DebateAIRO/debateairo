// tests/integration/public-dig-end-game.test.ts
// Stage 1 "one answer", Task 18, on real PostgreSQL through the REAL gateway with scripted vendors on a fake fetch: a visitor's dig on a public page,
// and a dig on a person's private copy of one, write the debate's WHOLE ANSWER again when that answer is the thing its person asked for. Who may
// read what is the point: a visitor's dig starts from the page and from what other visitors' digs wrote, never from the owner's private digs or
// notebook; once staff changed the page nothing staff's page does not show is handed to a dig or served; a second try buys nothing twice; and a
// debate without an end game is dug as before. In the style of public-tree-flow.test.ts and private-copy-runner.test.ts. Data is made up.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import {
  NotebookSchema, PublicDebateSchema, StoryBodySchema, endGamePlainTexts, publicAddedPathRefOf, publicAdvicePieceOf, publicBranchesOf, type EndGame, type Notebook, type PublicDebate, type PublicMaterial
} from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek, type CryptoEnvelope
} from "../../packages/crypto/src/index.js";
import {
  PostgresDigAttemptRunnerRepository, PostgresDigCheckRunnerRepository, PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathResultsRepository, PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository,
  PostgresPublicFlagRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository, PostgresPublicationRepository, PostgresStartPathsStore, 
  configureContentEncryption, contentCipherFor, createPool, migrate, type Pool
} from "@debateai/db";
import type { PromptPacket } from "@debateai/providers";
import { readPromptFrame } from "@debateai/providers";
import { createPostgresProviderGateway } from "@debateai/runner";
import { StoryRepository, endGameText, type StoryWriteInput } from "@debateai/story";
import { contributionStateOf } from "../../apps/api/src/index.js";
import { sweepPublicReviewPurge } from "../../apps/api/src/public-flag.js";
import { readPageCounts } from "../../apps/api/src/public-page-counts.js";
import { joinPrivateCopyAtStart, privateCopyDebateOf, privateCopyPortsOf } from "../../apps/api/src/private-copy.js";
import { admitPublicDig, joinPublicDigAtStart, ownDigStandingOf, sweepPublicPage, type PublicDigAdmission } from "../../apps/api/src/public-tree.js";
import type { PublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { canonicalPublicReviewBinding, groundFieldsOf } from "../../apps/api/src/staff/public-review.js";
import { advanceHeldDig, openHeldMaterial } from "../../apps/runner/src/held-copy-dig.js";
import { publicDigWish } from "../../apps/runner/src/public-dig-wish.js";
import { answerRoleOfRun } from "../../apps/runner/src/result-debate.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { openPublicMaterial } from "../../apps/runner/src/path-rewrite-sources.js";
import { sendDigVersion } from "../../apps/api/src/dig-check.js";
import { runDigPathRewrite } from "../../apps/runner/src/path-rewrite.js";
import { mainAnswerUpdateIdOf } from "../../apps/runner/src/path-climb.js";
import { advanceClimbAttempts, advancePublicDig, sweepPublicTree } from "../../apps/runner/src/public-contribution.js";
import { publicTreePortsOf } from "../../apps/runner/src/public-tree-sources.js";
import { branchFixture, branchesFixture, outcomeFixture } from "../support/branchesFixture.js";
import { DIG_NODES, SATISFIED, butterTo, digPathsOf, digSnapshot, fieldsOf, fittingRewrite, inTheSameWords, isChecker, pathOf, type SentItem } from "../support/path-rewrite-world.js";
import { endGameReply, publicEndGame } from "../support/public-end-game-fixture.js";
import { refreshPublicListing } from "../support/public-listing.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let api: Pool;
let runner: Pool;
let erasure: Pool;
let request: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));

const QUESTION = "What is the best panettone recipe?";
const PATH_LINE = "The two-dough path: it keeps the crumb open.";
const POINT = "cccccccc-0000-4000-8000-000000000001";
const CARD_TEXT = "What would change it.";
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none", buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** In the debate's own notebook only: no page holds it. */
const PRIVATE_POINT = "PRIVATE-POINT: my own oven runs cold";
/** What a private dig of its owner's found. */
const PRIVATE_FIND = "PRIVATE-DIG: the malt trick keeps it soft";
const GAME = publicEndGame();
const HEALTH = publicEndGame({ harm: true });
/** Text of the recipe that is in no plain text of it: staff's page never shows it. */
const HIDDEN = ["Two paths weigh the crumb differently.", "https://bakery.example/panettone", "A panettone recipe I can bake at home"];

const rowsOf = async <T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): Promise<T[]> => (await database.pool.query<T>(sql, [...params])).rows;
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
async function account(): Promise<StoryEncryptedOwner> {
  const [userId, ownerRef, sessionId] = [randomUUID(), randomUUID(), randomUUID()];
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, `sha256:${randomBytes(32).toString("hex")}`, `sha256:${randomBytes(32).toString("hex")}`]);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  tokens.set(ownerRef, await seedLiveSession(database.pool, userId));
  return Object.freeze({ userId, ownerRef, sessionId, secretRoot, runKeys });
}
const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);

/* ----------------------------------------------------------------- the public debate */

type Debate = Readonly<{ root: string; ref: string; position: string; author: StoryEncryptedOwner }>;
const results = () => new PostgresPathResultsRepository(runner);
const entry = (ref: string, over: Partial<Notebook["entries"][number]>): Notebook["entries"][number] =>
  ({ ref, kind: "SETTLED", status: "SETTLED", path_id: null, path: null, text: "Text", attack: null, page: null, reason: null, node_ids: [], ...over });
/** The page's own notebook, as the publish writes it: what the page itself holds. */
const pageBook = (position: string): Notebook => NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [entry("N1", { kind: "BRIEF", status: "FOUND", text: GAME.asked_for }),
  entry("N2", { path_id: position, path: "The dough", text: "Butter: 180 g" }), entry("N3", { text: "The oven stays at 170 °C." })] });
/** The debate's own notebook, private: the page's with a point of its owner's. */
const ownBook = (position: string): Notebook => ({ ...pageBook(position), entries: [...pageBook(position).entries, entry("N4", { kind: "ATTACK", status: "OPEN", attack: "DISPUTED", path_id: position, path: "The dough", text: PRIVATE_POINT })] });

function node(id: string, claim: string) {
  const number = { value: 0.6, kind: "HONEST_SCORE", source: "REDACTED_OWNER_ONLY", producer: "fixture", provenance_ref: "REDACTED_OWNER_ONLY", replay_handle: "REDACTED_OWNER_ONLY" };
  return { node_id: id, claim, way_of_knowing: "REASONING", base_score: number, final_strength: null, provenance_ref: "REDACTED_OWNER_ONLY", maker_lineage: null, review: null, locator: null,
    stranger_restatement: { check_status: "NOT_SAMPLED" }, defeater_refs: [], defeater_exhaustion_marked: false, disagreement: null, condition_marks: [], abstention: null, staleness_state: "FRESH", relevant_as_of: "2026-01-01T00:00:00.000Z" };
}
/**
 * A debate whose answer is the thing asked for, published as the publish leaves it: its first copy (the two plain texts), its private first
 * parts under its own key, and the page's pieces. `game` null: a debate without an end game. `pieces` false: the page has none written.
 */
async function published(input: Readonly<{ game?: EndGame | null; pieces?: boolean; whilePrivate?: (debate: Omit<Debate, "ref">) => Promise<void> }> = {}): Promise<Debate> {
  const author = await account();
  const game = input.game === undefined ? GAME : input.game;
  const root = await createEncryptedStoryRun(database.pool, author, QUESTION);
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const [position, ref, at] = ["b1", randomUUID(), new Date()];
  const story = StoryBodySchema.parse({ shape_id: "general", short: { headline: "Headline.", summary: "Summary.", confidence: "Fairly sure.",
    paths: [{ position_ref: position, fate: "HELD_UP", line: PATH_LINE, node_refs: [POINT] }], change: { text: CARD_TEXT, node_refs: [POINT] } },
    why: { reasons: [{ text: "A paragraph.", node_refs: [POINT] }] }, long: { sections: ["One", "Two", "Three"].map((title) => ({ title, paragraphs: [{ text: "A paragraph.", node_refs: [POINT] }] })) }, reviewer_note: null });
  expect(await new StoryRepository(database.pool).insert({ runId: root, answerId, answerVersion: 1, outcome: "READY", failureCode: null, shapeId: "general", packVersion: "2026-09-26.1", packFingerprint: "f".repeat(64),
    storytellerLineage: { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" }, checkerLineage: { maker: "maker-b", model_id: "model-b", transport: "openai-compatible-http", provider_ref: "provider:b" },
    rounds: 1, artifactRefs: [randomUUID()], body: story, reservation: null, verdictBasis: null, pointNumbers: null, languageTag: "en", storytellerRepairs: 0 })).toBe("INSERTED");
  if (game !== null) {
    // Only a debate argued on chosen paths has an end game: its one path, with its answer so far.
    expect(await new PostgresStartPathsStore(runner).recordStartPaths({ runId: root, source: "MENU", width: 3, chosenBy: "PERSON", carryOnToReport: false, menu: null, paths: [{ pathId: "b1", pathNo: 1, author: "AI_SUGGESTION",
      title: "The dough", question: "How should the dough be made?", viewpoints: [{ viewpointId: null, pickNo: null, title: "The dough", question: "How should the dough be made?", own: false }], ownWords: [] }] })).toBe("RECORDED");
    expect(await results().recordPathOutcome({ runId: root, pathId: "b1", outcome: outcomeFixture("READY", { text: { line: PATH_LINE, summary: "Two rises, one night.", fate: "HELD_UP" }, rests_on: [] }) })).toBe("RECORDED");
    expect(await results().recordEndGame({ runId: root, version: "first", endGame: game, notebook: ownBook(position) })).toBe("RECORDED");
  }
  await input.whilePrivate?.({ root, position, author });
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(), question: QUESTION,
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: (game === null ? ["The first answer."] : endGamePlainTexts(game)).map((text) => ({ text })), badges: [], residual_objections: [],
      reversal_point: "none", as_of: at.toISOString(), nodes: [node(POINT, "Two doughs trap more gas.")], edges: [], tree_included: true },
    ...(game === null ? {} : { branches: publicBranchesOf(branchesFixture([branchFixture(1, { title: "The dough" })])) }),
    story_short: { headline: story.short.headline, summary: story.short.summary, confidence: story.short.confidence, paths: story.short.paths, change: story.short.change, reviewer_note: null } });
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(snapshot);
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  if (game !== null && input.pieces !== false) {
    const [first, advice] = await application().withReviewKey(ref, root, (cipher) => [cipher.encrypt({ v: 1, end_game: game, settled: {}, notebook: pageBook(position) }), cipher.encrypt(publicAdvicePieceOf(game.harm))] as const);
    expect(await new PostgresPublicPageRepository(api).recordResult(ref, author.ownerRef, first, advice)).toBe("RECORDED");
  }
  return { root, ref, position, author };
}

function application(): PostgresPublicationApplication {
  return new PostgresPublicationApplication(new PostgresPublicationRepository(api, { hash: () => "sha256:0" } as never), publicationCipher, undefined, undefined, undefined, undefined, null, {
    readUpdates: (ref) => new PostgresPublicDebateRunnerRepository(api).readPageUpdates(ref),
    readReports: (ref) => new PostgresPublicPageRepository(api).readReports(ref),
    readReportOutcomes: (ref) => new PostgresPublicPageRepository(api).readReportOutcomes(ref),
    readOverlay: (ref) => new PostgresPublicReviewRepository(api).readOverlay(ref),
    isHeld: (ref) => new PostgresPublicReviewRepository(api).isHeld(ref),
    readResult: (ref) => new PostgresPublicPageRepository(api).readResult(ref),
    recordResult: (ref, ownerRef, first, advice) => new PostgresPublicPageRepository(api).recordResult(ref, ownerRef, first, advice),
    runHasEndGame: (runId) => new PostgresPublicPageRepository(api).runHasEndGame(runId)
  }, undefined, { readEndGame: (runId, version) => new PostgresPathResultsRepository(api).readEndGame(runId, version), runHasEndGame: (runId) => new PostgresPublicPageRepository(api).runHasEndGame(runId) });
}
const page = async (debate: Debate): Promise<PublicDebate> => (await application().readPublicDebate(debate.ref))!;
const allowEverything: PublicationContentCheck = { check: async () => ({ outcome: "ALLOW" }) };
/** The page's check as it stands: it refuses what holds this text among the texts it reads. */
const refusing = (text: string): PublicationContentCheck => ({ check: async ({ snapshot }) => extractCheckedText(snapshot).some((one) => one.text.includes(text))
  ? { outcome: "BLOCK" } as Awaited<ReturnType<PublicationContentCheck["check"]>> : { outcome: "ALLOW" } });
/** Every line marked as one a dig changed, as the owner's own answer will hold it; `linesMarked`: the versions the sweep reads hold it, before anything writes the mark. */
const markedAll = (game: EndGame): EndGame => ({ ...game, parts: game.parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, changed: true })) })) });
let linesMarked = false;
/** The page's own sweep, as main.ts composes it. */
type SweepOver = Pick<Parameters<typeof sweepPublicPage>[0], "digChecks">;
const pageSweep = (contentCheck: PublicationContentCheck = allowEverything, over: SweepOver = {}) => sweepPublicPage({ pool: api, page: new PostgresPublicPageRepository(api), contributions: new PostgresPublicDebateRunnerRepository(api), tree: new PostgresPublicTreeRepository(api),
  contentCheck, reportContentCheck: allowEverything, ...over,
  pageCounts: async ({ publicationRef, digRunId }) => {
    const publication = await application().readPublicationRun(publicationRef);
    return publication === null ? null : readPageCounts(api, { publicationRef, rootRunId: publication.runId, publishedAt: publication.publishedAt, digRunId });
  },
  endGames: {
    readEndGame: async (runId, version) => { const game = await new PostgresPathResultsRepository(api).readEndGame(runId, version); return game === null || !linesMarked ? game : markedAll(game); }, readNotebook: (runId, version) => new PostgresPathResultsRepository(api).readNotebook(runId, version),
    recordPiece: (ref, updateId, content) => new PostgresPublicPageRepository(api).recordUpdateResult(ref, updateId, content),
    changedByReview: async (ref) => (await new PostgresPublicReviewRepository(api).readOverlay(ref))?.changed === true,
    nodeIdsOf: async (ref) => (await application().readPublicDebate(ref, { withOneCompany: false }))?.answer.nodes?.map((one) => one.node_id) ?? null
  },
  withPublicationKey: (ref, use) => application().withPublicationKey(ref, use) });
const storedPieces = async (debate: Debate): Promise<readonly string[]> =>
  (await rowsOf<{ piece: string; content_ciphertext: CryptoEnvelope }>("SELECT piece FROM identity.public_debate_result WHERE publication_ref=$1 ORDER BY piece", [debate.ref])).map((row) => row.piece);

/* ----------------------------------------------------------------- the AIs, behind the real gateway */

const contractOf = (packet: PromptPacket): string => readPromptFrame({ messages: packet.messages.slice(0, 2) }).contractId;
const [WRITE, CHECK] = ["end-game.write.after-dig.v2", "end-game.check.v1"] as const;
/** The checker of a dig's own rewrite, and the writer and checker of the level above it. */
const [OWN_CHECK, LEVEL_WRITE, LEVEL_CHECK] = ["path-rewrite.checker.v4", "path-rewrite.climb-writer.v1", "path-rewrite.checker.v3"] as const;
/** The writers of a rewrite in items: of the path a marked dig was dug from, and of the level above it; and the writer of one in text only. */
const [ITEMS_WRITE, LEVEL_ITEMS_WRITE, TEXT_WRITE] = ["path-rewrite.writer.end-game.v1", "path-rewrite.climb-writer.end-game.v1", "path-rewrite.writer.v5"] as const;
/** The ask contract of a dig in a debate with an end game, as Start marks it. */
const MARKED = { audience: "story-test", dig_run: true, dig_end_game: { version: null, ref: null } } as const;
/** What each dig's own rewrite says of its two paths (tests/support/path-rewrite-world.ts). */
const [FIRST_LINE, SECOND_LINE] = ["Winter ridership falls.", "Winter crowds fill both piers."] as const;
/** The final codes of an update whose own material may not be written from. */
const [COPY_OUTDATED, PAGE_REVIEWED] = ["MAIN_ANSWER_COPY_OUTDATED", "MAIN_ANSWER_PAGE_REVIEWED"] as const;
let drafts = 0;
/** Runs what another process would do: outside the content lease a call of this one is made under. */
const inAnotherProcess = AsyncLocalStorage.snapshot();
/**
 * `title`: of the answers this world writes. `line`: what each rewritten path says. `checkEndGame` false: the answer's checker gives nothing usable;
 * `checkOwn` false: nor does the checker of a dig's own rewrite; `checkLevel` false: nor that of the level above a dig.
 */
type Script = { title: string; line?: string;
  /** Stage 2, Task 26c, a marked dig: the items its own rewrite gives back, and those of the level above it (as they were when not said). */
  items?: (items: readonly SentItem[], ref: string) => readonly unknown[]; levelItems?: (items: readonly SentItem[], ref: string) => readonly unknown[];
  /** What the level above a marked dig says it did not take, of the second point given there. */
  levelNotTaken?: string;
  /** The reason a marked dig gives for leaving the butter out: its refusal of the item, first in `not_taken`. */
  noButter?: string;
  /** The one check refuses this text, and offers the dig without it. */
  refuse?: string; checkEndGame?: boolean; checkOwn?: boolean; checkLevel?: boolean; result?: Readonly<Record<string, unknown>>;
  /** Run before each reply: what another copy of the runner does meanwhile. */
  meanwhile?: (contract: string) => Promise<void> };
function world(script: Script) {
  const sent: PromptPacket[] = [];
  const guard = () => new CostEnvelopeGuard({ store: new PostgresModelSpendStore(runner), policy: { perRunCeilingMicros: 250_000, closingCeilingMicros: 440_000, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 100_000 } });
  const answerTo = (packet: PromptPacket): string => {
    const contract = contractOf(packet);
    if (contract === "public.dig-check.v1") {
      if (script.refuse !== undefined && packet.messages.at(-1)!.content.includes(script.refuse)) {
        return JSON.stringify({ call: /[0-9a-f]{32}/u.exec(readPromptFrame(packet).fence)?.[0] ?? "", verdict: "NOT_ALLOWED", reason: "PERSONAL", problem_texts: [script.refuse],
          proposal: { texts: [], remove_texts: [script.refuse], drop_sources: [] }, possibly_illegal: false });
      }
      return JSON.stringify({ call: /[0-9a-f]{32}/u.exec(readPromptFrame(packet).fence)?.[0] ?? "", verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null, possibly_illegal: false });
    }
    if (contract === CHECK) return script.checkEndGame === false ? "not json" : JSON.stringify({ gaps: [] });
    if (contract === WRITE) return endGameReply(fieldsOf(packet).get("notebook")!, script.title);
    if (contract === "answer-update-check.v1" && script.checkEndGame === false) return "not json";
    if (contract === OWN_CHECK && script.checkOwn === false) return "not json";
    if (contract === LEVEL_CHECK && script.checkLevel === false) return "not json";
    if (contract.includes("check") || isChecker(packet)) return SATISFIED;
    if (contract.startsWith("answer-update.")) return JSON.stringify({ segments: [{ text: "An ordinary newer answer.", rests_on: [] }], moved: "The dig weighed the winter.", settled: "", still_open: null });
    if (contract === ITEMS_WRITE || contract === LEVEL_ITEMS_WRITE) {
      const { view } = JSON.parse(fittingRewrite(packet)) as { view: unknown };
      const reply = inTheSameWords(packet, contract === ITEMS_WRITE ? script.items : script.levelItems, { ...(contract === ITEMS_WRITE ? { view } : {}),
        ...(contract === ITEMS_WRITE || script.levelNotTaken === undefined ? {}
          : { not_taken: [{ point: digPathsOf(packet).flatMap((path) => path.points)[1]!.ref, what: script.levelNotTaken, why: "It does not hold at home.", path: null }] }),
        ...(script.line === undefined ? {} : { line: script.line }) });
      if (script.noButter === undefined || contract !== ITEMS_WRITE) return reply;
      const given = JSON.parse(reply) as { items: readonly SentItem[]; not_taken: readonly Readonly<{ point: string }>[] };
      return JSON.stringify({ ...given, items: given.items.filter((one) => !one.item.startsWith("Butter")),
        not_taken: [{ point: given.not_taken[0]!.point, what: "Butter: 180 g", why: script.noButter, path: null }, ...given.not_taken.slice(1)] });
    }
    drafts += 1;
    return fittingRewrite(packet, { line: script.line ?? `Partly: draft ${String(drafts)} of the dough.`, ...(contract === "path-rewrite.writer.v5" ? script.result ?? {} : {}) });
  };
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
      await inAnotherProcess(async () => script.meanwhile?.(contractOf(packet)));
      return new Response(JSON.stringify({ id: `${name}-${String(sent.length)}`, model, choices: [{ message: { content: answerTo(packet) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    }
  });
  const members = [{ provider: gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic"), providerRef: "ref-haiku", maker: "Anthropic" }, { provider: gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI"), providerRef: "ref-glm", maker: "Z.AI" }];
  const logged: string[] = [];
  const composed = composePathRewrite({ pool: runner, members, targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }], privateCopyOffered: true,
    log: (event, detail) => { logged.push(JSON.stringify({ event, ...detail })); } })!;
  /** The calls that wrote or checked a whole answer, in order. */
  const answerCalls = () => sent.map(contractOf).filter((contract) => /^(?:end-game\.|answer-update|result\.)/u.test(contract));
  const written = (): ReadonlyMap<string, string> => fieldsOf(sent.filter((packet) => contractOf(packet) === WRITE).at(-1)!);
  return { sent, members, composed, logged, answerCalls, written };
}
type World = ReturnType<typeof world>;

const settledSnapshot = (run: string, { members }: World, workItemId: string): StoryWriteInput => {
  const idOf = (name: string) => `${run.slice(0, 8)}-0000-4000-8000-0000000000${name}`;
  const ids = { yes: idOf("01"), no: idOf("02"), queues: idOf("03"), bridge: idOf("04"), buses: idOf("05") };
  const to = new Map<string, string>(Object.entries(DIG_NODES).map(([name, id]) => [id, ids[name as keyof typeof ids]]));
  const snapshot = digSnapshot(run, { resolve: (ref: string) => {
    const member = members.find((one) => one.providerRef === ref);
    return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef };
  }, backups: members }, { workItemId });
  return { ...snapshot, nodes: snapshot.nodes.map((one) => ({ ...one, nodeId: to.get(one.nodeId)! })),
    arrows: snapshot.arrows.map((arrow) => ({ ...arrow, sourceNodeId: to.get(arrow.sourceNodeId)!, targetNodeId: to.get(arrow.targetNodeId!)! })),
    verdictBasis: { ...snapshot.verdictBasis, winner_node_id: ids.no, runner_up_node_id: ids.yes } } as StoryWriteInput;
};
/** A dig's own debate ends, and what follows it runs. */
async function settled(run: string, by: World, giveUp: Readonly<{ giveUpMs?: number }> = { giveUpMs: 0 }): Promise<void> {
  const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  expect(await runDigPathRewrite({ ...by.composed.settings, ...giveUp }, settledSnapshot(run, by, workItemId))).toBe(true);
}
/** The runner's and the page's sweeps, as they run after a dig. */
async function sweeps(by: World, check?: PublicationContentCheck, over?: SweepOver): Promise<void> {
  await pageSweep(check, over);
  await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0 });
  await pageSweep(check, over);
}

type Place = Readonly<{ /** The words of an open point of the author's own answer, dug from their own page of it (stage 2): admitted by the real admission. */
  openPoint?: string; card?: string; free?: boolean; marked?: true; /** Start found that nothing was typed, and the dig keeps it (0255). */ nothingTyped?: true; copyOfTheReleaseBefore?: boolean; pageUnread?: boolean; under?: Readonly<{ run: string; position: string }> }>;
/** A visitor's dig on the page, as the asks route starts one, then settled with everything after it: on the debate's path, on a card, or under another dig. */
async function visitorDig(debate: Debate, by: World, place: Place = {}, digger?: StoryEncryptedOwner): Promise<Readonly<{ run: string; who: StoryEncryptedOwner; material: PublicMaterial }>> {
  const dig = await visitorStarts(debate, place, digger);
  await settled(dig.run, by, place.copyOfTheReleaseBefore === true ? {} : undefined);
  await sweeps(by);
  return dig;
}
/** Its Start alone. */
async function visitorStarts(debate: Debate, place: Place = {}, digger?: StoryEncryptedOwner): Promise<Readonly<{ run: string; who: StoryEncryptedOwner; material: PublicMaterial }>> {
  const who = digger ?? await account();
  const run = await createEncryptedStoryRun(database.pool, who, "Would a longer rise help?", undefined, { digRun: true, planTier: place.free === true ? "free" : "premium", ...(place.marked === true ? { askContract: MARKED } : {}) });
  const parent = place.under?.run ?? (await new PostgresPublicTreeRepository(api).readDigParent(debate.ref, null))!.parent_run_id;
  const position = place.under?.position ?? debate.position;
  const on = place.card === undefined ? { positionRef: position, places: [`path:${position}`] } : { positionRef: publicAddedPathRefOf(place.card)!, places: [place.card], card: { place: place.card, text: CARD_TEXT } };
  let admission: PublicDigAdmission = { kind: "ADMIT", parentRunId: parent, publicationRef: debate.ref, mode: "quick", picks: [], ...on };
  if (place.openPoint !== undefined) {
    const text = place.openPoint;
    admission = await admitPublicDig({ parent: { public_ref: debate.ref, places: ["eg:first:7"], mode: "quick" }, free: place.free === true }, { readPublicDebate: (ref) => application().readPublicDebate(ref),
      tree: new PostgresPublicTreeRepository(api), readOwnOpenPoint: async () => ({ version: "first", ref: "N2", pathId: position as "b1", text }) });
  }
  if (admission.kind !== "ADMIT") throw new Error(`not admitted: ${JSON.stringify(admission)}`);
  const marks = new PostgresPublicReviewRepository(api);
  // The page as the admission read it, for a page that cannot be read as the dig joins.
  const admitted = place.pageUnread === true ? { pageAtAdmission: { page: await page(debate), mark: (await marks.readPageMark(debate.ref))! },
    readPageMark: (ref: string) => marks.readPageMark(ref), pause: async () => undefined } : {};
  const said: string[] = [];
  expect(await joinPublicDigAtStart({ ownerRef: who.ownerRef, childRunId: run, admission, now: new Date(), pool: api, tree: new PostgresPublicTreeRepository(api), contributions: new PostgresPublicDebateRepository(api),
    ...admitted, ...(place.nothingTyped === true ? { startDecision: { picks: [], nothingTyped: true } } : {}), readPublicPageForDig: async (ref) => {
      if (place.pageUnread === true) throw new Error("not read");
      const read = await application().readPublicPageForDig(ref);
      return read === null || place.copyOfTheReleaseBefore !== true ? read : { ...read, endGameBase: null };
    }, log: (line) => { if (place.pageUnread !== true) throw new Error(line); said.push((JSON.parse(line) as { code: string }).code); } })).toBe("JOINED");
  expect(said).toEqual(place.pageUnread === true ? ["PUBLIC_DIG_PAGE_AS_ADMITTED"] : []);
  return { run, who, material: (await openPublicMaterial(runner, run))! };
}
/**
 * A private dig of the owner's on their debate's path, with a view of their own; or, `how` the place of an open point of their answer, from
 * there with nothing typed. `how` true: marked as a dig in a debate with an end game.
 */
async function ownDig(debate: Omit<Debate, "ref">, by: World, how?: string | true): Promise<string> {
  const from = typeof how === "string" ? how : undefined;
  const run = await createEncryptedStoryRun(database.pool, debate.author, "Does malt keep it soft?", undefined, { digRun: true, planTier: "premium", ...(how === true ? { askContract: MARKED } : {}) });
  // From an open point the link keeps the point's place and its path beside it, as `joinAtStart` sends them.
  const places = from === undefined ? [`path:${debate.position}`] : [from, `path:${debate.position}`];
  expect((await new PostgresInvestigationRepository(api).join({ ownerRef: debate.author.ownerRef, parentRunId: debate.root, childRunId: run, places, mode: "quick" })).outcome).toBe("JOINED");
  expect(await new PostgresDigPicksRepository(api).record({ ownerRef: debate.author.ownerRef, runId: run, parentRunId: debate.root, positionRef: debate.position,
    picks: from === undefined ? [{ kind: "OWN_VIEW", suggestionId: null, place: `path:${debate.position}`, author: "PERSON_OWN_VIEW", text: "Malt keeps it soft." }] : [] })).toBe("RECORDED");
  await settled(run, by);
  return run;
}

type Version = Readonly<{ update_id: string; trigger_run_id: string; outcome: string; failure_code: string | null }>;
const versionsOf = (debate: Debate) => rowsOf<Version & Record<string, unknown>>("SELECT update_id,trigger_run_id,outcome,failure_code FROM identity.main_answer_update WHERE run_id=$1 ORDER BY answer_seq", [debate.root]);
const versionBy = async (debate: Debate, run: string): Promise<Version> => (await versionsOf(debate)).filter((row) => row.trigger_run_id === run).at(-1)!;
const partsOf = async (run: string): Promise<string[]> => (await rowsOf<{ part: string }>("SELECT part FROM core.path_result_part WHERE run_id=$1 AND (part LIKE 'endgame:%' OR part LIKE 'notebook:%') ORDER BY part", [run])).map((row) => row.part).sort();
const textsOn = (notebook: Notebook, pathId: string): string[] => notebook.entries.filter((one) => one.path_id === pathId && one.kind === "SETTLED").map((one) => one.text);
const spentOf = async (run: string, source: string): Promise<number> => Number((await rowsOf<{ total: string }>("SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend WHERE run_id=$1 AND spend_source=$2", [run, source]))[0]!.total);
const callsOf = async (run: string, source: string): Promise<number> => Number((await rowsOf<{ n: string }>("SELECT count(*)::text AS n FROM ledger.model_spend WHERE run_id=$1 AND spend_source=$2", [run, source]))[0]!.n);

/* ----------------------------------------------------------------- the two accounts' review */

const hash = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let reviewer: Actor;
async function holder(): Promise<Actor> {
  const [userId, sessionId, staffId, privilegeId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const q = database.pool;
  await q.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at) VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`,
    [userId, createHash("sha256").update(userId).digest(), userId]);
  await q.query("INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step) VALUES($1,$2,'totp','{}','active',now(),now(),1)", [randomUUID(), userId]);
  await q.query("INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())", [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at) VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`,
    [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId, ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE", "PUBLICATION_REVIEW", "THREAT_REPORT"]]);
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  await q.query("INSERT INTO staff.team_limit_holder(staff_id,granted_by_staff_id,granted_operation_id) VALUES($1,$1,$2)", [staffId, randomUUID()]);
  return { userId, sessionId, staffId, privilegeId, context: (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context };
}
type Step = "HIDE" | "REPUBLISH" | "REMOVE_DIG" | "CORRECT" | "HIDE_REPORT";
type Piece = Readonly<{ kind?: "SNAPSHOT" | "UPDATE" | "REPORT" | "DIG"; id?: string; pointer?: string; text?: string }>;
/** One step of a review, as the two accounts take it, each bound to its own proof (public-tree-flow.test.ts holds the rules of the steps). */
async function act(debate: Debate, step: Step, piece: Piece = {}): Promise<void> {
  const revision = (await rowsOf<{ n: number }>("SELECT coalesce(max(revision),0)::int AS n FROM identity.public_review_event WHERE publication_ref=$1", [debate.ref]))[0]!.n;
  const [operationId, proofId] = [randomUUID(), randomUUID()];
  const digest = (text: string | null) => (text === null ? null : createHash("sha256").update(text).digest("hex"));
  const reasoned = ["REMOVE_DIG", "HIDE_REPORT", "CORRECT"].includes(step);
  const facts = reasoned ? "It names a private person and where they live." : null;
  const fields = { grounds: reasoned ? ["PERSONAL_DATA" as const] : [], source: reasoned ? "OWN_INITIATIVE" as const : null, flag_id: null };
  const intent = step === "HIDE" ? { action: "PUBLIC_REVIEW_HIDE" as const, publication_ref: debate.ref, expected_revision: revision, operation_id: operationId, ...fields }
    : { action: "PUBLIC_REVIEW_STEP" as const, publication_ref: debate.ref, step, piece_kind: piece.kind ?? null, piece_id: piece.id ?? null, pointer: piece.pointer ?? null, text_sha256: digest(piece.text ?? null), expected_revision: revision,
      operation_id: operationId, ...fields, facts_sha256: digest(facts), law: null };
  const binding = canonicalPublicReviewBinding(intent as never, { expectedRevision: revision, hidden: false }) as unknown as Record<string, unknown>;
  const context = reviewer.context as { securityEpoch: number; grantRevision: number; accountSecurityEpoch: number };
  await database.pool.query(`INSERT INTO staff.action_proof(proof_id,staff_id,user_id,ordinary_session_id,privilege_session_id,security_epoch,account_security_epoch,grant_revision,binding,credential_id,verified_at,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'fixture-key',now(),now()+interval '5 minutes')`, [proofId, reviewer.staffId, reviewer.userId, reviewer.sessionId, reviewer.privilegeId, context.securityEpoch, context.accountSecurityEpoch, context.grantRevision, binding]);
  await authorizeStaffAlertFixture(database.pool, binding.operationId as string);
  const alertIntent = { schema: "staff-alert-v1", event: "PUBLIC_REVIEW_CHANGED", operationId: binding.operationId, envelope: { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" } };
  const seal = (value: unknown) => application().withReviewKey(debate.ref, debate.root, (cipher) => cipher.encrypt(value));
  await new PostgresPublicReviewRepository(api).act({ actor: reviewer.context as never, proof: { proofId, binding } as never, step, publicationRef: debate.ref, pieceKind: piece.kind ?? null, pieceId: piece.id ?? null, pointer: piece.pointer ?? null,
    textSha256: digest(piece.text ?? null), content: piece.text === undefined ? null : await seal({ text: piece.text }), ground: groundFieldsOf(intent as never), facts: facts === null ? null : await seal({ facts }), expectedRevision: revision, operationId,
    alertIntent: alertIntent as never });
}
async function reviewed(debate: Debate, step: Step, piece: Piece): Promise<void> {
  await act(debate, "HIDE");
  await act(debate, step, piece);
  await act(debate, "REPUBLISH");
}
const correct = (debate: Debate, text = "Corrected words") => reviewed(debate, "CORRECT", { kind: "SNAPSHOT", id: debate.ref, pointer: "/answer/summary_segments/0/text", text });
/** A report on the page, as its writer's copy stands there, written straight; its id. */
async function reportOn(debate: Debate): Promise<string> {
  const reportId = randomUUID();
  const content = await application().withReviewKey(debate.ref, debate.root, (cipher) => cipher.encrypt({ answer: { segments: ["A report over the page."] }, story: null, sources: [], shortened: false }));
  await seeded([["INSERT INTO identity.public_report (report_id,publication_ref,report_version,writer_ref,carrier_run_id,free) VALUES ($1,$2,1,$3,$4,false)", [reportId, debate.ref, debate.author.ownerRef, debate.root]],
    ["INSERT INTO identity.public_debate_report (publication_ref,report_version,report_id,content_ciphertext) VALUES ($1,1,$2,$3::jsonb)", [debate.ref, reportId, JSON.stringify(content)]]]);
  return reportId;
}
/** Six months pass over the review's log and corrections of the page, and the clean-up runs. */
async function sixMonths(debate: Debate): Promise<void> {
  for (const table of ["identity.public_review_event", "identity.public_review_correction"]) {
    await database.pool.query(`ALTER TABLE ${table} DISABLE TRIGGER reject_mutation`);
    await database.pool.query(`UPDATE ${table} SET recorded_at = recorded_at - interval '7 months' WHERE publication_ref=$1`, [debate.ref]);
    await database.pool.query(`ALTER TABLE ${table} ENABLE TRIGGER reject_mutation`);
  }
  await sweepPublicReviewPurge({ repository: new PostgresPublicFlagRepository(api), withKey: ((ref: string, run: string, use: never) => application().withReviewKey(ref, run, use)) as never });
}
/** The owner leaves: their run's key destroyed, its private rows gone, their account deleted, as the erasure does. */
async function ownerErased({ author, root }: Debate): Promise<void> {
  await runKeys.destroy(root).catch(() => undefined);
  await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [root]]]);
  await erasure.query("SELECT identity.forget_erased_debate_tree_updates($1)", [root]);
  await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [author.userId]);
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-public-dig-end-game-"));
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
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
  request = logins.apiPools().runtime;
  if (contentCipherFor(request) === undefined) configureContentEncryption(request, cipher);
  reviewer = await holder();
}, 300_000);

afterAll(async () => {
  await Promise.all([api?.end(), runner?.end(), erasure?.end()]);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

/* ----------------------------------------------------------------- a visitor's dig */

describe("a visitor's dig writes the whole answer again", () => {
  it("a card dig, end to end: one writing and one check, the version with its parts on the debate, both of its paths kept, the page shows it", async () => {
    const debate = await published();
    const by = world({ title: "The slow panettone" });
    const { run, who, material } = await visitorDig(debate, by, { card: "w", free: true });
    // The run ids meet (carried point 21): a version is there, and no update ended with nothing to write from.
    expect(await versionsOf(debate)).toEqual([expect.objectContaining({ trigger_run_id: run, outcome: "READY", failure_code: null })]);
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    expect(material.end_game_base).toEqual({ end_game: GAME, notebook: pageBook(debate.position) });
    // What its run works for, as the runner reads it (stage 2, Task 20); a run with no page of its own is told to look again.
    expect([await publicDigWish(runner, run), await publicDigWish(runner, debate.root)]).toEqual([{ wish: GAME.asked_for }, "NOT_JOINED_YET"]);
    expect([by.written().get("wanted"), by.written().get("earlier_answer")]).toEqual([GAME.asked_for, endGameText(GAME)]);
    const { update_id: version } = await versionBy(debate, run);
    expect(await partsOf(debate.root)).toEqual(["endgame:first", `endgame:${version}`, "notebook:first", `notebook:${version}`].sort());
    expect(await partsOf(run)).toEqual([]);
    // Nothing the dig found is lost: what each of its two paths says stands settled on the card's path (carried point 5).
    const notebook = (await results().readNotebook(debate.root, version))!;
    expect(textsOn(notebook, "added:w")).toEqual(expect.arrayContaining([FIRST_LINE, SECOND_LINE]));
    // The page serves it, text and structure of one reply; nothing private is anywhere in what the dig read, wrote or made public.
    const shown = await page(debate);
    expect(shown.end_game).toMatchObject({ title: "The slow panettone", asked_for: GAME.asked_for });
    expect(shown.main_answer_update!.segments.map((one) => one.text)).toEqual(endGamePlainTexts(shown.end_game as EndGame));
    expect(await storedPieces(debate)).toEqual(expect.arrayContaining(["advice", "first", version]));
    expect(JSON.stringify([material, by.sent, shown, notebook])).not.toContain(PRIVATE_POINT);
    // Money (carried point 8): a Free dig buys the update's own two calls and nothing else, and its digger alone pays.
    expect(await callsOf(run, "ANSWER_UPDATE")).toBe(2);
    expect(await spentOf(run, "ANSWER_UPDATE")).toBeGreaterThan(0);
    expect(await callsOf(debate.root, "ANSWER_UPDATE")).toBe(0);
    expect(who.ownerRef).not.toBe(debate.author.ownerRef);
  }, 300_000);

  it("the next visitor's dig goes on from that version: its structure, its notebook, every entry; on the debate's own path too", async () => {
    const debate = await published();
    const first = await visitorDig(debate, world({ title: "The first loaf" }), { card: "w" });
    const { update_id: one } = await versionBy(debate, first.run);
    const [before, book] = [(await results().readEndGame(debate.root, one))!, (await results().readNotebook(debate.root, one))!];
    const by = world({ title: "The second loaf" });
    const second = await visitorDig(debate, by);
    expect(second.material.end_game_base!.end_game).toEqual(before);
    expect(by.written().get("earlier_answer")).toBe(endGameText(before));
    const { update_id: two } = await versionBy(debate, second.run);
    const after = (await results().readNotebook(debate.root, two))!;
    const untouched = book.entries.filter((held) => held.path_id !== debate.position);
    expect(after.entries).toEqual(expect.arrayContaining(untouched));
    expect((await page(debate)).end_game).toMatchObject({ title: "The second loaf" });
  }, 300_000);

  it("interrupted between the writing and the check: the version waits, a later copy buys the check alone and stores one version (carried point 9)", async () => {
    const debate = await published();
    const script: Script = { title: "Written once", checkEndGame: false };
    const by = world(script);
    const { run } = await visitorDig(debate, by, { card: "w" });
    expect((await versionsOf(debate)).filter((row) => row.outcome.startsWith("READY"))).toEqual([]);
    expect(by.answerCalls().filter((contract) => contract === WRITE)).toHaveLength(1);
    expect(await partsOf(debate.root)).toEqual(["endgame:first", "notebook:first"]);
    const later = world({ title: "Never written" });
    await sweeps(later);
    await sweeps(later);
    expect(later.answerCalls()).toEqual([CHECK]);
    expect((await versionsOf(debate)).map((row) => [row.trigger_run_id, row.outcome])).toEqual([[run, "READY"]]);
    expect((await page(debate)).end_game).toMatchObject({ title: "Written once" });
  }, 300_000);

  it("two digs started on one page: the second goes on from the version the first stored, never from the page both began with", async () => {
    const debate = await published();
    const [one, two] = [await visitorStarts(debate, { card: "w" }), await visitorStarts(debate)];
    expect(two.material.end_game_base!.end_game).toEqual(GAME);
    await settled(one.run, world({ title: "The first loaf" }));
    const by = world({ title: "The second loaf" });
    await settled(two.run, by);
    await sweeps(by);
    const [first, second] = [await versionBy(debate, one.run), await versionBy(debate, two.run)];
    expect([first.outcome, second.outcome]).toEqual(["READY", "READY"]);
    expect(by.written().get("earlier_answer")).toBe(endGameText((await results().readEndGame(debate.root, first.update_id))!));
    // The first dig's findings stand in the second's notebook, though the second's copy of the page never held them.
    expect(textsOn((await results().readNotebook(debate.root, second.update_id))!, "added:w")).toEqual(expect.arrayContaining([FIRST_LINE, SECOND_LINE]));
    expect((await page(debate)).end_game).toMatchObject({ title: "The second loaf" });
  }, 300_000);

  it("a version another copy of the runner stores while this one is being written: it is written again, from that version and its notebook", async () => {
    const debate = await published();
    // The first dig's answer waits for its check, so its version can be stored by hand meanwhile.
    const one = await visitorDig(debate, world({ title: "Never kept", checkEndGame: false }), { card: "w" });
    expect(await versionsOf(debate)).toEqual([]);
    const own = (await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update WHERE run_id=$1 AND outcome LIKE 'READY%' ORDER BY recorded_at", [one.run]))[0]!.update_id;
    const [between, updateId] = [publicEndGame({ title: "The loaf between" }), mainAnswerUpdateIdOf(debate.root, "PATH_UPDATE", own)];
    const book: Notebook = { ...pageBook(debate.position), entries: [...pageBook(debate.position).entries, entry("N9", { path_id: "added:w", path: "The card", text: "Found meanwhile." })] };
    let stored = false;
    const by = world({ title: "The last loaf", meanwhile: async (contract) => {
      if (contract !== WRITE || stored) return;
      stored = true;
      const ports = publicTreePortsOf(runner, one.run);
      const content = await ports.sealMainAnswer(debate.root, updateId, { v: 1, segments: endGamePlainTexts(between), position_ref: "added:w", trigger: "CHILD_PATH" });
      const lineage = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
      expect(await ports.tree.recordMainAnswer({ updateId, rootRunId: debate.root, basedOnUpdateId: null, triggerKind: "PATH_UPDATE", triggerId: own, triggerRunId: one.run, paidByOwnerRef: one.who.ownerRef,
        outcome: "READY", failureCode: null, writerLineage: lineage, checkerLineage: lineage, rounds: 1, artifactRefs: [], spentMicros: 1, content, settingsVersion: null,
        endGameParts: await ports.sealEndGameParts!(debate.root, updateId, { endGame: between, notebook: book }) })).toMatchObject({ outcome: "RECORDED" });
    } });
    const two = await visitorDig(debate, by);
    expect(stored).toBe(true);
    const wrote = by.sent.filter((packet) => contractOf(packet) === WRITE).map((packet) => fieldsOf(packet).get("earlier_answer"));
    expect(wrote).toEqual([endGameText(GAME), endGameText(between)]);
    expect((await versionsOf(debate)).map((row) => [row.trigger_run_id, row.outcome])).toEqual([[one.run, "READY"], [two.run, "READY"]]);
    expect(textsOn((await results().readNotebook(debate.root, (await versionBy(debate, two.run)).update_id))!, "added:w")).toContain("Found meanwhile.");
  }, 300_000);

  it("a page without a readable piece: its two plain texts and its own notebook, and the advice line's flag taken as set", async () => {
    const debate = await published({ pieces: false });
    const { material } = await visitorDig(debate, world({ title: "From the plain texts" }));
    expect(material.end_game_base!.end_game).toMatchObject({ harm: true, corrected: { answer: expect.arrayContaining(["Two-day panettone"]) as unknown } });
    expect((await page(debate)).end_game).toMatchObject({ title: "From the plain texts", harm: true });
  }, 300_000);

  it("the page cannot be read as the dig joins, and the page its admission read stands in: the answer is written again from that page's plain texts alone; a debate without an end game keeps its ordinary update", async () => {
    const debate = await published();
    const { material } = await visitorDig(debate, world({ title: "From the page as admitted" }), { pageUnread: true });
    expect(material.end_game_base!.end_game).toMatchObject({ harm: GAME.harm, corrected: { answer: expect.any(Array) as unknown } });
    expect(material.end_game_base!.end_game).not.toHaveProperty("asked_for");
    expect((await page(debate)).end_game).toMatchObject({ title: "From the page as admitted" });
    const plain = await published({ game: null });
    expect((await visitorDig(plain, world({ title: "Not this" }), { pageUnread: true })).material).not.toHaveProperty("end_game_base");
    expect((await versionsOf(plain)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await page(plain)).not.toHaveProperty("end_game");
  }, 300_000);

  it("a copy of the release before, without what the answer is written from: no prose is written over the recipe, nothing is bought, and the answer before stays", async () => {
    const debate = await published();
    const by = world({ title: "Not this" });
    const { run, material } = await visitorDig(debate, by, { copyOfTheReleaseBefore: true });
    expect(material).not.toHaveProperty("end_game_base");
    expect(await publicDigWish(runner, run)).toEqual({ wish: null });
    expect(by.answerCalls()).toEqual([]);
    // It ends at once, with a code of its own: no later try could read more than this copy holds.
    expect((await versionsOf(debate)).map((row) => [row.trigger_run_id, row.outcome, row.failure_code])).toEqual([[run, "FAILED", COPY_OUTDATED]]);
    expect((await page(debate)).end_game).toMatchObject({ title: GAME.title });
  }, 300_000);

  it("a debate without an end game: the copy has no new member, the ordinary update writes, and no part is stored", async () => {
    const debate = await published({ game: null });
    const by = world({ title: "Not this" });
    const { material } = await visitorDig(debate, by, { card: "w" });
    expect(material).not.toHaveProperty("end_game_base");
    expect(by.answerCalls()).toEqual(["answer-update.follow-ups.v1", "answer-update-check.v1"]);
    expect((await versionsOf(debate)).map((row) => row.outcome)).toEqual(["READY"]);
    expect(await partsOf(debate.root)).toEqual([]);
    expect(await page(debate)).not.toHaveProperty("end_game");
  }, 300_000);
});

describe("whose finding goes where", () => {
  it("the owner digs privately, a visitor digs, the owner digs again, also while the page is hidden: the visitor's side holds nothing of the owner's, the owner's next answer holds both", async () => {
    let mine = "";
    const debate = await published({ whilePrivate: async (own) => { mine = await ownDig(own, world({ title: "Only for me", line: PRIVATE_FIND })); } });
    const { update_id: private_, outcome, failure_code: failed } = await versionBy(debate, mine);
    expect([outcome, failed]).toEqual(["READY", null]);
    expect(textsOn((await results().readNotebook(debate.root, private_))!, debate.position)).toContain(PRIVATE_FIND);
    // Published after the private dig: the page is the first answer's.
    expect((await page(debate)).end_game).toMatchObject({ title: GAME.title });
    const by = world({ title: "The visitor's loaf" });
    const visitor = await visitorDig(debate, by, { card: "w" });
    const { update_id: theirs } = await versionBy(debate, visitor.run);
    const stored = (await results().readNotebook(debate.root, theirs))!;
    expect(JSON.stringify([visitor.material, by.sent, stored, await results().readEndGame(debate.root, theirs), await page(debate)])).not.toContain("PRIVATE-");
    expect(by.written().get("earlier_answer")).toBe(endGameText(GAME));
    expect(await partsOf(debate.root)).toContain(`notebook:${theirs}`);
    // The owner's next dig reads both: every path of the visitor's card dig, and their own private finding as it says now.
    const again = await ownDig(debate, world({ title: "Both of us", line: `${PRIVATE_FIND}, and less butter`, result: { fate: "HELD_UP" } }));
    const both = (await results().readNotebook(debate.root, (await versionBy(debate, again)).update_id))!;
    expect(textsOn(both, "added:w")).toEqual(expect.arrayContaining([FIRST_LINE, SECOND_LINE]));
    expect(textsOn(both, debate.position)).toContain(`${PRIVATE_FIND}, and less butter`);
    // A version of the owner's is never read by its place for a visitor's (carried point 23): nothing hangs on a name the notebook does not have.
    expect(new Set(both.entries.map((one) => one.path_id))).toEqual(new Set([null, debate.position, "added:w"]));
    // While the page is hidden for a review the owner's dig is private too (Ruling 39); nothing of the two reaches the page or a later visitor's dig.
    await act(debate, "HIDE");
    const hidden = await ownDig(debate, world({ title: "While hidden", line: "PRIVATE-HIDDEN: bake it cooler" }));
    expect((await versionBy(debate, hidden)).outcome).toBe("READY");
    expect(await application().readPublicPageForDig(debate.ref)).toBeNull();
    await act(debate, "REPUBLISH");
    const next = world({ title: "After the review" });
    const later = await visitorDig(debate, next);
    expect(JSON.stringify([later.material, next.sent, await page(debate)])).not.toContain("PRIVATE-");
    expect(next.written().get("earlier_answer")).toContain("The visitor's loaf");
  }, 600_000);

  it("the owner's account erased: the version and its parts stand under the dig's own run, the page serves it, and the next dig goes on from its notebook", async () => {
    const debate = await published();
    await ownerErased(debate);
    const alone = await visitorDig(debate, world({ title: "Nobody's loaf" }), { card: "w" });
    const goneOf = async (run: string) => (await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.public_answer_update WHERE run_id=$1", [run]))[0]!.update_id;
    const version = await goneOf(alone.run);
    expect(await partsOf(alone.run)).toEqual([`endgame:${version}`, `notebook:${version}`]);
    expect((await page(debate)).end_game).toMatchObject({ title: "Nobody's loaf" });
    const book = (await results().readNotebook(alone.run, version))!;
    const by = world({ title: "The next loaf" });
    const second = await visitorDig(debate, by);
    const after = (await results().readNotebook(second.run, await goneOf(second.run)))!;
    expect(after.entries).toEqual(expect.arrayContaining(book.entries.filter((held) => held.path_id !== debate.position)));
    expect((await page(debate)).end_game).toMatchObject({ title: "The next loaf" });
  }, 300_000);
});

/* ----------------------------------------------------------------- the author's own dig from an open point of a published debate (stage 2, Task 31b) */

describe("a private dig from an open point of one's own published debate runs to its end, and stays the owner's", () => {
  const [HONEY, RUM] = ["Honey: 5 g", "Rum: 9 g"] as const;

  it("the database and the runner take it; its finding is in the owner's version and notebook, and on no page, no report, no visitor's material", async () => {
    const debate = await published();
    await reportOn(debate);
    const before = await page(debate);
    const mine = await ownDig(debate, world({ title: "With honey", line: HONEY }), "eg:first:0");
    const version = await versionBy(debate, mine);
    expect([version.outcome, version.failure_code]).toEqual(["READY", null]);
    expect(await results().readEndGame(debate.root, version.update_id)).toMatchObject({ title: "With honey" });
    expect(textsOn((await results().readNotebook(debate.root, version.update_id))!, debate.position)).toContain(HONEY);
    // It hangs in the owner's own investigation and is no contribution: the page's sweeps find nothing to copy, and its report says what it said.
    await sweeps(world({ title: "Unused" }));
    expect(await page(debate)).toEqual(before);
    const by = world({ title: "The visitor's loaf" });
    const visitor = await visitorDig(debate, by, { card: "w" });
    expect(JSON.stringify([visitor.material, by.sent, await page(debate)])).not.toContain("Honey");
  }, 300_000);

  it("a point the page shows too, dug publicly by its author on Free with nothing typed: it joins the page on the point's path and is checked once, never taken as nothing new", async () => {
    const debate = await published();
    const by = world({ title: "The author's loaf" });
    const { run, material } = await visitorDig(debate, by, { openPoint: "Nobody checked the salt.", free: true }, debate.author);
    expect((await page(debate)).contributions).toEqual([expect.objectContaining({ position_ref: debate.position, own_rewrite: true })]);
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome).toBe("ALLOWED");
    // One check, one verdict: it reads the rewritten path and the dig's own paths in a call each, and no part twice.
    expect(await rowsOf("SELECT round, verdict FROM dig_check.verdict WHERE dig_run_id=$1", [run])).toEqual([{ round: 1, verdict: "ALLOWED" }]);
    const parts = by.sent.filter((packet) => contractOf(packet) === "public.dig-check.v1").map((packet) => fieldsOf(packet).get("part"));
    expect([parts.length > 0, new Set(parts).size]).toEqual([true, parts.length]);
    // Its runner reads the page alone, never the author's notebook.
    expect(JSON.stringify([material, by.sent])).not.toContain(PRIVATE_POINT);
    expect(await rowsOf("SELECT 1 FROM identity.investigation_member WHERE run_id=$1", [run])).toEqual([]);
  }, 300_000);

  it("which lines a dig changed is in nothing a signed-out reader's data holds: not as published, not after the author's own dig, not after a visitor's", async () => {
    const debate = await published({ game: markedAll(GAME) });
    // The mark is there to leak: in the author's own answer, and in the piece beside the page.
    expect(JSON.stringify(await results().readEndGame(debate.root, "first"))).toContain('"changed":true');
    const read = async (title: string) => {
      const shown = await page(debate);
      expect(shown.end_game).toMatchObject({ title });
      expect(JSON.stringify(shown)).not.toContain('"changed"');
    };
    linesMarked = true;
    try {
      await read(GAME.title);
      await ownDig(debate, world({ title: "With honey", line: HONEY }), "eg:first:0");
      await sweeps(world({ title: "Unused" }));
      await read(GAME.title);
      await visitorDig(debate, world({ title: "The visitor's loaf" }), { card: "w" });
      await read("The visitor's loaf");
    } finally { linesMarked = false; }
  }, 60_000);

  let next = "";
  it("the owner's next private dig goes on from what their own dig found", async () => {
    const debate = await published();
    await ownDig(debate, world({ title: "With honey", line: HONEY }), "eg:first:0");
    await visitorDig(debate, world({ title: "With rum", line: RUM }), { card: "w" });
    expect(JSON.stringify(await page(debate))).toContain(RUM);
    expect(JSON.stringify(await page(debate))).not.toContain("Honey");
    const again = await ownDig(debate, world({ title: "Once more", line: `${HONEY}, stirred in last` }), "eg:first:1");
    next = JSON.stringify(await results().readNotebook(debate.root, (await versionBy(debate, again)).update_id));
    expect(next).toContain(HONEY);
  }, 300_000);

  // Red on purpose until the repairs of stage 1 are joined (Ruling 190: a private dig starts from the newest version no public dig wrote): today
  // the owner's next dig still reads the visitor's finding. At the join this line turns: take `.fails` off.
  it.fails("and nothing a public dig found is joined to it", () => {
    expect(next).not.toContain(RUM);
  });
});

/* ----------------------------------------------------------------- the items of a path */

/** The reply's items: the ones the path had, and a new one that rests on the dig. */
const adds = (text: string) => (items: readonly SentItem[], ref: string): readonly SentItem[] =>
  [...items.map((one) => ({ ...one, rests_on: [] })), { item: text, rests_on: [ref], disputed: false, other: null }];
const rewritesOf = (by: World): readonly PromptPacket[] => by.sent.filter((packet) => contractOf(packet).startsWith("path-rewrite."));
const STEP = "Bake 30 minutes at 230 °C";
/** The items each writer of a rewrite in items was given, in order. */
const itemsGiven = (by: World, contract: string = ITEMS_WRITE) => by.sent.filter((packet) => contractOf(packet) === contract).map((packet) => (pathOf(packet).items ?? []).map((one) => one.item));
const readBy = (by: World): string => JSON.stringify(rewritesOf(by));

describe("a dig on a public page keeps every settled item (stage 2, Task 26c)", () => {
  const BUTTER = "Butter: 180 g";

  it("the first dig starts from the page's notebook, the next from the items of the first; a refused one leaves nothing; the digger alone pays, and a later pass buys nothing", async () => {
    const debate = await published();
    const one = world({ title: "With yeast", items: adds("Yeast: 7 g") });
    const { run } = await visitorDig(debate, one, { marked: true, free: true });
    expect([itemsGiven(one), rewritesOf(one).map(contractOf)]).toEqual([[[BUTTER]], [ITEMS_WRITE, "path-rewrite.checker.end-game.v1"]]);
    // The one check read the items with the path's own words.
    expect(one.sent.filter((packet) => contractOf(packet) === "public.dig-check.v1").map((packet) => packet.messages.at(-1)!.content).join()).toContain("items/1/item");
    const bought = one.sent.length;
    await sweeps(one);
    expect(one.sent).toHaveLength(bought);
    expect(await rowsOf("SELECT spend_source, count(*)::int AS n FROM ledger.model_spend WHERE run_id=$1 GROUP BY spend_source", [debate.root])).toEqual([]);
    expect(Number((await rowsOf<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend WHERE run_id=$1", [run]))[0]!.n)).toBe(bought);

    const refused = world({ title: "Refused", items: adds("REFUSED-ITEM: 1 g"), refuse: "items/2/item" });
    const { run: kept } = await visitorDig(debate, refused, { marked: true });
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(kept))!.outcome).toBe("REFUSED");
    expect(itemsGiven(refused)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    const next = world({ title: "After the refused one" });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(JSON.stringify([next.sent, await page(debate)])).not.toContain("REFUSED-ITEM");
  }, 600_000);

  it("the digger's version without an item the check refused: the item from before the dig is back, and the next dig reads it", async () => {
    const debate = await published();
    const script: Script = { title: "A changed butter", items: butterTo("170 g, says Jane Roe"), refuse: "items/0/item" };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true });
    delete script.refuse;
    expect(await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] })))
      .toEqual({ kind: "ACCEPTED", body: { state: "CHECKING", round: 2 } });
    await sweeps(by);
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome).toBe("ALLOWED");
    // Written once: the version is code's, on the text the check judged.
    expect(itemsGiven(by)).toEqual([[BUTTER]]);
    const next = world({ title: "The next one" });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([[BUTTER]]);
    expect(JSON.stringify([next.sent, await page(debate)])).not.toContain("Jane Roe");
  }, 600_000);

  it("a step the check refused goes back too, by its place; an item the dig itself made goes, and the log says so", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "The step", items: adds(STEP) }), { marked: true });
    /** A dig whose items the check refuses in one text, and its digger's version without that text. */
    const without = async (title: string, items: NonNullable<Script["items"]>): Promise<World> => {
      const script: Script = { title, items, refuse: "items/1/item" };
      const by = world(script);
      const { run, who } = await visitorDig(debate, by, { marked: true });
      delete script.refuse;
      expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
      await sweeps(by);
      expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome).toBe("ALLOWED");
      return by;
    };
    const changed = await without("Another step", (items, ref) => items.map((one) => (one.item === STEP ? { ...one, item: "Bake 45 minutes at 200 °C, says Jane Roe", rests_on: [ref] } : { ...one, rests_on: [] })));
    expect(changed.logged.join()).not.toContain("PUBLIC_DIG_ITEM_GONE");
    const next = world({ title: "The next one" });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([[BUTTER, STEP]]);
    const made = await without("One of its own", (items, ref) => [{ ...items[0]!, rests_on: [] }, { item: "Jane Roe: 3 spoons", rests_on: [ref], disputed: false, other: null }, { ...items[1]!, rests_on: [] }]);
    expect(made.logged.join()).toContain("PUBLIC_DIG_ITEM_GONE");
    const last = world({ title: "The last one" });
    await visitorDig(debate, last, { marked: true });
    expect(itemsGiven(last)).toEqual([[BUTTER, STEP]]);
  }, 60_000);

  it("a step the digger put in their own words, refused again and then taken out, comes back as the page had it; so does an item whose reason for going was refused", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "The step", items: adds(STEP) }), { marked: true });
    const outcomeOf = async (run: string) => (await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome;
    const send = async (who: StoryEncryptedOwner, runId: string, round: number, texts: readonly Readonly<{ pointer: string; text: string }>[]) =>
      (await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId, hasRoom: async () => true }, { round, texts }))).kind;
    const script: Script = { title: "Another step", refuse: "items/1/item",
      items: (items, ref) => items.map((one) => (one.item === STEP ? { ...one, item: "Bake 45 minutes at 200 °C, says Jane Roe", rests_on: [ref] } : { ...one, rests_on: [] })) };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true });
    expect(await send(who, run, 2, [{ pointer: "items/1/item", text: "Leave it in for longer in a cooler oven, as my neighbour does" }])).toBe("ACCEPTED");
    await sweeps(by);
    expect(await outcomeOf(run)).toBe("REFUSED");
    delete script.refuse;
    expect(await send(who, run, 3, [])).toBe("ACCEPTED");
    await sweeps(by);
    expect(await outcomeOf(run)).toBe("ALLOWED");
    expect(by.logged.join()).not.toContain('"madeByTheDig":true');
    expect(by.logged.filter((line) => line.includes("PUBLIC_DIG_ITEMS_BACK"))).toEqual([JSON.stringify({ event: "PUBLIC_DIG_ITEMS_BACK", runId: run, round: 3, count: 1 })]);

    const other = await published();
    const reasoned: Script = { title: "No butter", items: adds("Yeast: 7 g"), noButter: "Jane Roe keeps none at home.", refuse: "not_taken/0/why" };
    const without = world(reasoned);
    const dig = await visitorDig(other, without, { marked: true });
    expect(await outcomeOf(dig.run)).toBe("REFUSED");
    delete reasoned.refuse;
    expect(await send(dig.who, dig.run, 2, [])).toBe("ACCEPTED");
    await sweeps(without);
    expect(without.logged.filter((line) => line.includes("PUBLIC_DIG_"))).toEqual([JSON.stringify({ event: "PUBLIC_DIG_ITEMS_BACK", runId: dig.run, round: 2, count: 1 })]);
    expect(await outcomeOf(dig.run)).toBe("ALLOWED");
    for (const [on, items] of [[debate, [BUTTER, STEP]], [other, [BUTTER, "Yeast: 7 g"]]] as const) {
      const next = world({ title: "The next one" });
      await visitorDig(on, next, { marked: true });
      expect(itemsGiven(next)).toEqual([items]);
      expect(JSON.stringify([next.sent, await page(on)])).not.toMatch(/Jane Roe|my neighbour/u);
    }
  }, 60_000);

  it("while the page's lists cannot be read, a version without an item waits, and loses nothing", async () => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    await visitorDig(debate, world({ title: "From under a dig", items: adds("Rise: 14 h"), levelItems: butterTo("170 g") }), { marked: true, under });
    const script: Script = { title: "A changed butter", items: butterTo("160 g, says Jane Roe"), refuse: "items/0/item" };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true });
    delete script.refuse;
    expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
    const outcome = async () => (await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome;
    const unread = vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValue(new Error("not read"));
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0 }).finally(() => { unread.mockRestore(); });
    expect(await outcome()).not.toBe("ALLOWED");
    await sweeps(world({ title: "A later pass" }));
    expect(await outcome()).toBe("ALLOWED");
    const next = world({ title: "The next one" });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([["Butter: 170 g"]]);
  }, 60_000);

  /** What the digger's own page says became of the dig, as the answer route works it out. */
  const lineOf = async (who: StoryEncryptedOwner, run: string) => {
    const contribution = (await new PostgresPublicDebateRepository(api).readOwn(who.ownerRef, run)).find((row) => row.dig_run_id === run)!;
    return contributionStateOf(contribution, await ownDigStandingOf(api, run, contribution.parent_run_id));
  };

  it("a version of a dig in items that names no item waits for the page's lists too, and not for ever: at the check's own end the dig stays private and its path is free", async () => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    await visitorDig(debate, world({ title: "From under a dig", items: adds("Rise: 14 h"), levelItems: butterTo("170 g") }), { marked: true, under });
    const script: Script = { title: "Something else", items: adds("Malt: 5 g"), refuse: "what_changed/0" };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true });
    delete script.refuse;
    expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
    const outcome = async () => (await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome;
    const calls = by.sent.length;
    // A runner that waited comes back only after a pause; one started since asks at once.
    const later = world({ title: "A later pass" });
    const unread = vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValue(new Error("not read"));
    try {
      await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0 });
      expect(await outcome()).toBeNull();
      await sweepPublicTree({ ...later.composed.publicTree, staleMs: 0, giveUpMs: 0 });
      expect(await outcome()).toBe("UNAVAILABLE");
    } finally { unread.mockRestore(); }
    // No later attempt comes by itself, so the digger is never told that one does.
    expect(await lineOf(who, run)).toBe("NOT_FINISHED");
    expect([by.sent.length, later.sent.length]).toEqual([calls, 0]);
    expect(by.logged.filter((line) => line.includes("PUBLIC_DIG_VERSION_DELAYED"))).toHaveLength(1);
    expect(later.logged.filter((line) => line.includes("DIG_RESULT_NEEDS_A_PERSON"))).toEqual([JSON.stringify({ event: "DIG_RESULT_NEEDS_A_PERSON", runId: run, failureCode: "PUBLIC_TREE_SOURCE_UNREAD", givenUp: true })]);
    const next = world({ title: "The next one" });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([["Butter: 170 g"]]);
  }, 60_000);

  it("the wait of a version that stood behind another dig is counted from when that dig let the path go", async () => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    await visitorDig(debate, world({ title: "From under a dig", items: adds("Rise: 14 h"), levelItems: butterTo("170 g") }), { marked: true, under });
    const script: Script = { title: "Something else", items: adds("Malt: 5 g"), refuse: "what_changed/0" };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true });
    // Another dig holds the path when the version is sent: no AI answers its check.
    const holding = await visitorStarts(debate, { marked: true });
    const inFront = world({ title: "In front", meanwhile: async (contract) => { if (contract === "public.dig-check.v1") throw new Error("no answer"); } });
    await settled(holding.run, inFront, {});
    expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
    const contributionOf = async (of: string) => (await new PostgresPublicDebateRunnerRepository(runner).readContribution(of))!;
    const unread = vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValue(new Error("not read"));
    try {
      await advancePublicDig({ ...by.composed.publicTree, giveUpMs: 0 }, run);
      expect((await contributionOf(run)).outcome).toBeNull();
      await advancePublicDig({ ...inFront.composed.publicTree, giveUpMs: 0 }, holding.run);
      expect((await contributionOf(holding.run)).outcome).toBe("UNAVAILABLE");
      const free = Date.parse((await contributionOf(holding.run)).checked_at!);
      const after = (ms: number) => advancePublicDig({ ...by.composed.publicTree, giveUpMs: 1_001, now: () => new Date(free + ms) }, run);
      await after(1_000);
      expect((await contributionOf(run)).outcome).toBeNull();
      await after(1_002);
      expect((await contributionOf(run)).outcome).toBe("UNAVAILABLE");
    } finally { unread.mockRestore(); }
  }, 60_000);

  it("a version still unread when staff hide the page: the digger is told of the review, not of a problem on our side", async () => {
    const debate = await published();
    const script: Script = { title: "A changed butter", items: butterTo("170 g, says Jane Roe"), refuse: "items/0/item" };
    const { run, who } = await visitorDig(debate, world(script), { marked: true });
    expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
    await act(debate, "HIDE");
    expect((await rowsOf("SELECT failure_code FROM identity.path_update WHERE run_id=$1 ORDER BY recorded_at", [run])).at(-1)).toEqual({ failure_code: "DIG_ROUND_UNWRITTEN" });
    expect(await lineOf(who, run)).toBe("KEPT_PRIVATE_BY_REVIEW");
    await act(debate, "REPUBLISH");
    expect(await lineOf(who, run)).toBe("KEPT_PRIVATE_BY_REVIEW");
  }, 60_000);

  it("a stored version that is not a valid one is never tried again by itself: the digger is told the dig could not be finished, and of the review when staff hide the page first", async () => {
    const debate = await published();
    const refusedDig = async () => {
      const by = world({ title: "A changed butter", items: butterTo("170 g, says Jane Roe"), refuse: "items/0/item" });
      const { run, who } = await visitorDig(debate, by, { marked: true });
      expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
      return { run, who, by };
    };
    const newest = async (run: string) => (await rowsOf("SELECT failure_code FROM identity.path_update WHERE run_id=$1 ORDER BY recorded_at", [run])).at(-1);
    // The refusal the version answers reads as one that offered nothing, so the version answers no offer.
    const read = PostgresDigCheckRunnerRepository.prototype.readRounds;
    const noOffer = vi.spyOn(PostgresDigCheckRunnerRepository.prototype, "readRounds")
      .mockImplementation(async function (this: PostgresDigCheckRunnerRepository, run) { const rounds = await read.call(this, run); return { ...rounds, verdicts: rounds.verdicts.map((one) => ({ ...one, proposal: null })) }; });
    try {
      const one = await refusedDig();
      await advancePublicDig(one.by.composed.publicTree, one.run);
      expect(await newest(one.run)).toEqual({ failure_code: "DIG_ROUND_UNREAD" });
      expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(one.run))!.outcome).toBe("UNAVAILABLE");
      expect(await lineOf(one.who, one.run)).toBe("NOT_FINISHED");
      // The row is written, and staff hide the page before the runner settles the dig.
      const two = await refusedDig();
      const unsettled = vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "settleCheck").mockRejectedValue(new Error("stopped"));
      await advancePublicDig(two.by.composed.publicTree, two.run).finally(() => { unsettled.mockRestore(); });
      expect(await newest(two.run)).toEqual({ failure_code: "DIG_ROUND_UNREAD" });
      await act(debate, "HIDE");
      expect(await lineOf(two.who, two.run)).toBe("KEPT_PRIVATE_BY_REVIEW");
    } finally { noOffer.mockRestore(); }
  }, 60_000);

  /** How many levels above a dig still wait for the page's check. */
  const levelsWaiting = async (debate: Debate) => (await new PostgresPublicPageRepository(api).readPageOwed(200)).filter((one) => one.publication_ref === debate.ref && one.kind === "PATH" && one.step !== 0).length;
  /** A dig under a dig whose level above came out unchanged: its item says `UNREAD-NOTE` beside the same amount, which moves nothing. The page takes no such level, so no check reads it. */
  async function levelAboveUnchanged(debate: Debate): Promise<void> {
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const { run } = await visitorDig(debate, world({ title: "From under a dig", items: adds("Rise: 14 h"),
      levelItems: (items) => items.map((one) => ({ ...one, rests_on: [], ...(one.item === BUTTER ? { item: `${BUTTER}, UNREAD-NOTE` } : {}) })) }), { marked: true, under });
    expect(await rowsOf("SELECT changed FROM identity.path_update JOIN identity.path_update_turn AS turn USING (update_id) WHERE turn.run_id=$1 AND turn.kind='CLIMB'", [run])).toEqual([{ changed: false }]);
    expect(await levelsWaiting(debate)).toBe(0);
  }

  it("a level above that came out unchanged is passed over: the next dig is written in items, and a version there does not wait for it", async () => {
    const debate = await published();
    await levelAboveUnchanged(debate);
    const script: Script = { title: "A changed butter", items: butterTo("160 g, says Jane Roe"), refuse: "items/0/item" };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true });
    expect(itemsGiven(by)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    delete script.refuse;
    expect((await asOwner(who, () => sendDigVersion({ pool: request, ownerRef: who.ownerRef, runId: run, hasRoom: async () => true }, { round: 2, texts: [] }))).kind).toBe("ACCEPTED");
    await sweeps(by);
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome).toBe("ALLOWED");
  }, 60_000);

  it("such a level is not taken for shown when the page shows another path of its dig under the same name: no AI of a later dig reads it, a visitor's or the author's own", async () => {
    const debate = await published();
    await levelAboveUnchanged(debate);
    const read = PostgresPublicDebateRunnerRepository.prototype.readPageUpdates;
    // Every path the page shows, under the name of the debate's own: two debates' paths may bear one name.
    const oneName = vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readPageUpdates")
      .mockImplementation(async function (this: PostgresPublicDebateRunnerRepository, ref) { return (await read.call(this, ref)).map((one) => (one.kind === "PATH" ? { ...one, position_ref: debate.position } : one)); });
    try {
      const mine = world({ title: "Mine" });
      await ownDig(debate, mine, true);
      const theirs = world({ title: "Theirs" });
      await settled((await visitorStarts(debate, { marked: true })).run, theirs);
      for (const by of [mine, theirs]) {
        expect(itemsGiven(by)).toEqual([[BUTTER, "Yeast: 7 g"]]);
        expect(readBy(by)).not.toContain("UNREAD-NOTE");
      }
    } finally { oneName.mockRestore(); }
  }, 60_000);

  it("both ways: what a visitor's dig wrote after the author's first private dig never enters a private rewrite, and nothing of a private dig enters a public one or the page", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "Early", items: adds("EARLY-ITEM: 12 h"), line: "EARLY-LINE: a longer rise helps." }), { marked: true });
    await visitorDig(debate, world({ title: "Refused", items: adds("REFUSED-ITEM: 1 g"), line: "REFUSED-LINE: no.", refuse: "items/2/item" }), { marked: true });
    // Before the first private dig the visitor's items are on the author's page, so the first private dig reads them; never what the one check refused.
    const first = world({ title: "Mine", items: adds("PRIVATE-ITEM: 5 g"), line: "PRIVATE-LINE: malt helps." });
    await ownDig(debate, first, true);
    expect(readBy(first)).not.toContain("REFUSED-");
    expect(itemsGiven(first)).toEqual([[BUTTER, "EARLY-ITEM: 12 h"]]);
    expect(pathOf(rewritesOf(first)[0]!).line).toBe("EARLY-LINE: a longer rise helps.");
    const late = world({ title: "Late", items: adds("LATE-ITEM: 9 g"), line: "LATE-LINE: honey helps." });
    await visitorDig(debate, late, { marked: true });
    expect(itemsGiven(late)).toEqual([[BUTTER, "EARLY-ITEM: 12 h"]]);
    expect(JSON.stringify([late.sent, await page(debate)])).not.toContain("PRIVATE-");
    // The page shows the late one; the author's own rewrite starts from their own page, its words and its items, and still ends at the front of the line.
    const second = world({ title: "Mine again", items: adds("PRIVATE-SECOND: 1 g") });
    const again = await ownDig(debate, second, true);
    expect(itemsGiven(second)).toEqual([[BUTTER, "EARLY-ITEM: 12 h", "PRIVATE-ITEM: 5 g"]]);
    expect(pathOf(rewritesOf(second)[0]!).line).toBe("PRIVATE-LINE: malt helps.");
    expect(readBy(second)).not.toContain("LATE-");
    expect(await rowsOf("SELECT outcome, failure_code FROM identity.path_rewrite WHERE run_id=$1", [again])).toEqual([{ outcome: "READY", failure_code: null }]);
    const after = world({ title: "Later still" });
    await visitorDig(debate, after, { marked: true });
    expect(itemsGiven(after)).toEqual([[BUTTER, "EARLY-ITEM: 12 h", "LATE-ITEM: 9 g"]]);
    expect(JSON.stringify([after.sent, await page(debate)])).not.toContain("PRIVATE-");
  }, 900_000);

  /** A visitor's dig under a visitor's dig, allowed: it has written the level above (its words and an item, each beginning with `mark`), and the page has not taken that yet. */
  async function levelAboveWritten(debate: Debate, mark: string): Promise<World> {
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const by = world({ title: "From under a dig", line: `${mark}LINE: a colder rise helps.`, items: adds("Rise: 14 h"), levelItems: adds(`${mark}ITEM: 2 g`) });
    await settled((await visitorStarts(debate, { marked: true, under })).run, by);
    await pageSweep();
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0 });
    expect(itemsGiven(by, LEVEL_ITEMS_WRITE)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(await levelsWaiting(debate)).toBe(1);
    return by;
  }

  it("a level above that still waits for the page's check enters no private rewrite, neither its words nor its items", async () => {
    const debate = await published();
    await levelAboveWritten(debate, "WAITING-");
    const mine = world({ title: "Mine" });
    await ownDig(debate, mine, true);
    expect(itemsGiven(mine)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(readBy(mine)).not.toContain("WAITING-");
  }, 60_000);

  it("a level above the page's check refused enters no private rewrite either", async () => {
    const debate = await published();
    await levelAboveWritten(debate, "REFUSED-");
    await pageSweep({ check: async () => ({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["STORY"], ground: "TERMS", automated: true, visibility: "PRIVATE" } }) });
    expect(await rowsOf("SELECT code FROM identity.public_page_skip WHERE publication_ref=$1 AND kind='PATH'", [debate.ref])).toEqual([{ code: "REFUSED" }]);
    const mine = world({ title: "Mine" });
    await ownDig(debate, mine, true);
    expect(itemsGiven(mine)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(readBy(mine)).not.toContain("REFUSED-");
  }, 60_000);

  it("the author's own public dig stands on their page when it was written before their first private dig, and not when it was written after", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "For everybody", items: adds("OWN-EARLY: 3 g") }), { marked: true }, debate.author);
    const first = world({ title: "Mine", items: adds("PRIVATE-ITEM: 5 g") });
    await ownDig(debate, first, true);
    expect(itemsGiven(first)).toEqual([[BUTTER, "OWN-EARLY: 3 g"]]);
    await visitorDig(debate, world({ title: "For everybody again", line: "OWN-LATE-LINE: honey helps.", items: adds("OWN-LATE: 4 g") }), { marked: true }, debate.author);
    const second = world({ title: "Mine again" });
    await ownDig(debate, second, true);
    expect(itemsGiven(second)).toEqual([[BUTTER, "OWN-EARLY: 3 g", "PRIVATE-ITEM: 5 g"]]);
    expect(readBy(second)).not.toContain("OWN-LATE");
  }, 60_000);

  it("the level above a dig under a dig reads and keeps items; until the page shows it, a later dig there writes a text only and reads none of it", async () => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const by = world({ title: "From under a dig", items: adds("Rise: 14 h"), levelItems: butterTo("170 g") });
    const { run } = await visitorStarts(debate, { marked: true, under });
    await settled(run, by);
    await pageSweep();
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0 });
    const level = by.sent.filter((packet) => contractOf(packet) === LEVEL_ITEMS_WRITE);
    expect(itemsGiven(by, LEVEL_ITEMS_WRITE)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(digPathsOf(level[0]!).map((path) => path.statement).join("\n")).toContain("Rise: 14 h");
    // Written, and still waiting for the page's own check.
    const early = world({ title: "Too early" });
    const waiting = await visitorStarts(debate, { marked: true });
    await settled(waiting.run, early);
    expect(rewritesOf(early).map(contractOf)[0]).toBe(TEXT_WRITE);
    expect(readBy(early)).not.toContain("170 g");
    await sweeps(by);
    const next = world({ title: "Once it is there" });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([["Butter: 170 g", "Yeast: 7 g"]]);
    // Two levels up: the second reads what this same dig just wrote on the first, though the page has not taken that yet.
    const deep = { run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true && one.on_ref !== null)!.dig_paths![0]!.position_ref };
    const deeper = world({ title: "Deeper", items: adds("Shape: a ball"), levelItems: adds("LEVEL-ITEM: 3 h") });
    await visitorDig(debate, deeper, { marked: true, under: deep });
    const levels = deeper.sent.filter((packet) => contractOf(packet) === LEVEL_ITEMS_WRITE);
    expect(itemsGiven(deeper, LEVEL_ITEMS_WRITE)).toEqual([["Rise: 14 h"], ["Butter: 170 g", "Yeast: 7 g"]]);
    expect(levels.map((packet) => digPathsOf(packet).map((path) => path.statement).join())).toEqual([expect.stringContaining("Shape: a ball"), expect.stringContaining("LEVEL-ITEM: 3 h")]);
  }, 900_000);

  /** Every dig here is one with nothing new to check (0250), as the page's sweep reads it. */
  const nothingNew: SweepOver = { digChecks: { readNothingNew: async (runs: readonly string[]) => new Set(runs.map((run) => run.toLowerCase())), recordPageUnchecked: async () => "RECORDED" as const } as never };

  it.each<readonly [string, string, SweepOver | undefined]>([["an item", "170 g", undefined], ["what it did not take", "LEVEL-NOT-TAKEN", undefined], ["an item of a dig with nothing new", "170 g", nothingNew]])(
    "a level above a dig whose text the page's check refuses, here %s, is not on the page, and no later dig reads any of it", async (_which, refusedText, over) => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const by = world({ title: "From under a dig", items: adds("Rise: 14 h"), levelItems: butterTo("170 g"), levelNotTaken: "LEVEL-NOT-TAKEN: a longer rest" });
    const { run } = await visitorStarts(debate, { marked: true, under });
    await settled(run, by);
    await sweeps(by, refusing(refusedText), over);
    // The level was written, with that text in it.
    expect(by.sent.map(contractOf)).toContain(LEVEL_ITEMS_WRITE);
    expect(JSON.stringify(await page(debate))).not.toMatch(/170 g|LEVEL-NOT-TAKEN/u);
    const next = world({ title: "The next one" });
    await visitorDig(debate, next, { marked: true });
    // It goes on from the items the page still shows.
    expect(itemsGiven(next)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(JSON.stringify(next.sent)).not.toMatch(/170 g|LEVEL-NOT-TAKEN/u);
    const mine = world({ title: "The author's own" });
    await ownDig(debate, mine, true);
    expect(JSON.stringify(mine.sent)).not.toMatch(/170 g|LEVEL-NOT-TAKEN/u);
  }, 600_000);

  it("a dig with nothing typed whose rewrite is in items goes to the one check as every dig: refused, it stays private and the page keeps its items; allowed, the page shows its own; charged as any dig's", async () => {
    const debate = await published();
    const over: SweepOver = { digChecks: new PostgresDigCheckRunnerRepository(api) };
    const verdictsOf = (run: string) => rowsOf("SELECT round, verdict FROM dig_check.verdict WHERE dig_run_id=$1", [run]);
    const itemsShown = async () => (await page(debate)).branches!.paths[0]!.settled_items;
    const before = await itemsShown();
    const digOf = async (by: World, place: Place) => {
      const { run } = await visitorStarts(debate, place);
      await settled(run, by);
      await sweeps(by, allowEverything, over);
      return run;
    };
    const kept = await digOf(world({ title: "Refused", items: adds("REFUSED-ITEM: 1 g"), refuse: "items/1/item" }), { marked: true, nothingTyped: true });
    expect(await verdictsOf(kept)).toEqual([{ round: 1, verdict: "REFUSED" }]);
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(kept))!.outcome).toBe("REFUSED");
    expect(await itemsShown()).toEqual(before);
    expect(JSON.stringify(await page(debate))).not.toContain("REFUSED-ITEM");

    const quiet = world({ title: "Allowed", items: adds("Yeast: 7 g") });
    const allowed = await digOf(quiet, { marked: true, nothingTyped: true });
    // It started from the items the page kept.
    expect(itemsGiven(quiet)).toEqual([[BUTTER]]);
    expect(await verdictsOf(allowed)).toEqual([{ round: 1, verdict: "ALLOWED" }]);
    expect((await itemsShown())!.map((one) => one.text)).toEqual([BUTTER, "Yeast: 7 g"]);
    const typed = await digOf(world({ title: "Typed" }), { marked: true });
    const checkOf = async (run: string) => [await callsOf(run, "CONTRIBUTION_CHECK"), await spentOf(run, "CONTRIBUTION_CHECK")];
    expect((await checkOf(allowed))[0]).toBeGreaterThan(0);
    expect(await checkOf(allowed)).toEqual(await checkOf(typed));

    // Without items, nothing new is as before: no check, and no charge for one.
    const plain = world({ title: "Without items", line: "OWN-LINE: a longer rise." });
    const unchecked = await digOf(plain, { nothingTyped: true });
    expect(await verdictsOf(unchecked)).toEqual([{ round: 1, verdict: "NOTHING_NEW" }]);
    expect(plain.sent.map(contractOf)).not.toContain("public.dig-check.v1");
    expect(await checkOf(unchecked)).toEqual([0, 0]);
    expect(JSON.stringify(await page(debate))).toContain("OWN-LINE");
  }, 600_000);

  it("a page staff corrected gives no items, and a dig without the mark is written as before", async () => {
    const debate = await published();
    const unmarked = world({ title: "As before" });
    await visitorDig(debate, unmarked);
    expect(rewritesOf(unmarked).map(contractOf)).toEqual([TEXT_WRITE, OWN_CHECK]);
    const corrected = await published();
    await correct(corrected);
    const by = world({ title: "After the correction" });
    await visitorDig(corrected, by, { marked: true });
    expect(rewritesOf(by).map(contractOf)[0]).toBe(TEXT_WRITE);
    expect(JSON.stringify(by.sent)).not.toContain(BUTTER);
  }, 600_000);
});

/* ----------------------------------------------------------------- after staff changed the page */

describe("after any of staff's three actions nothing staff's page does not show is handed to a dig or served (carried point 10)", () => {
  /** The page serves the text of a visitor's version without its structure, now and after the six months' clean-up. */
  async function servesPlainOnly(debate: Debate, texts: readonly string[], hidden: readonly string[], first: EndGame | null = null): Promise<void> {
    for (const step of ["now", "after six months"] as const) {
      if (step === "after six months") await sixMonths(debate);
      const shown = await page(debate);
      const text = JSON.stringify(shown);
      for (const one of texts) expect(text, step).toContain(one);
      for (const one of hidden) expect(text, `${step}: ${one}`).not.toContain(one);
      // The first copy, the answer again, is served whole: staff's page shows it so.
      if (first !== null) expect(shown.end_game, step).toEqual(first);
      else expect(Object.keys(shown.end_game ?? {}).filter((key) => key !== "harm" && key !== "corrected"), step).toEqual([]);
      const { endGameBase } = (await application().readPublicPageForDig(debate.ref))!;
      expect(endGameBase!.end_game, step).toHaveProperty("corrected");
      expect(endGameBase!.notebook.rests_on, step).toEqual([]);
      for (const one of hidden) expect(JSON.stringify(endGameBase), `${step}: ${one}`).not.toContain(one);
    }
  }

  it("a correction, before a dig: the dig reads the corrected words alone, and its version is served as its plain texts; no piece of it is kept", async () => {
    const debate = await published({ game: HEALTH });
    await correct(debate);
    const by = world({ title: "The corrected loaf" });
    const { run, material } = await visitorDig(debate, by, { card: "w" });
    expect(material.end_game_base!.end_game).toMatchObject({ harm: true, corrected: { answer: ["Corrected words"] } });
    expect(await publicDigWish(runner, run)).toEqual({ wish: QUESTION });
    for (const one of ["Butter: 180 g", ...HIDDEN]) expect(JSON.stringify([material, by.sent]), one).not.toContain(one);
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    const { update_id: version } = await versionBy(debate, run);
    // The answer's own words of what was asked are the page's question; the warning stays.
    expect(await results().readEndGame(debate.root, version)).toMatchObject({ asked_for: QUESTION, harm: true });
    expect(await storedPieces(debate)).not.toContain(version);
    await servesPlainOnly(debate, ["The corrected loaf"], ["Butter: 180 g", ...HIDDEN]);
    // Six months later the pieces are gone and the flag stays: a dig there writes the whole answer, never today's prose over a recipe.
    const later = world({ title: "Much later" });
    const afterwards = await visitorDig(debate, later);
    expect(afterwards.material.end_game_base!.end_game).toMatchObject({ harm: true, corrected: { answer: expect.arrayContaining(["The corrected loaf"]) as unknown } });
    expect(later.answerCalls()).toEqual([WRITE, CHECK]);
    const shown = await page(debate);
    expect(shown).not.toHaveProperty("end_game");
    expect(shown).toMatchObject({ advice_line: true });
    expect(JSON.stringify(shown)).toContain("Much later");
  }, 600_000);

  it("the author digs from their own map after a correction of the page: the run works for the page's question, not for the sentence its own lines still hold", async () => {
    const debate = await published();
    await correct(debate);
    const { run } = await visitorStarts(debate, {}, debate.author);
    const authors = { answers: [{ question: "What should it give you?", answer: "A recipe", result: true as const, brief: GAME.asked_for }] };
    const role = (onPage: boolean) => answerRoleOfRun({ pathsSource: "RUN_BUILT", receiptResult: false, lines: authors,
      readAskContract: async () => ({ dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: onPage }), publicAskedFor: () => publicDigWish(runner, run),
      wait: async () => { throw new Error("test: nothing to wait for"); }, startedAt: Date.now(), now: Date.now, log: (event) => { throw new Error(event); } });
    expect(await role(true)).toEqual({ role: "DIG", wanted: QUESTION });
    // The same lines on a debate that is on no page are the person's own, and count.
    expect(await role(false)).toEqual({ role: "DIG", wanted: GAME.asked_for });
  }, 300_000);

  it("a warning page corrected and cleaned six months later, never dug before: the dig starts from the corrected words and the whole answer is written, with the warning", async () => {
    const debate = await published({ game: HEALTH });
    await correct(debate);
    await sixMonths(debate);
    await sweeps(world({ title: "Unused" }));
    expect(await storedPieces(debate)).toEqual(["advice"]);
    const by = world({ title: "After the clean-up" });
    const { run, material } = await visitorDig(debate, by);
    expect(material.end_game_base!.end_game).toMatchObject({ harm: true, corrected: { answer: ["Corrected words"] } });
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    expect(await results().readEndGame(debate.root, (await versionBy(debate, run)).update_id)).toMatchObject({ title: "After the clean-up", harm: true });
    expect(await page(debate)).toMatchObject({ advice_line: true });
  }, 300_000);

  it("a correction after a visitor's version was served whole, a dig taken out, and a report hidden", async () => {
    const [corrected, removed, report] = [await published(), await published(), await published()];
    const digs = new Map<Debate, string>();
    for (const debate of [corrected, removed, report]) {
      const { run } = await visitorDig(debate, world({ title: "The visitor's loaf" }), { card: "w" });
      expect((await page(debate)).end_game).toMatchObject({ title: "The visitor's loaf", asked_for: GAME.asked_for });
      digs.set(debate, run);
    }
    await correct(corrected);
    await servesPlainOnly(corrected, ["Corrected words", "The visitor's loaf"], HIDDEN);
    await reviewed(removed, "REMOVE_DIG", { kind: "DIG", id: digs.get(removed)! });
    await servesPlainOnly(removed, [], ["The visitor's loaf", FIRST_LINE, SECOND_LINE], GAME);
    await reviewed(report, "HIDE_REPORT", { kind: "REPORT", id: await reportOn(report) });
    await servesPlainOnly(report, ["The visitor's loaf"], [...HIDDEN, "A report over the page."]);
    // A dig on each page now: what staff took out is in nothing it reads.
    for (const debate of [corrected, removed, report]) {
      const by = world({ title: "After the review" });
      const { material } = await visitorDig(debate, by);
      for (const one of debate === removed ? ["The visitor's loaf", FIRST_LINE, SECOND_LINE] : HIDDEN) expect(JSON.stringify([material, by.sent.filter((packet) => contractOf(packet) === WRITE)]), one).not.toContain(one);
      expect((await page(debate)).end_game ?? {}).not.toHaveProperty("title");
    }
  }, 900_000);
});

describe("a later attempt at a dig's main answer, after staff changed the page", () => {
  const later = (hours: number) => () => new Date(Date.now() + hours * 60 * 60_000);
  const attemptsOf = async (run: string) => (await new PostgresDigAttemptRunnerRepository(runner).read(run)).map((row) => [row.attempt, row.step, row.end_outcome]);
  /** A dig whose path is on the page and whose main answer nobody could check: failed for good. */
  async function failedForGood(debate: Debate, place: Place = {}): Promise<Readonly<{ run: string; script: Script; by: World }>> {
    const script: Script = { title: "The old page's loaf", checkEndGame: false };
    const by = world(script);
    const { run } = await visitorDig(debate, by, place);
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(25) });
    await pageSweep();
    expect((await versionBy(debate, run)).failure_code).toBe("MAIN_ANSWER_CHECK_UNAVAILABLE");
    expect(((await page(debate)).contributions ?? []).length).toBeGreaterThan(0);
    script.checkEndGame = true;
    return { run, script, by };
  }
  /** One more attempt, as the release sweep and the team's "try again" open one, walked to its end. */
  async function triedAgain(run: string, by: World): Promise<void> {
    expect(await new PostgresDigAttemptRunnerRepository(runner).open({ runId: run, step: "CLIMB", releaseKey: `fix1-${run}` })).toEqual({ outcome: "OPENED", attempt: 2 });
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(26) });
    await pageSweep();
  }

  it.each([["a correction", "an end game", {}], ["a correction", "an end game, a card's dig", { card: "w" }], ["a dig taken out", "an end game", {}], ["a report hidden", "an end game", {}],
    ["a correction", "no end game", {}]] as const)(
    "%s (%s): the attempt ends for good; no call is bought and no version is stored", async (step, answer, place) => {
      const debate = await published(answer === "no end game" ? { game: null } : {});
      const other = step === "a dig taken out" ? await visitorDig(debate, world({ title: "Taken out later" }), { card: "w" }) : null;
      const before = await versionsOf(debate);
      const { run, by } = await failedForGood(debate, place);
      if (step === "a correction") await correct(debate);
      else if (other !== null) await reviewed(debate, "REMOVE_DIG", { kind: "DIG", id: other.run });
      else await reviewed(debate, "HIDE_REPORT", { kind: "REPORT", id: await reportOn(debate) });
      const [calls, spent, sent, parts, shown] = [await callsOf(run, "ANSWER_UPDATE"), await spentOf(run, "ANSWER_UPDATE"), by.answerCalls().length, await partsOf(debate.root), JSON.stringify(await page(debate))];
      await triedAgain(run, by);
      expect([await callsOf(run, "ANSWER_UPDATE"), await spentOf(run, "ANSWER_UPDATE"), by.answerCalls().length]).toEqual([calls, spent, sent]);
      expect((await versionsOf(debate)).slice(before.length).map((row) => [row.outcome, row.failure_code])).toEqual([["FAILED", "MAIN_ANSWER_CHECK_UNAVAILABLE"], ["FAILED", PAGE_REVIEWED]]);
      expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FAILED"]]);
      expect(await partsOf(debate.root)).toEqual(parts);
      expect(JSON.stringify(await page(debate))).toBe(shown);
    }, 600_000);

  it("staff changed nothing: the later attempt checks the draft already paid for and stores its version", async () => {
    const debate = await published();
    const { run, by } = await failedForGood(debate);
    const writes = by.answerCalls().filter((contract) => contract === WRITE).length;
    await triedAgain(run, by);
    expect((await versionsOf(debate)).map((row) => row.outcome)).toEqual(["FAILED", "READY"]);
    expect(by.answerCalls().filter((contract) => contract === WRITE)).toHaveLength(writes);
    expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FINISHED"]]);
    expect((await page(debate)).end_game).toMatchObject({ title: "The old page's loaf" });
  }, 300_000);

  it("an attempt on a page still hidden takes no place in the sweep's pass: a newer one on another page ends in it, and the first ends once its page is back", async () => {
    const [hidden, open] = [await published(), await published()];
    const [first, second] = [await failedForGood(hidden), await failedForGood(open)];
    await act(hidden, "HIDE");
    const attempts = new PostgresDigAttemptRunnerRepository(runner);
    for (const { run } of [first, second]) expect(await attempts.open({ runId: run, step: "CLIMB", releaseKey: `fix3-${run}` })).toEqual({ outcome: "OPENED", attempt: 2 });
    expect((await attempts.readOpenClimbs()).map((one) => one.dig_run_id)).toEqual([first.run, second.run]);
    // One place in the pass, and the oldest attempt is the one that must wait.
    const pass = (by: World) => advanceClimbAttempts({ ...by.composed.publicTree, now: later(26) }, 1);
    expect(await pass(second.by)).toBe(1);
    expect([await attemptsOf(first.run), await attemptsOf(second.run)]).toEqual([[[2, "CLIMB", null]], [[2, "CLIMB", "FINISHED"]]]);
    expect(await versionBy(open, second.run)).toMatchObject({ outcome: "READY" });
    await act(hidden, "REPUBLISH");
    expect(await pass(first.by)).toBe(1);
    expect(await attemptsOf(first.run)).toEqual([[2, "CLIMB", "FAILED"]]);
    expect(await versionBy(hidden, first.run)).toMatchObject({ outcome: "FAILED", failure_code: PAGE_REVIEWED });
  }, 600_000);

  it("the page is hidden while the answer's material is read: nothing is read, for a later pass; put back, it is a page staff changed", async () => {
    const debate = await published();
    const { run } = await failedForGood(debate);
    const ports = publicTreePortsOf(runner, run);
    expect(await ports.answerInputOf(debate.root, null)).not.toBeNull();
    // Null is the road of an input that could not be read: path-climb.ts keeps the version for a later pass.
    await act(debate, "HIDE");
    expect(await ports.answerInputOf(debate.root, null)).toBeNull();
    await act(debate, "REPUBLISH");
    await expect(ports.answerInputOf(debate.root, null)).rejects.toMatchObject({ code: PAGE_REVIEWED });
  }, 300_000);

  it.each(["KEY_GONE", "UNREADABLE"])("a dig's row the page's sweep skipped (%s), staff having done nothing: its later attempt is never told that staff changed the page", async (code) => {
    const debate = await published();
    const script: Script = { title: "Not staff's doing", checkEndGame: false };
    const by = world(script);
    const { run } = await visitorStarts(debate);
    await settled(run, by);
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(25) });
    expect((await versionBy(debate, run)).failure_code).toBe("MAIN_ANSWER_CHECK_UNAVAILABLE");
    const own = (await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update WHERE run_id=$1 AND outcome LIKE 'READY%'", [run]))[0]!.update_id;
    expect(await new PostgresPublicPageRepository(api).recordSkip(own, debate.ref, "PATH", code)).toBe("RECORDED");
    script.checkEndGame = true;
    await triedAgain(run, by);
    expect((await versionsOf(debate)).map((row) => [row.outcome, row.failure_code])).toEqual([["FAILED", "MAIN_ANSWER_CHECK_UNAVAILABLE"], ["READY", null]]);
  }, 300_000);

  it.each([["a correction, whole", "a later attempt"], ["the page hidden so far", "a later attempt"], ["a correction, whole", "the dig's first update"]] as const)(
    "%s, while the answer is being checked (%s): what was written is not kept, neither its text nor its parts", async (step, when) => {
      const debate = await published();
      let acted = false;
      const whileChecking = async (contract: string): Promise<void> => {
        if (contract !== CHECK || acted) return;
        acted = true;
        if (step === "a correction, whole") await correct(debate);
        else await act(debate, "HIDE");
      };
      const parts = await partsOf(debate.root);
      let run: string;
      if (when === "a later attempt") {
        const failed = await failedForGood(debate);
        run = failed.run;
        failed.script.meanwhile = whileChecking;
        await triedAgain(run, failed.by);
        expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FAILED"]]);
      } else ({ run } = await visitorDig(debate, world({ title: "Written meanwhile", meanwhile: whileChecking })));
      expect(acted).toBe(true);
      expect(await versionBy(debate, run)).toMatchObject({ outcome: "FAILED", failure_code: PAGE_REVIEWED });
      expect(await rowsOf("SELECT 1 FROM identity.main_answer_update WHERE trigger_run_id=$1 AND content_ciphertext IS NOT NULL", [run])).toEqual([]);
      expect(await partsOf(debate.root)).toEqual(parts);
    }, 300_000);
});

describe("a dig under another dig, after staff changed the page", () => {
  const later = (hours: number) => () => new Date(Date.now() + hours * 60 * 60_000);
  const levelsOf = (run: string) => rowsOf<{ attempt: number; outcome: string | null; failure_code: string | null; kept: boolean }>(
    `SELECT turn.attempt, path_update.outcome, path_update.failure_code, path_update.content_ciphertext IS NOT NULL AS kept FROM identity.path_update_turn AS turn
       LEFT JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id WHERE turn.run_id=$1 AND turn.climb_step > 0 ORDER BY turn.taken_at`, [run]);
  const attemptsOf = async (run: string) => (await new PostgresDigAttemptRunnerRepository(runner).read(run)).map((row) => [row.attempt, row.step, row.end_outcome]);
  const boughtBy = async (run: string) => [await callsOf(run, "PATH_CLIMB"), await callsOf(run, "ANSWER_UPDATE"), await spentOf(run, "PATH_CLIMB"), await spentOf(run, "ANSWER_UPDATE")];
  const NOT_CHECKED = { attempt: 1, outcome: "FAILED", failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE", kept: false };
  /** A dig under another visitor's dig, on the page, whose level above nobody could check: failed for good. */
  async function levelFailed(): Promise<Readonly<{ debate: Debate; run: string; script: Script; by: World; under: Place }>> {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }));
    const under = { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } };
    const script: Script = { title: "From under a dig", checkLevel: false };
    const by = world(script);
    const { run } = await visitorDig(debate, by, under);
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(25) });
    await pageSweep();
    expect(await levelsOf(run)).toEqual([NOT_CHECKED]);
    script.checkLevel = true;
    return { debate, run, script, by, under };
  }
  async function triedAgain(run: string, by: World, now = later(26)): Promise<void> {
    expect(await new PostgresDigAttemptRunnerRepository(runner).open({ runId: run, step: "CLIMB", releaseKey: `fix2-${run}` })).toEqual({ outcome: "OPENED", attempt: 2 });
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now });
    await pageSweep();
  }

  // With a dig of someone else's after the correction, the debate between has text of its own again, and a level could be written from the old copy.
  it.each([["a correction", false], ["a correction, then another visitor's dig there", true]] as const)("the level above failed, then %s: the later attempt writes neither that level nor the answer, buys nothing, and the page stays as it was", async (_step, another) => {
    const { debate, run, by, under } = await levelFailed();
    await correct(debate);
    if (another) await visitorDig(debate, world({ title: "After the correction" }), under);
    const [bought, sent, versions, shown] = [await boughtBy(run), by.sent.length, await versionsOf(debate), JSON.stringify(await page(debate))];
    await triedAgain(run, by);
    expect([await boughtBy(run), by.sent.length]).toEqual([bought, sent]);
    expect(await levelsOf(run)).toEqual([NOT_CHECKED]);
    expect(await versionsOf(debate)).toEqual(versions);
    expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FAILED"]]);
    expect(JSON.stringify(await page(debate))).toBe(shown);
    expect(by.logged.join("\n")).toContain("PUBLIC_DIG_PAGE_REVIEWED");
  }, 600_000);

  it("staff changed nothing: the later attempt writes the level above and the answer", async () => {
    const { debate, run, by } = await levelFailed();
    await triedAgain(run, by);
    expect(await levelsOf(run)).toEqual([NOT_CHECKED, { attempt: 2, outcome: "READY", failure_code: null, kept: true }]);
    expect(await versionBy(debate, run)).toMatchObject({ outcome: "READY" });
    expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FINISHED"]]);
    expect(by.logged.join("\n")).not.toContain("PUBLIC_DIG_PAGE_REVIEWED");
  }, 600_000);

  it("the later attempt already waits on that level when staff act: its place in the path's line is given up, so the next dig's own level is written", async () => {
    const { debate, run, script, by, under } = await levelFailed();
    script.checkLevel = false;
    await triedAgain(run, by, () => new Date());
    const waiting = { attempt: 2, outcome: null, failure_code: null, kept: false };
    expect(await levelsOf(run)).toEqual([NOT_CHECKED, waiting]);
    script.checkLevel = true;
    const [bought, sent] = [await boughtBy(run), by.sent.length];
    // A pass while the page is hidden leaves the attempt as it is.
    await act(debate, "HIDE");
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(26) });
    expect([await levelsOf(run), await attemptsOf(run)]).toEqual([[NOT_CHECKED, waiting], [[2, "CLIMB", null]]]);
    await act(debate, "CORRECT", { kind: "SNAPSHOT", id: debate.ref, pointer: "/answer/summary_segments/0/text", text: "Corrected words" });
    await act(debate, "REPUBLISH");
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(26) });
    expect([await boughtBy(run), by.sent.length]).toEqual([bought, sent]);
    expect(await levelsOf(run)).toEqual([NOT_CHECKED, { ...waiting, outcome: "FAILED", failure_code: PAGE_REVIEWED }]);
    expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FAILED"]]);
    const next = await visitorDig(debate, world({ title: "The dig after" }), under);
    expect(await levelsOf(next.run)).toEqual([{ attempt: 1, outcome: "READY", failure_code: null, kept: true }]);
  }, 600_000);

  it.each(["a correction, whole", "the page hidden so far"])("%s, while the level above is being written: its text is not kept, and nothing above it is bought", async (step) => {
    const { debate, run, script, by } = await levelFailed();
    let acted = false;
    script.meanwhile = async (contract) => {
      if (contract !== LEVEL_WRITE && contract !== LEVEL_CHECK || acted) return;
      acted = true;
      if (step === "a correction, whole") await correct(debate);
      else await act(debate, "HIDE");
    };
    const [versions, answers] = [await versionsOf(debate), await callsOf(run, "ANSWER_UPDATE")];
    await triedAgain(run, by);
    expect(acted).toBe(true);
    expect(await levelsOf(run)).toEqual([NOT_CHECKED, { attempt: 2, outcome: "FAILED", failure_code: PAGE_REVIEWED, kept: false }]);
    if (step === "the page hidden so far") {
      await act(debate, "REPUBLISH");
      await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(27) });
    }
    expect(await levelsOf(run)).toHaveLength(2);
    expect([await versionsOf(debate), await callsOf(run, "ANSWER_UPDATE")]).toEqual([versions, answers]);
    expect(await attemptsOf(run)).toEqual([[2, "CLIMB", "FAILED"]]);
  }, 600_000);
});

describe("a dig whose own rewrite failed on our side before staff changed the page", () => {
  const later = (hours: number) => () => new Date(Date.now() + hours * 60 * 60_000);
  const outcomeOf = async (run: string) => (await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome;

  it.each([["a correction", true], ["a dig taken out", true], ["a report hidden", true], ["nothing", false], ["hidden and put back, nothing changed", false]] as const)(
    "%s, then another attempt at its rewrite (ends at once: %s)", async (step, ends) => {
      const debate = await published();
      const other = await visitorDig(debate, world({ title: "The dig before" }), { card: "w" });
      const script: Script = { title: "From the old page", checkOwn: false };
      const by = world(script);
      const { run } = await visitorDig(debate, by);
      await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(25) });
      const rows = () => rowsOf("SELECT outcome,failure_code FROM identity.path_update WHERE run_id=$1 ORDER BY recorded_at", [run]);
      expect(await rows()).toEqual([{ outcome: "FAILED", failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE" }]);
      expect(await outcomeOf(run)).toBe("UNAVAILABLE");
      script.checkOwn = true;
      if (step === "a correction") await correct(debate);
      else if (step === "a dig taken out") await reviewed(debate, "REMOVE_DIG", { kind: "DIG", id: other.run });
      else if (step === "a report hidden") await reviewed(debate, "HIDE_REPORT", { kind: "REPORT", id: await reportOn(debate) });
      else if (step !== "nothing") {
        await act(debate, "HIDE");
        await act(debate, "REPUBLISH");
      }
      const [sent, versions, shown] = [by.sent.length, await versionsOf(debate), JSON.stringify(await page(debate))];
      // On the runner's own login, as the release sweep and the team's "try again" open one.
      expect(await new PostgresDigAttemptRunnerRepository(runner).open({ runId: run, step: "CONTRIBUTION", releaseKey: `fix2-${run}` })).toEqual({ outcome: "OPENED", attempt: 2 });
      for (const hours of [26, 27]) {
        await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(hours) });
        await pageSweep();
      }
      if (!ends) {
        expect(await rows()).toEqual([{ outcome: "FAILED", failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE" }, { outcome: "READY", failure_code: null }]);
        expect(await outcomeOf(run)).toBe("ALLOWED");
        expect(await versionBy(debate, run)).toMatchObject({ outcome: "READY" });
        expect(by.logged.join("\n")).not.toContain("PUBLIC_DIG_PAGE_REVIEWED");
        return;
      }
      expect(by.sent).toHaveLength(sent);
      expect(await rows()).toHaveLength(1);
      expect(await outcomeOf(run)).toBe("UNAVAILABLE");
      expect(await versionsOf(debate)).toEqual(versions);
      expect(JSON.stringify(await page(debate))).toBe(shown);
      expect(by.logged.join("\n")).toContain("PUBLIC_DIG_PAGE_REVIEWED");
    }, 600_000);
});

/* ----------------------------------------------------------------- a dig on a private copy */

describe("a dig on a person's private copy writes the copy's whole answer again", () => {
  const ports = () => privateCopyPortsOf({ offered: true, pool: request, systemTarget: api, readPublicDebate: (ref) => application().readPublicDebate(ref), readPublicDebateAsOf: (ref, asOf, added) => application().readPublicDebateAsOf(ref, asOf, added),
    readPublicPageForDig: (ref, view) => application().readPublicPageForDig(ref, view), isUnderReview: (ref) => application().isUnderReview(ref) });
  /** A dig kept private, as the asks route starts one, then settled; what its AIs read. */
  async function copyDig(who: StoryEncryptedOwner, debate: Debate, by: World, place: Readonly<{ card?: string; copyOfTheReleaseBefore?: boolean; marked?: true; under?: Readonly<{ run: string; position: string }> }> = {}): Promise<Readonly<{ run: string; material: PublicMaterial }>> {
    const run = randomUUID();
    const positionRef = place.under?.position ?? (place.card === undefined ? debate.position : publicAddedPathRefOf(place.card)!);
    await asOwner(who, async () => {
      const reserved = await ports().copies.reserveDig({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId: place.under?.run ?? debate.root, parentRef: null, positionRef, runId: run });
      expect(reserved.outcome).toBe("RESERVED");
      // As Start makes it, inside the person's request: on the API's own logins.
      const pools = logins!.apiPools();
      for (const pool of [pools.system, pools.contentProvision]) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
      await createEncryptedStoryRun(pools.system, who, "Would a longer rise help?", undefined, { digRun: true, planTier: "premium", runId: run, provisionPool: pools.contentProvision, ...(place.marked === true ? { askContract: MARKED } : {}) });
      const before = { ...ports(), readPublicPageForDig: async (...asked: Parameters<ReturnType<typeof ports>["readPublicPageForDig"]>) => {
        const read = await ports().readPublicPageForDig(...asked);
        return read === null ? null : { ...read, endGameBase: null };
      } };
      expect(await joinPrivateCopyAtStart(place.copyOfTheReleaseBefore === true ? before : ports(), { ownerRef: who.ownerRef, childRunId: run, publicationRef: debate.ref, reservationId: reserved.reservationId!, picks: [], kept: [], nothingTyped: false, now: new Date(),
        ...(place.card === undefined ? {} : { card: { place: place.card, text: CARD_TEXT } }), log: (line) => { throw new Error(line); } })).toMatchObject({ outcome: "JOINED" });
    });
    const material = (await openHeldMaterial(runner, run))! as PublicMaterial;
    await settled(run, by, place.copyOfTheReleaseBefore === true ? {} : undefined);
    return { run, material };
  }
  const copyOf = async (who: StoryEncryptedOwner, debate: Debate): Promise<PublicDebate> => {
    const read = await asOwner(who, () => privateCopyDebateOf(ports(), who.ownerRef, debate.ref));
    if (read === null || read.kind !== "DEBATE") throw new Error("the copy does not read");
    return read.debate;
  };
  const answerOf = async (run: string) => (await rowsOf<{ update_id: string; outcome: string; failure_code: string | null }>("SELECT update_id,outcome,failure_code FROM held_copy.answer WHERE run_id=$1 ORDER BY answer_seq", [run]));

  it("the version and its parts stand under the dig's own run; the copy's page shows it; the next dig on the copy goes on from it; the public page is as it was", async () => {
    const [debate, bo] = [await published(), await account()];
    const before = JSON.stringify(await page(debate));
    const by = world({ title: "My own loaf" });
    const first = await copyDig(bo, debate, by, { card: "w" });
    expect(first.material.end_game_base).toEqual({ end_game: GAME, notebook: pageBook(debate.position) });
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    const [one, ...others] = await answerOf(first.run);
    expect([one!.outcome, others]).toEqual(["READY", []]);
    expect(await partsOf(first.run)).toEqual([`endgame:${one!.update_id}`, `notebook:${one!.update_id}`]);
    const shown = await copyOf(bo, debate);
    expect(shown.end_game).toMatchObject({ title: "My own loaf", asked_for: GAME.asked_for });
    expect(shown.main_answer_update!.segments.map((segment) => segment.text)).toEqual(endGamePlainTexts(shown.end_game as EndGame));
    const book = (await results().readNotebook(first.run, one!.update_id))!;
    expect(textsOn(book, "added:w")).toEqual(expect.arrayContaining([FIRST_LINE, SECOND_LINE]));
    // The second dig: the copy's newest version, its structure and its notebook.
    const next = world({ title: "My second loaf" });
    const second = await copyDig(bo, debate, next);
    expect(second.material.end_game_base!.end_game).toEqual(shown.end_game);
    expect(next.written().get("earlier_answer")).toBe(endGameText(shown.end_game as EndGame));
    const after = (await results().readNotebook(second.run, (await answerOf(second.run))[0]!.update_id))!;
    expect(after.entries).toEqual(expect.arrayContaining(book.entries.filter((held) => held.path_id !== debate.position)));
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: "My second loaf" });
    // Nothing of the copy reached the page, its pieces, the debate's own parts, or its versions.
    await sweeps(next);
    expect(JSON.stringify(await page(debate))).toBe(before);
    expect(await versionsOf(debate)).toEqual([]);
    expect(await partsOf(debate.root)).toEqual(["endgame:first", "notebook:first"]);
    expect(JSON.stringify([first.material, second.material, by.sent, next.sent, shown])).not.toContain(PRIVATE_POINT);
  }, 600_000);

  it("a marked dig on the copy keeps every settled item: the first from the page's notebook, the next from the copy's own; nothing of it reaches the public page or a visitor's dig", async () => {
    const [debate, bo] = [await published(), await account()];
    const first = world({ title: "Mine", items: adds("COPY-ITEM: 2 g") });
    const { run } = await copyDig(bo, debate, first, { marked: true });
    expect(itemsGiven(first)).toEqual([["Butter: 180 g"]]);
    const next = world({ title: "Mine again" });
    await copyDig(bo, debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([["Butter: 180 g", "COPY-ITEM: 2 g"]]);
    // Under the copy's own dig: the level above reads that dig's items after its words, and keeps its own.
    const position = (await copyOf(bo, debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref;
    const under = world({ title: "Under mine", items: adds("Rise: 14 h") });
    await copyDig(bo, debate, under, { marked: true, under: { run, position } });
    expect(itemsGiven(under, LEVEL_ITEMS_WRITE)).toEqual([["Butter: 180 g", "COPY-ITEM: 2 g"]]);
    expect(under.sent.filter((packet) => contractOf(packet) === LEVEL_ITEMS_WRITE).flatMap((packet) => digPathsOf(packet).map((path) => path.statement)).join()).toContain("Rise: 14 h");
    const visitor = world({ title: "A visitor's" });
    await visitorDig(debate, visitor, { marked: true });
    expect(itemsGiven(visitor)).toEqual([["Butter: 180 g"]]);
    expect(JSON.stringify([visitor.sent, await page(debate)])).not.toContain("COPY-ITEM");
  }, 600_000);

  it("a version of the copy without readable parts is its plain texts, with the advice line where the page warns", async () => {
    const [debate, bo] = [await published({ game: HEALTH }), await account()];
    const { run } = await copyDig(bo, debate, world({ title: "The unread loaf" }));
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: "The unread loaf", harm: true });
    await seeded([["DELETE FROM core.path_result_part WHERE run_id=$1", [run]]]);
    const shown = await copyOf(bo, debate);
    expect(shown).not.toHaveProperty("end_game");
    expect(shown).toMatchObject({ advice_line: true });
    expect(JSON.stringify(shown)).toContain("The unread loaf");
  }, 300_000);

  it("after a correction of the page the copy serves its version's plain texts, and the next dig on it starts from those", async () => {
    const [debate, bo] = [await published(), await account()];
    const { run } = await copyDig(bo, debate, world({ title: "Before the review" }));
    expect((await answerOf(run))[0]!.outcome).toBe("READY");
    // What its run works for: read only through the composition's own look, which is there only while the server offers private copies.
    const wish = () => publicDigWish(runner, run, world({ title: "Not this" }).composed.settings.privateDigWish);
    expect([await wish(), await publicDigWish(runner, run)]).toEqual([{ wish: GAME.asked_for }, "NOT_JOINED_YET"]);
    expect(composePathRewrite({ pool: runner, members: [], targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL }],
      log: () => undefined })!.settings).not.toHaveProperty("privateDigWish");
    await correct(debate);
    // A review changed the page after the copy was sealed: it is not to be read any more, so it gives no wish.
    expect(await wish()).toEqual({ wish: null });
    const shown = await copyOf(bo, debate);
    for (const one of HIDDEN) expect(JSON.stringify(shown), one).not.toContain(one);
    expect(Object.keys(shown.end_game ?? {}).filter((key) => key !== "harm" && key !== "corrected")).toEqual([]);
    const by = world({ title: "After the review" });
    const next = await copyDig(bo, debate, by);
    expect(next.material.end_game_base!.end_game).toHaveProperty("corrected");
    for (const one of HIDDEN) expect(JSON.stringify([next.material, by.sent]), one).not.toContain(one);
  }, 300_000);

  it.each(["a dig taken out", "a report hidden"] as const)("after %s on the page the copy shows no structure staff's page does not show, and the next dig on it reads nothing staff took out", async (step) => {
    const [debate, bo] = [await published(), await account()];
    const taken = "Taken out: a cold oven browns it.";
    const visitor = await visitorDig(debate, world({ title: "The visitor's loaf", line: taken }));
    const report = await reportOn(debate);
    const mine = await copyDig(bo, debate, world({ title: "My own loaf" }), { card: "w" });
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: "My own loaf" });
    if (step === "a dig taken out") {
      expect(JSON.stringify(mine.material)).toContain(taken);
      await reviewed(debate, "REMOVE_DIG", { kind: "DIG", id: visitor.run });
    } else await reviewed(debate, "HIDE_REPORT", { kind: "REPORT", id: report });
    const gone = step === "a dig taken out" ? [taken, "The visitor's loaf"] : ["A report over the page."];
    const shown = await copyOf(bo, debate);
    // A version built on the answer of a dig taken out is hidden with it (0269): the copy then shows the answer the page shows, the first one, whole.
    if (step === "a dig taken out") expect(shown.end_game).toEqual(GAME);
    else expect(Object.keys(shown.end_game ?? {}).filter((key) => key !== "harm" && key !== "corrected")).toEqual([]);
    expect(JSON.stringify(shown).includes("My own loaf")).toBe(step === "a report hidden");
    for (const one of gone) expect(JSON.stringify(shown), one).not.toContain(one);
    const by = world({ title: "After the review" });
    const next = await copyDig(bo, debate, by);
    expect(next.material.end_game_base!.end_game).toHaveProperty("corrected");
    for (const one of gone) expect(JSON.stringify([next.material, by.sent, await copyOf(bo, debate)]), one).not.toContain(one);
  }, 600_000);

  it("two people's copies of one page, each with an answer of its own: neither copy, nor what a next dig on it reads, holds anything of the other's", async () => {
    const [debate, bo, cy] = [await published(), await account(), await account()];
    const [bos, cys] = [{ title: "Bo's loaf", line: "Only Bo found this." }, { title: "Cy's loaf", line: "Only Cy found this." }];
    await copyDig(bo, debate, world(bos));
    await copyDig(cy, debate, world(cys));
    const [byBo, byCy] = [world({ ...bos, title: "Bo's second loaf" }), world({ ...cys, title: "Cy's second loaf" })];
    const [boNext, cyNext] = [await copyDig(bo, debate, byBo, { card: "w" }), await copyDig(cy, debate, byCy, { card: "w" })];
    const [boShown, cyShown] = [await copyOf(bo, debate), await copyOf(cy, debate)];
    expect(boShown.end_game).toMatchObject({ title: "Bo's second loaf" });
    expect(cyShown.end_game).toMatchObject({ title: "Cy's second loaf" });
    expect(boNext.material.end_game_base!.end_game).toMatchObject({ title: "Bo's loaf" });
    expect(cyNext.material.end_game_base!.end_game).toMatchObject({ title: "Cy's loaf" });
    expect(JSON.stringify([boShown, boNext.material, byBo.sent])).not.toMatch(/Cy's|Only Cy/u);
    expect(JSON.stringify([cyShown, cyNext.material, byCy.sent])).not.toMatch(/Bo's|Only Bo/u);
    expect(JSON.stringify(await page(debate))).not.toMatch(/Only Bo|Only Cy|'s loaf/u);
  }, 600_000);

  it("a copy of the release before, without what the answer is written from: it ends at once with its code, nothing is bought, and the answer before stays", async () => {
    const [debate, bo] = [await published(), await account()];
    const by = world({ title: "Not this" });
    const { run, material } = await copyDig(bo, debate, by, { copyOfTheReleaseBefore: true });
    expect(material).not.toHaveProperty("end_game_base");
    expect(by.answerCalls()).toEqual([]);
    expect((await answerOf(run)).map((row) => [row.outcome, row.failure_code])).toEqual([["FAILED", COPY_OUTDATED]]);
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: GAME.title });
  }, 300_000);

  it("a check that gives nothing usable: the writing is paid once, and a later pass stores one version", async () => {
    const [debate, bo] = [await published(), await account()];
    const by = world({ title: "Written once, privately", checkEndGame: false });
    const { run } = await copyDig(bo, debate, by);
    expect(await answerOf(run)).toEqual([]);
    expect(await partsOf(run)).toEqual([]);
    const later = world({ title: "Never written" });
    await advanceHeldDig(later.composed.publicTree, run);
    await advanceHeldDig(later.composed.publicTree, run);
    expect(later.answerCalls()).toEqual([CHECK]);
    expect((await answerOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: "Written once, privately" });
  }, 300_000);

  it("a debate without an end game: the copy's ordinary update, no part, no new member", async () => {
    const [debate, bo] = [await published({ game: null }), await account()];
    const by = world({ title: "Not this" });
    const { run, material } = await copyDig(bo, debate, by);
    expect(material).not.toHaveProperty("end_game_base");
    expect(by.answerCalls()).toEqual(["answer-update.follow-ups.v1", "answer-update-check.v1"]);
    expect(await partsOf(run)).toEqual([]);
    expect(await copyOf(bo, debate)).not.toHaveProperty("end_game");
  }, 300_000);
});
