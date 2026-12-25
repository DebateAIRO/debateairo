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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore, estimateDigUpdatesMicros } from "@debateai/budget";
import {
  NotebookSchema, PublicDebateSchema, StoryBodySchema, endGamePlainTexts, publicAddedPathRefOf, publicAdvicePieceOf, publicBranchesOf, type EndGame, type Notebook, type PageEndGame, type PublicDebate, type PublicMaterial
} from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek, type CryptoEnvelope
} from "../../packages/crypto/src/index.js";
import {
  PostgresDigAttemptRunnerRepository, PostgresDigCheckRunnerRepository, PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathResultsRepository, PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository,
  PostgresPublicFlagRepository, PostgresPublicPageRepository, PostgresPublicReviewRepository, PostgresPublicTreeRepository, PostgresPublicationRepository, PostgresStartPathsStore, 
  PATH_REWRITE_CARRIER, PATH_UPDATE_CARRIER, PUBLIC_DIG_INPUT_CARRIER, PostgresDigModelRunnerRepository, PostgresPublicTreeRunnerRepository, PostgresTreeUpdateRunnerRepository, configureContentEncryption, contentCipherFor, createPool, decryptContentForRun, encryptAttestedContentForRun, migrate, withRunContentLease, type Pool
} from "@debateai/db";
import type { PromptPacket } from "@debateai/providers";
import { readPromptFrame } from "@debateai/providers";
import { createPostgresProviderGateway } from "@debateai/runner";
import { PostgresOwnPageReader, ServeRepository, climbedTextKey, publicOpenPointPlaceOf } from "@debateai/serve";
import { PostgresDataExportSource } from "@debateai/db";
import { StoryRepository, endGameText, type StoryWriteInput } from "@debateai/story";
import { WorkItemRepository } from "@debateai/battery";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { OwnerViewAdapter } from "../../apps/api/src/data-export/owner-view-adapter.js";
import { runContentOpener, runRecordsOpener } from "../../apps/api/src/data-export/run-content.js";
import { collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { PostgresAskApplication, contributionStateOf } from "../../apps/api/src/index.js";
import { sweepPublicReviewPurge } from "../../apps/api/src/public-flag.js";
import { readPageCounts } from "../../apps/api/src/public-page-counts.js";
import { joinPrivateCopyAtStart, privateCopyDebateOf, privateCopyPortsOf, privateCopyRetry } from "../../apps/api/src/private-copy.js";
import { admitPublicDig, joinPublicDigAtStart, ownDigStandingOf, ownerPublicChangesOf, publicEndGameOf, publicPageSweepMemory, sweepPublicPage, withoutOpenPlaces, type PublicDigAdmission } from "../../apps/api/src/public-tree.js";
import type { PublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { canonicalPublicReviewBinding, groundFieldsOf } from "../../apps/api/src/staff/public-review.js";
import { advanceHeldDig, openHeldMaterial, sweepHeldCopies } from "../../apps/runner/src/held-copy-dig.js";
import { publicDigWish } from "../../apps/runner/src/public-dig-wish.js";
import { answerRoleOfRun } from "../../apps/runner/src/result-debate.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL, composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { sendDigVersion } from "../../apps/api/src/dig-check.js";
import { digPathsForStore, openPublicMaterial } from "../../apps/runner/src/path-rewrite-sources.js";
import { postgresInvestigationCloseSources } from "../../apps/runner/src/investigation-close-sources.js";
import { sweepPathRewrites } from "../../apps/runner/src/path-rewrite-sweep.js";
import { runDigPathRewrite } from "../../apps/runner/src/path-rewrite.js";
import { sweepEmptyDigs } from "../../apps/runner/src/empty-dig.js";
import { mainAnswerUpdateIdOf } from "../../apps/runner/src/path-climb.js";
import { advanceClimbAttempts, advancePublicDig, publicDigOnSettle, sweepPublicTree } from "../../apps/runner/src/public-contribution.js";
import { publicTreePortsOf } from "../../apps/runner/src/public-tree-sources.js";
import { branchFixture, branchesFixture, outcomeFixture } from "../support/branchesFixture.js";
import { DIG_NODES, SATISFIED, butterTo, digPathsOf, digSnapshot, fieldsOf, fittingRewrite, inTheSameWords, isChecker, pathOf, type SentItem } from "../support/path-rewrite-world.js";
import { chargedDig, chargesOf, quotaOf } from "../support/empty-dig-fixture.js";
import { olderReleaseNotebook } from "../support/preview-debate-harness.js";
import { endGameReply, publicEndGame } from "../support/public-end-game-fixture.js";
import { refreshPublicListing } from "../support/public-listing.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { createTestAskAdmissionPoolFacades, startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { readZip } from "../support/zip-reader.js";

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
/** An objection the page may show under its answer: a second card a person can link to the first. */
const OBJECTION = "Warm kitchens turn the dough sour.";
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none", buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** In the debate's own notebook only: no page holds it. */
const PRIVATE_POINT = "PRIVATE-POINT: my own oven runs cold";
/** What a private dig of its owner's found. */
const PRIVATE_FIND = "PRIVATE-DIG: the malt trick keeps it soft";
const GAME = publicEndGame();
const HEALTH = publicEndGame({ harm: true });
/** A point the page's answer leaves open that belongs to no path, by its place on the page: its own words' name. */
const POINT_TEXT = GAME.open[1]!.text;
const POINT_PLACE = publicOpenPointPlaceOf(POINT_TEXT);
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
async function published(input: Readonly<{ game?: EndGame | null; /** What the page's own notebook holds beside its first entries. */ more?: readonly Notebook["entries"][number][];
  /** What the author's own notebook holds beside its first entries. */ own?: readonly Notebook["entries"][number][]; pieces?: boolean; objections?: readonly string[]; whilePrivate?: (debate: Omit<Debate, "ref">) => Promise<void> }> = {}): Promise<Debate> {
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
    expect(await results().recordEndGame({ runId: root, version: "first", endGame: game, notebook: { ...ownBook(position), entries: [...ownBook(position).entries, ...(input.own ?? [])] } })).toBe("RECORDED");
  }
  await input.whilePrivate?.({ root, position, author });
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(), question: QUESTION,
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: (game === null ? ["The first answer."] : endGamePlainTexts(game)).map((text) => ({ text })), badges: [], residual_objections: [...(input.objections ?? [])],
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
    const [first, advice] = await application().withReviewKey(ref, root, (cipher) => [cipher.encrypt({ v: 1, end_game: game, settled: {}, notebook: { ...pageBook(position), entries: [...pageBook(position).entries, ...input.more ?? []] } }), cipher.encrypt(publicAdvicePieceOf(game.harm))] as const);
    expect(await new PostgresPublicPageRepository(api).recordResult(ref, author.ownerRef, first, advice)).toBe("RECORDED");
  }
  return { root, ref, position, author };
}

function application(): PostgresPublicationApplication {
  return new PostgresPublicationApplication(new PostgresPublicationRepository(api, { hash: () => "sha256:0" } as never), publicationCipher, undefined, undefined, undefined, undefined, null, {
    readUpdates: (ref) => new PostgresPublicDebateRunnerRepository(api).readPageUpdates(ref),
    readCards: (ref) => new PostgresPublicTreeRepository(api).readCards(ref),
    readReports: (ref) => new PostgresPublicPageRepository(api).readReports(ref),
    readReportOutcomes: (ref) => new PostgresPublicPageRepository(api).readReportOutcomes(ref),
    readOverlay: (ref) => new PostgresPublicReviewRepository(api).readOverlay(ref),
    isHeld: (ref) => new PostgresPublicReviewRepository(api).isHeld(ref),
    readResult: (ref) => new PostgresPublicPageRepository(api).readResult(ref),
    recordResult: (ref, ownerRef, first, advice) => new PostgresPublicPageRepository(api).recordResult(ref, ownerRef, first, advice),
    runHasEndGame: (runId) => new PostgresPublicPageRepository(api).runHasEndGame(runId),
    runKeepsEndGame: (runId) => new PostgresPublicPageRepository(api).runKeepsEndGame(runId)
  }, undefined, { readEndGame: (runId, version) => new PostgresPathResultsRepository(api).readEndGame(runId, version), runHasEndGame: (runId) => new PostgresPublicPageRepository(api).runHasEndGame(runId) });
}
// Without where a dig on each open point starts (Task 31f): only the page's read says it, and no text of the page is in it.
const page = async (debate: Debate): Promise<PublicDebate> => withoutOpenPlaces((await application().readPublicDebate(debate.ref))!);
const allowEverything: PublicationContentCheck = { check: async () => ({ outcome: "ALLOW" }) };
/** The page's check as it stands: it refuses what holds this text among the texts it reads. */
const refusing = (text: string): PublicationContentCheck => ({ check: async ({ snapshot }) => extractCheckedText(snapshot).some((one) => one.text.includes(text))
  ? { outcome: "BLOCK" } as Awaited<ReturnType<PublicationContentCheck["check"]>> : { outcome: "ALLOW" } });
/** Every line marked as one a dig changed, as the owner's own answer will hold it; `linesMarked`: the versions the sweep reads hold it, before anything writes the mark. */
const markedAll = (game: EndGame): EndGame => ({ ...game, parts: game.parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, changed: true })) })) });
let linesMarked = false;
/** The page's own sweep, as main.ts composes it. */
type SweepOver = Pick<Parameters<typeof sweepPublicPage>[0], "digChecks" | "memory">;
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
const [ITEMS_WRITE, LEVEL_ITEMS_WRITE, TEXT_WRITE] = ["path-rewrite.writer.end-game.v2", "path-rewrite.climb-writer.end-game.v2", "path-rewrite.writer.v5"] as const;
/** The ask contract of a dig in a debate with an end game, as Start marks it. */
const MARKED = { audience: "story-test", dig_run: true, dig_end_game: { version: null, ref: null } } as const;
/** What each dig's own rewrite says of its two paths (tests/support/path-rewrite-world.ts). */
const [FIRST_LINE, SECOND_LINE] = ["Winter ridership falls.", "Winter crowds fill both piers."] as const;
/** The final codes of an update whose own material may not be written from. */
const [COPY_OUTDATED, PAGE_REVIEWED] = ["MAIN_ANSWER_COPY_OUTDATED", "MAIN_ANSWER_PAGE_REVIEWED"] as const;
/**
 * While `before` is on, a dig is given another person's waiting texts too, as a runner from before the owner's rule of 24 December 2026 gave them: one serves
 * beside the new one during an upload, and what it wrote stays. The marks and the checks of such rows are then the second guard. The switch is this file's
 * alone; the product has none.
 */
const ownersRule = vi.hoisted(() => ({ before: false }));
vi.mock("../../apps/runner/src/own-page-rows.js", async (original) => {
  const real = await original<typeof import("../../apps/runner/src/own-page-rows.js")>();
  return { ...real, ownerOfRun: async (...asked: Parameters<typeof real.ownerOfRun>) => ownersRule.before ? "anybody" : real.ownerOfRun(...asked) };
});
const asBeforeTheRule = async <T>(work: () => Promise<T>): Promise<T> => {
  ownersRule.before = true;
  try {
    return await work();
  } finally {
    ownersRule.before = false;
  }
};
/**
 * The same for the two signs a public dig's text keeps of what it was written on (`withUnshownMark`, `withShownMark`): a release from before 24 December 2026
 * wrote neither. In this file alone; the product has no such switch.
 */
const signs = vi.hoisted(() => ({ none: false, missingIsShown: false }));
vi.mock("../../packages/serve/src/own-page.js", async (original) => {
  const real = await original<typeof import("../../packages/serve/src/own-page.js")>();
  return { ...real, withShownMark: <T extends object>(content: T): T => signs.none ? content : real.withShownMark(content),
    withUnshownMark: <T extends object>(content: T, read: readonly string[]): T => signs.none ? content : real.withUnshownMark(content, read),
    isFromShown: (content: unknown): boolean => signs.missingIsShown ? !real.isFromUnshown(content) : real.isFromShown(content) };
});
/** What is written meanwhile keeps neither sign, unless `signed`. */
const signedOrNot = async <T>(signed: boolean, work: () => Promise<T>): Promise<T> => {
  signs.none = !signed;
  try {
    return await work();
  } finally {
    signs.none = false;
  }
};
/** What the release before did: it wrote neither sign, and took a dig with nothing new for one written on the page as it is. */
const asTheReleaseBefore = async <T>(work: () => Promise<T>): Promise<T> => {
  signs.missingIsShown = true;
  try {
    return await signedOrNot(false, work);
  } finally {
    signs.missingIsShown = false;
  }
};
/** A release with other AI instructions: what an AI answered under this one's stands for it, though it asks something else. */
const NEXT_RELEASE = Object.freeze({ contractHash: "0".repeat(64) });
let drafts = 0;
/** Runs what another process would do: outside the content lease a call of this one is made under. */
const inAnotherProcess = AsyncLocalStorage.snapshot();
/**
 * `title`: of the answers this world writes. `line`: what each rewritten path says. `checkEndGame` false: the answer's checker gives nothing usable;
 * `checkOwn` false: nor does the checker of a dig's own rewrite; `checkLevel` false: nor that of the level above a dig.
 */
type Script = { title: string; line?: string;
  /** Stage 2, Task 34: the answer has one more line, still open, and says of the first entry it rests on that this would change. */
  wouldChange?: string;
  /** Stage 2, Task 36: the words of a notebook's entry of no path the answer says nothing about, also when it is asked again. */
  leavesOut?: string;
  /** Task 31g: what a marked dig settled, as its own rewrite says it and the reply that writes the answer again says it too. */
  settles?: string;
  /** What that reply alone says it settled, whatever the dig's own rewrite says. */
  replySettles?: string;
  /** Stage 2, Task 26c, a marked dig: the items its own rewrite gives back, and those of the level above it (as they were when not said). */
  items?: (items: readonly SentItem[], ref: string) => readonly unknown[]; levelItems?: (items: readonly SentItem[], ref: string) => readonly unknown[];
  /** What the level above a marked dig says it did not take, of the second point given there. */
  levelNotTaken?: string;
  /** A word the level above a marked dig adds at the end of its line and of its summary: too little to count as a change. */
  levelAdds?: string;
  /** The reason a marked dig gives for leaving the butter out: its refusal of the item, first in `not_taken`. */
  noButter?: string;
  /** The one check refuses this text, and offers the dig without it. */
  refuse?: string;
  /** What each rewritten path comes to; left out: it partly holds. */
  fate?: "HELD_UP" | "PARTLY_HELD" | "FELL";
  /** The one check refuses the dig's own rewrite. */
  refuseOwn?: boolean;
  /** The part of a dig's own rewrite its checker objects to, round after round. */
  objectsTo?: string;
  /** The one check gives nothing usable while this says so. */
  noDigCheck?: () => boolean; checkEndGame?: boolean; checkOwn?: boolean; checkLevel?: boolean; result?: Readonly<Record<string, unknown>>;
  /** The text of an ordinary update. */
  ordinary?: string;
  /** Written under another release's words and seal: every call of the answer. */
  olderRelease?: boolean;
  /** Run before each reply: what another copy of the runner does meanwhile. */
  meanwhile?: (contract: string) => Promise<void> };
function world(script: Script) {
  const sent: PromptPacket[] = [];
  const guard = () => new CostEnvelopeGuard({ store: new PostgresModelSpendStore(runner), policy: { perRunCeilingMicros: 250_000, closingCeilingMicros: 440_000, dailyCeilingMicros: 2_000_000, perStoryCeilingMicros: 100_000 } });
  const answerTo = (packet: PromptPacket): string => {
    const contract = contractOf(packet);
    if (contract === "public.dig-check.v1") {
      if (script.noDigCheck?.() === true) return "not json";
      const call = /[0-9a-f]{32}/u.exec(readPromptFrame(packet).fence)?.[0] ?? "";
      if (script.refuse !== undefined && packet.messages.at(-1)!.content.includes(script.refuse)) {
        return JSON.stringify({ call, verdict: "NOT_ALLOWED", reason: "PERSONAL", problem_texts: [script.refuse],
          proposal: { texts: [], remove_texts: [script.refuse], drop_sources: [] }, possibly_illegal: false });
      }
      const read = JSON.parse(fieldsOf(packet).get("would_be_public") ?? "{}") as { texts?: Array<{ pointer: string }> };
      if (script.refuseOwn === true && read.texts?.some((one) => one.pointer === "line") === true) {
        return JSON.stringify({ call, verdict: "NOT_ALLOWED", reason: "CONTENT", problem_texts: ["line"], possibly_illegal: false,
          proposal: { texts: [{ pointer: "line", text: "Partly: what the dough does." }], remove_texts: [], drop_sources: [] } });
      }
      return JSON.stringify({ call, verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null, possibly_illegal: false });
    }
    if (contract === CHECK) return script.checkEndGame === false ? "not json" : JSON.stringify({ gaps: [] });
    if (contract === WRITE || (script.leavesOut !== undefined && contract.startsWith("end-game.repair."))) {
      const notebook = JSON.parse(fieldsOf(packet).get("notebook")!) as ReadonlyArray<{ ref: string; text: string; path: string | null }>;
      const whole = JSON.parse(endGameReply(fieldsOf(packet).get("notebook")!, script.title)) as { entries: Array<{ entry: string }> };
      const plain = JSON.stringify({ ...whole, entries: whole.entries.filter((one) => !notebook.some(({ ref, text, path }) => ref === one.entry && path === null && text === script.leavesOut)),
        ...(contract === WRITE ? {} : { checking_changed: "Nothing." }) });
      const settledNow = script.replySettles ?? script.settles;
      const reply = settledNow === undefined ? plain : JSON.stringify({ ...JSON.parse(plain) as object, settled: settledNow });
      if (script.wouldChange === undefined) return reply;
      const said = JSON.parse(reply) as { parts: Array<{ lines: unknown[] }>; entries: Array<{ entry: string }> };
      const { entry } = said.entries[1]!;
      said.parts[0]!.lines.push({ text: "Rest it as long as it needs", state: "still_open", other: null, why: "Nobody timed it.", rests_on: [entry] });
      return JSON.stringify({ ...said, would_change: [{ entry, text: script.wouldChange }] });
    }
    if (contract === "answer-update-check.v1" && script.checkEndGame === false) return "not json";
    if (contract === OWN_CHECK && script.checkOwn === false) return "not json";
    if (script.objectsTo !== undefined && contract.startsWith("path-rewrite.checker.")) return JSON.stringify({ satisfied: false, problem: "Nothing of the dig shows it.", part: script.objectsTo });
    if (contract === LEVEL_CHECK && script.checkLevel === false) return "not json";
    if (contract.includes("check") || isChecker(packet)) return SATISFIED;
    if (contract.startsWith("answer-update.")) return JSON.stringify({ segments: [{ text: script.ordinary ?? "An ordinary newer answer.", rests_on: [] }], moved: "The dig weighed the winter.", settled: "", still_open: null });
    if (contract === ITEMS_WRITE || contract === LEVEL_ITEMS_WRITE) {
      const { view } = JSON.parse(fittingRewrite(packet)) as { view: unknown };
      const reply = inTheSameWords(packet, contract === ITEMS_WRITE ? script.items : script.levelItems, { ...(contract === ITEMS_WRITE ? { view, ...(script.settles === undefined ? {} : { settled: script.settles }) } : {}),
        ...(contract === ITEMS_WRITE || script.levelNotTaken === undefined ? {}
          : { not_taken: [{ point: digPathsOf(packet).flatMap((path) => path.points)[1]!.ref, what: script.levelNotTaken, why: "It does not hold at home.", path: null }] }),
        ...(script.line === undefined ? {} : { line: script.line }), ...(script.fate === undefined ? {} : { fate: script.fate }),
        ...(contract === ITEMS_WRITE || script.levelAdds === undefined ? {}
          : { line: `${pathOf(packet).line} ${script.levelAdds}`, summary: `${pathOf(packet).summary ?? pathOf(packet).line} ${script.levelAdds}` }) });
      if (script.noButter === undefined || contract !== ITEMS_WRITE) return reply;
      const given = JSON.parse(reply) as { items: readonly SentItem[]; not_taken: readonly Readonly<{ point: string }>[] };
      return JSON.stringify({ ...given, items: given.items.filter((one) => !one.item.startsWith("Butter")),
        not_taken: [{ point: given.not_taken[0]!.point, what: "Butter: 180 g", why: script.noButter, path: null }, ...given.not_taken.slice(1)] });
    }
    drafts += 1;
    return fittingRewrite(packet, { line: script.line ?? `Partly: draft ${String(drafts)} of the dough.`, ...(script.fate === undefined ? {} : { fate: script.fate }), ...(contract === "path-rewrite.writer.v5" ? script.result ?? {} : {}) });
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
  const sealed = (inner: ReturnType<typeof gateway>): ReturnType<typeof gateway> => script.olderRelease !== true ? inner
    : { ...inner, call: (request) => inner.call(request.callSiteKey.startsWith("ANSWER_UPDATE:") ? olderReleaseNotebook(request) : request) };
  const members = [{ provider: sealed(gateway("haiku", PATH_REWRITE_WRITER_MODEL, "Anthropic")), providerRef: "ref-haiku", maker: "Anthropic" },
    { provider: sealed(gateway("glm", PATH_REWRITE_CHECKER_MODEL, "Z.AI")), providerRef: "ref-glm", maker: "Z.AI" }];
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

type Place = Readonly<{ linked?: Readonly<{ place: string; text: string }>; /** The words of an open point of the author's own answer, dug from their own page of it (stage 2): admitted by the real admission. */
  openPoint?: string; /** The words of an open point of the page's answer, dug from the public page by the place the page itself gives it (Task 31f). */ pagePoint?: string; card?: string; free?: boolean; marked?: true; /** Start found that nothing was typed, and the dig keeps it (0255). */ nothingTyped?: boolean; copyOfTheReleaseBefore?: boolean; pageUnread?: boolean; under?: Readonly<{ run: string; position: string }> }>;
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
  const parent = place.under?.run ?? (await new PostgresPublicTreeRepository(api).readDigParent(debate.ref, null))!.parent_run_id;
  const position = place.under?.position ?? debate.position;
  const on = place.card === undefined ? { positionRef: position, places: [`path:${position}`] } : { positionRef: publicAddedPathRefOf(place.card)!, places: [place.card], card: { place: place.card, text: CARD_TEXT, ...(place.linked === undefined ? {} : { linked: [place.linked] }) } };
  let admission: PublicDigAdmission = { kind: "ADMIT", parentRunId: parent, publicationRef: debate.ref, mode: "quick", picks: [], ...on };
  // An open point of the author's own answer, on its path, or of no path (`POINT_PLACE`): the server finds it on the page and makes its name.
  const text = place.card === POINT_PLACE ? POINT_TEXT : place.openPoint;
  const tree = new PostgresPublicTreeRepository(api);
  if (text !== undefined) {
    admission = await admitPublicDig({ parent: { public_ref: debate.ref, places: ["eg:first:7"], mode: "quick" }, free: place.free === true }, { readPublicDebate: (ref) => application().readPublicDebate(ref),
      tree, readOwnOpenPoint: async () => ({ version: "first", ref: "N2", pathId: place.card === POINT_PLACE ? null : position as "b1", text }) });
  }
  if (place.pagePoint !== undefined) {
    const item = ((await application().readPublicDebate(debate.ref))!.end_game as PageEndGame).open.find((one) => one.text === place.pagePoint)!;
    admission = await admitPublicDig({ parent: { public_ref: debate.ref, places: [item.dig_place!], mode: "quick" }, free: place.free === true }, { readPublicDebate: (ref) => application().readPublicDebate(ref),
      tree: new PostgresPublicTreeRepository(api), pageOpenPoints: true });
  }
  if (admission.kind !== "ADMIT") throw new Error(`not admitted: ${JSON.stringify(admission)}`);
  // Stage 2, Task 31d: a point of no path is held right before the run is made, under the id the run is then made with, as the asks route does.
  const held = place.card === POINT_PLACE ? randomUUID() : undefined;
  if (held !== undefined) expect(await tree.holdCards({ ownerRef: who.ownerRef, publicationRef: debate.ref, runId: held, positionRefs: [admission.positionRef] })).toEqual({ outcome: "HELD" });
  const run = await createEncryptedStoryRun(database.pool, who, "Would a longer rise help?", undefined, { digRun: true, ...(held === undefined ? {} : { runId: held }), planTier: place.free === true ? "free" : "premium", ...(place.marked === true ? { askContract: MARKED } : {}) });
  const marks = new PostgresPublicReviewRepository(api);
  // The page as the admission read it, for a page that cannot be read as the dig joins.
  const admitted = place.pageUnread === true ? { pageAtAdmission: { page: await page(debate), mark: (await marks.readPageMark(debate.ref))! },
    readPageMark: (ref: string) => marks.readPageMark(ref), pause: async () => undefined } : {};
  const said: string[] = [];
  expect(await joinPublicDigAtStart({ ownerRef: who.ownerRef, childRunId: run, admission, now: new Date(), pool: api, tree, contributions: new PostgresPublicDebateRepository(api),
    ...admitted, ...(place.nothingTyped === true ? { startDecision: { picks: [], nothingTyped: true } } : {}), readPublicPageForDig: async (ref) => {
      if (place.pageUnread === true) throw new Error("not read");
      const read = await application().readPublicPageForDig(ref);
      return read === null || place.copyOfTheReleaseBefore !== true ? read : { ...read, endGameBase: null };
    }, log: (line) => { if (place.pageUnread !== true) throw new Error(line); said.push((JSON.parse(line) as { code: string }).code); } })).toBe("JOINED");
  expect(said).toEqual(place.pageUnread === true ? ["PUBLIC_DIG_PAGE_AS_ADMITTED"] : []);
  return { run, who, material: (await openPublicMaterial(runner, run))! };
}
/**
 * A private dig of the owner's on their debate's path, with a view of their own. `how`: the place of an open point of their answer, from there
 * with nothing typed; or true, marked as a dig in a debate with an end game; or a path of `how.run`, a dig of theirs; or `how.mark`, marked with the
 * entry of a version's notes it was started from.
 */
async function ownDig(debate: Omit<Debate, "ref">, by: World, how?: string | true | Readonly<{ run: string; position: string }> | Readonly<{ mark: Readonly<{ version: string; ref: string }> }>, giveUp?: Readonly<{ giveUpMs?: number }>): Promise<string> {
  const from = typeof how === "string" ? how : undefined;
  const under = typeof how === "object" && "run" in how ? how : { run: debate.root, position: debate.position };
  const askContract = how === true ? MARKED : typeof how === "object" && "mark" in how ? { ...MARKED, dig_end_game: how.mark } : undefined;
  const run = await createEncryptedStoryRun(database.pool, debate.author, "Does malt keep it soft?", undefined, { digRun: true, planTier: "premium", ...(askContract === undefined ? {} : { askContract }) });
  // From an open point the link keeps the point's place and its path beside it, as `joinAtStart` sends them.
  const places = from === undefined ? [`path:${under.position}`] : [from, `path:${under.position}`];
  expect((await new PostgresInvestigationRepository(api).join({ ownerRef: debate.author.ownerRef, parentRunId: under.run, childRunId: run, places, mode: "quick" })).outcome).toBe("JOINED");
  expect(await new PostgresDigPicksRepository(api).record({ ownerRef: debate.author.ownerRef, runId: run, parentRunId: under.run, positionRef: under.position,
    picks: from === undefined ? [{ kind: "OWN_VIEW", suggestionId: null, place: `path:${under.position}`, author: "PERSON_OWN_VIEW", text: "Malt keeps it soft." }] : [] })).toBe("RECORDED");
  await settled(run, by, giveUp);
  return run;
}

/** The page's name of one of a public dig's own two paths, the first unless told, for a dig under it. */
const placeUnder = async (debate: Debate, run: string, at = 0): Promise<string> => {
  const ref = (await new PostgresPublicTreeRepository(api).readTreeOfRun(run))!.dig_update_id;
  return (await page(debate)).contributions!.find((one) => one.update_ref === ref)!.dig_paths![at]!.position_ref;
};
/** A dig is deleted: its key goes, and its rows on the paths. */
const digErased = async (run: string): Promise<void> => {
  await runKeys.destroy(run).catch(() => undefined);
  await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [run]]]);
  await erasure.query("SELECT identity.forget_erased_debate_tree_updates($1)", [run]);
};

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
    expect(await rowsOf("SELECT call_site_key FROM ledger.ledger_entry WHERE run_id = ANY($1::uuid[]) AND call_site_key LIKE '%LEFTOVER:%'", [[run, debate.root]])).toEqual([]);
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

  // Stage 2, Task 31e. The dig is admitted, held and joined by the server's own functions (Task 31d), here from the author's own page; a reader's dig on such a point is Task 31f's case below.
  it("a dig from a point the answer left open: the writer and the check of its new path are told so, and no AI reads that a path was left out", async () => {
    const debate = await published();
    const by = world({ title: "The point's panettone" });
    const { run } = await visitorDig(debate, by, { card: POINT_PLACE }, debate.author);
    expect(await versionsOf(debate)).toEqual([expect.objectContaining({ trigger_run_id: run, outcome: "READY", failure_code: null })]);
    const told = by.sent.filter((packet) => contractOf(packet).startsWith("path-rewrite.")).map((packet) => fieldsOf(packet).get("dug"));
    // The page's words, whatever the dig was sent with.
    expect(told).toEqual(Array(2).fill(JSON.stringify({ kind: "a point the answer left open", text: POINT_TEXT })));
    const read = JSON.stringify(by.sent);
    expect(read).not.toContain("left out before the debate started");
    expect(read).not.toContain(PRIVATE_POINT);
    expect((await page(debate)).contributions).toEqual([expect.objectContaining({ position_ref: `added:${POINT_PLACE}`, added_path: true })]);
    // The next dig, on the path that dug point added, is one on a whole path, as on any other.
    const next = world({ title: "Dug again" });
    await visitorDig(debate, next, { under: { run: debate.root, position: `added:${POINT_PLACE}` } });
    expect(next.sent.filter((packet) => contractOf(packet).startsWith("path-rewrite.")).map((packet) => (JSON.parse(fieldsOf(packet).get("dug")!) as { kind: string }).kind)).toEqual(["a whole path", "a whole path"]);
    expect(JSON.stringify(next.sent)).not.toContain("left out before the debate started");
  }, 300_000);

  // Stage 2, Task 34: no AI of the end game is sent such a line, so the page's check is the one that reads it before anybody else does.
  it("what an open point would change goes onto the page only through the page's check: refused for that line alone, the version stays off the page with its structure; its place to dig from is on no page", async () => {
    const LINE = "The crumb would be richer.";
    const [refusedOn, letOn] = [await published(), await published()];
    const [refusedBy, letBy] = [world({ title: "The refused loaf", wouldChange: LINE }), world({ title: "The richer loaf", wouldChange: LINE })];
    const before = await page(refusedOn);
    const dig = await visitorStarts(refusedOn, { card: "w" });
    await settled(dig.run, refusedBy);
    await sweeps(refusedBy, refusing(LINE));
    const { run } = await visitorDig(letOn, letBy, { card: "w" });
    for (const [debate, by, digRun] of [[refusedOn, refusedBy, dig.run], [letOn, letBy, run]] as const) {
      // Stored, with its place to dig from, on both: it is the page's check alone that tells them apart.
      const game = (await results().readEndGame(debate.root, (await versionBy(debate, digRun)).update_id))!;
      expect(game.open).toContainEqual(expect.objectContaining({ mark: "STILL_OPEN", would_change: LINE, dig: expect.objectContaining({ ref: expect.stringMatching(/^N/u) }) }));
      expect(JSON.stringify(by.sent)).not.toContain(LINE);
    }
    const [kept, shown] = [await page(refusedOn), await page(letOn)];
    expect(kept.end_game).toEqual(before.end_game);
    expect(JSON.stringify(kept)).not.toMatch(/The crumb would be richer|The refused loaf/u);
    expect(await storedPieces(refusedOn)).not.toContain((await versionBy(refusedOn, dig.run)).update_id);
    expect(shown.end_game).toMatchObject({ title: "The richer loaf" });
    expect((shown.end_game as EndGame).open.map((one) => one.would_change)).toContain(LINE);
    expect(JSON.stringify(shown)).not.toContain('"dig":');
  }, 300_000);

  it("a dig on two linked cards: written and checked once like any, its one path stands in the version from both cards, and the page says both", async () => {
    const debate = await published({ objections: [OBJECTION] });
    const by = world({ title: "The linked panettone" });
    const { run, material } = await visitorDig(debate, by, { card: "w", linked: { place: "o:0", text: OBJECTION } });
    expect(material.end_game_base).toEqual({ end_game: GAME, notebook: pageBook(debate.position) });
    expect(await versionsOf(debate)).toEqual([expect.objectContaining({ trigger_run_id: run, outcome: "READY", failure_code: null })]);
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    // The path is written from both cards, under the first card's name, and what it says stands settled there.
    expect(by.sent.some((packet) => (fieldsOf(packet).get("dug") ?? "").includes(OBJECTION))).toBe(true);
    const notebook = (await results().readNotebook(debate.root, (await versionBy(debate, run)).update_id))!;
    expect(textsOn(notebook, "added:w")).toEqual(expect.arrayContaining([FIRST_LINE, SECOND_LINE]));
    const shown = await page(debate);
    expect(shown.end_game).toMatchObject({ title: "The linked panettone", asked_for: GAME.asked_for });
    expect(shown.contributions).toEqual([expect.objectContaining({ position_ref: "added:w", added_path: true, joined_cards: ["w", "o:0"] })]);
    expect(shown.dug_cards!.map((one) => one.place)).toEqual(["w", "o:0"]);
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

  // Repairs of stage 1, Task 15: what is asked anew is charged once, on a public dig too.
  /** The charged tries of a dig's answer that its person pays now, and those the site took over. */
  const answerPaid = async (run: string) => {
    const rows = await rowsOf<{ key: string; site: boolean }>(`SELECT entry.call_site_key AS key,
        EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS site
      FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
      WHERE spend.run_id=$1 AND spend.spend_source='ANSWER_UPDATE' AND spend.charge_micros > 0 ORDER BY entry.sequence`, [run]);
    const of = (site: boolean) => rows.filter((row) => row.site === site).map((row) => row.key);
    return { person: of(false), site: of(true) };
  };
  const ONE_VERSION = ["ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"];

  it("a dig's version written, not stored, and written again under another seal is charged once", async () => {
    const debate = await published();
    const { run } = await visitorDig(debate, world({ title: "Written by the release before", checkEndGame: false, olderRelease: true }), { card: "w" });
    expect((await versionsOf(debate)).filter((row) => row.outcome.startsWith("READY"))).toEqual([]);
    const before = await answerPaid(run);
    expect([before.person[0], before.site]).toEqual([ONE_VERSION[0], []]);
    const later = world({ title: "Written by this release" });
    await sweeps(later);
    await sweeps(later);
    expect(later.answerCalls()).toEqual([WRITE, CHECK]);
    expect(await answerPaid(run)).toEqual({ person: ONE_VERSION, site: before.person });
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    expect((await page(debate)).end_game).toMatchObject({ title: "Written by this release" });
  }, 300_000);

  it("the version before it is refused between a dig's writing and its delayed check: the answer is written anew, and the digger pays for one", async () => {
    const debate = await published();
    const hers = await visitorStarts(debate, { card: "w" });
    const herWorld = world({ title: "The refused loaf" });
    await settled(hers.run, herWorld);
    await advancePublicDig(herWorld.composed.publicTree, hers.run);
    const his = await visitorStarts(debate, {}, hers.who);
    const noCheck = world({ title: "On top of the refused loaf", checkEndGame: false });
    await settled(his.run, noCheck);
    await advancePublicDig(noCheck.composed.publicTree, his.run);
    const before = await answerPaid(his.run);
    expect([before.person[0], before.site]).toEqual([ONE_VERSION[0], []]);
    expect(await new PostgresPublicPageRepository(api).recordSkip((await versionBy(debate, hers.run)).update_id, debate.ref, "MAIN_ANSWER", "REFUSED")).toBe("RECORDED");
    const later = world({ title: "The next loaf" });
    await sweeps(later);
    await sweeps(later);
    expect(later.answerCalls()).toEqual([WRITE, CHECK]);
    expect(later.written().get("earlier_answer")).toBe(endGameText(GAME));
    expect(await answerPaid(his.run)).toEqual({ person: ONE_VERSION, site: before.person });
    // Her own charges are hers: nothing of one dig is given back for another.
    expect(await answerPaid(hers.run)).toEqual({ person: ONE_VERSION, site: [] });
  }, 300_000);

  it.each([["two people's", "still waits: the second is written from what the page shows", false, false], ["two people's", "is on the page: the second goes on from it, never from the page both began with", true, true],
    ["one person's two", "still waits: the second goes on from it, never from the page both began with", false, true]] as const)("%s digs started on one page, the version the first stored %s", async (whose, _what, taken, given) => {
    const debate = await published();
    const one = await visitorStarts(debate, { card: "w" });
    const two = await visitorStarts(debate, {}, whose === "one person's two" ? one.who : undefined);
    expect(two.material.end_game_base!.end_game).toEqual(GAME);
    const before = world({ title: "The first loaf" });
    await settled(one.run, before);
    if (given) await advancePublicDig(before.composed.publicTree, one.run);
    if (taken) await pageSweep();
    const by = world({ title: "The second loaf" });
    await settled(two.run, by);
    await sweeps(by);
    const [first, second] = [await versionBy(debate, one.run), await versionBy(debate, two.run)];
    expect([first.outcome, second.outcome]).toEqual(["READY", "READY"]);
    expect(by.written().get("earlier_answer")).toBe(endGameText(given ? (await results().readEndGame(debate.root, first.update_id))! : GAME));
    // The first dig's findings stand in the second's notebook once the page has them, or when they are the same person's, though the second's copy of the page never held them.
    const settledThere = textsOn((await results().readNotebook(debate.root, second.update_id))!, "added:w");
    if (given) expect(settledThere).toEqual(expect.arrayContaining([FIRST_LINE, SECOND_LINE]));
    else for (const line of [FIRST_LINE, SECOND_LINE]) expect(settledThere).not.toContain(line);
    expect((await page(debate)).end_game).toMatchObject({ title: "The second loaf" });
  }, 300_000);

  /** Another copy of the runner stores the version of that dig, whose own answer waits for its check. */
  const storedByHand = async (debate: Debate, one: Readonly<{ run: string; who: StoryEncryptedOwner }>, between: EndGame, book: Notebook | null): Promise<string> => {
    const own = (await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update WHERE run_id=$1 AND outcome LIKE 'READY%' ORDER BY recorded_at", [one.run]))[0]!.update_id;
    const updateId = mainAnswerUpdateIdOf(debate.root, "PATH_UPDATE", own);
    const ports = publicTreePortsOf(runner, one.run);
    const content = await ports.sealMainAnswer(debate.root, updateId, { v: 1, segments: endGamePlainTexts(between), position_ref: "added:w", trigger: "CHILD_PATH" }, false);
    const lineage = { maker: "maker-a", model_id: "model-a", transport: "openai-compatible-http", provider_ref: "provider:a" };
    expect(await ports.tree.recordMainAnswer({ updateId, rootRunId: debate.root, basedOnUpdateId: null, triggerKind: "PATH_UPDATE", triggerId: own, triggerRunId: one.run, paidByOwnerRef: one.who.ownerRef,
      outcome: "READY", failureCode: null, writerLineage: lineage, checkerLineage: lineage, rounds: 1, artifactRefs: [], spentMicros: 1, content, settingsVersion: null,
      ...(book === null ? {} : { endGameParts: await ports.sealEndGameParts!(debate.root, updateId, { endGame: between, notebook: book }) }) })).toMatchObject({ outcome: "RECORDED" });
    return updateId;
  };

  // The version stored meanwhile is the first dig's own: that one is not written again. What is written after it is another dig's.
  it.each([["their own next dig is written from that version and its notebook", true], ["another person's from what the page shows", false]] as const)("a version another copy of the runner stores while the same dig's is being written: %s", async (_what, theirOwn) => {
    const debate = await published();
    // The first dig's answer waits for its check, so its version can be stored by hand meanwhile.
    const one = await visitorDig(debate, world({ title: "Never kept", checkEndGame: false }), { card: "w" });
    expect(await versionsOf(debate)).toEqual([]);
    const between = publicEndGame({ title: "The loaf between" });
    const book: Notebook = { ...pageBook(debate.position), entries: [...pageBook(debate.position).entries, entry("N9", { path_id: "added:w", path: "The card", text: "Found meanwhile." })] };
    let stored = false;
    const by = world({ title: "The last loaf", meanwhile: async (contract) => {
      if (contract !== WRITE || stored) return;
      stored = true;
      await storedByHand(debate, one, between, book);
    } });
    const two = await visitorDig(debate, by, {}, theirOwn ? one.who : undefined);
    expect(stored).toBe(true);
    const wrote = by.sent.filter((packet) => contractOf(packet) === WRITE).map((packet) => fieldsOf(packet).get("earlier_answer"));
    expect(wrote).toEqual([endGameText(GAME), endGameText(theirOwn ? between : GAME)]);
    expect((await versionsOf(debate)).map((row) => [row.trigger_run_id, row.outcome])).toEqual([[one.run, "READY"], [two.run, "READY"]]);
    expect(textsOn((await results().readNotebook(debate.root, (await versionBy(debate, two.run)).update_id))!, "added:w").includes("Found meanwhile.")).toBe(theirOwn);
  }, 300_000);

  it.each(([["an end game", publicEndGame()], ["no end game", null]] as const).flatMap(([what, game]) => ([["still waits: nothing is written again", false], ["is on the page by then: his is written again, from hers", true]] as const)
    .map(([then, taken]) => [then, what, taken, game] as const)))("Ana's version is stored while Bogdan's is being written and %s (%s)", async (_then, _what, taken, game) => {
    const debate = await published({ game });
    const ana = await visitorDig(debate, world({ title: "Never kept", ordinary: "Never kept.", checkEndGame: false }), { card: "w" });
    const { run } = await visitorStarts(debate);
    const between = publicEndGame({ title: "The loaf between" });
    const writes = (contract: string): boolean => (game === null ? contract.startsWith("answer-update.") : contract === WRITE);
    let stored: string | null = null;
    const by = world({ title: "Bogdan's loaf", ordinary: "Bogdan's answer.", meanwhile: async (contract) => {
      if (!writes(contract) || stored !== null) return;
      stored = await storedByHand(debate, ana, between, game === null ? null : pageBook(debate.position));
      if (taken) await pageSweep();
    } });
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    const wrote = by.sent.filter((packet) => writes(contractOf(packet))).map((packet) => JSON.stringify(packet).includes(endGamePlainTexts(between)[0]!.split("\n")[0]!));
    expect(wrote).toEqual(taken ? [false, true] : [false]);
    expect(by.answerCalls()).toHaveLength(taken ? 4 : 2);
    expect((await versionsOf(debate)).map((row) => [row.trigger_run_id, row.outcome])).toEqual([[ana.run, "READY"], [run, "READY"]]);
    expect(await rowsOf("SELECT based_on_update_id AS base FROM identity.main_answer_update WHERE trigger_run_id=$1", [run])).toEqual([{ base: stored }]);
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

describe("a debate that asked for a thing and got an ordinary answer (repair 3)", () => {
  it("the page of a debate whose thing could not be written: a visitor's dig writes the ordinary update and no part, and the owner's next private dig brings a new answer", async () => {
    const debate = await published({ game: null });
    // Its receipt says it writes a thing, and its page carries the advice line; no part of one was ever stored.
    await seeded([["UPDATE core.run SET envelope_basis = coalesce(envelope_basis,'{}'::jsonb) || '{\"shape\":{\"end_game_attackers\":2}}'::jsonb WHERE run_id=$1", [debate.root]]]);
    const advice = await application().withReviewKey(debate.ref, debate.root, (cipher) => cipher.encrypt(publicAdvicePieceOf(true)));
    expect(await new PostgresPublicPageRepository(api).recordResult(debate.ref, debate.author.ownerRef, null, advice)).toBe("RECORDED");
    expect(await new PostgresPublicPageRepository(api).runHasEndGame(debate.root)).toBe(true);
    expect(await new PostgresPublicPageRepository(api).runKeepsEndGame(debate.root)).toBe(false);
    const by = world({ title: "Not this", ordinary: "The visitor's newer answer." });
    const visitor = await visitorDig(debate, by);
    expect(visitor.material).not.toHaveProperty("end_game_base");
    expect(by.answerCalls()).not.toContain(WRITE);
    expect(await partsOf(debate.root)).toEqual([]);
    const shown = await page(debate);
    expect(shown).toMatchObject({ advice_line: true, main_answer_update: { segments: [{ text: "The visitor's newer answer." }] } });
    expect(shown).not.toHaveProperty("end_game");
    const mine = await ownDig(debate, world({ title: "Not this", ordinary: "The owner's newer answer." }));
    expect(await versionsOf(debate)).toEqual([expect.objectContaining({ trigger_run_id: visitor.run, outcome: "READY" }), expect.objectContaining({ trigger_run_id: mine, outcome: "READY" })]);
    expect(await partsOf(debate.root)).toEqual([]);
    const own = await asOwner(debate.author, () => new ServeRepository(request).readRunAnswerProjection(debate.root, { ownerRef: debate.author.ownerRef, legacyAskerId: null }));
    expect(own!.main_answer).toMatchObject({ current: { segments: [{ text: "The owner's newer answer." }] } });
    expect(JSON.stringify(await page(debate))).not.toContain("The owner's newer answer.");
  }, 300_000);
});

describe("a visitor's dig in which they received nothing (repair 14)", () => {
  it("none of its paths has an answer and nothing is written on the page: the visitor's quota is as it was; one that wrote is charged as before", async () => {
    const debate = await published();
    const by = world({ title: "The visitor's loaf" });
    const pass = () => sweepEmptyDigs({ ...by.composed.emptyDigs, now: () => new Date(Date.now() + 60 * 60_000) });
    const noAnswer = async (run: string) =>
      expect(await results().recordPathOutcome({ runId: run, pathId: "b1", outcome: outcomeFixture("FAILED") })).toBe("RECORDED");
    const { run, who } = await visitorStarts(debate);
    await noAnswer(run);
    const took = await chargedDig(database.pool, run, who.ownerRef);
    const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    // Its contribution is not settled yet: nothing is given back.
    await pass();
    expect(await quotaOf(database.pool, who.ownerRef)).toBe(took);
    // Its debate ended with no path to write from.
    expect(await runDigPathRewrite({ ...by.composed.settings, giveUpMs: 0 }, { ...settledSnapshot(run, by, workItemId), nodes: [], arrows: [] })).toBe(true);
    await sweeps(by);
    expect(await rowsOf("SELECT outcome FROM identity.public_contribution WHERE dig_run_id=$1", [run])).toEqual([{ outcome: "UNAVAILABLE" }]);
    expect(await versionsOf(debate)).toEqual([]);
    await pass();
    expect(await quotaOf(database.pool, who.ownerRef)).toBe(0);
    expect(await chargesOf(database.pool, run)).toMatchObject({ micros: took, waived: 4 });

    const other = await visitorDig(debate, by);
    await noAnswer(other.run);
    await chargedDig(database.pool, other.run, other.who.ownerRef);
    const paid = await quotaOf(database.pool, other.who.ownerRef);
    await pass();
    expect(await quotaOf(database.pool, other.who.ownerRef)).toBe(paid);
    expect((await chargesOf(database.pool, other.run)).waived).toBe(0);
  }, 300_000);
});

describe("whose finding goes where", () => {
  it("the owner digs privately, a visitor digs, the owner digs again, also while the page is hidden: the visitor's side holds nothing of the owner's, and the owner's next answer holds their own findings alone", async () => {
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
    // The owner's next dig goes on from their own page (the owner's rule of 24 December): their private finding as it says now, and nothing of the visitor's.
    const hers = world({ title: "Only mine", line: `${PRIVATE_FIND}, and less butter`, result: { fate: "HELD_UP" } });
    const again = await ownDig(debate, hers);
    const both = (await results().readNotebook(debate.root, (await versionBy(debate, again)).update_id))!;
    expect(textsOn(both, "added:w")).toEqual([]);
    expect(textsOn(both, debate.position)).toContain(`${PRIVATE_FIND}, and less butter`);
    expect(new Set(both.entries.map((one) => one.path_id))).toEqual(new Set([null, debate.position]));
    expect(hers.written().get("earlier_answer")).toBe(endGameText((await results().readEndGame(debate.root, private_))!));
    expect(JSON.stringify(hers.sent)).not.toContain("The visitor's loaf");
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

/** An open point of the page's one path beside one of no path, and a dig on the first that settles it by confirming what the path says, in its very words. */
const CRUST = "How dark may the crust be?";
const CRUSTED = { game: publicEndGame({ open: [{ text: CRUST, mark: "STILL_OPEN", would_change: null, dig: { ref: "N4", path_id: "b1" as never } }, { text: "Nobody checked the salt.", mark: "NOT_CHECKED", would_change: null }] }),
  more: [entry("N4", { kind: "GAP", status: "OPEN", path_id: "b1", path: "The dough", text: CRUST }), entry("N5", { kind: "GAP", status: "NOT_ARGUED", text: "Nobody checked the salt." })] } as const;
const confirming = (title: string, over: Partial<Script> = {}): World => world({ title, line: PATH_LINE, fate: "HELD_UP", settles: "As dark as the path says it.", replySettles: "", ...over });

/** The two halves of one question three paths answer (500 / 600 / 500 g), as a page lists them: open points of no path, with nothing that ties them. */
const HALVES = ["The flour — Flour: 500 g / The oven — Flour: 600 g", "The oven — Flour: 600 g / The tin — Flour: 500 g"] as const;
const HALVED = { game: publicEndGame({ open: HALVES.map((text, at) => ({ text, mark: "NOT_CHECKED" as const, would_change: null, dig: { ref: `N${String(4 + at)}`, path_id: null } })) }),
  more: HALVES.map((text, at) => entry(`N${String(4 + at)}`, { kind: "GAP", status: "NOT_ARGUED", text })) };
const halving = (title: string): World => world({ title, items: adds("Flour: 500 g a loaf"), fate: "HELD_UP", settles: "Five hundred grams fill the tin.", replySettles: "" });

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

  it("a reader, not its author, digs a point of the page on Free (Task 31f): it writes the answer again on a path of its own, and so does the next reader's dig on that very path; each of these two is checked once", async () => {
    const debate = await published();
    const salt = "Nobody checked the salt.";
    const path = publicAddedPathRefOf(publicOpenPointPlaceOf(salt))!;
    // Neither is noted as one where nothing was typed: a dig from an open point never is, and the second stands for one with a question typed. A later
    // dig on that path where nothing was typed and no page was read follows the ordinary rule and goes public unchecked, until the owner's rule that every
    // dig on a public debate is checked is built (it is in no task of stage 2); none is here.
    // The scripted answer the first dig writes leaves nothing open, so the second reader digs the path it added, as any path of the page.
    for (const [title, count, from] of [["The first reader's loaf", 1, { pagePoint: salt }], ["The second reader's loaf", 2, { under: { run: debate.root, position: path } }]] as const) {
      const by = world({ title });
      // Start never counts a dig from an open point as one where nothing was typed (its brief vouches for nothing), so none is told here.
      const { run, who, material } = await visitorDig(debate, by, { ...from, free: true });
      expect(who.ownerRef).not.toBe(debate.author.ownerRef);
      const shown = await page(debate);
      expect(shown.contributions).toHaveLength(count);
      expect(shown.contributions!.map((one) => one.position_ref)).toEqual(Array(count).fill(path));
      expect(shown.end_game).toMatchObject({ title });
      expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome).toBe("ALLOWED");
      expect(await rowsOf("SELECT round, verdict FROM dig_check.verdict WHERE dig_run_id=$1", [run])).toEqual([{ round: 1, verdict: "ALLOWED" }]);
      const parts = by.sent.filter((packet) => contractOf(packet) === "public.dig-check.v1").map((packet) => fieldsOf(packet).get("part"));
      expect([parts.length > 0, new Set(parts).size]).toEqual([true, parts.length]);
      expect(JSON.stringify([material, by.sent])).not.toContain(PRIVATE_POINT);
    }
  }, 300_000);

  // Stage 2, Task 36 (Ruling 132).
  describe("the point a dig on the page settled is open on the page no more", () => {
    const [YOLKS, SALT] = ["The yolk count is still argued.", "Nobody checked the salt."] as const;
    const SETTLES = "Fourteen yolks hold a kilo of flour.";
    const gaps = [entry("N4", { kind: "GAP", status: "OPEN", text: YOLKS }), entry("N5", { kind: "GAP", status: "NOT_ARGUED", text: SALT })];
    const listOf = async (debate: Debate) => ((await page(debate)).end_game as EndGame).open;
    /** What the list says is open: the items somebody can dig, not those it says are settled and were left out of the answer. */
    const openOn = async (debate: Debate): Promise<readonly string[]> => (await listOf(debate)).filter((item) => item.mark !== "SETTLED_LEFT_OUT").map((item) => item.text);
    const settling = (title: string, over: Partial<Script> = {}): World => world({ title, items: adds("Yolks: 14"), fate: "HELD_UP", settles: SETTLES, replySettles: "", ...over });

    it("a point of no path: by what the dig's own checked text settled; an answer after it that uses the point nowhere lists it as settled and left out, never as open, and the other point stays", async () => {
      const debate = await published({ more: gaps });
      const by = settling("The settled loaf");
      const { run, material } = await visitorDig(debate, by, { pagePoint: YOLKS, marked: true });
      expect(material.card).toEqual({ place: publicOpenPointPlaceOf(YOLKS), text: YOLKS });
      expect(by.sent.some((packet) => contractOf(packet).startsWith("path-rewrite.checker.") && JSON.stringify(packet).includes(SETTLES))).toBe(true);
      expect((await page(debate)).end_game).toMatchObject({ title: "The settled loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
      expect((await listOf(debate)).map((item) => item.text)).not.toContain(YOLKS);
      expect((await results().readNotebook(debate.root, (await versionBy(debate, run)).update_id))!.entries.find((one) => one.text === YOLKS)).toMatchObject({ ref: "N4", status: "ARGUED" });
      // An answer that uses the closed point nowhere: code lists what an answer leaves out.
      const next = world({ title: "The next loaf", leavesOut: YOLKS });
      await visitorDig(debate, next, { card: "w" });
      expect((await page(debate)).end_game).toMatchObject({ title: "The next loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
      // Its old words come back under "settled", with no way to dig it.
      expect((await listOf(debate)).filter((item) => item.text === YOLKS)).toEqual([{ text: YOLKS, mark: "SETTLED_LEFT_OUT", would_change: null }]);
      expect(JSON.stringify([material, by.sent, next.sent])).not.toContain(PRIVATE_POINT);
    }, 300_000);

    /** A page that lists an open point of its one path beside one of no path. */
    const crusted = (): Promise<Debate> => published(CRUSTED);
    it("a point of one of the debate's paths: the dig lands on that path, and closes it the same way", async () => {
      const debate = await crusted();
      const { material } = await visitorDig(debate, settling("The dark loaf"), { pagePoint: CRUST, marked: true });
      expect(material.open_point).toEqual({ text: CRUST, path_id: debate.position });
      expect((await page(debate)).end_game).toMatchObject({ title: "The dark loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
    }, 300_000);

    // The join of 25 Dec 2026, case 6: nothing on a page says that the two halves are one question, so each is dug, and closed, by itself.
    it("one half of a question three paths answer in two ways: that half is closed, the other stays open and can be dug, no line is marked; a dig on the other closes it too", async () => {
      const debate = await published(HALVED);
      const { run } = await visitorDig(debate, halving("The weighed loaf"), { pagePoint: HALVES[0], marked: true });
      const after = (await application().readPublicDebate(debate.ref))!.end_game as PageEndGame;
      expect([after.title, after.open.filter((item) => item.mark !== "SETTLED_LEFT_OUT").map((item) => [item.text, item.mark, item.dig_place !== undefined])]).toEqual(["The weighed loaf", [[HALVES[1], "NOT_CHECKED", true]]]);
      const book = (await results().readNotebook(debate.root, (await versionBy(debate, run)).update_id))!;
      expect(["N4", "N5"].map((ref) => book.entries.find((one) => one.ref === ref)!.status)).toEqual(["ARGUED", "NOT_ARGUED"]);
      expect(JSON.stringify(after)).not.toContain('"changed"');
      await visitorDig(debate, halving("The loaf weighed twice"), { pagePoint: HALVES[1], marked: true });
      expect((await page(debate)).end_game).toMatchObject({ title: "The loaf weighed twice" });
      expect(await openOn(debate)).toEqual([]);
    }, 300_000);

    it.each([["a paid plan", false], ["Free", true]] as const)("settled by confirming what its path already says, on %s: the path stays as it was, the answer is written again by the calls any dig makes, inside what was told before it, and the point is closed; a later pass buys nothing", async (_plan, free) => {
      const debate = await crusted();
      const by = confirming("The confirmed loaf");
      const { run } = await visitorDig(debate, by, { pagePoint: CRUST, marked: true, free });
      expect(await rowsOf("SELECT outcome, changed FROM identity.path_update WHERE run_id=$1", [run])).toEqual([{ outcome: "READY", changed: false }]);
      expect((await page(debate)).end_game).toMatchObject({ title: "The confirmed loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
      expect((await results().readNotebook(debate.root, (await versionBy(debate, run)).update_id))!.entries.find((one) => one.text === CRUST)).toMatchObject({ ref: "N4", status: "ARGUED" });
      expect(by.answerCalls()).toEqual([WRITE, CHECK]);
      expect(await callsOf(run, "ANSWER_UPDATE")).toBe(2);
      const spent = async () => await spentOf(run, "ANSWER_UPDATE") + await spentOf(run, "PATH_REWRITE") + await spentOf(run, "PATH_CLIMB");
      const took = await spent();
      expect(took).toBeLessThanOrEqual(estimateDigUpdatesMicros({ level: 1, free }, { readerOne: PRICE, topReaders: PRICE }));
      const bought = by.sent.length;
      await sweeps(by);
      await advancePublicDig(by.composed.publicTree, run);
      expect([by.sent.length, await spent(), (await versionsOf(debate)).length]).toEqual([bought, took, 1]);
    }, 300_000);

    it.each([["settles nothing", { settles: undefined as never }], ["has what it says it settled refused by its check", { objectsTo: "settled" }]] as const)("a dig on it that changes nothing and %s: no answer is written, the point stays open, and somebody else settles it", async (_what, over) => {
      const debate = await crusted();
      const by = confirming("Never written", over);
      const { run } = await visitorDig(debate, by, { pagePoint: CRUST, marked: true });
      expect((await rowsOf<{ changed: boolean }>("SELECT changed FROM identity.path_update WHERE run_id=$1", [run])).map((row) => row.changed)).toEqual([false]);
      expect([by.answerCalls(), await versionsOf(debate)]).toEqual([[], []]);
      expect((await page(debate)).end_game).toMatchObject({ title: GAME.title });
      expect(await openOn(debate)).toEqual([CRUST, SALT]);
      await visitorDig(debate, confirming("The later loaf"), { pagePoint: CRUST, marked: true });
      expect((await page(debate)).end_game).toMatchObject({ title: "The later loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
    }, 300_000);

    // The re-review of Task 36's fix round (F-1).
    it("a dig that settles it by confirming its path, on a copy of the release before: it ends at once, with no new version and the point still open, and the page is ongoing no more", async () => {
      const debate = await crusted();
      const by = confirming("Never written");
      const { run, material } = await visitorDig(debate, by, { pagePoint: CRUST, marked: true, copyOfTheReleaseBefore: true });
      expect(material).not.toHaveProperty("end_game_base");
      expect(await rowsOf("SELECT outcome, changed FROM identity.path_update WHERE run_id=$1", [run])).toEqual([{ outcome: "READY", changed: false }]);
      expect(await rowsOf("SELECT identity.dig_is_settled($1) AS done, identity.public_tree_ongoing($2) AS ongoing", [run, debate.ref])).toEqual([{ done: true, ongoing: false }]);
      expect([by.answerCalls(), await versionsOf(debate)]).toEqual([[], []]);
      expect((await page(debate)).end_game).toMatchObject({ title: GAME.title });
      expect(await openOn(debate)).toEqual([CRUST, SALT]);
    }, 300_000);

    it.each([["of no path", YOLKS], ["of one of the debate's paths", CRUST]] as const)("a dig on a point %s that settles it, refused by the page's check: the page stays as it was and the point stays open, with no line marked, and somebody else settles it", async (_what, point) => {
      const debate = await (point === YOLKS ? published({ more: gaps }) : crusted());
      const before = (await page(debate)).end_game;
      const { run } = await visitorDig(debate, settling("The refused loaf", { refuseOwn: true }), { pagePoint: point, marked: true });
      expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome).toBe("REFUSED");
      expect(await versionsOf(debate)).toEqual([]);
      const kept = await page(debate);
      expect([kept.end_game, kept.contributions ?? []]).toEqual([before, []]);
      expect((await openOn(debate)).slice(0, 2)).toEqual([point, SALT]);
      expect(JSON.stringify(kept)).not.toMatch(/"changed"|The refused loaf/u);
      expect(JSON.stringify(kept)).not.toContain(SETTLES);
      await visitorDig(debate, settling("The later loaf"), { pagePoint: point, marked: true });
      expect((await page(debate)).end_game).toMatchObject({ title: "The later loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
    }, 300_000);

    it("settled by the reply alone it stays open; a later dig on the whole path that dig added closes it", async () => {
      const debate = await published({ more: gaps });
      await visitorDig(debate, settling("The open loaf", { settles: undefined as never, replySettles: SETTLES }), { pagePoint: YOLKS, marked: true });
      expect((await page(debate)).end_game).toMatchObject({ title: "The open loaf" });
      expect(await openOn(debate)).toEqual([YOLKS, SALT]);
      const path = publicAddedPathRefOf(publicOpenPointPlaceOf(YOLKS))!;
      await visitorDig(debate, settling("The later loaf"), { under: { run: debate.root, position: path }, marked: true });
      expect((await page(debate)).end_game).toMatchObject({ title: "The later loaf" });
      expect(await openOn(debate)).toEqual([SALT]);
    }, 300_000);

    it("the author's own next dig, none of theirs being private yet: the point is closed in their answer too, under its own name there", async () => {
      const mine = [entry("N8", { kind: "GAP", status: "OPEN", text: YOLKS }), entry("N9", { kind: "GAP", status: "NOT_ARGUED", text: SALT })];
      const debate = await published({ more: gaps, own: mine, game: { ...GAME, open: [{ text: YOLKS, mark: "STILL_OPEN", would_change: null, dig: { ref: "N8", path_id: null } },
        { text: SALT, mark: "NOT_CHECKED", would_change: null, dig: { ref: "N9", path_id: null } }] } });
      await visitorDig(debate, settling("The settled loaf"), { pagePoint: YOLKS, marked: true });
      const { update_id } = await versionBy(debate, await ownDig(debate, world({ title: "My next loaf", items: adds("Malt: 5 g"), fate: "HELD_UP" }), true));
      const [endGame, notebook] = [(await results().readEndGame(debate.root, update_id))!, (await results().readNotebook(debate.root, update_id))!];
      expect(endGame.open.map((item) => item.text)).toEqual([PRIVATE_POINT, SALT]);
      expect(notebook.entries.filter((one) => one.kind === "GAP").map((one) => [one.ref, one.status])).toEqual([["N8", "ARGUED"], ["N9", "NOT_ARGUED"]]);
    }, 300_000);
  });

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
  }, 300_000);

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

  // A private dig starts from the newest version no public dig wrote (Ruling 190).
  it("and nothing a public dig found is joined to it", () => {
    expect(next).toContain(HONEY);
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
    expect([itemsGiven(one), rewritesOf(one).map(contractOf)]).toEqual([[[BUTTER]], [ITEMS_WRITE, "path-rewrite.checker.end-game.v2"]]);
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

  it("the notebook of an answer written after a dig holds each thing the path settles, and never an older dig's again: on the page, on a card's path, in the author's own", async () => {
    const debate = await published();
    const book = async (run: string, ref: string) => (await results().readNotebook(debate.root, (await versionBy(debate, run)).update_id))!.entries.filter((one) => one.path_id === ref && one.kind === "SETTLED")
      .map((one) => (one.status === "OPEN" ? `${one.text} (${one.other ?? "?"})` : one.text));
    const { run: first } = await visitorDig(debate, world({ title: "One", items: (items, ref) => [...adds("Yeast: 7 g")(items, ref), { item: "Rise: 14 h", rests_on: [], disputed: true, other: "12 h" }] }), { marked: true });
    expect(await book(first, debate.position)).toEqual(expect.arrayContaining([BUTTER, "Yeast: 7 g", "Rise: 14 h (12 h)"]));
    const CHANGED = (items: readonly SentItem[], ref: string): readonly SentItem[] => items.map((one) => (one.item.startsWith("Yeast") ? { ...one, item: "Yeast: 5 g", rests_on: [ref] } : { ...one, rests_on: [] }));
    const mine = await ownDig(debate, world({ title: "Two", items: CHANGED }), true);
    expect(await book(mine, debate.position)).toEqual(expect.arrayContaining([BUTTER, "Yeast: 5 g"]));
    expect(await book(mine, debate.position)).not.toContain("Yeast: 7 g");

    const { run: card } = await visitorDig(debate, world({ title: "A card", items: adds("Honey: 20 g"), fate: "HELD_UP" }), { marked: true, card: "w" });
    expect(await book(card, "added:w")).toContain("Honey: 20 g");
    const { run: again } = await visitorDig(debate, world({ title: "The card again", items: (items, ref) => items.map((one) => ({ ...one, item: "Honey: 25 g", rests_on: [ref] })) }), { marked: true, under: { run: debate.root, position: "added:w" } });
    const last = await book(again, "added:w");
    expect(last).toContain("Honey: 25 g");
    expect(last).not.toContain("Honey: 20 g");
  }, 300_000);

  // Stage 2, Task 33b: a dig's items now reach the notebook one by one, so both directions are asked for the notebook itself.
  it("a dig the page did not keep gives the author's notebook nothing, and the author's private dig gives the page's nothing", async () => {
    const debate = await published();
    const refused = world({ title: "Refused", items: adds("REFUSED-ITEM: 1 g"), refuse: "items/1/item" });
    const { run: kept } = await visitorDig(debate, refused, { marked: true });
    expect((await new PostgresPublicDebateRunnerRepository(runner).readContribution(kept))!.outcome).toBe("REFUSED");

    const authors = world({ title: "The author's", items: adds("AUTHORS-ITEM: 14 h") });
    const mine = await ownDig(debate, authors, true);
    const own = (await results().readNotebook(debate.root, (await versionBy(debate, mine)).update_id))!;
    expect(textsOn(own, debate.position)).toContain("AUTHORS-ITEM: 14 h");
    expect(JSON.stringify([own, authors.sent])).not.toContain("REFUSED-ITEM");

    const visitors = world({ title: "A visitor's", items: adds("Yeast: 7 g") });
    const { run } = await visitorDig(debate, visitors, { marked: true });
    const pages = (await results().readNotebook(debate.root, (await versionBy(debate, run)).update_id))!;
    expect(textsOn(pages, debate.position)).toEqual(expect.arrayContaining([BUTTER, "Yeast: 7 g"]));
    expect(JSON.stringify([pages, visitors.sent, await page(debate)])).not.toMatch(/AUTHORS-ITEM|REFUSED-ITEM/u);
  }, 300_000);

  it("why a dig did not take something is given to its own person's next digs alone, never to another person's, a visitor's or the author's private one", async () => {
    const WHY = "ANAS-REASON: it melts in her kitchen.";
    const debate = await published();
    const { run: hers, who: ana } = await visitorDig(debate, world({ title: "No butter", items: adds("Yeast: 7 g"), noButter: WHY }), { marked: true });
    const reasonsOf = (content: Readonly<Record<string, unknown>>) => (content.settles as { not_taken: readonly { why: string }[] }).not_taken.map((one) => one.why);
    const publicRow = async (run: string) => {
      const row = (await new PostgresPublicTreeRunnerRepository(runner).readLine(debate.root))!.find((one) => one.source === "PATH_UPDATE" && one.kind === "PUBLIC_DIG" && one.run_id === run)!;
      return withRunContentLease(runner, [run], () => decryptContentForRun<Record<string, unknown>>(runner, run, PATH_UPDATE_CARRIER, row.entry_id!, row.content!, {}));
    };
    const privateRow = async (run: string) => {
      const row = (await new PostgresDigModelRunnerRepository(runner).readPathRewrites(debate.root))!.paths.find((one) => one.run_id === run)!;
      return withRunContentLease(runner, [run], () => decryptContentForRun<Record<string, unknown>>(runner, run, PATH_REWRITE_CARRIER, row.rewrite_id!, row.content as CryptoEnvelope, {}));
    };
    expect(reasonsOf(await publicRow(hers))).toContain(WHY);

    // Her own next dig keeps her reasons.
    const again = await visitorDig(debate, world({ title: "Ana again" }), { marked: true }, ana);
    expect(reasonsOf(await publicRow(again.run))).toContain(WHY);

    const his = world({ title: "Bogdan's" });
    const { run } = await visitorDig(debate, his, { marked: true });
    expect(itemsGiven(his)).toEqual([["Yeast: 7 g"]]);
    expect(his.sent.map(contractOf)).toContain("public.dig-check.v1");
    expect(his.sent.filter((packet) => JSON.stringify(packet).includes("ANAS-REASON")).map(contractOf)).toEqual([]);
    expect(reasonsOf(await publicRow(run))).not.toContain(WHY);
    expect(JSON.stringify(await page(debate))).not.toContain("ANAS-REASON");

    const authors = world({ title: "The author's" });
    const mine = await ownDig(debate, authors, true);
    expect(itemsGiven(authors)).toEqual([["Yeast: 7 g"]]);
    expect([JSON.stringify(authors.sent), JSON.stringify(await privateRow(mine))].filter((text) => text.includes("ANAS-REASON"))).toEqual([]);
  }, 300_000);

  // Final review of stage 2, F Important 2.
  it("the newest digger deleted their account: the next dig starts from what the page still shows, its items and its text, never from an older dig's list; so does the author's own", async () => {
    const debate = await published();
    const onThePage = async () => (await page(debate)).branches!.paths.find((path) => path.path_id === debate.position)!.settled_items!.map((one) => one.text);
    await visitorDig(debate, world({ title: "Anas", line: "Partly: ANAS-LINE, the dough holds.", items: adds("Yeast: 7 g") }), { marked: true });
    const { run } = await visitorDig(debate, world({ title: "Bogdans", line: "Partly: BOGDANS-LINE, the dough holds.", items: adds("Rise: 14 h") }), { marked: true });
    await digErased(run);
    expect(await onThePage()).toEqual([BUTTER, "Yeast: 7 g", "Rise: 14 h"]);
    const next = world({ title: "Carmens", line: "Partly: CARMENS-LINE, the dough holds." });
    await visitorDig(debate, next, { marked: true });
    expect(itemsGiven(next)).toEqual([[BUTTER, "Yeast: 7 g", "Rise: 14 h"]]);
    const read = readBy(next);
    expect([read.includes("BOGDANS-LINE"), read.includes("ANAS-LINE")]).toEqual([true, false]);
    const mine = world({ title: "The author's" });
    await ownDig(debate, mine, true);
    expect(itemsGiven(mine)).toEqual([[BUTTER, "Yeast: 7 g", "Rise: 14 h"]]);
  }, 300_000);

  it("a newest text that does not open now: the next dig says it as a text alone, never an older dig's list, and never the older text", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "Anas", line: "Partly: ANAS-LINE, the dough holds.", items: adds("Yeast: 7 g") }), { marked: true });
    const { run } = await visitorDig(debate, world({ title: "Bogdans", line: "Partly: BOGDANS-LINE, the dough holds.", items: adds("Rise: 14 h") }), { marked: true });
    // Its key alone is gone: nothing says that its person deleted it.
    await runKeys.destroy(run);
    const next = world({ title: "Carmens", line: "Partly: CARMENS-LINE, the dough holds." });
    await visitorDig(debate, next, { marked: true });
    expect([itemsGiven(next), next.sent.map(contractOf).includes(ITEMS_WRITE)]).toEqual([[], false]);
    const read = readBy(next);
    expect([read.includes("BOGDANS-LINE"), read.includes("ANAS-LINE")]).toEqual([true, false]);
  }, 300_000);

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
  }, 300_000);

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
  }, 300_000);

  it.each([["", false], [", also when the digger's own older text there has an older list", true]] as const)("while the page's lists cannot be read, a version without an item waits, and loses nothing%s", async (_what, ownBefore) => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    await visitorDig(debate, world({ title: "From under a dig", items: adds("Rise: 14 h"), levelItems: butterTo("170 g") }), { marked: true, under });
    const script: Script = { title: "A changed butter", items: butterTo("160 g, says Jane Roe"), refuse: "items/0/item" };
    const by = world(script);
    const { run, who } = await visitorDig(debate, by, { marked: true }, ownBefore ? above.who : undefined);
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
  }, 300_000);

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
  }, 300_000);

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
  }, 300_000);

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
  }, 300_000);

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
  }, 300_000);

  /** How many levels above a dig still wait for the page's check. */
  const levelsWaiting = async (debate: Debate) => (await new PostgresPublicPageRepository(api).readPageOwed(200)).filter((one) => one.publication_ref === debate.ref && one.kind === "PATH" && one.step !== 0).length;
  /** A dig under a dig whose level above came out unchanged: its item says `UNREAD-NOTE` beside the same amount, which moves nothing. The page takes no such level, so no check reads it. */
  async function levelAboveUnchanged(debate: Debate, levelAdds?: string): Promise<Readonly<{ by: World; under: Readonly<{ run: string; position: string }> }>> {
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const by = world({ title: "From under a dig", items: adds("Rise: 14 h"), ...(levelAdds === undefined ? {} : { levelAdds }),
      levelItems: (items) => items.map((one) => ({ ...one, rests_on: [], ...(one.item === BUTTER ? { item: `${BUTTER}, UNREAD-NOTE` } : {}) })) });
    const { run } = await visitorDig(debate, by, { marked: true, under });
    expect(await rowsOf("SELECT changed FROM identity.path_update JOIN identity.path_update_turn AS turn USING (update_id) WHERE turn.run_id=$1 AND turn.kind='CLIMB'", [run])).toEqual([{ changed: false }]);
    expect(await levelsWaiting(debate)).toBe(0);
    return { by, under };
  }

  it.each([["on that path", false], ["under a dig on it, whose level above is written on that path", true]] as const)(
    "the words of such a level, its line and its summary, are in nothing sent by the next dig, %s: not to a writer, not to a check, not to the writer of the answer", async (_what, below) => {
      const debate = await published();
      const { by: before, under } = await levelAboveUnchanged(debate, "UNREADWORD");
      // They were written: the check of that level read them.
      expect(JSON.stringify(before.sent)).toContain("UNREADWORD");
      const by = world({ title: "The dig after", items: adds("Salt: 3 g"), levelItems: adds("Salt: 3 g") });
      await visitorDig(debate, by, { marked: true, ...(below ? { under } : {}) });
      // The answer is written once the page has the level above.
      await sweeps(by);
      const asked = by.sent.map(contractOf);
      for (const contract of [ITEMS_WRITE, "path-rewrite.checker.end-game.v2", WRITE, CHECK, ...(below ? [LEVEL_ITEMS_WRITE, "path-rewrite.climb-checker.end-game.v2"] : [])]) expect(asked, contract).toContain(contract);
      for (const packet of by.sent) expect(JSON.stringify(packet), contractOf(packet)).not.toContain("UNREADWORD");
    }, 120_000);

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
  }, 300_000);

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
  }, 300_000);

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
  async function levelAboveWritten(debate: Debate, mark: string): Promise<Readonly<{ under: Readonly<{ run: string; position: string }>; who: StoryEncryptedOwner }>> {
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const by = world({ title: `The ${mark}LOAF`, line: `${mark}LINE: a colder rise helps.`, items: adds("Rise: 14 h"), levelItems: adds(`${mark}ITEM: 2 g`), levelAdds: `${mark}WORD` });
    const { run, who } = await visitorStarts(debate, { marked: true, under });
    await settled(run, by);
    await pageSweep();
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0 });
    expect(itemsGiven(by, LEVEL_ITEMS_WRITE)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(await levelsWaiting(debate)).toBe(1);
    return { under, who };
  }

  it("a level above that still waits for the page's check enters no private rewrite, neither its words nor its items", async () => {
    const debate = await published();
    await levelAboveWritten(debate, "WAITING-");
    const mine = world({ title: "Mine" });
    await ownDig(debate, mine, true);
    expect(itemsGiven(mine)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(readBy(mine)).not.toContain("WAITING-");
  }, 300_000);

  it.each([["on that path", false], ["under a dig on it, whose level above is written on that path", true]] as const)(
    "another person's items that wait for the page's check are in nothing a dig is given, %s, nor any word beside them: its list is the one the page shows, and stands when it was written later", async (_what, below) => {
      const debate = await published();
      const { under } = await levelAboveWritten(debate, "WAITING-");
      const by = world({ title: "Somebody else's", items: adds("Salt: 3 g"), levelItems: adds("Salt: 3 g") });
      const { run } = await visitorStarts(debate, { marked: true, ...(below ? { under } : {}) });
      await settled(run, by);
      await advancePublicDig(by.composed.publicTree, run);
      expect(itemsGiven(by, below ? LEVEL_ITEMS_WRITE : ITEMS_WRITE)).toEqual([[BUTTER, "Yeast: 7 g"]]);
      const asked = by.sent.map(contractOf);
      for (const contract of [WRITE, CHECK, "public.dig-check.v1"]) expect(asked, contract).toContain(contract);
      // The words of that dig's own rewrite (`WAITING-LINE`) are on the page.
      expect(by.sent.filter((packet) => /WAITING-(?:ITEM|WORD|LOAF)/u.test(JSON.stringify(packet))).map(contractOf)).toEqual([]);
      // Both are let through: the later one is what the path settles, as it is what the path says. It was not written again over the other.
      await sweeps(by);
      expect(await levelsWaiting(debate)).toBe(0);
      const next = world({ title: "The next one" });
      await visitorDig(debate, next, { marked: true });
      expect(itemsGiven(next)).toEqual([[BUTTER, "Yeast: 7 g", "Salt: 3 g"]]);
    }, 120_000);

  it("the same person's next dig is given their own items while they wait, and what it writes names the text they stand in", async () => {
    const debate = await published();
    const { who } = await levelAboveWritten(debate, "WAITING-");
    const by = world({ title: "Their next" });
    const { run } = await visitorStarts(debate, { marked: true }, who);
    await settled(run, by);
    expect(itemsGiven(by)).toEqual([[BUTTER, "Yeast: 7 g", "WAITING-ITEM: 2 g"]]);
    const line = (await new PostgresPublicTreeRunnerRepository(runner).readLine(debate.root))!.filter((one) => one.source === "PATH_UPDATE" && one.position_ref === debate.position);
    const [waiting, theirs] = [line.find((one) => one.kind === "CLIMB")!, line.find((one) => one.run_id === run)!];
    expect(await withRunContentLease(runner, [run], () => decryptContentForRun<Record<string, unknown>>(runner, run, PATH_UPDATE_CARRIER, theirs.entry_id!, theirs.content!, {})))
      .toMatchObject({ from_unshown: [waiting.entry_id!.toLowerCase()] });
  }, 300_000);

  it("a level above the page's check refused enters no private rewrite either", async () => {
    const debate = await published();
    await levelAboveWritten(debate, "REFUSED-");
    await pageSweep({ check: async () => ({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["STORY"], ground: "TERMS", automated: true, visibility: "PRIVATE" } }) });
    expect(await rowsOf("SELECT code FROM identity.public_page_skip WHERE publication_ref=$1 AND kind='PATH'", [debate.ref])).toEqual([{ code: "REFUSED" }]);
    const mine = world({ title: "Mine" });
    await ownDig(debate, mine, true);
    expect(itemsGiven(mine)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(readBy(mine)).not.toContain("REFUSED-");
  }, 300_000);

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
  }, 300_000);

  it("the level above a dig under a dig reads and keeps items; until the page shows it, another person's later dig there goes on from the items the page shows and reads none of it", async () => {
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
    expect(rewritesOf(early).map(contractOf)[0]).toBe(ITEMS_WRITE);
    expect(itemsGiven(early)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(readBy(early)).not.toContain("170 g");
    // Without that dig, which would stand over the level (above): the next one reads it.
    await digErased(waiting.run);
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

  it("the items one of the dig's own levels above hands on from under a newer text without any: that level had words the page did not show, so what is written from them has the mark too", async () => {
    const debate = await published();
    const placeOf = async (test: (one: NonNullable<PublicDebate["contributions"]>[number]) => boolean, run: string) =>
      ({ run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true && test(one))!.dig_paths![0]!.position_ref });
    const above = await visitorDig(debate, world({ title: "The dig above", items: adds("Yeast: 7 g") }), { marked: true });
    const under = await placeOf(() => true, above.run);
    const between = await visitorDig(debate, world({ title: "Under it", items: adds("Rise: 14 h") }), { marked: true, under });
    const deep = await placeOf((one) => one.on_ref !== null, between.run);
    // A dig below: its level on the path between waits for the page's check.
    const theirs = world({ title: "Their first", items: adds("Shape: a ball"), levelItems: adds("Honey: 5 g") });
    const waiting = await visitorStarts(debate, { marked: true, under: deep });
    await settled(waiting.run, theirs);
    await advancePublicDig(theirs.composed.publicTree, waiting.run);
    expect(await levelsWaiting(debate)).toBeGreaterThan(0);
    // The same person's next dig there: its level is given their waiting one, words and items.
    const mine = await visitorStarts(debate, { marked: true, under: deep }, waiting.who);
    const by = world({ title: "Mine", items: adds("Glaze: sugar"), levelItems: adds("Salt: 3 g") });
    await settled(mine.run, by);
    await advancePublicDig(by.composed.publicTree, mine.run);
    expect(itemsGiven(by, LEVEL_ITEMS_WRITE)[0]).toEqual(["Rise: 14 h", "Honey: 5 g"]);
    const rowsOn = async (run: string) => ((await new PostgresPublicTreeRunnerRepository(runner).readLine(run)) ?? []).filter((one) => one.position_ref === under.position && one.source === "PATH_UPDATE");
    const contentOf = async (one: Awaited<ReturnType<typeof rowsOn>>[number]) => await withRunContentLease(runner, [one.run_id], () =>
      decryptContentForRun<Record<string, unknown>>(runner, one.run_id, PATH_UPDATE_CARRIER, one.entry_id!, one.content!, {}));
    const level = (await rowsOn(above.run)).find((one) => one.run_id === mine.run)!;
    expect(await contentOf(level)).toMatchObject({ from_unshown: [expect.any(String)], settles: expect.anything() });
    // Somebody writes that path anew as a text alone, over it, and the page has every level.
    await sweeps(by);
    const over = await visitorDig(debate, world({ title: "A text over it", line: "Partly: a text with no items." }), { under });
    const newest = (await rowsOn(above.run)).at(-1)!;
    expect([newest.run_id, (await contentOf(newest)).settles]).toEqual([over.run, undefined]);
    // The dig goes on above, as a runner started again reads for it: the text alone is one the page shows; with the items, it is not.
    const sealedAfter = async (items?: true) => {
      const ports = publicTreePortsOf(runner, mine.run);
      const child = await ports.childOf(above.run, items);
      const id = randomUUID();
      const content = await ports.sealUpdate(mine.run, id, { text: { line: "L", summary: "S", fate: "HELD_UP" } } as never, false);
      return { said: child!.digPaths.map((one) => one.statement).join("\n"), content: await withRunContentLease(runner, [mine.run], () => decryptContentForRun<Record<string, unknown>>(runner, mine.run, PATH_UPDATE_CARRIER, id, content.envelope, {})) };
    };
    expect((await sealedAfter()).content).not.toHaveProperty("from_unshown");
    const handed = await sealedAfter(true);
    expect(handed.said).toContain("Salt: 3 g");
    expect(handed.content.from_unshown).toEqual([level.entry_id!.toLowerCase()]);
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
    // The answer written beside it is read by the page's check of its own: refused with the item in it, else shown with what that check let through.
    const inTheAnswer = refusedText === "170 g" ? /170 g|LEVEL-NOT-TAKEN/u : /LEVEL-NOT-TAKEN/u;
    const shown = await page(debate);
    expect(JSON.stringify(shown)).not.toMatch(inTheAnswer);
    expect(JSON.stringify({ ...shown, end_game: null, main_answer_update: null })).not.toMatch(/170 g|LEVEL-NOT-TAKEN/u);
    const next = world({ title: "The next one" });
    await visitorDig(debate, next, { marked: true });
    // It goes on from the items the page still shows.
    expect(itemsGiven(next)).toEqual([[BUTTER, "Yeast: 7 g"]]);
    expect(JSON.stringify(next.sent)).not.toMatch(inTheAnswer);
    const mine = world({ title: "The author's own" });
    await ownDig(debate, mine, true);
    expect(JSON.stringify(mine.sent)).not.toMatch(inTheAnswer);
    // WHERE the amount stands in what a later dig of that path is sent. A dig that changes nothing writes no answer and is told the amount nowhere; one that writes the
    // answer again is told it inside the answer before it, when the answer's own check let it through, and in no other box.
    const boxesWith = ({ sent }: World, text: string): readonly string[] => [...new Set(sent.flatMap((packet) =>
      [...(packet.messages[0]!.content.includes(text) ? ["the instruction"] : []), ...[...fieldsOf(packet)].filter(([, content]) => content.includes(text)).map(([name]) => name)]))];
    expect([boxesWith(next, "170 g"), boxesWith(mine, "170 g")]).toEqual([[], []]);
    const minesAgain = world({ title: "The author's next", items: adds("Glaze: sugar") });
    await ownDig(debate, minesAgain, true);
    const nextAgain = world({ title: "The one after", items: adds("Glaze: sugar") });
    await visitorDig(debate, nextAgain, { marked: true });
    for (const later of [minesAgain, nextAgain]) {
      expect(later.answerCalls()).toContain(WRITE);
      expect(JSON.stringify(later.sent)).not.toMatch(inTheAnswer);
      expect(boxesWith(later, "170 g")).toEqual(refusedText === "170 g" ? [] : ["earlier_answer"]);
    }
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

/* ----------------------------------------------------------------- what the author's own private dig and report start from (repair OWN-PAGE, Task 19) */

describe("the author's next private dig and their report build on their own page", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const [CRUMB, LOAF, WORDS] = ["The visitor's crumb.", "The visitor's loaf", "The visitor's words."] as const;
  const THEIRS: Script = { title: LOAF, line: CRUMB, ordinary: WORDS };
  /** The path as the first answer says it. */
  const FIRST_WORDS = "The two-dough path: it keeps the crumb open.";
  const sentBy = (by: World): string => JSON.stringify(by.sent);
  const holdsNothingOf = (text: string): void => { for (const one of [CRUMB, LOAF, WORDS]) expect(text, one).not.toContain(one); };
  const holding = (by: World): string => sentBy(by) + JSON.stringify([...by.written()]);
  /** A public dig up to its version of the answer, which the page's sweep has not looked at. */
  const written = async (debate: Debate, script: Script = THEIRS, place: Place = {}, digger?: StoryEncryptedOwner): Promise<Version> => {
    const { run } = await visitorStarts(debate, place, digger);
    const by = world(script);
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    const version = await versionBy(debate, run);
    expect(version.outcome).toBe("READY");
    return version;
  };
  /** The page decides against both of that dig's texts: its path's and its answer. */
  const refused = async (debate: Debate, version: Version, code = "REFUSED"): Promise<void> => {
    const rows = await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update WHERE run_id=$1", [version.trigger_run_id]);
    for (const row of rows) expect(await new PostgresPublicPageRepository(api).recordSkip(row.update_id, debate.ref, "PATH", code)).toBe("RECORDED");
    expect(await new PostgresPublicPageRepository(api).recordSkip(version.update_id, debate.ref, "MAIN_ANSWER", code)).toBe("RECORDED");
  };
  const notLetThrough = async (debate: Debate, version: Version, code = "REFUSED"): Promise<void> => {
    await refused(debate, version, code);
    await pageSweep();
  };
  const structureOf = async (debate: Debate, version: Version): Promise<string> => endGameText((await results().readEndGame(debate.root, version.update_id))!);
  const reportOf = async (debate: Debate, log?: (event: string, detail: Record<string, unknown>) => void) => {
    // The author opens their map, which a debate never dug in private has not had yet.
    const investigationId = (await new PostgresInvestigationRepository(api).open(debate.author.ownerRef, debate.root))!;
    const input = await postgresInvestigationCloseSources(runner, log).inputOf({ investigationId, reportVersion: 1, rootRunId: debate.root, closedAt: new Date().toISOString() }, null);
    expect(input).not.toBeNull();
    return input;
  };
  /** The calls of a dig's own rewrite: its writing and its check (the suggestions after it are others). */
  const rewriteCalls = (by: World): number => by.sent.filter((packet) => contractOf(packet).startsWith("path-rewrite")).length;
  const rewriteOf = async (run: string) => (await rowsOf<{ outcome: string; failure_code: string | null }>("SELECT outcome,failure_code FROM identity.path_rewrite WHERE run_id=$1", [run]));

  /** A public dig's own two paths, stored under these names before it settles. */
  const pathsNamed = async (run: string, names: readonly string[]): Promise<void> => {
    const sealed = await withRunContentLease(runner, [run], () => encryptAttestedContentForRun(runner, run, PUBLIC_DIG_INPUT_CARRIER, run.toLowerCase(), digPathsForStore(names.map((positionRef, at) => ({
      positionRef, statement: `Ridership path ${String(at + 1)}.`, points: [{ id: `${run.slice(0, 8)}-0000-4000-8000-00000000000${String(at + 3)}`, text: `Its point ${String(at + 1)}.`, onId: null, side: null, trust: null, disputed: false }], extracts: [] })))));
    expect(await new PostgresPublicTreeRunnerRepository(runner).recordDigInput(run, `made-up:${run}`, sealed!)).toBe("RECORDED");
  };

  it("a private dig on a path a visitor changed starts from the owner's text of that path, and is recorded", async () => {
    let mine = "";
    const debate = await published({ whilePrivate: async (own) => { mine = await ownDig(own, world({ title: "Only for me", line: PRIVATE_FIND })); } });
    await visitorDig(debate, world(THEIRS));
    const by = world({ title: "Mine again", line: "PRIVATE-DIG: and a colder oven" });
    const run = await ownDig(debate, by);
    holdsNothingOf(holding(by));
    expect(sentBy(by)).toContain(PRIVATE_FIND);
    expect(await rewriteOf(run)).toEqual([{ outcome: "READY", failure_code: null }]);
    const version = await versionBy(debate, run);
    expect([version.outcome, version.failure_code]).toEqual(["READY", null]);
    expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, await versionBy(debate, mine)));
    // Bought once, and charged to the dig alone: one writing and one check of the path, and as many calls for the answer as the dig before it needed.
    expect([rewriteCalls(by), await callsOf(run, "ANSWER_UPDATE"), await callsOf(debate.root, "ANSWER_UPDATE")]).toEqual([2, await callsOf(mine, "ANSWER_UPDATE"), 0]);
    // The database's own order stands: the new version is named after the newest one, the visitor's.
    const order = await rowsOf<{ based_on_update_id: string | null }>("SELECT based_on_update_id FROM identity.main_answer_update WHERE run_id=$1 ORDER BY answer_seq", [debate.root]);
    expect(order.at(-1)!.based_on_update_id).toBe((await versionsOf(debate)).at(-2)!.update_id);
    expect(JSON.stringify(await page(debate))).not.toContain("PRIVATE-");
  }, 300_000);

  it("the author's report after a visitor's dig is about the author's own page", async () => {
    const debate = await published({ whilePrivate: async (own) => { await ownDig(own, world({ title: "Only for me", line: PRIVATE_FIND })); } });
    await visitorDig(debate, world(THEIRS));
    const report = (await reportOf(debate))!;
    expect(report.answerEndGame?.title).toBe("Only for me");
    expect(report.input.first.paths.map((path) => path.current?.line)).toEqual([PRIVATE_FIND]);
    holdsNothingOf(JSON.stringify(report));
  }, 300_000);

  it("a visitor's version written before the first private dig and let through after it does not reach the author's private dig", async () => {
    const debate = await published();
    const theirs = await written(debate);
    const first = world({ title: "Only for me", line: PRIVATE_FIND });
    const mine = await ownDig(debate, first);
    expect(first.written().get("earlier_answer")).toBe(endGameText(GAME));
    holdsNothingOf(holding(first));
    await pageSweep();
    expect((await page(debate)).end_game).toMatchObject({ title: LOAF });
    const by = world({ title: "Mine again" });
    await ownDig(debate, by);
    expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, await versionBy(debate, mine)));
    holdsNothingOf(holding(by));
    holdsNothingOf(JSON.stringify(await reportOf(debate)));
    expect(theirs.outcome).toBe("READY");
  }, 300_000);

  it("what the page took before the first private dig is on the author's page, and their private dig goes on from it", async () => {
    const debate = await published();
    const { run } = await visitorDig(debate, world(THEIRS));
    const by = world({ title: "Mine" });
    await ownDig(debate, by);
    expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, await versionBy(debate, run)));
    expect(sentBy(by)).toContain(CRUMB);
  }, 300_000);

  /**
   * The page takes what waits: with the notes beside a version, or, when the check of a version with its notes ran out of time, that version as its plain
   * text alone, its notes read by nobody.
   */
  const pageTakes = async (withNotes: boolean): Promise<void> => {
    const memory = publicPageSweepMemory();
    if (!withNotes) await pageSweep({ check: async () => ({ outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" }) }, { memory });
    await pageSweep(allowEverything, { memory });
  };
  /** One thing more that dig left open, in the notes of its version and in none of its texts, wherever the notes are read. */
  const NOTE = "NOTE-ALONE: 4 g of malt";
  const withNote = (debate: Debate, version: Version): void => {
    const read = PostgresPathResultsRepository.prototype.readNotebook;
    vi.spyOn(PostgresPathResultsRepository.prototype, "readNotebook").mockImplementation(async function (this: PostgresPathResultsRepository, runId, key) {
      const notes = await read.call(this, runId, key);
      const about = notes?.entries.find((one) => one.kind === "SETTLED" && one.path_id === debate.position);
      return notes === null || key !== version.update_id || about === undefined ? notes : { ...notes, entries: [...notes.entries, { ...about, ref: "N99", kind: "GAP", status: "OPEN", text: NOTE }] };
    });
  };

  it.each([["as its plain text alone: its notes, which no check read, are not given", false], ["with its notes: they are given", true]] as const)(
    "a visitor's version the page took %s to the author's private dig", async (_how, withNotes) => {
      const debate = await published();
      const theirs = await written(debate);
      withNote(debate, theirs);
      await pageTakes(withNotes);
      expect((await storedPieces(debate)).includes(theirs.update_id)).toBe(withNotes);
      const shown = await page(debate);
      expect(JSON.stringify(shown.main_answer_update)).toContain(LOAF);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      const run = await ownDig(debate, by);
      expect((await versionBy(debate, run)).outcome).toBe("READY");
      // The version is gone on from as the page shows it: its structure is one of its parts too.
      expect(by.written().get("earlier_answer")).toBe(withNotes ? await structureOf(debate, theirs) : shown.main_answer_update!.segments.map((one) => one.text).join("\n\n"));
      expect(by.sent.filter((packet) => JSON.stringify(packet).includes("NOTE-ALONE")).length > 0).toBe(withNotes);
      expect(by.logged.filter((line) => line.includes("END_GAME_NOTEBOOK_PASSED_OVER")).map((line) => (JSON.parse(line) as { version: string }).version)).toEqual(withNotes ? [] : [theirs.update_id]);
    }, 300_000);

  it.each([["as its plain text alone: its notes are not given", false], ["with its notes: they are given", true]] as const)(
    "the author's own public version, written on a visitor's the page refused, which the page took %s to the author's private dig", async (_how, withNotes) => {
      const debate = await published();
      const visitors = await written(debate);
      const own = await asBeforeTheRule(() => written(debate, { title: "My public loaf", line: "My public crumb." }, {}, debate.author));
      withNote(debate, own);
      await refused(debate, visitors);
      await pageTakes(withNotes);
      expect((await storedPieces(debate)).includes(own.update_id)).toBe(withNotes);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      await ownDig(debate, by);
      expect(by.written().get("earlier_answer")).toContain("My public loaf");
      expect(by.sent.filter((packet) => JSON.stringify(packet).includes("NOTE-ALONE")).length > 0).toBe(withNotes);
    }, 300_000);

  /** The author's answer as their page reads it. */
  const ownPage = async (debate: Debate) =>
    (await asOwner(debate.author, () => new ServeRepository(request).readRunAnswerProjection(debate.root, { ownerRef: debate.author.ownerRef, legacyAskerId: null })))!;
  /** What the person asked for, as the structure of that version alone says it: in none of its texts, wherever the structure is read. */
  const STRUCTURE = "STRUCTURE-ALONE: the malt of the third rise";
  const withStructure = (version: Version): void => {
    const read = PostgresPathResultsRepository.prototype.readEndGame;
    vi.spyOn(PostgresPathResultsRepository.prototype, "readEndGame").mockImplementation(async function (this: PostgresPathResultsRepository, runId, key) {
      const game = await read.call(this, runId, key);
      return game === null || key !== version.update_id ? game : { ...game, asked_for: STRUCTURE };
    });
  };
  /** The version in force by whose dig: a visitor's, or the author's own public one, written on a visitor's the page refused. */
  const inForceOf = async (debate: Debate, whose: "a visitor's" | "the author's own"): Promise<Version> => {
    if (whose === "a visitor's") return written(debate);
    const visitors = await written(debate);
    const own = await asBeforeTheRule(() => written(debate, { title: "My public loaf", line: "My public crumb." }, {}, debate.author));
    await refused(debate, visitors);
    return own;
  };
  const TAKEN_AS = [["a visitor's", "as its plain text alone", false], ["a visitor's", "with its structure", true],
    ["the author's own", "as its plain text alone", false], ["the author's own", "with its structure", true]] as const;

  it.each(TAKEN_AS)("the author's report after %s public version the page took %s: it is told the structure only when the page keeps it (%s)", async (whose, _how, kept) => {
    const debate = await published();
    const version = await inForceOf(debate, whose);
    withStructure(version);
    await pageTakes(kept);
    expect((await storedPieces(debate)).includes(version.update_id)).toBe(kept);
    expect(JSON.stringify(await page(debate)).includes("STRUCTURE-ALONE")).toBe(kept);
    const logged: Array<readonly [string, unknown]> = [];
    const report = (await reportOf(debate, (event, detail) => { logged.push([event, detail]); }))!;
    expect(JSON.stringify(report).includes("STRUCTURE-ALONE")).toBe(kept);
    // Without it the report is told of no end game, not of an older version's either: that would stand beside a newer text.
    expect(report.answerEndGame).toEqual(kept ? await results().readEndGame(debate.root, version.update_id) : undefined);
    expect(logged.filter(([event]) => event.startsWith("INVESTIGATION_REPORT_"))).toEqual(kept ? [] : [["INVESTIGATION_REPORT_END_GAME_PASSED_OVER", { runId: debate.root, version: version.update_id }]]);
  }, 300_000);

  it.each(TAKEN_AS)("the author's own page after %s public version the page took %s: it is served the structure only when the page keeps it (%s), and else the texts the page shows", async (whose, _how, kept) => {
    const debate = await published();
    const version = await inForceOf(debate, whose);
    withStructure(version);
    await pageTakes(kept);
    const [shown, own] = [await page(debate), await ownPage(debate)];
    expect(JSON.stringify(shown).includes("STRUCTURE-ALONE")).toBe(kept);
    expect(JSON.stringify(own).includes("STRUCTURE-ALONE")).toBe(kept);
    expect([own.end_game?.title, own.end_game_version]).toEqual(kept ? [shown.end_game === undefined || "corrected" in shown.end_game ? "" : shown.end_game.title, version.update_id] : [undefined, undefined]);
    expect(own.main_answer!.current!.segments.map((one) => one.text)).toEqual(shown.main_answer_update!.segments.map((one) => one.text));
    // Where no structure says that this is no professional advice, the page's own line does (always here: this debate keeps no lines to tell it is not needed).
    expect(own.advice_line).toBe(kept ? undefined : true);
  }, 300_000);

  it.each([["what it keeps", PostgresPublicPageRepository, "readResult"], ["what it shows", PostgresPublicDebateRunnerRepository, "readPageUpdates"]] as const)(
    "a page that cannot say %s keeps nothing: the author's own page serves the visitor's version by its texts alone, and one line without content says so", async (_what, reader, read) => {
      const debate = await published();
      const theirs = await written(debate);
      withStructure(theirs);
      await pageTakes(true);
      expect(JSON.stringify(await ownPage(debate))).toContain("STRUCTURE-ALONE");
      vi.spyOn(reader.prototype as unknown as Record<string, () => Promise<unknown>>, read).mockRejectedValue(new TypeError("NOT_READ"));
      const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const own = await ownPage(debate);
      expect(JSON.stringify(own.main_answer!.current)).toContain(LOAF);
      expect(JSON.stringify(own)).not.toContain("STRUCTURE-ALONE");
      expect(said.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([{ event: "serve.page_check_unread", run_id: debate.root, diagnostic: "TypeError" }]);
    }, 300_000);

  it.each(TAKEN_AS)("the author's private dig started from an entry of the notes of %s public version the page took %s: it is told the entry only when the page keeps the notes (%s)", async (whose, _how, kept) => {
    const debate = await published();
    const version = await inForceOf(debate, whose);
    withNote(debate, version);
    await pageTakes(kept);
    const by = world({ title: "Mine", line: PRIVATE_FIND });
    const run = await ownDig(debate, by, { mark: { version: version.update_id, ref: "N99" } });
    expect(await rewriteOf(run)).toEqual([{ outcome: "READY", failure_code: null }]);
    expect(sentBy(by).includes("NOTE-ALONE")).toBe(kept);
    // Without the entry the dig is said to start from the person's own words, as every dig with one pick is.
    expect([...new Set(rewritesOf(by).flatMap((packet) => fieldsOf(packet).get("dug") ?? []))]).toEqual([JSON.stringify({ kind: "a point under a path", text: kept ? NOTE : "Malt keeps it soft." })]);
  }, 300_000);

  it.each([["an end game", publicEndGame()], ["no end game", null]] as const)(
    "a visitor's version the page refused, never checked or has not looked at yet is in nothing the author's private dig or report reads (%s)", async (_what, game) => {
      for (const code of ["REFUSED", "CHECK_UNAVAILABLE", null]) {
        const debate = await published({ game });
        const theirs = await written(debate);
        if (code !== null) await notLetThrough(debate, theirs, code);
        holdsNothingOf(JSON.stringify(await reportOf(debate)));
        const by = world({ title: "Mine", line: PRIVATE_FIND, ordinary: "My words." });
        const run = await ownDig(debate, by);
        const at = `${String(code)}: `;
        expect((await versionBy(debate, run)).outcome, at).toBe("READY");
        holdsNothingOf(sentBy(by));
        if (game !== null) expect(by.written().get("earlier_answer"), at).toBe(endGameText(game));
        else expect(by.answerCalls(), at).toEqual(["answer-update.follow-ups.v1", "answer-update-check.v1"]);
        // Whatever the page lets through from now on stays off the author's page.
        await pageSweep();
        holdsNothingOf(JSON.stringify(await reportOf(debate)));
      }
    }, 600_000);

  it("the author's own refused version stands for the author's private dig and report, and for nobody else", async () => {
    const debate = await published();
    const mine = await written(debate, { title: "My public loaf", line: "My public crumb." }, {}, debate.author);
    await notLetThrough(debate, mine);
    expect((await reportOf(debate))!.answerEndGame?.title).toBe("My public loaf");
    const theirs = world({ title: LOAF });
    await visitorDig(debate, theirs);
    expect(sentBy(theirs)).not.toMatch(/My public (?:loaf|crumb)/u);
    const by = world({ title: "Mine again" });
    await ownDig(debate, by);
    // The visitor's own version, which the page shows, came last before the private dig.
    expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, (await versionsOf(debate)).at(-2)!));
    const alone = await published();
    const own = await written(alone, { title: "My public loaf", line: "My public crumb." }, {}, alone.author);
    await notLetThrough(alone, own);
    const next = world({ title: "Mine again" });
    await ownDig(alone, next);
    expect(next.written().get("earlier_answer")).toBe(await structureOf(alone, own));
    expect(sentBy(next)).toContain("My public crumb.");
    expect(JSON.stringify(await page(alone))).not.toMatch(/My public (?:loaf|crumb)|Mine again/u);
  }, 600_000);

  /** The author's own public version is written on a visitor's that still waits for the page's check. `theirs`, `mine`: what the check says after that. */
  it.each([["refused", "refused", false], ["waiting", "waiting", false], ["refused", "shown", true], ["shown", "refused", true]] as const)(
    "the author's own public version rests on a visitor's: the visitor's %s, the author's %s, and it stands for the author only while the page shows one of the two (%s)", async (theirs, mine, stands) => {
      const debate = await published();
      const [visitors, own] = [await written(debate), await asBeforeTheRule(() => written(debate, { title: "My public loaf", line: "My public crumb." }, { card: "w" }, debate.author))];
      if (theirs === "refused") await refused(debate, visitors);
      if (mine === "refused") await refused(debate, own);
      if (theirs !== "waiting") await pageSweep();
      // It holds what the visitor found: that is why it is not simply the author's own.
      expect(await rowsOf("SELECT based_on_update_id FROM identity.main_answer_update WHERE update_id=$1", [own.update_id])).toEqual([{ based_on_update_id: visitors.update_id }]);
      // The stand-in's first structure is not that of its first words, so the report is told of none when the first answer stands.
      const report = await reportOf(debate);
      expect(report!.answerEndGame?.title).toBe(stands ? "My public loaf" : undefined);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      const run = await ownDig(debate, by);
      expect((await versionBy(debate, run)).outcome).toBe("READY");
      expect(by.written().get("earlier_answer")).toBe(stands ? await structureOf(debate, own) : endGameText(GAME));
      if (!stands) for (const text of [JSON.stringify(report), holding(by), JSON.stringify(await reportOf(debate))]) {
        holdsNothingOf(text);
        expect(text).not.toContain("My public loaf");
      }
    }, 300_000);

  it.each([["refused", "refused", false], ["waiting", "waiting", false], ["refused", "shown", true], ["shown", "refused", true]] as const)(
    "the author's own text of a path, written from below on a visitor's: the visitor's %s, the author's %s, and it stands for the author only while the page shows one of the two (%s)", async (theirs, mine, stands) => {
      const [ABOVE, OWN] = ["What the dig above found.", "My public crumb."];
      const debate = await published();
      const above = await visitorDig(debate, world({ title: "The dig above", line: ABOVE }));
      const under = { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } };
      const [visitors, own] = [await written(debate, THEIRS, under), await asBeforeTheRule(() => written(debate, { title: "My public loaf", line: OWN }, under, debate.author))];
      // Both changed the debate's own path from below, the author's after the visitor's.
      expect((await rowsOf<{ run_id: string }>(`SELECT turn.run_id FROM identity.path_update_turn AS turn JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id
        WHERE turn.parent_run_id=$1 AND turn.climb_step > 0 AND path_update.outcome='READY' ORDER BY turn.taken_at`, [debate.root]))
        .map((row) => row.run_id)).toEqual([visitors.trigger_run_id, own.trigger_run_id]);
      if (theirs === "refused") await refused(debate, visitors);
      if (mine === "refused") await refused(debate, own);
      if (theirs !== "waiting") await pageSweep();
      const report = await reportOf(debate);
      expect(report!.input.first.paths.map((path) => path.current?.line)).toEqual([stands ? OWN : ABOVE]);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      expect(await rewriteOf(await ownDig(debate, by))).toEqual([{ outcome: "READY", failure_code: null }]);
      expect(sentBy(by)).toContain(stands ? OWN : ABOVE);
      if (!stands) for (const text of [JSON.stringify(report), holding(by), JSON.stringify(await reportOf(debate))]) {
        holdsNothingOf(text);
        expect(text).not.toContain(OWN);
      }
    }, 300_000);

  // The page judges each text on its own: it can show a visitor's version and refuse what the same dig wrote on a path, which the author's dig had read.
  it.each([["refused", LOAF], ["shown", "My public loaf"]] as const)(
    "the author's own public version, written after a visitor's text of a path that the page refused, their version shown: the author's %s, and %s stands for the author", async (mine, stands) => {
      const debate = await published();
      const above = await visitorDig(debate, world({ title: "The dig above", line: "What the dig above found." }));
      const under = { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } };
      const visitors = await written(debate, THEIRS, under);
      const own = await asBeforeTheRule(() => written(debate, { title: "My public loaf", line: "My public crumb." }, { card: "w" }, debate.author));
      const [climbed] = await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update_turn WHERE run_id=$1 AND parent_run_id=$2 AND climb_step > 0", [visitors.trigger_run_id, debate.root]);
      expect(await new PostgresPublicPageRepository(api).recordSkip(climbed!.update_id, debate.ref, "PATH", "REFUSED")).toBe("RECORDED");
      if (mine === "refused") await refused(debate, own);
      await pageSweep();
      expect((await page(debate)).end_game).toMatchObject({ title: stands });
      expect((await reportOf(debate))!.answerEndGame?.title).toBe(stands);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      expect((await versionBy(debate, await ownDig(debate, by))).outcome).toBe("READY");
      expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, mine === "refused" ? visitors : own));
      if (mine === "refused") expect(holding(by) + JSON.stringify(await reportOf(debate))).not.toContain("My public loaf");
    }, 300_000);

  it.each([["says it was written only on what the page shows: it stands for the author at once", true], ["says nothing of what it was written on: the page is asked, as before", false]] as const)(
    "after a visitor's version the page refused, the author's own %s", async (_what, signed) => {
      const debate = await published();
      await notLetThrough(debate, await written(debate));
      await signedOrNot(signed, () => written(debate, { title: "My public loaf", line: "My public crumb." }, { card: "w" }, debate.author));
      const own = (await versionsOf(debate)).at(-1)!;
      expect((await reportOf(debate))!.answerEndGame?.title === "My public loaf").toBe(signed);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      expect((await versionBy(debate, await ownDig(debate, by))).outcome).toBe("READY");
      expect(by.written().get("earlier_answer") === await structureOf(debate, own)).toBe(signed);
      expect(holding(by)).not.toContain(LOAF);
    }, 300_000);

  /** A dig under `run`, on its first path unless told. */
  const underDig = async (debate: Debate, run: string, at = 0): Promise<Place> => ({ under: { run, position: await placeUnder(debate, run, at) } });
  /** The text one dig wrote on a path of `parent`, from below. */
  const climbedOn = async (run: string, parent: string): Promise<string> => (await rowsOf<{ update_id: string }>(
    "SELECT update_id FROM identity.path_update_turn WHERE run_id=$1 AND parent_run_id=$2 AND climb_step > 0", [run, parent]))[0]!.update_id;
  const refusedText = async (debate: Debate, updateId: string): Promise<void> => {
    expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, "PATH", "REFUSED")).toBe("RECORDED");
  };
  const MY_PUBLIC: Script = { title: "My public loaf", line: "My public crumb." };

  it("a visitor's text of a path the page refused before the author's public dig began was read by nobody: the author's version stands for them although the page refused it, and so does the one after it", async () => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above", line: "What the dig above found." }));
    const visitors = await written(debate, THEIRS, await underDig(debate, above.run));
    await refusedText(debate, await climbedOn(visitors.trigger_run_id, debate.root));
    await pageSweep();
    expect((await page(debate)).end_game).toMatchObject({ title: LOAF });
    for (const title of ["My public loaf", "My second loaf"]) {
      const own = await written(debate, { title, line: `${title} has my crumb.` }, { card: "w" }, debate.author);
      expect((await reportOf(debate))!.answerEndGame?.title, "waiting").toBe(title);
      await notLetThrough(debate, own);
      expect((await reportOf(debate))!.answerEndGame?.title, "refused").toBe(title);
    }
    const own = (await versionsOf(debate)).at(-1)!;
    const by = world({ title: "Mine", line: PRIVATE_FIND });
    expect((await versionBy(debate, await ownDig(debate, by))).outcome).toBe("READY");
    expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, own));
    expect((await page(debate)).end_game).toMatchObject({ title: LOAF });
  }, 600_000);

  // The author's dig hangs under a visitor's, so it reads that one's paths too, also the other one, where a third dig's text climbed: nothing on the debate's own
  // line shows it.
  it.each([["refused", LOAF, CRUMB], ["shown", "My public loaf", "My public crumb."]] as const)(
    "three levels deep: the page refuses a text on the line of the visitor's dig the author dug under, and shows that dig's text and version on the debate: the author's own %s, and %s stands for the author", async (mine, stands, line) => {
      const debate = await published();
      const first = await visitorDig(debate, world({ title: "The first dig", line: "What the first dig found." }));
      const second = await visitorDig(debate, world({ title: "The second dig", line: "What the second dig found." }), await underDig(debate, first.run));
      const third = await written(debate, THEIRS, await underDig(debate, second.run));
      const place = await underDig(debate, first.run, 1);
      const own = await asBeforeTheRule(() => written(debate, MY_PUBLIC, place, debate.author));
      await refusedText(debate, await climbedOn(third.trigger_run_id, first.run));
      if (mine === "refused") await refused(debate, own);
      await pageSweep();
      expect((await page(debate)).end_game).toMatchObject({ title: stands });
      const report = (await reportOf(debate))!;
      expect([report.answerEndGame?.title, report.input.first.paths.map((path) => path.current?.line)]).toEqual([stands, [line]]);
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      expect((await versionBy(debate, await ownDig(debate, by))).outcome).toBe("READY");
      expect(by.written().get("earlier_answer")).toBe(await structureOf(debate, mine === "refused" ? third : own));
      if (mine === "refused") expect(holding(by) + JSON.stringify(await reportOf(debate))).not.toMatch(/My public (?:loaf|crumb)/u);
    }, 600_000);

  /** Every case with the author's own dig there and deleted since: its version, which the page refused, is on the debate, under the debate's key. */
  it.each((["on a visitor's refused version", "after a visitor's refused text of a path", "on a visitor's version the page shows", "after the first private dig began", "with nothing of a visitor's"] as const)
    .flatMap((what) => ([false, true] as const).map((gone) => [what, gone ? "deleted" : "there"] as const)))(
    "the author's own public version, written %s, its dig %s: it stands for the author by the same rule", async (what, dig) => {
      const debate = await published();
      const above = what === "after a visitor's refused text of a path" ? await visitorDig(debate, world({ title: "The dig above", line: "What the dig above found." })) : null;
      const visitors = what === "after the first private dig began" || what === "with nothing of a visitor's" ? null
        : await written(debate, THEIRS, above === null ? {} : await underDig(debate, above.run));
      if (what === "after the first private dig began") await ownDig(debate, world({ title: "Only for me", line: PRIVATE_FIND }));
      const own = await asBeforeTheRule(() => written(debate, MY_PUBLIC, { card: "w" }, debate.author));
      if (what === "on a visitor's refused version") await refused(debate, visitors!);
      if (above !== null) await refusedText(debate, await climbedOn(visitors!.trigger_run_id, debate.root));
      await notLetThrough(debate, own);
      if (dig === "deleted") await digErased(own.trigger_run_id);
      const stands = what === "on a visitor's version the page shows" || what === "with nothing of a visitor's";
      const title = (await reportOf(debate))!.answerEndGame?.title;
      if (stands) expect(title).toBe(MY_PUBLIC.title);
      else expect(title).not.toBe(MY_PUBLIC.title);
      const by = world({ title: "Mine", line: "PRIVATE-DIG: and a colder oven" });
      expect((await versionBy(debate, await ownDig(debate, by))).outcome).toBe("READY");
      expect(by.written().get("earlier_answer") === await structureOf(debate, own)).toBe(stands);
    }, 300_000);

  const [CHECKED, UNREAD] = ["What the dig above found about the slow rise of a cold dough.", "What the dig above found about the slow rise of a stiff dough."];
  /**
   * A visitor's dig under another visitor's dig, whose level above came out unchanged with other words in it. The page is owed only the levels above that
   * changed (0250), so nobody checks those words. The visitor's own path, which the page shows, has the same name as the debate's.
   */
  async function unchangedLevel(): Promise<Debate> {
    const debate = await published();
    const above = await visitorStarts(debate);
    await pathsNamed(above.run, [debate.position, "other"]);
    const first = world({ title: "The dig above", line: CHECKED });
    await settled(above.run, first);
    await sweeps(first);
    const { run } = await visitorDig(debate, world({ title: LOAF, line: UNREAD, result: { line: "Two hours in the cold, then a hot stone." } }), { under: { run: above.run, position: debate.position } });
    expect(await rowsOf(`SELECT turn.parent_run_id, turn.position_ref, turn.climb_step, path_update.outcome, path_update.changed FROM identity.path_update_turn AS turn
        JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id WHERE turn.run_id=$1 ORDER BY turn.climb_step`, [run])).toEqual([
      { parent_run_id: above.run, position_ref: debate.position, climb_step: 0, outcome: "READY", changed: true },
      { parent_run_id: debate.root, position_ref: debate.position, climb_step: 1, outcome: "READY", changed: false }]);
    return debate;
  }

  it("a visitor's text of a path from below that came out unchanged was read by no check, and is in nothing the author's private dig or report reads", async () => {
    const debate = await unchangedLevel();
    expect((await reportOf(debate))!.input.first.paths.map((path) => path.current?.line)).toEqual([CHECKED]);
    const by = world({ title: "Mine", line: PRIVATE_FIND });
    expect(await rewriteOf(await ownDig(debate, by))).toEqual([{ outcome: "READY", failure_code: null }]);
    expect(sentBy(by)).toContain(CHECKED);
    expect(holding(by)).not.toContain(UNREAD);
  }, 300_000);

  it.each([["the next visitor's dig on that path", false, {}], ["the author's own public dig, from a card, whose version is written from every path", true, { card: "w" }]] as const)(
    "nor is it in anything the public side reads: %s has the page's words", async (_what, authors, place) => {
      const debate = await unchangedLevel();
      const by = world({ title: "The dig after", line: "A cooler oven." });
      const { run } = await visitorDig(debate, by, place, authors ? debate.author : undefined);
      expect((await versionBy(debate, run)).outcome).toBe("READY");
      expect(holding(by)).toContain(CHECKED);
      expect(holding(by)).not.toContain(UNREAD);
    }, 300_000);

  it("nobody read those words, so the author's own version written after them stands for the author although the page refused it", async () => {
    const debate = await unchangedLevel();
    const own = await written(debate, { title: "My public loaf", line: "My public crumb." }, { card: "w" }, debate.author);
    await notLetThrough(debate, own);
    expect((await reportOf(debate))!.answerEndGame?.title).toBe("My public loaf");
  }, 300_000);

  it("a dig's own text that came out unchanged was checked before it was public (step 0), and is gone on from as before", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "The first dig", line: CHECKED }));
    const { run } = await visitorDig(debate, world({ title: LOAF, line: UNREAD }));
    expect(await rowsOf(`SELECT turn.climb_step, path_update.changed FROM identity.path_update_turn AS turn JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id
      WHERE turn.run_id=$1`, [run])).toEqual([{ climb_step: 0, changed: false }]);
    const by = world({ title: "The dig after", line: "A cooler oven." });
    await visitorDig(debate, by);
    expect(sentBy(by)).toContain(UNREAD);
  }, 300_000);

  // The database gives nobody a text a public dig wrote before the page's last review step (0150), its payer included: the version before it stands.
  it("the team holds the public page: the author's private dig goes on from what stood before the closed versions, a visitor's or their own, and is stored and bought once", async () => {
    const [own, visited] = [await published(), await published()];
    await visitorDig(own, world({ title: "My public loaf", line: "My public crumb." }), {}, own.author);
    await visitorDig(visited, world(THEIRS));
    for (const [debate, gone] of [[own, /My public (?:loaf|crumb)/u], [visited, /The visitor's (?:loaf|crumb|words)/u]] as const) {
      await act(debate, "HIDE");
      const by = world({ title: "Mine", line: PRIVATE_FIND });
      const run = await ownDig(debate, by);
      expect(await rewriteOf(run)).toEqual([{ outcome: "READY", failure_code: null }]);
      expect(rewriteCalls(by)).toBe(2);
      // What the person paid for reaches the answer at once.
      expect(await versionBy(debate, run)).toMatchObject({ outcome: "READY", failure_code: null });
      expect(by.written().get("earlier_answer")).toBe(endGameText(GAME));
      expect(sentBy(by)).not.toMatch(gone);
      // The author's own page shows it.
      expect((await asOwner(debate.author, () => new ServeRepository(request).readRunAnswerProjection(debate.root,
        { ownerRef: debate.author.ownerRef, legacyAskerId: null })))?.end_game?.title).toBe("Mine");
      // Shown again, the page still holds nothing of it, and the next private dig goes on from the author's own.
      await act(debate, "REPUBLISH");
      const next = world({ title: "Mine again" });
      expect(await rewriteOf(await ownDig(debate, next))).toEqual([{ outcome: "READY", failure_code: null }]);
      expect(sentBy(next)).toContain(PRIVATE_FIND);
      expect(sentBy(next)).not.toMatch(gone);
      expect(JSON.stringify(await page(debate))).not.toContain("PRIVATE-");
    }
  }, 600_000);

  it("the author's own public dig after their first private dig stays off their private page", async () => {
    const debate = await published({ whilePrivate: async (own) => { await ownDig(own, world({ title: "Only for me", line: PRIVATE_FIND })); } });
    await visitorDig(debate, world({ title: "My public loaf", line: "My public crumb." }), {}, debate.author);
    const by = world({ title: "Mine again" });
    await ownDig(debate, by);
    expect(sentBy(by)).not.toMatch(/My public (?:loaf|crumb)/u);
    expect((await reportOf(debate))!.input.first.paths[0]!.current!.line).not.toBe("My public crumb.");
  }, 300_000);

  it("more than 200 texts wait for the page's check: a visitor's path text is taken for not let through", async () => {
    const debate = await published();
    await visitorDig(debate, world(THEIRS));
    vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockResolvedValue(Array.from({ length: 200 }, () => ({ source_id: randomUUID() })) as never);
    expect((await reportOf(debate))!.input.first.paths[0]!.current?.line).toBe(FIRST_WORDS);
    const by = world({ title: "Mine" });
    await ownDig(debate, by);
    expect(JSON.stringify(by.sent.filter((packet) => contractOf(packet).startsWith("path-rewrite.")))).not.toContain(CRUMB);
  }, 300_000);

  it.each(["readPageOwed", "readPageUpdates"] as const)("a list of the page that cannot be read (%s) is logged and shows nothing: the author's text before it stands", async (list) => {
    const debate = await published();
    await visitorDig(debate, world(THEIRS));
    if (list === "readPageOwed") vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValue(new Error("test: not read"));
    else vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readPageUpdates").mockRejectedValue(new Error("test: not read"));
    const logged: string[] = [];
    const report = (await reportOf(debate, (event, detail) => { logged.push(JSON.stringify({ event, ...detail })); }))!;
    expect(report.input.first.paths[0]!.current?.line).toBe(FIRST_WORDS);
    if (list === "readPageUpdates") holdsNothingOf(JSON.stringify(report));
    expect(logged.filter((line) => line.includes("PUBLIC_PAGE_LIST_UNREAD") && line.includes(debate.root))).not.toEqual([]);
    // The same failed read while a visitor's dig works is logged too, never swallowed.
    vi.restoreAllMocks();
    const started = await visitorStarts(debate);
    if (list === "readPageOwed") vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValue(new Error("test: not read"));
    else vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readPageUpdates").mockRejectedValue(new Error("test: not read"));
    const by = world({ title: "The next loaf" });
    await settled(started.run, by);
    await advancePublicDig(by.composed.publicTree, started.run);
    expect(by.logged.filter((line) => line.includes("PUBLIC_PAGE_LIST_UNREAD"))).not.toEqual([]);
  }, 300_000);

  it("a version the page refused on a debate whose author is erased is read by no later dig", async () => {
    const debate = await published();
    await ownerErased(debate);
    const { run } = await visitorStarts(debate, { card: "w" });
    const first = world(THEIRS);
    await settled(run, first);
    await advancePublicDig(first.composed.publicTree, run);
    const [gone] = await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.public_answer_update WHERE run_id=$1 AND outcome='READY'", [run]);
    expect(await new PostgresPublicPageRepository(api).recordSkip(gone!.update_id, debate.ref, "MAIN_ANSWER", "REFUSED")).toBe("RECORDED");
    const by = world({ title: "The next loaf" });
    await visitorDig(debate, by);
    expect(by.written().get("earlier_answer")).toBe(endGameText(GAME));
    expect(sentBy(by)).not.toContain(LOAF);
    expect((await page(debate)).end_game).toMatchObject({ title: "The next loaf" });
  }, 300_000);

  describe("a private dig under one of the author's own public digs", () => {
    /** The author's own public dig, its two paths kept by their nodes' ids, or named as a path debate's (`b1`, `b2`). */
    const publicDigOf = async (debate: Debate, named: "nodes" | "b<n>"): Promise<Readonly<{ run: string; position: string }>> => {
      const { run } = await visitorStarts(debate, {}, debate.author);
      if (named === "b<n>") await pathsNamed(run, ["b1", "b2"]);
      const by = world({ title: "My public loaf", line: "My public crumb." });
      await settled(run, by);
      await sweeps(by);
      return { run, position: named === "b<n>" ? "b1" : `${run.slice(0, 8)}-0000-4000-8000-000000000002` };
    };

    it.each(["nodes", "b<n>"] as const)("changes that dig's path, reads that dig's own words, and reaches nobody else (paths by %s)", async (named) => {
      const debate = await published();
      const under = await publicDigOf(debate, named);
      const before = JSON.stringify(await page(debate));
      const by = world({ title: "Below my own", line: "PRIVATE-DIG: a colder oven" });
      const run = await ownDig(debate, by, under);
      expect(await rewriteOf(run)).toEqual([{ outcome: "READY", failure_code: null }]);
      expect(sentBy(by)).toContain(named === "b<n>" ? "Its point 1." : SECOND_LINE);
      expect(by.logged.filter((line) => /UNREAD|(?:PATH|ANSWER)[A-Z_]*FAILED/u.test(line))).toEqual([]);
      const line = (await new PostgresPublicTreeRunnerRepository(runner).readLine(under.run)) ?? [];
      expect(line.length).toBeGreaterThan(0);
      await sweeps(world({ title: "Unused" }));
      expect(JSON.stringify(await page(debate))).toBe(before);
      expect(rewriteCalls(by)).toBe(2);
    }, 300_000);

    it("one that waits since an earlier try could not read that path is written by the next sweep, and nothing is bought twice", async () => {
      const debate = await published();
      const under = await publicDigOf(debate, "nodes");
      const unread = vi.spyOn(PostgresPublicTreeRunnerRepository.prototype, "readDigInput").mockResolvedValue(null);
      const first = world({ title: "Unused" });
      const run = await ownDig(debate, first, under, {});
      unread.mockRestore();
      expect(await rewriteOf(run)).toEqual([]);
      const by = world({ title: "Below my own", line: "PRIVATE-DIG: a colder oven" });
      await sweepPathRewrites({ ...by.composed.sweep, staleMs: 0 });
      expect(await rewriteOf(run)).toEqual([{ outcome: "READY", failure_code: null }]);
      expect([rewriteCalls(first), rewriteCalls(by)]).toEqual([0, 2]);
    }, 300_000);
  });
});

/* ----------------------------------------------------------------- a version the page's own check did not let through */

describe("a version the page refused feeds no later dig (stage 1's repairs, Task 8)", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  /** What the dig whose version is refused leaves open: it stands in that version's notebook. */
  const THEIR_OPEN = "Whether the loaf needs a colder oven.";
  const REFUSED: Script = { title: "Refused loaf", result: { still_open: { text: THEIR_OPEN, would_settle: "Two loaves at two heats." } } };
  /** The page's sweep decides against a version's text, as it stores that. */
  const notLetThrough = async (debate: Debate, updateId: string, code: string): Promise<void> => {
    expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, "MAIN_ANSWER", code)).toBe("RECORDED");
  };
  /** A dig's debate ends and its own update is written, as the runner does after it: the page's sweep has not run. */
  async function ended(run: string, by: World): Promise<void> {
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
  }
  /** A visitor's dig up to its version, which the page's sweep has not looked at. */
  async function written(debate: Debate, script: Script, place: Place = { card: "w" }, digger?: StoryEncryptedOwner): Promise<string> {
    const { run } = await visitorStarts(debate, place, digger);
    await ended(run, world(script));
    const version = await versionBy(debate, run);
    expect(version.outcome).toBe("READY");
    return version.update_id;
  }
  const answersSent = (by: World): string => JSON.stringify(by.sent.filter((packet) => /^(?:end-game\.|answer-update)/u.test(contractOf(packet))));

  it.each([["REFUSED", "before the next dig began"], ["CHECK_UNAVAILABLE", "before the next dig began"], ["REFUSED", "after the next dig began"]] as const)(
    "a version the page's own check refused is read by no later visitor's dig (%s, %s)", async (code, when) => {
      const debate = await published();
      const refused = await written(debate, REFUSED);
      expect(JSON.stringify(await results().readNotebook(debate.root, refused))).toContain(THEIR_OPEN);
      if (when.startsWith("before")) await notLetThrough(debate, refused, code);
      const by = world({ title: "The next loaf" });
      const next = await visitorStarts(debate);
      if (when.startsWith("after")) await notLetThrough(debate, refused, code);
      await ended(next.run, by);
      await sweeps(by);
      expect(by.written().get("earlier_answer")).toBe(endGameText(GAME));
      for (const one of ["Refused loaf", THEIR_OPEN]) expect(JSON.stringify(by.sent), one).not.toContain(one);
      const version = await versionBy(debate, next.run);
      expect(version.outcome).toBe("READY");
      expect(JSON.stringify(await results().readNotebook(debate.root, version.update_id))).not.toContain(THEIR_OPEN);
      expect((await page(debate)).end_game).toMatchObject({ title: "The next loaf" });
    }, 300_000);

  it("the same on a debate without an end game: the refused text is in nothing the next dig's update reads", async () => {
    const debate = await published({ game: null });
    await notLetThrough(debate, await written(debate, { title: "Unused", ordinary: "Refused words." }), "REFUSED");
    const by = world({ title: "Unused", ordinary: "The next words." });
    const { run } = await visitorDig(debate, by);
    expect(JSON.stringify(by.sent)).not.toContain("Refused words.");
    expect(by.answerCalls()).toEqual(["answer-update.follow-ups.v1", "answer-update-check.v1"]);
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    expect((await page(debate)).main_answer_update!.segments.map((one) => one.text)).toEqual(["The next words."]);
  }, 300_000);

  it("Ana's version is let through after Bogdan's dig began: his answer goes on from hers", async () => {
    const debate = await published();
    const hers = await written(debate, { title: "Ana's loaf" });
    const his = await visitorStarts(debate);
    expect(his.material.end_game_base!.end_game).toEqual(GAME);
    await pageSweep();
    expect((await page(debate)).end_game).toMatchObject({ title: "Ana's loaf" });
    const by = world({ title: "Bogdan's loaf" });
    await ended(his.run, by);
    expect(by.written().get("earlier_answer")).toBe(endGameText((await results().readEndGame(debate.root, hers))!));
  }, 300_000);

  it("after a refused version the good one before it is gone on from, not the first answer", async () => {
    const [debate, plain] = [await published(), await published({ game: null })];
    // His copies of the pages hold the first answers only.
    const [his, hisPlain] = [await visitorStarts(debate), await visitorStarts(plain)];
    const good = await written(debate, { title: "The good loaf" });
    await written(plain, { title: "Unused", ordinary: "The good words." });
    await pageSweep();
    await notLetThrough(debate, await written(debate, REFUSED, {}), "REFUSED");
    await notLetThrough(plain, await written(plain, { title: "Unused", ordinary: "Refused words." }, {}), "REFUSED");
    const [by, byPlain] = [world({ title: "Bogdan's loaf" }), world({ title: "Unused", ordinary: "Bogdan's words." })];
    await ended(his.run, by);
    await ended(hisPlain.run, byPlain);
    expect(by.written().get("earlier_answer")).toBe(endGameText((await results().readEndGame(debate.root, good))!));
    for (const one of ["Refused loaf", THEIR_OPEN]) expect(JSON.stringify(by.sent), one).not.toContain(one);
    expect(byPlain.answerCalls()).toEqual(["answer-update.later.follow-ups.v1", "answer-update-check.v1"]);
    expect(answersSent(byPlain)).toContain("The good words.");
    expect(JSON.stringify(byPlain.sent)).not.toContain("Refused words.");
  }, 300_000);

  it.each([["by its own person's next dig", true], ["by nobody else's: that one starts from what the page shows", false]] as const)("a version still waiting for its check is gone on from %s", async (_what, theirOwn) => {
    const debate = await published();
    const who = await account();
    const waiting = await written(debate, { title: "The waiting loaf" }, undefined, who);
    const his = await visitorStarts(debate, {}, theirOwn ? who : undefined);
    const by = world({ title: "Bogdan's loaf" });
    await ended(his.run, by);
    expect(by.written().get("earlier_answer")).toBe(endGameText(theirOwn ? (await results().readEndGame(debate.root, waiting))! : GAME));
  }, 300_000);

  it("a version closed by staff keeps today's answer: the corrected page", async () => {
    const debate = await published();
    await written(debate, { title: "The visitor's loaf" });
    await pageSweep();
    await correct(debate);
    const by = world({ title: "After the review" });
    const { material } = await visitorDig(debate, by);
    const base = material.end_game_base!.end_game;
    expect(base).toHaveProperty("corrected");
    expect(by.written().get("earlier_answer")).toBe(endGameText(base));
    for (const one of HIDDEN) expect(JSON.stringify(by.sent), one).not.toContain(one);
  }, 300_000);

  it("a version a dig wrote while the page's author was suspended, then refused: the one from before is gone on from", async () => {
    const debate = await published();
    const before = await written(debate, { title: "The loaf before" });
    await pageSweep();
    const state = (to: "active" | "suspended") => seeded([[`UPDATE identity."user" SET state=$2 WHERE user_id=$1`, [debate.author.userId, to]]]);
    await state("suspended");
    const { run } = await visitorStarts(debate);
    await ended(run, world(REFUSED));
    const [gone] = await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.public_answer_update WHERE run_id=$1 AND outcome='READY'", [run]);
    await notLetThrough(debate, gone!.update_id, "REFUSED");
    await state("active");
    const by = world({ title: "The next loaf" });
    await visitorDig(debate, by);
    expect(by.written().get("earlier_answer")).toBe(endGameText((await results().readEndGame(debate.root, before))!));
    for (const one of ["Refused loaf", THEIR_OPEN]) expect(JSON.stringify(by.sent), one).not.toContain(one);
  }, 300_000);

  it("a read of the page that fails hands nothing over that was not shown to be let through, and each list is read once", async () => {
    const debate = await published();
    const his = await visitorStarts(debate);
    const good = await written(debate, { title: "The good loaf" });
    const ports = publicTreePortsOf(runner, his.run);
    const opened = async () => ports.openMainAnswer(debate.root, (await ports.tree.readMainAnswers(debate.root))!.at(-1)!);
    const texts = endGamePlainTexts((await results().readEndGame(debate.root, good))!);
    // Another person's version, while it waits: theirs alone.
    expect(await opened()).toBeNull();
    const owed = vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValueOnce(new Error("test: not read"));
    expect(await opened()).toBeNull();
    owed.mockRestore();
    await pageSweep();
    const shown = vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readPageUpdates").mockRejectedValueOnce(new Error("test: not read"));
    expect(await opened()).toBeNull();
    shown.mockRestore();
    await notLetThrough(debate, await written(debate, { title: "Refused loaf" }, {}), "REFUSED");
    const reads = [vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed"), vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readPageUpdates")];
    expect(await opened()).toEqual(texts);
    for (const read of reads) expect(read).toHaveBeenCalledTimes(1);
  }, 300_000);
});

/* ----------------------------------------------------------------- the author's own page (repair OWN-PAGE) */

/** A private dig that joined the author's debate and wrote nothing on it. */
async function joinedPrivately(debate: Omit<Debate, "ref">): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, debate.author, "Does malt keep it soft?", undefined, { digRun: true, planTier: "premium" });
  expect((await new PostgresInvestigationRepository(api).join({ ownerRef: debate.author.ownerRef, parentRunId: debate.root, childRunId: run, places: [`path:${debate.position}`], mode: "quick" })).outcome).toBe("JOINED");
  return run;
}
/** One that found nothing: it has its own answer and wrote nothing on the debate. */
const foundNothing = async (debate: Omit<Debate, "ref">) => { await persistTerminalRun({ pool: database.pool, runId: await joinedPrivately(debate), fixtureKey: randomUUID(), factBundle: FACTS }); };
/** The lines logged while `work` runs whose event is one of the own page's. */
async function toldOfOwnPage<T>(work: () => Promise<T>): Promise<Readonly<{ read: T; told: readonly string[] }>> {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const read = await work();
    return { read, told: logged.mock.calls.map(([line]) => String(line)).filter((line) => /serve\.(?:own_page|page_check)_unread/u.test(line)) };
  } finally {
    logged.mockRestore();
  }
}

// Since the owner's rule a new dig is given no such words of another person: these rows are a runner's from before it (`ownersRule`).
describe("a dig with nothing new to check, written on words the page does not show", () => {
  beforeEach(() => { ownersRule.before = true; });
  afterEach(() => { ownersRule.before = false; });
  /** What the AI wrote one level above a visitor's dig, or in the answer after it: the page's check has not read it. */
  const UNREAD = "Partly: nobody has read what stands here about the cellar.";
  /** What the quiet dig's AI wrote on top of it. */
  const ON_IT = "Partly: a rewording of what nobody has read about the cellar.";
  const digChecks = () => new PostgresDigCheckRunnerRepository(api);
  type Dug = Readonly<{ run: string; by: World }>;
  /** A dig with everything the runner writes after it; the page's sweep has not run. */
  const dug = async (debate: Debate, script: Script, place: Place = {}): Promise<Dug> => {
    const { run } = await visitorStarts(debate, place);
    const by = world(script);
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    return { run, by };
  };
  const quiet = (place: Place = {}): Place => ({ ...place, nothingTyped: true });
  const verdicts = async (run: string): Promise<string[]> => (await rowsOf<{ verdict: string }>("SELECT verdict FROM dig_check.verdict WHERE dig_run_id=$1 ORDER BY round", [run])).map((row) => row.verdict);
  const uncheckedOf = async (run: string): Promise<string[]> => (await rowsOf<{ kind: string }>("SELECT kind FROM dig_check.page_unchecked WHERE dig_run_id=$1 ORDER BY kind", [run])).map((row) => row.kind);
  const climbedOf = (run: string) => rowsOf<{ update_id: string; parent_run_id: string; changed: boolean }>(`SELECT turn.update_id, turn.parent_run_id, path_update.changed FROM identity.path_update_turn AS turn
    JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id WHERE turn.run_id=$1 AND turn.climb_step > 0`, [run]);
  /** The page's sweep, its check refusing both texts, and what it was asked about each dig. */
  const swept = async (refuses: readonly string[] = [UNREAD, ON_IT]): Promise<readonly Readonly<{ runId: string; text: string }>[]> => {
    const asked: Array<Readonly<{ runId: string; text: string }>> = [];
    await pageSweep({ check: async ({ runId, snapshot }) => {
      const text = JSON.stringify(snapshot);
      asked.push({ runId, text });
      return refuses.some((one) => text.includes(one)) ? { outcome: "BLOCK" } as Awaited<ReturnType<PublicationContentCheck["check"]>> : { outcome: "ALLOW" };
    } }, { digChecks: digChecks() });
    return asked;
  };
  /** A debate with a dig on its path, and the place of a dig under that one. */
  const dugOnce = async (game?: null): Promise<Readonly<{ debate: Debate; under: Place }>> => {
    const debate = await published(game === undefined ? {} : { game });
    const above = await visitorDig(debate, world({ title: "The dig above", line: "What the dig above found.", ordinary: "The answer after the dig above." }));
    return { debate, under: { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } } };
  };
  /** A visitor's dig below, whose text on the debate's own path waits for the page's check; its own was checked. */
  const waitingAbove = async (debate: Debate, under: Place): Promise<Dug> => {
    const theirs = await dug(debate, { title: "Theirs", line: UNREAD, result: { line: "What their own dig found." }, ordinary: "The answer after theirs." }, under);
    expect(await climbedOf(theirs.run)).toEqual([{ update_id: expect.any(String), parent_run_id: debate.root, changed: true }]);
    return theirs;
  };
  const refuse = async (debate: Debate, updateId: string, kind: "PATH" | "MAIN_ANSWER"): Promise<void> => {
    expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, kind, "REFUSED")).toBe("RECORDED");
  };

  it("its own text, started from a waiting one: the one check reads it, on the digger's own run", async () => {
    const { debate, under } = await dugOnce();
    const theirs = await waitingAbove(debate, under);
    const before = await callsOf(theirs.run, "CONTRIBUTION_CHECK");
    const mine = await dug(debate, { title: "Mine", line: ON_IT }, quiet());
    expect(JSON.stringify(mine.by.sent)).toContain(UNREAD);
    expect(await verdicts(mine.run)).toEqual(["ALLOWED"]);
    expect(await callsOf(mine.run, "CONTRIBUTION_CHECK")).toBeGreaterThan(0);
    expect([await callsOf(theirs.run, "CONTRIBUTION_CHECK"), await callsOf(debate.root, "CONTRIBUTION_CHECK")]).toEqual([before, 0]);
  }, 300_000);

  it("refused by that check, nothing of it is ever on the page", async () => {
    const { debate, under } = await dugOnce();
    await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet());
    const by = world({ title: "Mine", line: ON_IT, refuseOwn: true });
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    expect(await verdicts(run)).toEqual(["REFUSED"]);
    await swept();
    await swept();
    const shown = JSON.stringify(await page(debate));
    for (const text of [UNREAD, ON_IT]) expect(shown).not.toContain(text);
  }, 300_000);

  it("the text one level above it, written on a waiting one: the page's check reads it before it is copied", async () => {
    const { debate, under } = await dugOnce();
    await waitingAbove(debate, under);
    // Its own text starts from their own, which was checked: nothing new came in.
    const mine = await dug(debate, { title: "Mine", line: ON_IT, result: { line: "A colder oven gives a thinner crust." } }, quiet(under));
    expect(JSON.stringify(mine.by.sent)).toContain(UNREAD);
    expect(await verdicts(mine.run)).toEqual(["NOTHING_NEW"]);
    expect(await climbedOf(mine.run)).toEqual([{ update_id: expect.any(String), parent_run_id: debate.root, changed: true }]);
    const asked = await swept();
    // The path's own copy, not the answer's, which says the same.
    expect(asked.filter((one) => one.runId === mine.run && one.text.includes(`"position_ref":"${debate.position}"`)).map((one) => one.text.includes(ON_IT))).toEqual([true]);
    const shown = JSON.stringify(await page(debate));
    for (const text of [UNREAD, ON_IT]) expect(shown).not.toContain(text);
    expect(await uncheckedOf(mine.run)).toEqual([]);
    expect(await callsOf(mine.run, "CONTRIBUTION_CHECK")).toBe(0);
  }, 300_000);

  // What the release before this one wrote says nothing of what it was written on, and is met half way: nobody may take that for a page it was all on.
  it("its own text of the release before, started from a waiting one: the one check reads it", async () => {
    const { debate, under } = await dugOnce();
    await waitingAbove(debate, under);
    const mine = await signedOrNot(false, () => dug(debate, { title: "Mine", line: ON_IT }, quiet()));
    expect(JSON.stringify(mine.by.sent)).toContain(UNREAD);
    expect(await verdicts(mine.run)).toEqual(["ALLOWED"]);
    expect(await callsOf(mine.run, "CONTRIBUTION_CHECK")).toBeGreaterThan(0);
  }, 300_000);

  it("the text one level above it of the release before, written on a waiting one: the page's check reads it before it is copied", async () => {
    const { debate, under } = await dugOnce();
    await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet(under));
    const by = world({ title: "Mine", line: ON_IT, result: { line: "A colder oven gives a thinner crust." }, meanwhile: async (contract) => { signs.none = contract === LEVEL_WRITE || contract === LEVEL_CHECK; } });
    await signedOrNot(true, async () => {
      await settled(run, by);
      await advancePublicDig(by.composed.publicTree, run);
    });
    expect(await verdicts(run)).toEqual(["NOTHING_NEW"]);
    const asked = await swept();
    expect(asked.filter((one) => one.runId === run && one.text.includes(`"position_ref":"${debate.position}"`)).map((one) => one.text.includes(ON_IT))).toEqual([true]);
    const shown = JSON.stringify(await page(debate));
    for (const text of [UNREAD, ON_IT]) expect(shown).not.toContain(text);
    expect(await uncheckedOf(run)).toEqual([]);
  }, 300_000);

  it("its own text the release before let through with no check: the page's check reads it before it is copied, once, at the site's cost", async () => {
    const { debate, under } = await dugOnce(null);
    await waitingAbove(debate, under);
    const mine = await asTheReleaseBefore(() => dug(debate, { title: "Mine", line: ON_IT, ordinary: "The answer after mine." }, quiet()));
    expect(JSON.stringify(mine.by.sent)).toContain(UNREAD);
    expect(await verdicts(mine.run)).toEqual(["NOTHING_NEW"]);
    const charged = () => rowsOf("SELECT spend_source, charge_micros FROM ledger.model_spend WHERE run_id=$1 ORDER BY spend_id", [mine.run]);
    const before = await charged();
    const asked = async () => (await swept()).filter((one) => one.runId === mine.run && one.text.includes(ON_IT)).length;
    expect([await asked(), await asked()]).toEqual([1, 0]);
    expect(await charged()).toEqual(before);
    expect(await callsOf(mine.run, "CONTRIBUTION_CHECK")).toBe(0);
    const shown = JSON.stringify(await page(debate));
    for (const text of [UNREAD, ON_IT]) expect(shown).not.toContain(text);
    expect(await uncheckedOf(mine.run)).toEqual([]);
  }, 300_000);

  it("the answer this release writes on such a text: it names it, and the page's check reads it before it is copied", async () => {
    const { debate, under } = await dugOnce(null);
    const theirs = await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet());
    const old = world({ title: "Mine", line: "Partly: my own words over theirs about the cellar.", meanwhile: async (contract) => {
      if (contract.startsWith("answer-update")) throw new Error("the release goes up here");
    } });
    await asTheReleaseBefore(async () => {
      await settled(run, old, {});
      await advancePublicDig(old.composed.publicTree, run);
    });
    expect(await verdicts(run)).toEqual(["NOTHING_NEW"]);
    expect((await versionsOf(debate)).filter((row) => row.trigger_run_id === run)).toEqual([]);
    // Of what waits, only the dig's own text is left to be read.
    await refuse(debate, (await versionBy(debate, theirs.run)).update_id, "MAIN_ANSWER");
    const by = world({ title: "Mine", ordinary: ON_IT });
    await advancePublicDig(by.composed.publicTree, run);
    expect(JSON.stringify(by.sent)).toContain("over theirs about the cellar");
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    expect((await swept()).some((one) => one.runId === run && one.text.includes(ON_IT))).toBe(true);
    expect(JSON.stringify(await page(debate))).not.toContain(ON_IT);
    expect(await uncheckedOf(run)).toEqual([]);
  }, 300_000);

  it("a new dig with nothing new on a text of the release before that the page shows: no check of anything it writes, as the owner's sentence says", async () => {
    const debate = await published({ game: null });
    await asTheReleaseBefore(() => dug(debate, { title: "Theirs", line: "What their own dig found.", ordinary: "The answer after theirs." }));
    await swept([]);
    expect(JSON.stringify(await page(debate))).toContain("What their own dig found.");
    const mine = await dug(debate, { title: "Mine", line: "A colder oven gives a thinner crust.", ordinary: "The answer after mine." }, quiet());
    expect(JSON.stringify(mine.by.sent)).toContain("What their own dig found.");
    expect(await verdicts(mine.run)).toEqual(["NOTHING_NEW"]);
    expect([await callsOf(mine.run, "CONTRIBUTION_CHECK"), (await swept([])).filter((one) => one.runId === mine.run)]).toEqual([0, []]);
    expect(await uncheckedOf(mine.run)).toEqual(["MAIN_ANSWER"]);
    const shown = JSON.stringify(await page(debate));
    for (const text of ["A colder oven gives a thinner crust.", "The answer after mine."]) expect(shown).toContain(text);
  }, 300_000);

  it("the answer after it of the release before, with nothing waiting: it says nothing, so the page's check reads it before it is copied", async () => {
    const debate = await published({ game: null });
    const { run } = await visitorStarts(debate, quiet());
    const by = world({ title: "Mine", line: "A colder oven gives a thinner crust.", ordinary: ON_IT, meanwhile: async (contract) => { signs.none = contract.startsWith("answer-update"); } });
    await signedOrNot(true, async () => {
      await settled(run, by);
      await advancePublicDig(by.composed.publicTree, run);
    });
    expect(await verdicts(run)).toEqual(["NOTHING_NEW"]);
    expect((await swept()).filter((one) => one.runId === run).map((one) => one.text.includes(ON_IT))).toEqual([true]);
    const shown = JSON.stringify(await page(debate));
    expect(shown).toContain("A colder oven gives a thinner crust.");
    expect(shown).not.toContain(ON_IT);
    expect(await uncheckedOf(run)).toEqual([]);
  }, 300_000);

  it("the answer after it, written on a waiting version: the page's check reads it before it is copied", async () => {
    const debate = await published({ game: null });
    await dug(debate, { title: "Theirs", line: "What their own dig found.", ordinary: UNREAD });
    const mine = await dug(debate, { title: "Mine", line: "A colder oven gives a thinner crust.", ordinary: ON_IT }, quiet());
    expect(JSON.stringify(mine.by.sent)).toContain(UNREAD);
    expect(await verdicts(mine.run)).toEqual(["NOTHING_NEW"]);
    const asked = await swept();
    expect(asked.filter((one) => one.runId === mine.run).map((one) => one.text.includes(ON_IT))).toEqual([true]);
    const shown = await page(debate);
    expect(shown).not.toHaveProperty("main_answer_update");
    for (const text of [UNREAD, ON_IT]) expect(JSON.stringify(shown)).not.toContain(text);
    expect(await uncheckedOf(mine.run)).toEqual([]);
  }, 300_000);

  it("the answer after it, written on a path's waiting text: the same", async () => {
    const { debate, under } = await dugOnce(null);
    const theirs = await waitingAbove(debate, under);
    await refuse(debate, (await versionBy(debate, theirs.run)).update_id, "MAIN_ANSWER");
    // A card beside that path: its own text starts from the card.
    const mine = await dug(debate, { title: "Mine", line: "What the card came to.", ordinary: ON_IT }, quiet({ card: "w" }));
    expect(JSON.stringify(mine.by.sent)).toContain(UNREAD);
    expect(await verdicts(mine.run)).toEqual(["NOTHING_NEW"]);
    expect((await swept()).some((one) => one.runId === mine.run && one.text.includes(ON_IT))).toBe(true);
    expect(JSON.stringify(await page(debate))).not.toContain(ON_IT);
    expect(await uncheckedOf(mine.run)).toEqual([]);
  }, 300_000);

  it("the text it is written on is refused WHILE it is being written: the one check reads it, and refused there, nothing of either is on the page", async () => {
    const { debate, under } = await dugOnce(null);
    const theirs = await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet());
    let once = false;
    const by = world({ title: "Mine", line: ON_IT, ordinary: "The answer after mine.", refuseOwn: true, meanwhile: async (contract) => {
      if (once || contract !== OWN_CHECK) return;
      once = true;
      await refuse(debate, (await climbedOf(theirs.run))[0]!.update_id, "PATH");
      await refuse(debate, (await versionBy(debate, theirs.run)).update_id, "MAIN_ANSWER");
    } });
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    expect(once).toBe(true);
    expect(JSON.stringify(by.sent)).toContain(UNREAD);
    expect(await verdicts(run)).toEqual(["REFUSED"]);
    expect(await callsOf(run, "CONTRIBUTION_CHECK")).toBeGreaterThan(0);
    await swept();
    const shown = JSON.stringify(await page(debate));
    for (const text of [UNREAD, ON_IT]) expect(shown).not.toContain(text);
  }, 300_000);

  /** A dig of theirs is deleted: its rows go, and its key. */
  const deleted = async (run: string): Promise<void> => {
    await digErased(run);
    expect(await climbedOf(run)).toEqual([]);
  };

  it("the dig whose text it was written on is deleted while the one check gives no answer: the next try still asks the check", async () => {
    const { debate, under } = await dugOnce(null);
    const theirs = await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet());
    let silent = true;
    const script: Script = { title: "Mine", line: ON_IT, ordinary: "The answer after mine.", refuseOwn: true, noDigCheck: () => silent };
    const first = world(script);
    await settled(run, first, {});
    expect(JSON.stringify(first.sent)).toContain(UNREAD);
    expect(await verdicts(run)).toEqual([]);
    await deleted(theirs.run);
    silent = false;
    // A runner started again: it holds nothing of the first try.
    const next = world(script);
    await advancePublicDig(next.composed.publicTree, run);
    expect(await verdicts(run)).toEqual(["REFUSED"]);
    await swept();
    const shown = JSON.stringify(await page(debate));
    for (const text of [UNREAD, ON_IT]) expect(shown).not.toContain(text);
  }, 300_000);

  it("another text of that line the page once refused does not count: the page has taken the one it was written on, so it has no check", async () => {
    const { debate, under } = await dugOnce(null);
    const old = await waitingAbove(debate, under);
    await refuse(debate, (await climbedOf(old.run))[0]!.update_id, "PATH");
    await refuse(debate, (await versionBy(debate, old.run)).update_id, "MAIN_ANSWER");
    const theirs = await dug(debate, { title: "Theirs", line: "Partly: the cellar keeps the crumb soft for days.", result: { line: "What another dig found." }, ordinary: "The answer after the cellar." }, under);
    expect(await climbedOf(theirs.run)).toHaveLength(1);
    const { run } = await visitorStarts(debate, quiet());
    let once = false;
    const by = world({ title: "Mine", line: "A colder oven gives a thinner crust.", ordinary: "The answer after mine.", meanwhile: async (contract) => {
      if (once || contract !== OWN_CHECK) return;
      once = true;
      await swept([UNREAD]);
    } });
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    expect(JSON.stringify(by.sent)).toContain("keeps the crumb soft for days");
    expect(await verdicts(run)).toEqual(["NOTHING_NEW"]);
    expect(await callsOf(run, "CONTRIBUTION_CHECK")).toBe(0);
  }, 300_000);

  it("stopped before its own text was finished, and gone on with by a runner started again: the one check reads it", async () => {
    const { debate, under } = await dugOnce(null);
    await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet());
    const first = world({ title: "Mine", line: ON_IT, checkOwn: false });
    await settled(run, first, {});
    expect(JSON.stringify(first.sent)).toContain(UNREAD);
    expect(await verdicts(run)).toEqual([]);
    const next = world({ title: "Mine", line: ON_IT, ordinary: "The answer after mine." });
    await advancePublicDig(next.composed.publicTree, run);
    expect(await verdicts(run)).toEqual(["ALLOWED"]);
    expect(await callsOf(run, "CONTRIBUTION_CHECK")).toBeGreaterThan(0);
  }, 300_000);

  it("drafted before a release and checked after it, the text it was written on refused meanwhile: the one check reads it", async () => {
    const { debate, under } = await dugOnce(null);
    const theirs = await waitingAbove(debate, under);
    const { run } = await visitorStarts(debate, quiet());
    const first = world({ title: "Mine", line: ON_IT, checkOwn: false });
    await settled(run, first, {});
    expect(JSON.stringify(first.sent)).toContain(UNREAD);
    await refuse(debate, (await climbedOf(theirs.run))[0]!.update_id, "PATH");
    await refuse(debate, (await versionBy(debate, theirs.run)).update_id, "MAIN_ANSWER");
    const next = world({ title: "Mine", line: "Partly: never written.", ordinary: "The answer after mine." });
    await advancePublicDig({ ...next.composed.publicTree, ...NEXT_RELEASE }, run);
    expect(next.sent.map(contractOf).filter((contract) => contract.startsWith("path-rewrite."))).toEqual([OWN_CHECK]);
    expect(await verdicts(run)).toEqual(["ALLOWED"]);
  }, 300_000);

  it("the answer of a debate without an end game, written on the dig's own text one level above that has the mark: the page's check reads it", async () => {
    const { debate, under } = await dugOnce(null);
    const theirs = await waitingAbove(debate, under);
    // Of what waits, only the path's text is left to be read: the mark reaches the answer by the dig's own level alone.
    await refuse(debate, (await versionBy(debate, theirs.run)).update_id, "MAIN_ANSWER");
    const mine = await dug(debate, { title: "Mine", line: "Partly: my own words over theirs about the cellar.", result: { line: "A colder oven gives a thinner crust." }, ordinary: ON_IT }, quiet(under));
    expect(await verdicts(mine.run)).toEqual(["NOTHING_NEW"]);
    expect(await climbedOf(mine.run)).toEqual([{ update_id: expect.any(String), parent_run_id: debate.root, changed: true }]);
    expect((await swept()).some((one) => one.runId === mine.run && one.text.includes(ON_IT))).toBe(true);
    expect(JSON.stringify(await page(debate))).not.toContain(ON_IT);
    expect(await uncheckedOf(mine.run)).toEqual([]);
  }, 300_000);

  it.each(["shown", "refused before it began", "shown while it was being written"] as const)(
    "written only on what the page shows, it has no check and no charge, as before: the text above %s", async (what) => {
      const { debate, under } = await dugOnce(null);
      const theirs = await waitingAbove(debate, under);
      if (what === "refused before it began") {
        await refuse(debate, (await climbedOf(theirs.run))[0]!.update_id, "PATH");
        await refuse(debate, (await versionBy(debate, theirs.run)).update_id, "MAIN_ANSWER");
      }
      if (what !== "shown while it was being written") await swept([]);
      const { run } = await visitorStarts(debate, quiet());
      let once = false;
      const by = world({ title: "Mine", line: "A colder oven gives a thinner crust.", ordinary: "The answer after mine.", meanwhile: async (contract) => {
        if (what !== "shown while it was being written" || once || contract !== OWN_CHECK) return;
        once = true;
        await swept([]);
      } });
      await settled(run, by);
      await advancePublicDig(by.composed.publicTree, run);
      expect(JSON.stringify(by.sent).includes(UNREAD)).toBe(what !== "refused before it began");
      expect(await verdicts(run)).toEqual(["NOTHING_NEW"]);
      expect([await callsOf(run, "CONTRIBUTION_CHECK"), by.sent.filter((packet) => contractOf(packet) === "public.dig-check.v1").length]).toEqual([0, 0]);
      expect((await swept([])).filter((one) => one.runId === run)).toEqual([]);
      expect(await uncheckedOf(run)).toEqual(["MAIN_ANSWER"]);
      expect((await page(debate)).main_answer_update?.segments[0]?.text).toBe("The answer after mine.");
    }, 300_000);
});

describe("of another person's work a dig is given only what the page shows (the owner's rule of 24 December 2026)", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  /** In every text Ana's dig writes: her own rewrite, the path above it, what she left open and her new main answer. */
  const HERS = "ANAS-WORDS";
  const ANA: Script = { title: `The ${HERS} loaf`, line: `Partly: ${HERS} on the crumb.`, ordinary: `The ${HERS} answer.`,
    result: { line: `Partly: ${HERS} of her own dig.`, still_open: { text: `Whether ${HERS} hold in a cold oven.`, would_settle: "Two loaves at two heats." } } };
  /** What the page says before Ana: a dig on the debate's path, and the answer after it. */
  const BEFORE = { line: "Partly: the dough before Ana.", title: "The loaf before Ana", ordinary: "The answer before Ana." } as const;
  const BOGDAN: Script = { title: "Bogdan's loaf", line: "Partly: Bogdan's own words.", ordinary: "Bogdan's answer." };
  type Dug = Readonly<{ run: string; by: World; who: StoryEncryptedOwner }>;
  /** A dig with everything the runner writes after it; the page's sweep has not run since. */
  const digs = async (debate: Debate, script: Script, place: Place = {}, digger?: StoryEncryptedOwner): Promise<Dug> => {
    const { run, who } = await visitorStarts(debate, place, digger);
    const by = world(script);
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    return { run, by, who };
  };
  /** A page with one dig on it, and the place of a dig under that one. */
  const debateBefore = async (game: EndGame | null): Promise<Readonly<{ debate: Debate; under: Place }>> => {
    const debate = await published({ game });
    const { run } = await visitorDig(debate, world(BEFORE));
    return { debate, under: { under: { run, position: await placeUnder(debate, run) } } };
  };
  /** Ana's dig under that one, allowed: her rewrite there, her text of the debate's path and her new main answer all wait. */
  const anaWaits = async (debate: Debate, under: Place, ana?: StoryEncryptedOwner): Promise<Dug> => {
    const hers = await digs(debate, ANA, under, ana);
    expect(await rowsOf("SELECT outcome, changed FROM identity.path_update WHERE run_id=$1", [hers.run])).toEqual([{ outcome: "READY", changed: true }, { outcome: "READY", changed: true }]);
    expect(JSON.stringify(await page(debate))).not.toContain(HERS);
    return hers;
  };
  const askedOf = (by: World): ReadonlySet<string> => new Set(by.sent.map(contractOf));
  const pathBeforeOf = (by: World): readonly (string | undefined)[] => [...new Set(by.sent.filter((packet) => contractOf(packet) === "public.dig-check.v1").map((packet) => fieldsOf(packet).get("path_before")))];
  const GAMES = [["an end game", publicEndGame()], ["no end game", null]] as const;

  it.each(GAMES.flatMap(([what, game]) => (["a visitor", "the debate's first author"] as const).map((ana) => [ana, what, game] as const)))(
    "%s dug and it waits: no AI of the next person's digs is given a word of it, each starts from what the page shows (%s)", async (ana, _what, game) => {
      const { debate, under } = await debateBefore(game);
      const shown = (await page(debate)).main_answer_update!.segments.map((one) => one.text);
      await anaWaits(debate, under, ana === "a visitor" ? undefined : debate.author);
      // On the debate's path itself, beside it from a card, and under the very dig Ana dug under, where his text climbs to the same path as hers.
      for (const [place, asked] of [[{}, []], [{ card: "w" }, []], [under, [LEVEL_WRITE, LEVEL_CHECK]]] as const) {
        const { by, run } = await digs(debate, BOGDAN, place);
        expect([...askedOf(by)]).toEqual(expect.arrayContaining([OWN_CHECK, "public.dig-check.v1", ...asked, ...(game === null ? ["answer-update-check.v1"] : [WRITE, CHECK])]));
        expect(by.sent.filter((packet) => JSON.stringify(packet).includes(HERS)).map(contractOf)).toEqual([]);
        if (place === under) expect(JSON.stringify(by.sent.filter((packet) => contractOf(packet) === LEVEL_WRITE))).toContain(BEFORE.line);
        if ("card" in place) expect(JSON.stringify(by.sent.filter((packet) => /^(?:end-game\.|answer-update)/u.test(contractOf(packet))))).toContain(shown[0]!.split("\n")[0]!);
        else if (place !== under) expect(pathBeforeOf(by)).toEqual([BEFORE.line]);
        // Nothing of his waits for the next of these: his words are on the page, or gone with his dig.
        await digErased(run);
      }
    }, 300_000);

  it.each(GAMES)("once the page shows Ana's texts the next dig is given them (%s)", async (_what, game) => {
    const { debate, under } = await debateBefore(game);
    const { run } = await anaWaits(debate, under);
    const his = await visitorStarts(debate);
    await pageSweep();
    const by = world(BOGDAN);
    await settled(his.run, by);
    await advancePublicDig(by.composed.publicTree, his.run);
    expect(JSON.stringify(his.material)).not.toContain(HERS);
    expect(pathBeforeOf(by)).toEqual([ANA.line]);
    if (game === null) expect(JSON.stringify(by.sent.filter((packet) => contractOf(packet).startsWith("answer-update.")))).toContain(ANA.ordinary);
    else expect(by.written().get("earlier_answer")).toBe(endGameText((await results().readEndGame(debate.root, (await versionBy(debate, run)).update_id))!));
  }, 300_000);

  it.each(GAMES)("Ana's own next dig is given her own texts while they wait; once refused, nobody's is (%s)", async (_what, game) => {
    const { debate, under } = await debateBefore(game);
    const { run, who } = await anaWaits(debate, under);
    const again = await digs(debate, { ...BOGDAN, title: "Ana again" }, {}, who);
    expect(pathBeforeOf(again.by)).toEqual([ANA.line]);
    expect(JSON.stringify(again.by.sent.filter((packet) => /^(?:end-game\.write|answer-update\.)/u.test(contractOf(packet))))).toContain(game === null ? ANA.ordinary : ANA.title);
    await digErased(again.run);
    const climbed = (await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update_turn WHERE run_id=$1 AND climb_step > 0", [run]))[0]!.update_id;
    const refuse = (id: string, kind: "PATH" | "MAIN_ANSWER") => new PostgresPublicPageRepository(api).recordSkip(id, debate.ref, kind, "REFUSED");
    expect([await refuse(climbed, "PATH"), await refuse((await versionBy(debate, run)).update_id, "MAIN_ANSWER")]).toEqual(["RECORDED", "RECORDED"]);
    for (const digger of [who, undefined]) {
      const { by, run: later } = await digs(debate, BOGDAN, {}, digger);
      expect(pathBeforeOf(by)).toEqual([BEFORE.line]);
      for (const text of [ANA.line!, ANA.title, ANA.ordinary!]) expect(JSON.stringify(by.sent), text).not.toContain(text);
      await digErased(later);
    }
  }, 300_000);

  it("the page took Ana's version as its plain text alone: her structure and her notes, which its check never read, are given to nobody else", async () => {
    const { debate, under } = await debateBefore(publicEndGame());
    const { run } = await anaWaits(debate, under);
    // His copy of the page is from before the page took hers.
    const { run: his } = await visitorStarts(debate, { card: "w" });
    const reads = vi.spyOn(PostgresPathResultsRepository.prototype, "readNotebook").mockResolvedValue(null);
    await pageSweep();
    reads.mockRestore();
    const version = (await versionBy(debate, run)).update_id;
    expect(await storedPieces(debate)).not.toContain(version);
    expect(JSON.stringify((await page(debate)).main_answer_update)).toContain(HERS);
    const by = world(BOGDAN);
    await settled(his, by);
    await advancePublicDig(by.composed.publicTree, his);
    expect(by.written().get("earlier_answer")).toBe(endGamePlainTexts((await results().readEndGame(debate.root, version))!).join("\n\n"));
    expect(by.written().get("notebook")).not.toContain("hold in a cold oven");
  }, 300_000);

  it.each(["does not answer", "cannot be asked what waits"] as const)("the page's check %s: a dig started meanwhile starts from the older text and ends", async (what) => {
    const { debate, under } = await debateBefore(publicEndGame());
    await anaWaits(debate, under);
    await pageSweep({ check: async () => ({ outcome: "UNAVAILABLE" }) as Awaited<ReturnType<PublicationContentCheck["check"]>> });
    if (what === "cannot be asked what waits") vi.spyOn(PostgresPublicPageRepository.prototype, "readPageOwed").mockRejectedValue(new Error("test: not read"));
    const { by } = await digs(debate, BOGDAN);
    // What her own dig says of itself had its check before: the page may have taken that.
    for (const text of [ANA.line!, ANA.title]) expect(JSON.stringify(by.sent), text).not.toContain(text);
    expect(by.written().get("earlier_answer")).toContain(BEFORE.title);
  }, 300_000);

  it("both wrote the same path above: the page shows the later one, written from the older text, Ana's dig stays on the page, and the writer of the next answer is given what her own dig found", async () => {
    const { debate, under } = await debateBefore(publicEndGame());
    const hers = await anaWaits(debate, under);
    const his = await digs(debate, BOGDAN, under);
    for (const { by } of [hers, his]) expect(by.sent.map(contractOf).filter((contract) => [LEVEL_WRITE, LEVEL_CHECK, WRITE, CHECK].some((one) => one === contract))).toEqual([LEVEL_WRITE, LEVEL_CHECK, WRITE, CHECK]);
    await pageSweep();
    const shown = await page(debate);
    expect(shown.end_game).toMatchObject({ title: BOGDAN.title });
    expect(JSON.stringify([shown.end_game, shown.main_answer_update])).not.toContain(HERS);
    expect(shown.contributions!.filter((one) => one.position_ref === debate.position && one.own_rewrite !== true).map((one) => one.line)).toEqual([ANA.line, BOGDAN.line]);
    const next = await digs(debate, { ...BOGDAN, title: "The next loaf" }, { card: "w" });
    expect(JSON.stringify(next.by.sent.filter((packet) => contractOf(packet) === WRITE))).toContain(`${HERS} of her own dig`);
  }, 300_000);
});

describe("the author's own page once it holds a private dig of theirs", () => {
  /** The author's answer as their page reads it: on the API's request login, inside a request of theirs. */
  const ownPage = async (debate: Omit<Debate, "ref">, run = debate.root) =>
    (await asOwner(debate.author, () => new ServeRepository(request).readRunAnswerProjection(run, { ownerRef: debate.author.ownerRef, legacyAskerId: null })))!;
  /** What of it a dig could change: the answer that stands with its earlier versions, its structure, its paths' texts and what is open. */
  const changeable = ({ main_answer, end_game, path_rewrites, open_now, dug_cards }: Awaited<ReturnType<typeof ownPage>>) => ({ main_answer, end_game, path_rewrites, open_now, dug_cards });
  const holds = (debate: Omit<Debate, "ref">, run = debate.root) => asOwner(debate.author, () => new PostgresOwnPageReader(request).holdsPrivateDig(debate.author.ownerRef, run));
  const dugPrivately = async (): Promise<Readonly<{ debate: Debate; mine: string }>> => {
    let mine = "";
    const debate = await published({ whilePrivate: async (own) => { mine = await ownDig(own, world({ title: "Only for me", line: PRIVATE_FIND })); } });
    return { debate, mine };
  };

  it("the owner dug privately, published, a visitor digs: the owner's page keeps its answer, its structure and its path texts, the public page has the new ones", async () => {
    const { debate, mine } = await dugPrivately();
    const before = await ownPage(debate);
    expect(before.end_game?.title).toBe("Only for me");
    expect(before.path_rewrites!.paths.map((path) => path.current!.line)).toEqual([PRIVATE_FIND]);
    await visitorDig(debate, world({ title: "The visitor's loaf", line: "The visitor's crumb." }));
    await visitorDig(debate, world({ title: "The visitor's card" }), { card: "w" });
    // The debate holds the visitors' versions beside hers; her page does not take them, not even among its earlier ones.
    expect((await versionsOf(debate)).map((row) => row.outcome)).toEqual(["READY", "READY", "READY"]);
    const after = await ownPage(debate);
    expect(changeable(after)).toEqual(changeable(before));
    expect([before.holds_private_dig, after.holds_private_dig]).toEqual([true, true]);
    expect(JSON.stringify(after)).not.toMatch(/visitor's (?:loaf|crumb|card)/iu);
    expect((await page(debate)).end_game).toMatchObject({ title: "The visitor's card" });
    expect(JSON.stringify((await page(debate)).contributions)).toContain("The visitor's crumb.");
    // The runner's review catch-up reads the same answer on its own login, which may not ask what the site's logins may: it still reads it, with
    // the author's own version and no visitor's, and says nothing. The site's own reader refused the same reads says so, in one line.
    const asRefused = (options?: Readonly<{ releaseKey: string }>) => toldOfOwnPage(async () =>
      (await new ServeRepository(runner, options).readRunAnswerProjection(debate.root, { ownerRef: debate.author.ownerRef, legacyAskerId: null }))!);
    const [asRunner, asSite] = [await asRefused(), await asRefused({ releaseKey: "r1" })];
    expect([asRunner.read.run_ref, asRunner.read.end_game?.title, asRunner.read.main_answer?.history.length]).toEqual([before.run_ref, "Only for me", 1]);
    expect(asRunner.told).toEqual([]);
    expect(asSite.told.filter((line) => line.includes("own_page_unread")).map((line) => JSON.parse(line) as unknown)).toEqual([{ event: "serve.own_page_unread", run_id: debate.root, diagnostic: "42501" }]);
    // Any run of the debate may be named; a stranger's debate is not hers.
    expect([await holds(debate), await holds(debate, mine)]).toEqual([true, true]);
    const stranger = await account();
    expect(await asOwner(stranger, () => new PostgresOwnPageReader(request).standsSince(stranger.ownerRef, debate.root))).toBeNull();
  }, 300_000);

  it("the owner's own public dig does not replace their private page either", async () => {
    const { debate } = await dugPrivately();
    const before = await ownPage(debate);
    const { run } = await visitorDig(debate, world({ title: "Mine, in public", line: "My public crumb." }), {}, debate.author);
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    expect(changeable(await ownPage(debate))).toEqual(changeable(before));
    expect((await page(debate)).end_game).toMatchObject({ title: "Mine, in public" });
    // Their public dig's own page is of the same debate, so it says the same.
    expect(await holds(debate, run)).toBe(true);
    expect((await ownPage(debate, run)).holds_private_dig).toBe(true);
  }, 300_000);

  it("without a private dig the owner's page follows the public one, as today", async () => {
    const debate = await published();
    expect(await ownPage(debate)).not.toHaveProperty("holds_private_dig");
    await visitorDig(debate, world({ title: "The visitor's loaf" }));
    await visitorDig(debate, world({ title: "Mine, in public", line: "My public crumb." }), {}, debate.author);
    const after = await ownPage(debate);
    expect(after.end_game?.title).toBe("Mine, in public");
    expect(after.main_answer!.history).toHaveLength(2);
    expect(after).not.toHaveProperty("holds_private_dig");
    expect(await holds(debate)).toBe(false);
  }, 300_000);

  it("a private dig that found nothing, and one that failed: the page stands still in the first case only", async () => {
    const [nothing, failed] = [await published(), await published()];
    const before = changeable(await ownPage(nothing));
    await foundNothing(nothing);
    const lost = await joinedPrivately(failed);
    const item = await new WorkItemRepository(database.pool).enqueue({ runId: lost, batteryRowId: "Q1", nodeSet: [], commandKey: `own-page:${lost}` });
    // While it runs it counts; once it failed without an answer the page follows the public one again.
    expect(await holds(failed)).toBe(true);
    await seeded([["UPDATE core.work_item SET state='FAILED', claimed_by=NULL, claim_deadline=NULL, terminal_reason='RUNNER_EXECUTION_FAILED', failed_at=clock_timestamp() WHERE work_item_id=$1", [item]]]);
    expect([await holds(nothing), await holds(failed)]).toEqual([true, false]);
    for (const debate of [nothing, failed]) await visitorDig(debate, world({ title: "The visitor's loaf" }));
    const [still, follows] = [await ownPage(nothing), await ownPage(failed)];
    expect([changeable(still), still.holds_private_dig]).toEqual([before, true]);
    expect([follows.end_game?.title, follows.holds_private_dig]).toEqual(["The visitor's loaf", undefined]);
  }, 300_000);

  // The database gives nobody the text of a version older than the debate's last review step (0150's public_review_row_closed), its author neither.
  it("the team holds the public page: the version its review closed is not on the author's page either, also once the public page is back; the one before it stands, and the page then says again that it holds a private dig", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "Mine, in public" }), {}, debate.author);
    const own = await createEncryptedStoryRun(database.pool, debate.author, "Does malt keep it soft?", undefined, { digRun: true, planTier: "premium" });
    expect((await new PostgresInvestigationRepository(api).join({ ownerRef: debate.author.ownerRef, parentRunId: debate.root, childRunId: own, places: [`path:${debate.position}`], mode: "quick" })).outcome).toBe("JOINED");
    await persistTerminalRun({ pool: database.pool, runId: own, fixtureKey: randomUUID(), factBundle: FACTS });
    const stands = async () => { const answer = await ownPage(debate); return [answer.end_game?.title, answer.main_answer?.history.length, answer.holds_private_dig]; };
    expect(await stands()).toEqual(["Mine, in public", 1, true]);
    await act(debate, "HIDE");
    // Not public while it is held: the answer names no private dig, and a dig from there is a private debate's.
    expect(await stands()).toEqual([undefined, undefined, undefined]);
    expect([await holds(debate), await asOwner(debate.author, () => new PostgresPublicTreeRepository(request).readTreeOfRun(debate.root))]).toEqual([true, null]);
    await act(debate, "REPUBLISH");
    expect((await page(debate)).end_game).toMatchObject({ title: "Mine, in public" });
    expect(await stands()).toEqual([undefined, undefined, true]);
  }, 300_000);
});

/* ----------------------------------------------------------------- a version the page's check did not let through, on the author's own page */

describe("a visitor's version the page's own check did not let through is not on the author's own page", () => {
  const ownPage = async (debate: Debate) =>
    (await asOwner(debate.author, () => new ServeRepository(request).readRunAnswerProjection(debate.root, { ownerRef: debate.author.ownerRef, legacyAskerId: null })))!;
  const REFUSED: Script = { title: "Refused loaf", ordinary: "Refused words." };
  /** A visitor's dig up to its version of the answer, which the page's sweep has not looked at. */
  const written = async (debate: Debate, script: Script, place: Place = {}, digger?: StoryEncryptedOwner): Promise<string> => {
    const { run } = await visitorStarts(debate, place, digger);
    const by = world(script);
    await settled(run, by);
    await advancePublicDig(by.composed.publicTree, run);
    const version = await versionBy(debate, run);
    expect(version.outcome).toBe("READY");
    return version.update_id;
  };
  /** The page's sweep decides against that version, as it stores that; what else it owes goes on the page. */
  const notLetThrough = async (debate: Debate, updateId: string, code = "REFUSED"): Promise<void> => {
    expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, "MAIN_ANSWER", code)).toBe("RECORDED");
    await pageSweep();
  };

  it.each([["an end game", publicEndGame(), "The good loaf"], ["no end game", null, "The good words."]] as const)(
    "refused, or never checked: the page serves the version before it, and no word of the refused one (%s)", async (_what, game, good) => {
      const debate = await published({ game });
      const standsAt = (answer: Awaited<ReturnType<typeof ownPage>>) => [answer.end_game?.title ?? answer.main_answer?.current?.segments[0]?.text, answer.main_answer?.history.length];
      // The first of all: the answer of the debate's own start stands.
      await notLetThrough(debate, await written(debate, REFUSED, { card: "w" }));
      const first = await ownPage(debate);
      expect(first).not.toHaveProperty("main_answer");
      await visitorDig(debate, world({ title: "The good loaf", ordinary: "The good words." }));
      expect(standsAt(await ownPage(debate))).toEqual([good, 1]);
      await notLetThrough(debate, await written(debate, REFUSED), "CHECK_UNAVAILABLE");
      const after = await ownPage(debate);
      expect(standsAt(after)).toEqual([good, 1]);
      expect(JSON.stringify(after)).not.toMatch(/refused (?:loaf|words)/iu);
      // Nothing is taken from the store: the page passes it over.
      expect((await versionsOf(debate)).map((row) => row.outcome)).toEqual(["READY", "READY", "READY"]);
    }, 300_000);

  it("a visitor's version written before the first private dig and let through after it does not reach the author's page", async () => {
    /** The late version waits, a private dig joins, and only then does the page's check let the version through. */
    const late = async (privately: (debate: Debate) => Promise<unknown>) => {
      const debate = await published();
      await visitorDig(debate, world({ title: "The early loaf" }));
      await written(debate, { title: "The late loaf" }, { card: "w" });
      const before = await ownPage(debate);
      expect([before.end_game?.title, before.main_answer?.history.length]).toEqual(["The early loaf", 1]);
      await privately(debate);
      await pageSweep();
      expect((await page(debate)).end_game).toMatchObject({ title: "The late loaf" });
      return { debate, before, after: await ownPage(debate) };
    };
    // A private dig that wrote an answer of its own: the visitor's is not among the earlier ones either.
    const wrote = await late((debate) => ownDig(debate, world({ title: "Only for me" })));
    expect([wrote.after.end_game?.title, wrote.after.main_answer?.history.length]).toEqual(["Only for me", 2]);
    // One that found nothing: the page stays word for word.
    const { debate: nothing, before, after } = await late(foundNothing);
    expect([after.end_game, after.main_answer, after.path_rewrites]).toEqual([before.end_game, before.main_answer, before.path_rewrites]);
    // The map cuts by the same time: the path that dig added is on the public page and not on the author's map.
    const since = (await asOwner(nothing.author, () => new PostgresOwnPageReader(request).standsSince(nothing.author.ownerRef, nothing.root)))!;
    const recordedAt = new Map((await new PostgresPublicDebateRunnerRepository(api).readPageUpdates(nothing.ref)).map((update) => [update.update_id, update.recorded_at]));
    const shown = await page(nothing);
    expect([ownerPublicChangesOf(shown).added_paths.length, ownerPublicChangesOf(shown, { since, recordedAt }).added_paths.length]).toEqual([1, 0]);
  }, 300_000);

  // The database gives nobody the text of a version older than the debate's last review step (0150's public_review_row_closed), its author neither, and
  // not again once the page is shown: the page falls back to the version before it. The author's private versions are no part of a review.
  it("the team holds the public page: a version its review closed, the author's own paid one too, falls back to the one before it, also once the page is back", async () => {
    const [alone, both] = [await published(), await published()];
    for (const debate of [alone, both]) await visitorDig(debate, world({ title: "Mine, in public" }), {}, debate.author);
    await ownDig(both, world({ title: "Only for me" }));
    const standsAt = async (debate: Debate) => { const answer = await ownPage(debate); return [answer.end_game?.title, answer.main_answer?.history.length]; };
    expect([await standsAt(alone), await standsAt(both)]).toEqual([["Mine, in public", 1], ["Only for me", 2]]);
    for (const step of ["HIDE", "REPUBLISH"] as const) {
      for (const debate of [alone, both]) await act(debate, step);
      expect([await standsAt(alone), await standsAt(both)], step).toEqual([[undefined, undefined], ["Only for me", 1]]);
      expect(((await application().readPublicDebate(both.ref))?.end_game as EndGame | undefined)?.title, step).toBe(step === "HIDE" ? undefined : "Mine, in public");
    }
  }, 300_000);

  it("a visitor's version falls back during a hold", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "The visitor's loaf" }));
    expect((await ownPage(debate)).end_game?.title).toBe("The visitor's loaf");
    for (const step of ["HIDE", "REPUBLISH"] as const) {
      await act(debate, step);
      const answer = await ownPage(debate);
      expect(answer, step).not.toHaveProperty("main_answer");
      expect(JSON.stringify(answer), step).not.toMatch(/visitor's loaf/iu);
    }
  }, 300_000);

  it.each([["an end game", publicEndGame()], ["no end game", null]] as const)("the author's own refused version shows on the author's page and nowhere else (%s)", async (_what, game) => {
    const debate = await published({ game });
    await visitorDig(debate, world({ title: "The good loaf", ordinary: "The good words." }));
    const update = await written(debate, REFUSED, {}, debate.author);
    const current = async () => { const answer = await ownPage(debate); return [answer.end_game?.title ?? answer.main_answer?.current?.segments[0]?.text, answer.main_answer?.history.length]; };
    const mine = [game === null ? "Refused words." : "Refused loaf", 2];
    // While it waits for the check, and once it is refused.
    expect(await current()).toEqual(mine);
    await notLetThrough(debate, update);
    expect(await current()).toEqual(mine);
    // Not the public page, no other account, and no visitor's dig.
    const said = /refused (?:loaf|words)/iu;
    expect(JSON.stringify(await page(debate))).not.toMatch(said);
    const stranger = await account();
    expect(await asOwner(stranger, () => new ServeRepository(request).readRunAnswerProjection(debate.root, { ownerRef: stranger.ownerRef, legacyAskerId: null }))).toBeNull();
    expect(JSON.stringify((await visitorStarts(debate)).material)).not.toMatch(said);
    // A private dig of theirs keeps the page as it stood, that version on it.
    const before = await ownPage(debate);
    await foundNothing(debate);
    const after = await ownPage(debate);
    expect([after.end_game, after.main_answer]).toEqual([before.end_game, before.main_answer]);
  }, 300_000);

  it.each([["", false], [", a newer visitor's text and answer shown in its place", true]] as const)("written on a visitor's waiting text before a release and checked after it, the page having refused that text meanwhile%s: the draft stands, and the page judges the author's version", async (_what, newer) => {
    const debate = await published({ game: null });
    const above = await visitorDig(debate, world({ title: "The dig above", line: "What the dig above found." }));
    await written(debate, { title: "Theirs", line: "The visitor's crumb.", ordinary: "The visitor's words." }, { under: { run: above.run, position: await placeUnder(debate, above.run, 0) } });
    const { run } = await visitorStarts(debate, { card: "w" }, debate.author);
    const before = world({ title: "Mine", ordinary: "My words on theirs.", checkEndGame: false });
    await asBeforeTheRule(async () => {
      await settled(run, before, {});
      await advancePublicDig(before.composed.publicTree, run);
    });
    expect(await versionBy(debate, run)).toBeUndefined();
    expect(JSON.stringify(before.sent.filter((packet) => contractOf(packet).startsWith("answer-update.")))).toContain("The visitor's crumb.");
    const [climbed] = await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update_turn WHERE run_id<>$1 AND parent_run_id=$2 AND climb_step > 0", [run, debate.root]);
    expect(await new PostgresPublicPageRepository(api).recordSkip(climbed!.update_id, debate.ref, "PATH", "REFUSED")).toBe("RECORDED");
    await pageSweep();
    if (newer) {
      const { run: another } = await visitorStarts(debate);
      const by = world({ title: "Newer", line: "A newer crumb.", ordinary: "The newer words." });
      await settled(another, by);
      await advancePublicDig(by.composed.publicTree, another);
      await pageSweep();
    }
    const after = world({ title: "Unused", ordinary: "Never written." });
    await advancePublicDig({ ...after.composed.publicTree, ...NEXT_RELEASE }, run);
    expect(after.answerCalls()).toEqual(["answer-update-check.v1"]);
    await notLetThrough(debate, (await versionBy(debate, run)).update_id);
    const answer = await ownPage(debate);
    expect(answer.main_answer?.current?.segments[0]?.text).toBe(newer ? "The newer words." : "The visitor's words.");
    for (const text of [JSON.stringify(answer), (await exported(debate)).text]) expect(text).not.toMatch(/My words on theirs|Never written/u);
  }, 600_000);

  it("still waiting for the check: passed over until the page shows it", async () => {
    const debate = await published();
    await written(debate, { title: "The waiting loaf" });
    expect(await ownPage(debate)).not.toHaveProperty("main_answer");
    await pageSweep();
    expect((await ownPage(debate)).end_game?.title).toBe("The waiting loaf");
  }, 300_000);

  it("what the page let through cannot be read: the version before stands, one line is logged, and a private version of the author's is served all the same", async () => {
    const debate = await published();
    await visitorDig(debate, world({ title: "The visitor's loaf" }));
    // The question about the page's check fails; everything else is read.
    const query = request.query.bind(request) as (...asked: readonly unknown[]) => Promise<unknown>;
    const reads = vi.spyOn(request, "query").mockImplementation((async (...asked: readonly unknown[]) => {
      if (typeof asked[0] === "string" && asked[0].includes("identity.read_public_debate_updates")) throw new Error("not read");
      return query(...asked);
    }) as never);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await ownPage(debate)).not.toHaveProperty("main_answer");
      expect(logged.mock.calls.filter(([line]) => String(line).includes("serve.page_check_unread"))).toHaveLength(1);
      await ownDig(debate, world({ title: "Only for me" }));
      expect((await ownPage(debate)).end_game?.title).toBe("Only for me");
    } finally {
      logged.mockRestore();
      reads.mockRestore();
    }
    expect((await ownPage(debate)).main_answer!.history).toHaveLength(2);
  }, 300_000);

  it("the author's own public version written from a visitor's waiting one: on their page only once the public page shows it, whatever became of the visitor's", async () => {
    const [lost, kept] = [await published(), await published()];
    const standsAt = async (debate: Debate) => { const answer = await ownPage(debate); return [answer.end_game?.title, answer.main_answer?.history.length]; };
    const refused = async (debate: Debate, updateId: string) => expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, "MAIN_ANSWER", "REFUSED")).toBe("RECORDED");
    const steps = new Map<Debate, Readonly<{ visitors: string; mine: string }>>();
    for (const debate of [lost, kept]) await visitorDig(debate, world({ title: "The good loaf" }));
    for (const debate of [lost, kept]) {
      const visitors = await written(debate, { title: "The visitor's waiting loaf" }, { card: "w" });
      const mine = await asBeforeTheRule(() => written(debate, { title: "Mine on theirs" }, {}, debate.author));
      expect((await rowsOf<{ base: string }>("SELECT based_on_update_id AS base FROM identity.main_answer_update WHERE update_id=$1", [mine]))[0]!.base).toBe(visitors);
      steps.set(debate, { visitors, mine });
      expect(await standsAt(debate), "the visitor's waits").toEqual(["The good loaf", 1]);
    }
    // One more of the author's on top of that one: the same text may have come through both.
    const again = await written(lost, { title: "Mine on mine" }, {}, lost.author);
    expect(await standsAt(lost)).toEqual(["The good loaf", 1]);
    for (const debate of [lost, kept]) {
      await refused(debate, steps.get(debate)!.visitors);
      expect(await standsAt(debate), "the visitor's is refused, the author's waits").toEqual(["The good loaf", 1]);
    }
    for (const updateId of [steps.get(lost)!.mine, again]) await refused(lost, updateId);
    await pageSweep();
    expect(await standsAt(lost)).toEqual(["The good loaf", 1]);
    expect((await exported(lost)).text).not.toMatch(/Mine on (?:theirs|mine)|visitor's waiting loaf/u);
    // Let through by the page's check: public, so the author's page has it too.
    expect((await page(kept)).end_game).toMatchObject({ title: "Mine on theirs" });
    expect(await standsAt(kept)).toEqual(["Mine on theirs", 2]);
  }, 300_000);

  /** A dig under a visitor's own, and the text it wrote on the debate's path from below. */
  const underAbove = async (debate: Debate, line = "What the dig above found."): Promise<Place> => {
    const above = await visitorDig(debate, world({ title: "The good loaf", line }));
    return { under: { run: above.run, position: await placeUnder(debate, above.run) } };
  };
  const climbedOf = async (run: string, parent: string): Promise<string> => (await rowsOf<{ update_id: string }>(
    "SELECT update_id FROM identity.path_update_turn WHERE run_id=$1 AND parent_run_id=$2 AND climb_step > 0", [run, parent]))[0]!.update_id;
  const runOf = async (debate: Debate, version: string): Promise<string> => (await versionsOf(debate)).find((row) => row.update_id === version)!.trigger_run_id;
  const refusedAs = async (debate: Debate, updateId: string, kind: "PATH" | "MAIN_ANSWER"): Promise<void> => {
    expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, kind, "REFUSED")).toBe("RECORDED");
  };

  it.each([["shown", true], ["not written, its check having given nothing usable", false]] as const)(
    "the author's own public version, written after a visitor's text of a path that the page refused, their version %s: off the author's page and out of their download until the page shows it", async (_what, hasVersion) => {
      const [lost, kept] = [await published(), await published()];
      for (const debate of [lost, kept]) {
        const { run } = await visitorStarts(debate, await underAbove(debate));
        const by = world({ title: "The visitor's loaf", line: "The visitor's refused crumb.", checkEndGame: hasVersion });
        await settled(run, by);
        await advancePublicDig(by.composed.publicTree, run);
        const mine = await asBeforeTheRule(() => written(debate, { title: "Mine on theirs" }, { card: "w" }, debate.author));
        // Every version there is, by whose: the dig above, the visitor's when it was written, the author's.
        expect((await versionsOf(debate)).filter((row) => row.outcome === "READY").map((row) => row.trigger_run_id === run ? "visitor's" : row.update_id === mine ? "author's" : "above"))
          .toEqual(["above", ...(hasVersion ? ["visitor's"] : []), "author's"]);
        await refusedAs(debate, await climbedOf(run, debate.root), "PATH");
        if (debate === lost) await notLetThrough(debate, mine);
        else await pageSweep();
      }
      expect((await ownPage(lost)).end_game?.title).toBe(hasVersion ? "The visitor's loaf" : "The good loaf");
      expect((await exported(lost)).text).not.toContain("Mine on theirs");
      expect((await ownPage(kept)).end_game?.title).toBe("Mine on theirs");
      expect((await exported(kept)).text).toContain("Mine on theirs");
    }, 300_000);

  it("a visitor's text of a path the page refused before the author's public dig began was read by nobody: the author's version is on their page and in their download at once and once refused, so is the one after it, and a private dig started then keeps both", async () => {
    const debate = await published({ objections: [OBJECTION] });
    const theirs = await runOf(debate, await written(debate, { title: "The visitor's loaf", line: "The visitor's refused crumb." }, await underAbove(debate)));
    await refusedAs(debate, await climbedOf(theirs, debate.root), "PATH");
    await pageSweep();
    expect((await ownPage(debate)).end_game?.title).toBe("The visitor's loaf");
    const second = async () => written(debate, { title: "My second loaf" }, { card: "o:0" }, debate.author);
    const first = await written(debate, { title: "My clean loaf" }, { card: "w" }, debate.author);
    const standsAt = async () => { const answer = await ownPage(debate); return [answer.end_game?.title, answer.main_answer?.history.length]; };
    expect(await standsAt(), "waiting").toEqual(["My clean loaf", 3]);
    await notLetThrough(debate, first);
    expect(await standsAt(), "refused").toEqual(["My clean loaf", 3]);
    const download = (await exported(debate)).text;
    expect(download).toContain("My clean loaf");
    expect(download).not.toMatch(/from_(?:un)?shown/u);
    await second();
    expect(await standsAt(), "the next one").toEqual(["My second loaf", 4]);
    // The page takes the second only after their private dig began: it was theirs already.
    await ownDig(debate, world({ title: "Only for me", line: PRIVATE_FIND }));
    await pageSweep();
    expect(await standsAt()).toEqual(["Only for me", 5]);
    expect((await page(debate)).end_game).toMatchObject({ title: "My second loaf" });
  }, 600_000);

  it("a visitor's text of a path that still waits takes the author's version written on it off their page, and it is back once the page shows that text, whatever the page says of the author's", async () => {
    const debate = await published({ objections: [OBJECTION] });
    await written(debate, { title: "The visitor's loaf", line: "The visitor's crumb." }, await underAbove(debate));
    const [mine, again] = [await asBeforeTheRule(() => written(debate, { title: "Mine on theirs" }, { card: "w" }, debate.author)), await written(debate, { title: "Mine on mine" }, { card: "o:0" }, debate.author)];
    for (const updateId of [mine, again]) await refusedAs(debate, updateId, "MAIN_ANSWER");
    expect((await ownPage(debate)).end_game?.title).toBe("The good loaf");
    await pageSweep();
    expect((await page(debate)).end_game).toMatchObject({ title: "The visitor's loaf" });
    expect((await ownPage(debate)).end_game?.title).toBe("Mine on mine");
    expect((await exported(debate)).text).toMatch(/Mine on theirs[\s\S]*Mine on mine/u);
  }, 600_000);

  // The author's dig hangs under a visitor's, so it reads that one's paths too, also the other one, where a third dig's text climbed: nothing on the debate's own
  // line shows it.
  it.each([["refused", "The visitor's loaf"], ["shown", "Mine under theirs"]] as const)(
    "three levels deep: the page refuses a text on the line of the visitor's dig the author dug under, and shows that dig's text and version on the debate: the author's own %s, and %s is on the author's page", async (mine, stands) => {
      const debate = await published();
      const first = await underAbove(debate);
      const second = await visitorDig(debate, world({ title: "The second loaf", line: "What the second dig found." }), first);
      const third = await written(debate, { title: "The visitor's loaf", line: "The visitor's refused crumb." }, { under: { run: second.run, position: await placeUnder(debate, second.run) } });
      const place = { under: { run: first.under!.run, position: await placeUnder(debate, first.under!.run, 1) } };
      const own = await asBeforeTheRule(() => written(debate, { title: "Mine under theirs", line: "My crumb under theirs." },
        place, debate.author));
      await refusedAs(debate, await climbedOf(await runOf(debate, third), first.under!.run), "PATH");
      if (mine === "refused") {
        await refusedAs(debate, own, "MAIN_ANSWER");
        await refusedAs(debate, await climbedOf(await runOf(debate, own), debate.root), "PATH");
      }
      await pageSweep();
      expect((await ownPage(debate)).end_game?.title).toBe(stands);
      const download = expect((await exported(debate)).versions.map((version) => JSON.stringify(version)).join("\n"));
      if (mine === "refused") download.not.toContain("Mine under theirs");
      else download.toContain("Mine under theirs");
      if (mine === "shown") return;
      // Their page lists a path's texts once a private dig of theirs is on it.
      await ownDig(debate, world({ title: "Only for me", line: "Only my own crumb." }));
      expect((await ownPage(debate)).path_rewrites?.paths.flatMap((path) => path.history.map((one) => "text" in one ? one.text.line : one.state))).toEqual(["Only my own crumb."]);
    }, 600_000);

  it("the author digs on a path of the public page, then privately on the same path: their page lists both texts in order, each at its dig's level; the public page and its reader get what they got", async () => {
    const debate = await published();
    const first = await visitorDig(debate, world({ title: "Mine for all", line: "Partly: mine, for everybody." }), {}, debate.author);
    const below = { under: { run: first.run, position: await placeUnder(debate, first.run) } };
    const second = await visitorDig(debate, world({ title: "Mine below", line: "Partly: mine, from below." }), below, debate.author);
    const visitors = await visitorDig(debate, world({ title: "Theirs", line: "Partly: theirs, for everybody." }));
    const before = await page(debate);
    const mine = await ownDig(debate, world({ title: "Only for me", line: "Partly: only for me." }));
    const answer = await ownPage(debate);
    expect(answer.path_rewrites?.paths.map((path) => [path.position_ref, path.history.map((one) => [one.dig_run_id, one.dig_level, one.cause ?? "DIG", "text" in one ? one.text.line : one.state])]))
      .toEqual([[debate.position, [[first.run, 1, "DIG", "Partly: mine, for everybody."], [second.run, 2, "CHILD_PATH", "Partly: mine, from below."], [mine, 1, "DIG", "Partly: only for me."]]]]);
    expect(answer.path_rewrites!.paths[0]!.current?.line).toBe("Partly: only for me.");
    // A visitor's row is not in this list, on the page and in the download, whose login sees that person's run.
    expect(JSON.stringify(answer.path_rewrites)).not.toContain("theirs, for everybody");
    const download = await exported(debate);
    expect(download.lists).toEqual([["Partly: mine, for everybody.", "Partly: mine, from below.", "Partly: only for me."]]);
    expect(download.text).not.toContain("theirs, for everybody");
    expect(await page(debate)).toEqual(before);
    expect(JSON.stringify(before)).not.toMatch(/dig_level|path_rewrites/u);
    // Nobody else reads this list at all.
    for (const who of [visitors.who, await account()]) {
      expect(await asOwner(who, () => new ServeRepository(request).readRunAnswerProjection(debate.root, { ownerRef: who.ownerRef, legacyAskerId: null }))).toBeNull();
    }
  }, 600_000);

  /** The texts of its list, each path's in order; what is not finished by its state. */
  function linesOf(answer: Pick<Awaited<ReturnType<typeof ownPage>>, "path_rewrites">): readonly string[] {
    return answer.path_rewrites?.paths.flatMap((path) => path.history.map((one) => "text" in one ? one.text.line : one.state)) ?? [];
  }

  it.each(["PARTLY_HELD", "FELL"] as const)("a visitor's shown text between the author's public dig and their private ones made something else of the path (%s): their list starts after it, and holds no word of it", async (fate) => {
    const debate = await published();
    await visitorDig(debate, world({ title: "Mine for all", line: "Yes: mine, for everybody.", fate: "HELD_UP" }), {}, debate.author);
    await visitorDig(debate, world({ title: "Theirs", line: "No more: theirs, for everybody.", fate }));
    const before = await page(debate);
    expect(JSON.stringify(before)).toContain("theirs, for everybody");
    await ownDig(debate, world({ title: "Only for me", line: "Yes: only for me.", fate: "HELD_UP" }));
    expect(linesOf(await ownPage(debate))).toEqual(["Yes: only for me."]);
    await ownDig(debate, world({ title: "Once more", line: "Partly: once more, only for me." }));
    const answer = await ownPage(debate);
    expect(linesOf(answer)).toEqual(["Yes: only for me.", "Partly: once more, only for me."]);
    expect(answer.path_rewrites!.paths[0]!.current?.line).toBe("Partly: once more, only for me.");
    expect(JSON.stringify(answer.path_rewrites)).not.toContain("theirs, for everybody");
    const download = await exported(debate);
    expect(download.lists).toEqual([linesOf(answer)]);
    expect(download.text).not.toContain("theirs, for everybody");
    expect(await page(debate)).toEqual(before);
  }, 600_000);

  it.each(["a visitor's", "the author's own private"] as const)("%s dig between two of the author's made something else of the path, and is deleted: their list starts after it", async (whose) => {
    const debate = await published();
    await visitorDig(debate, world({ title: "Mine for all", line: "Yes: mine, for everybody.", fate: "HELD_UP" }), {}, debate.author);
    const between = world({ title: "Between", line: "No more: what stood between.", fate: "FELL" });
    const run = whose === "a visitor's" ? (await visitorDig(debate, between)).run : await ownDig(debate, between);
    await ownDig(debate, world({ title: "Only for me", line: "Yes: only for me.", fate: "HELD_UP" }));
    await digErased(run);
    if (whose !== "a visitor's") for (const forget of ["dig_model", "investigation"]) await erasure.query(`SELECT identity.forget_erased_debate_${forget}($1)`, [run]);
    expect((await new PostgresTreeUpdateRunnerRepository(runner).readLine(debate.root))!.filter((row) => row.run_id === run)).toEqual([]);
    const answer = await ownPage(debate);
    expect(linesOf(answer)).toEqual(["Yes: only for me."]);
    expect(answer.path_rewrites!.paths[0]!.current?.line).toBe("Yes: only for me.");
    expect(JSON.stringify(answer.path_rewrites)).not.toContain("what stood between");
    expect((await exported(debate)).lists).toEqual([["Yes: only for me."]]);
  }, 600_000);

  it("the author's public dig whose own text failed and came out on a later attempt: their list holds it once, as it came out, and their private one after it", async () => {
    const debate = await published();
    const script: Script = { title: "Mine for all", line: "Partly: mine, on the second try.", checkOwn: false };
    const by = world(script);
    const { run } = await visitorDig(debate, by, {}, debate.author);
    const later = (hours: number) => () => new Date(Date.now() + hours * 60 * 60_000);
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(25) });
    script.checkOwn = true;
    expect(await new PostgresDigAttemptRunnerRepository(runner).open({ runId: run, step: "CONTRIBUTION", releaseKey: `list-${run}` })).toEqual({ outcome: "OPENED", attempt: 2 });
    for (const hours of [26, 27]) {
      await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: later(hours) });
      await pageSweep();
    }
    expect(await rowsOf("SELECT outcome FROM identity.path_update WHERE run_id=$1 ORDER BY recorded_at", [run])).toEqual([{ outcome: "FAILED" }, { outcome: "READY" }]);
    await ownDig(debate, world({ title: "Only for me", line: "Partly: only for me." }));
    expect(linesOf(await ownPage(debate))).toEqual(["Partly: mine, on the second try.", "Partly: only for me."]);
  }, 600_000);

  it("a visitor's waiting text beside the author's own shown one: the author's list holds theirs, and no word of the visitor's is in it or in the download", async () => {
    const debate = await published();
    const mine = await visitorDig(debate, world({ title: "Mine for all", line: "Partly: mine, for everybody." }), {}, debate.author);
    const visitors = await written(debate, { title: "Theirs, waiting", line: "Partly: theirs, waiting." }, { under: { run: mine.run, position: await placeUnder(debate, mine.run) } });
    const { trigger_run_id: theirs } = (await versionsOf(debate)).find((row) => row.update_id === visitors)!;
    expect(await rowsOf("SELECT path_update.outcome FROM identity.path_update_turn AS turn JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id WHERE turn.run_id=$1 AND turn.parent_run_id=$2",
      [theirs, debate.root])).toEqual([{ outcome: "READY" }]);
    // Their page lists a path's texts once a private dig of theirs is on it; that one was not written on the waiting text.
    await ownDig(debate, world({ title: "Only for me", line: "Partly: only for me." }));
    const answer = await ownPage(debate);
    expect(linesOf(answer)).toEqual(["Partly: mine, for everybody.", "Partly: only for me."]);
    expect(JSON.stringify(answer)).not.toMatch(/theirs, waiting/iu);
    const download = await exported(debate);
    expect(download.lists).toEqual([linesOf(answer)]);
    expect(download.text).not.toMatch(/theirs, waiting/iu);
  }, 600_000);

  it("a dig of the author's caught between a level and its answer by a release: the answer names the level that says nothing, and both wait for the page's check", async () => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }));
    const under = { under: { run: above.run, position: await placeUnder(debate, above.run) } };
    const version = await written(debate, { title: "Theirs, waiting", line: "Partly: theirs, waiting." }, under);
    const { trigger_run_id: theirs } = (await versionsOf(debate)).find((row) => row.update_id === version)!;
    const levelOn = async (run: string) => (await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update_turn WHERE run_id=$1 AND parent_run_id=$2", [run, debate.root]))[0]!.update_id;
    const { run } = await visitorStarts(debate, under, debate.author);
    // The release before gives the dig the waiting text, writes its level with neither sign, and is stopped before the answer.
    const old = world({ title: "Never written", line: "Partly: mine on theirs.", meanwhile: async (contract) => {
      if (/^(?:end-game\.|answer-update)/u.test(contract)) throw new Error("the release goes up here");
    } });
    await asBeforeTheRule(() => signedOrNot(false, async () => {
      await settled(run, old, {});
      await advancePublicDig(old.composed.publicTree, run);
    }));
    expect(JSON.stringify(old.sent)).toContain("theirs, waiting");
    expect(await rowsOf("SELECT outcome FROM identity.path_update WHERE update_id=$1", [await levelOn(run)])).toEqual([{ outcome: "READY" }]);
    expect((await versionsOf(debate)).filter((row) => row.trigger_run_id === run)).toEqual([]);
    for (const [id, kind] of [[await levelOn(theirs), "PATH"], [version, "MAIN_ANSWER"]] as const) {
      expect(await new PostgresPublicPageRepository(api).recordSkip(id, debate.ref, kind, "REFUSED")).toBe("RECORDED");
    }
    const by = world({ title: "Mine on theirs" });
    await advancePublicDig(by.composed.publicTree, run);
    expect(JSON.stringify(by.sent)).toContain("mine on theirs");
    expect((await versionBy(debate, run)).outcome).toBe("READY");
    const seen = await ownPage(debate);
    expect(seen.end_game?.title).toBe("The dig above");
    const download = await exported(debate);
    expect(JSON.stringify([seen, download.versions, download.lists])).not.toMatch(/mine on theirs|theirs, waiting/iu);
    expect(download.text).not.toMatch(/theirs, waiting/iu);
    // The page takes both: they are the author's own page's too.
    await pageSweep();
    expect((await ownPage(debate)).end_game?.title).toBe("Mine on theirs");
  }, 600_000);

  // The same for a path's text, which only a dig under another dig's path can bring there unchecked: it climbed up from below.
  it.each([["and says nothing of what it was written on is off their page, whatever became of the visitor's, unless the public page showed it", false],
    ["and says that the page showed all it was written on is on their page at once", true]] as const)("the author's own text of a path that climbed there on top of a visitor's waiting one %s", async (_what, signed) => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }));
    const under = { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } };
    /** A dig under that dig, up to its version of the answer, with its text on the debate's own path, which the page's sweep has not looked at. */
    const climbedBy = async (line: string, digger?: StoryEncryptedOwner): Promise<Readonly<{ run: string; updateId: string }>> => {
      const version = await written(debate, { title: "From under a dig", line }, under, digger);
      const { trigger_run_id: run } = (await versionsOf(debate)).find((row) => row.update_id === version)!;
      const levels = await rowsOf<{ update_id: string; parent: string; outcome: string }>(`SELECT turn.update_id, turn.parent_run_id AS parent, path_update.outcome
        FROM identity.path_update_turn AS turn JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id WHERE turn.run_id=$1 AND turn.climb_step > 0`, [run]);
      expect(levels).toEqual([{ update_id: expect.any(String), parent: debate.root, outcome: "READY" }]);
      return { run, updateId: levels[0]!.update_id };
    };
    const linesOn = async () => (await ownPage(debate)).path_rewrites?.paths.flatMap((path) => path.history.map((one) => "text" in one ? one.text.line : one.state)) ?? [];
    const refused = async (updateId: string) => expect(await new PostgresPublicPageRepository(api).recordSkip(updateId, debate.ref, "PATH", "REFUSED")).toBe("RECORDED");
    const visitors = await climbedBy("Partly: theirs, waiting.");
    const mine = await signedOrNot(signed, () => climbedBy("Partly: mine on theirs.", debate.author));
    // One more of the author's on top of that one: the same words may have come through both.
    const again = await signedOrNot(signed, () => climbedBy("Partly: mine on mine.", debate.author));
    const stands = signed ? ["Partly: mine on theirs.", "Partly: mine on mine.", "Partly: only for me."] : ["Partly: only for me."];
    // Their page lists a path's texts once a private dig of theirs is on it.
    await ownDig(debate, world({ title: "Only for me", line: "Partly: only for me." }));
    expect(await linesOn(), "the visitor's waits").toEqual(stands);
    await refused(visitors.updateId);
    expect(await linesOn(), "the visitor's is refused, the author's wait").toEqual(stands);
    expect((await exported(debate)).text).not.toContain("theirs, waiting");
    await refused(mine.updateId);
    // What the rule is told of the page: the climbed texts it shows, never a dig's own rewrite, which it shows of every one of them.
    const shown = async () => [...(await asOwner(debate.author, () => new PostgresOwnPageReader(request).climbedShown([above, visitors, mine, again].map((one) => one.run)))).keys()];
    expect(await shown()).toEqual([]);
    await pageSweep();
    expect(await shown()).toEqual([climbedTextKey(again.run, debate.position)]);
    // Let through only after the private dig joined, it stays off a page that stands still, unless it stood there already.
    expect(await linesOn()).toEqual(stands);
  }, 600_000);

  // Code calls a text unchanged while under a fifth of its words differ: the page is never owed it (0250), so nothing ever checks those words.
  it.each([["the author's own on it says nothing of what it was written on: off their page", false], ["the author's own on it says that the page showed all it was written on: on their page at once", true]] as const)(
    "a visitor's climbed text that came out unchanged is never taken for shown, also when the page shows a text of that dig on a path of the same name; %s", async (_what, signed) => {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above", line: "Partly: the cold dough keeps its shape through a long slow rise overnight." }));
    const under = { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } };
    const settledUnder = async (line: string, digger?: StoryEncryptedOwner): Promise<Readonly<{ run: string; climbed: string }>> => {
      const { run } = await visitorStarts(debate, under, digger);
      const by = world({ title: "From under a dig", line });
      await settled(run, by);
      await advancePublicDig(by.composed.publicTree, run);
      const levels = await rowsOf<{ update_id: string }>("SELECT turn.update_id FROM identity.path_update_turn AS turn WHERE turn.run_id=$1 AND turn.climb_step > 0", [run]);
      expect(levels).toHaveLength(1);
      return { run, climbed: levels[0]!.update_id };
    };
    const theirs = await settledUnder("Partly: the stiff dough keeps its shape through a long slow rise overnight.");
    expect(await rowsOf("SELECT outcome, changed FROM identity.path_update WHERE update_id=$1", [theirs.climbed])).toEqual([{ outcome: "READY", changed: false }]);
    await pageSweep();
    // The page takes a text of that dig from another level, whose path has the name of the debate's own.
    const [copy] = await rowsOf<{ content: CryptoEnvelope }>("SELECT content_ciphertext AS content FROM identity.public_debate_update WHERE publication_ref=$1 AND dig_run_id=$2 AND kind='PATH' ORDER BY update_seq LIMIT 1", [debate.ref, theirs.run]);
    expect(await new PostgresPublicDebateRunnerRepository(api).recordPageUpdate({ updateId: randomUUID(), publicationRef: debate.ref, kind: "PATH", positionRef: debate.position, digRunId: theirs.run, content: copy!.content })).toMatchObject({ outcome: "RECORDED" });
    expect([...(await asOwner(debate.author, () => new PostgresOwnPageReader(request).climbedShown([theirs.run]))).keys()]).toEqual([climbedTextKey(theirs.run, debate.position)]);
    // The author's own text after it was written on what the page shows alone, and says so: theirs at once (the owner, 24 December 2026).
    const mine = await signedOrNot(signed, () => settledUnder("Partly: mine, on their stiff dough.", debate.author));
    expect(await rowsOf("SELECT outcome, changed FROM identity.path_update WHERE update_id=$1", [mine.climbed])).toEqual([{ outcome: "READY", changed: true }]);
    await ownDig(debate, world({ title: "Only for me", line: "Partly: only for me." }));
    const answer = await ownPage(debate);
    expect(answer.path_rewrites?.paths.map((path) => path.history.map((one) => "text" in one ? one.text.line : one.state))).toEqual([[...(signed ? ["Partly: mine, on their stiff dough."] : []), "Partly: only for me."]]);
    expect(JSON.stringify(answer).includes("stiff dough")).toBe(signed);
    expect(JSON.stringify(answer)).not.toContain("keeps its shape through");
    expect((await exported(debate)).text).not.toContain("keeps its shape through");
  }, 600_000);

  it.each((["refused", "waiting"] as const).flatMap((theirs) => ([["and written only on what the page shows: on their page at once", true], ["with nothing that says what it was written on: off their page until the public page shows it", false]] as const)
    .map(([what, signed]) => [theirs, what, signed] as const)))("the author's own public version stored after a visitor's %s one, %s", async (theirs, _what, signed) => {
    const debate = await published();
    await visitorDig(debate, world({ title: "The good loaf" }));
    const visitors = await written(debate, REFUSED, { card: "w" });
    if (theirs === "refused") await notLetThrough(debate, visitors);
    await signedOrNot(signed, () => written(debate, { title: "Mine after theirs" }, {}, debate.author));
    const standsAt = async () => { const answer = await ownPage(debate); return [answer.end_game?.title, answer.main_answer?.history.length]; };
    expect(await standsAt()).toEqual(signed ? ["Mine after theirs", 2] : ["The good loaf", 1]);
    const download = (await exported(debate)).text;
    expect(download.includes("Mine after theirs")).toBe(signed);
    expect(download).not.toMatch(/refused loaf|from_(?:un)?shown/iu);
    if (theirs === "waiting") return;
    await pageSweep();
    expect(await standsAt()).toEqual(["Mine after theirs", 2]);
  }, 300_000);

  it("the author's own refused version with no visitor's before it stands", async () => {
    const debate = await published();
    await notLetThrough(debate, await written(debate, REFUSED, {}, debate.author));
    const answer = await ownPage(debate);
    expect([answer.end_game?.title, answer.main_answer?.history.length]).toEqual(["Refused loaf", 1]);
  }, 300_000);

  /** The author's data download, whole: the stored rows on the export's own narrow login, the author's view on the API's ordinary one, as main.ts composes it. */
  /** `lists`: the paths' texts of the debate as each kept answer of it lists them, the author's own page's list, apart from the records beside it. */
  async function exported(debate: Debate): Promise<Readonly<{ text: string; versions: readonly Record<string, unknown>[]; lists: readonly (readonly string[])[] }>> {
    const [exportId, workerId] = [randomUUID(), randomUUID()];
    await database.pool.query(`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
      VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '1 minute')`, [exportId, debate.author.userId, debate.author.sessionId, workerId]);
    const ask = new PostgresAskApplication(request, {} as never, { releaseKey: TEST_RELEASE_KEY, registerVersion: 1 } as never, undefined, request, createTestAskAdmissionPoolFacades(request));
    const snapshot = await collectSnapshot({
      claim: { exportId, userId: debate.author.userId, ownerRef: debate.author.ownerRef, sessionId: debate.author.sessionId, locale: "en", requestedAt: new Date(), attempt: 1 }, workerId,
      source: new PostgresDataExportSource(logins!.loginPool("DATA_EXPORT_DATABASE_URL")),
      ownerView: new OwnerViewAdapter({ application: ask }, { exists: (run) => runKeys.exists(run) }, { readStates: async () => [] }, debate.author.sessionId),
      decrypt: { openPublicFlag: async () => { throw new Error("no report here"); }, openUserField: async () => "author@example.test", openRecord: () => "record", openSupport: async () => "support",
        openRunContent: runContentOpener(request), openRunRecords: runRecordsOpener(request) },
      now: () => new Date() });
    const files = readZip(buildArchive(snapshot, loadArchiveCatalog("en"), "https://site.example.test").zip).map((file) => [file.name, file.bytes.toString("utf8")] as const);
    const listed = (JSON.parse(files.find(([name]) => name === "debates.json")![1]) as { debates: { reference: string; main_answer_updates?: Record<string, unknown>[];
      answers?: { versions: { answer: Pick<Awaited<ReturnType<typeof ownPage>>, "path_rewrites"> }[] }[] }[] }).debates;
    const found = listed.find((one) => one.reference === debate.root)!;
    return { text: files.map((file) => file.join("\n")).join("\n"), versions: found.main_answer_updates ?? [],
      lists: (found.answers ?? []).flatMap((one) => one.versions.map(({ answer }) => linesOf(answer))) };
  }
  const said = (title: string): Script => ({ title: `${title} loaf`, ordinary: `${title} words.` });

  it.each([["an end game", publicEndGame()], ["no end game", null]] as const)(
    "the author's data download holds no word of a visitor's refused or waiting version, and holds their own refused one and what the page shows (%s)", async (_what, game) => {
      const debate = await published({ game });
      await visitorDig(debate, world(said("Shown")));
      await notLetThrough(debate, await written(debate, said("Mine refused"), {}, debate.author));
      const [refuser, waiter] = [await account(), await account()];
      await notLetThrough(debate, await written(debate, said("Theirs refused"), { card: "w" }, refuser), "CHECK_UNAVAILABLE");
      await written(debate, said("Theirs waiting"), {}, waiter);
      expect((await versionsOf(debate)).map((row) => row.outcome)).toEqual(["READY", "READY", "READY", "READY"]);
      const { text, versions } = await exported(debate);
      expect(text).not.toMatch(/theirs (?:refused|waiting)/iu);
      expect(versions.map((one) => one.answer_seq)).toEqual([1, 2]);
      expect(JSON.stringify(versions[0])).toMatch(/Shown (?:loaf|words)/u);
      expect(JSON.stringify(versions[1])).toMatch(/Mine refused (?:loaf|words)/u);
      // Nothing of the check, and nobody of the visitors: each version's columns are what they always were.
      for (const one of versions) expect(Object.keys(one).sort()).toEqual(["answer_seq", "content", "failure_code", "made_by_dig_reference", "outcome", "recorded_at", "trigger_kind"]);
      expect(text).not.toContain("CHECK_UNAVAILABLE");
      const visitors = (await versionsOf(debate)).map((row) => row.trigger_run_id);
      for (const who of [refuser, waiter]) for (const one of [who.ownerRef, who.userId, `name-${who.userId.slice(0, 8)}`]) expect(text).not.toContain(one);
      for (const run of [visitors[0]!, visitors[2]!, visitors[3]!]) expect(text).not.toContain(run);
    }, 300_000);

  it("a private dig on the debate: the download still lists the version the public page took after it, and the private one", async () => {
    const debate = await published();
    await ownDig(debate, world(said("Private")));
    await visitorDig(debate, world(said("Shown late")));
    const { versions } = await exported(debate);
    expect(versions.map((one) => /(Private|Shown late) loaf/u.exec(JSON.stringify(one))?.[1])).toEqual(["Private", "Shown late"]);
  }, 300_000);

  it("what the page let through cannot be read: the download leaves out every visitor's version and keeps the author's own", async () => {
    const debate = await published();
    await visitorDig(debate, world(said("Mine")), {}, debate.author);
    await visitorDig(debate, world(said("Shown")));
    const failing = (what: string) => {
      const query = request.query.bind(request) as (...asked: readonly unknown[]) => Promise<unknown>;
      return vi.spyOn(request, "query").mockImplementation((async (...asked: readonly unknown[]) => {
        if (typeof asked[0] === "string" && asked[0].includes(what)) throw new Error("not read");
        return query(...asked);
      }) as never);
    };
    const reads = failing("identity.read_public_debate_updates");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { text, versions } = await exported(debate);
      expect(text).not.toMatch(/Shown (?:loaf|words)/u);
      expect(versions.map((one) => one.answer_seq)).toEqual([1]);
      expect(JSON.stringify(versions)).toContain("Mine loaf");
    } finally {
      logged.mockRestore();
      reads.mockRestore();
    }
    expect((await asOwner(debate.author, () => new ServeRepository(request).readExportableVersions(debate.root, { ownerRef: debate.author.ownerRef, legacyAskerId: null }))).size).toBe(2);
  }, 300_000);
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

describe("a page hidden while a dig's change waits above it (stage 1's repairs, Task 23)", () => {
  const levelsOf = (run: string) => rowsOf<{ outcome: string | null; failure_code: string | null }>(
    `SELECT path_update.outcome, path_update.failure_code FROM identity.path_update_turn AS turn LEFT JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id
      WHERE turn.run_id=$1 AND turn.climb_step > 0 ORDER BY turn.taken_at`, [run]);
  const [OPEN_TURN, WRITTEN, ENDED] = [{ outcome: null, failure_code: null }, { outcome: "READY", failure_code: null }, { outcome: "FAILED", failure_code: PAGE_REVIEWED }];
  const wait = { pollMs: 1, maxWaitMs: 3 };
  /** A public dig as the runner settles it, except that a turn behind another is given up on at once and left to the sweep, not after ten minutes. */
  const digBehind = async (debate: Debate, by: World, under: Place): Promise<string> => {
    const { run } = await visitorStarts(debate, under);
    const { workItemId } = await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
    const publicDig = publicDigOnSettle({ ...by.composed.publicTree, wait }, () => by.composed.settings);
    expect(await runDigPathRewrite({ ...by.composed.settings, publicDig, wait }, settledSnapshot(run, by, workItemId))).toBe(true);
    await swept(by);
    return run;
  };
  const swept = async (by: World, hours = 0): Promise<void> => {
    await pageSweep();
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, wait, now: () => new Date(Date.now() + hours * 60 * 60_000) });
    await pageSweep();
  };
  /** A dig under another visitor's dig, on the page, whose change waits on the debate's path: nobody could check it yet. */
  async function changeWaits(): Promise<Readonly<{ debate: Debate; run: string; script: Script; by: World; under: Place }>> {
    const debate = await published();
    const above = await visitorDig(debate, world({ title: "The dig above" }));
    const under = { under: { run: above.run, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref } };
    const script: Script = { title: "From under a dig", checkLevel: false };
    const by = world(script);
    const { run } = await visitorDig(debate, by, under);
    expect(await levelsOf(run)).toEqual([OPEN_TURN]);
    return { debate, run, script, by, under };
  }

  it("a dig that is still writing above is waited for, not ended", async () => {
    const { debate, run, script, by, under } = await changeWaits();
    // No level can be checked meanwhile, whoever's sweep comes to it.
    const theirs: Script = { title: "The dig after", checkLevel: false };
    const after = world(theirs);
    const next = await digBehind(debate, after, under);
    expect([await levelsOf(run), await levelsOf(next)]).toEqual([[OPEN_TURN], [OPEN_TURN]]);
    [script.checkLevel, theirs.checkLevel] = [true, true];
    // An hour on, so the wait after a failed check is over.
    await swept(by, 1);
    await swept(after, 1);
    expect([await levelsOf(run), await levelsOf(next)]).toEqual([[WRITTEN], [WRITTEN]]);
  }, 300_000);

  it("hidden while one dig's change waits above, then shown again: the next dig under the same path writes its change", async () => {
    const { debate, run, by, under } = await changeWaits();
    await act(debate, "HIDE");
    await swept(by);
    // While the page is hidden nothing is done.
    expect(await levelsOf(run)).toEqual([OPEN_TURN]);
    await act(debate, "REPUBLISH");
    const [bought, sent] = [await callsOf(run, "PATH_CLIMB"), by.sent.length];
    const next = await digBehind(debate, world({ title: "The dig after" }), under);
    expect(await levelsOf(next)).toEqual([WRITTEN]);
    expect((await versionBy(debate, next)).outcome).toBe("READY");
    // The turn left open ended with no text, and nothing was bought for it.
    expect(await levelsOf(run)).toEqual([ENDED]);
    expect([await callsOf(run, "PATH_CLIMB"), by.sent.length]).toEqual([bought, sent]);
  }, 300_000);

  it("the same for a private dig of the author's on that path", async () => {
    const { debate, run } = await changeWaits();
    await act(debate, "HIDE");
    await act(debate, "REPUBLISH");
    const by = world({ title: "Mine", line: PRIVATE_FIND });
    const mine = await ownDig(debate, { ...by, composed: { ...by.composed, settings: { ...by.composed.settings, wait } } });
    expect(await rowsOf("SELECT outcome FROM identity.path_rewrite WHERE run_id=$1", [mine])).toEqual([{ outcome: "READY" }]);
    expect(await levelsOf(run)).toEqual([ENDED]);
  }, 300_000);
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

/* ----------------------------------------------------------------- the team acts while a turn is being written (apps/runner/src/review-look.ts) */

const LOOK_LIMIT_MS = 60_000;
/** A path's text by an earlier visitor, which the team then takes off the page with the answer's first line: what a dig's AIs may be given no more. */
const TAKEN_OFF = "Taken off: a cold oven browns it.";
async function pageToReview(): Promise<Readonly<{ debate: Debate; above: string; take: () => Promise<void> }>> {
  const debate = await published();
  const above = await visitorDig(debate, world({ title: "The dig above", line: TAKEN_OFF }));
  const [row] = await rowsOf<{ update_id: string }>("SELECT update_id FROM identity.path_update WHERE run_id=$1 AND outcome LIKE 'READY%'", [above.run]);
  const take = async (): Promise<void> => {
    await act(debate, "HIDE");
    await act(debate, "CORRECT", { kind: "SNAPSHOT", id: debate.ref, pointer: "/answer/summary_segments/0/text", text: "Corrected words" });
    await act(debate, "CORRECT", { kind: "UPDATE", id: row!.update_id, pointer: "/line", text: "Corrected line." });
    await act(debate, "REPUBLISH");
  };
  return { debate, above: above.run, take };
}
/** The world in which `acts` runs once, while the first call of `during` is being answered. `after`: the calls sent since; `gone`: of the words taken off, those that call was given. */
function actedDuring(during: string, script: Script, acts: () => Promise<unknown>) {
  let at: number | null = null;
  const by: World = world({ ...script, meanwhile: async (contract) => {
    if (at !== null || contract !== during) return;
    at = by.sent.length;
    await acts();
  } });
  const after = () => by.sent.slice(at ?? by.sent.length).map(contractOf);
  const gone = (): readonly string[] => at === null ? [] : [TAKEN_OFF, ...HIDDEN].filter((words) => JSON.stringify(by.sent[at! - 1]).includes(words));
  return { by, after, gone, holding: () => by.sent.slice(at ?? by.sent.length).filter((packet) => gone().some((words) => JSON.stringify(packet).includes(words))).map(contractOf) };
}
const rowsWrittenBy = (run: string) => rowsOf<{ step: number; outcome: string | null; failure_code: string | null; kept: boolean }>(
  `SELECT turn.climb_step::int AS step, path_update.outcome, path_update.failure_code, path_update.content_ciphertext IS NOT NULL AS kept FROM identity.path_update_turn AS turn
     LEFT JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id WHERE turn.run_id=$1 ORDER BY turn.taken_at`, [run]);

describe("the team takes words off the page while a turn of a visitor's dig is being written", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const outcomeOf = async (run: string) => (await new PostgresPublicDebateRunnerRepository(runner).readContribution(run))!.outcome;
  const DROPPED = { outcome: "FAILED", failure_code: PAGE_REVIEWED, kept: false };

  it("nothing taken: the calls of a dig under a dig, one of each", async () => {
    const { debate, above } = await pageToReview();
    const by = world({ title: "Nothing taken" });
    const under = { run: above, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
    const { run } = await visitorDig(debate, by, { under });
    expect(by.sent.map(contractOf).filter((contract) => contract !== "public.dig-check.v1")).toEqual([TEXT_WRITE, OWN_CHECK, LEVEL_WRITE, LEVEL_CHECK, WRITE, CHECK]);
    expect((await rowsWrittenBy(run)).map((row) => [row.step, row.outcome])).toEqual([[0, "READY"], [1, "READY"]]);
    expect(by.logged.join("\n")).not.toContain("PUBLIC_DIG_PAGE_REVIEWED");
  }, LOOK_LIMIT_MS);

  it.each([["the text is written", TEXT_WRITE, {}], ["the text is checked, the reply unreadable", OWN_CHECK, { checkOwn: false }], ["the text is checked", OWN_CHECK, {}]] as const)(
    "its own rewrite, while %s: no later call is made, nothing of it is kept, and the path is free for the next dig", async (_when, during, script) => {
      const { debate, take } = await pageToReview();
      const { by, after, gone, holding } = actedDuring(during, { title: "Never written", ...script }, take);
      const { run } = await visitorDig(debate, by);
      expect(gone()).toContain(TAKEN_OFF);
      expect([after(), holding()]).toEqual([[], []]);
      expect(await rowsWrittenBy(run)).toEqual([{ step: 0, ...DROPPED }]);
      expect(await outcomeOf(run)).toBe("UNAVAILABLE");
      expect(by.logged.join("\n")).toContain("PUBLIC_DIG_PAGE_REVIEWED");
      for (const words of gone()) expect(JSON.stringify(await page(debate)), words).not.toContain(words);
      const next = world({ title: "The dig after" });
      const later = await visitorDig(debate, next);
      expect((await rowsWrittenBy(later.run)).map((row) => row.outcome)).toEqual(["READY"]);
      expect(JSON.stringify(next.sent)).not.toContain(TAKEN_OFF);
    }, LOOK_LIMIT_MS);

  it.each([["is written", LEVEL_WRITE, {}], ["is checked, the reply unreadable", LEVEL_CHECK, { checkLevel: false }]] as const)(
    "the level above, while it %s: no later call is made, and neither it nor the answer is written", async (_when, during, script) => {
      const { debate, above, take } = await pageToReview();
      const { by, after, gone, holding } = actedDuring(during, { title: "Never written", ...script }, take);
      const versions = await versionsOf(debate);
      const under = { run: above, position: (await page(debate)).contributions!.find((one) => one.own_rewrite === true)!.dig_paths![0]!.position_ref };
      const { run } = await visitorDig(debate, by, { under });
      expect(gone()).toContain(TAKEN_OFF);
      expect([after(), holding()]).toEqual([[], []]);
      expect((await rowsWrittenBy(run)).at(-1)).toEqual({ step: 1, ...DROPPED });
      expect(await versionsOf(debate)).toEqual(versions);
    }, LOOK_LIMIT_MS);

  it.each([["is written", WRITE, {}], ["is checked, the reply unreadable", CHECK, { checkEndGame: false }]] as const)(
    "the whole answer, while it %s: no later call is made, and neither its text nor its parts are kept", async (_when, during, script) => {
      const { debate, take } = await pageToReview();
      const { by, after, gone, holding } = actedDuring(during, { title: "Never written", ...script }, take);
      const parts = await partsOf(debate.root);
      const { run } = await visitorDig(debate, by);
      expect(gone()).not.toEqual([]);
      expect([after(), holding()]).toEqual([[], []]);
      expect(await versionBy(debate, run)).toMatchObject({ outcome: "FAILED", failure_code: PAGE_REVIEWED });
      expect(await rowsOf("SELECT 1 FROM identity.main_answer_update WHERE trigger_run_id=$1 AND content_ciphertext IS NOT NULL", [run])).toEqual([]);
      expect(await partsOf(debate.root)).toEqual(parts);
    }, LOOK_LIMIT_MS);

  // The page's one check of the dig's own text, a step after its writing: one call for each kind of text, each given the path's text from before.
  const DIG_CHECK = "public.dig-check.v1";
  const verdictsOf = (run: string) => rowsOf("SELECT round, verdict FROM dig_check.verdict WHERE dig_run_id=$1", [run]);
  const checkedParts = (by: World) => by.sent.filter((packet) => contractOf(packet) === DIG_CHECK).map((packet) => fieldsOf(packet).get("part"));

  it("nothing taken: the page's one check asks one call for each kind of text, and the dig goes on the page", async () => {
    const { debate } = await pageToReview();
    const by = world({ title: "Checked whole" });
    const { run } = await visitorDig(debate, by);
    expect([checkedParts(by).length, new Set(checkedParts(by)).size]).toEqual([2, 2]);
    expect([await verdictsOf(run), await outcomeOf(run)]).toEqual([[{ round: 1, verdict: "ALLOWED" }], "ALLOWED"]);
  }, LOOK_LIMIT_MS);

  it.each([["answers its first call", {}], ["gives a reply nobody can read", { noDigCheck: () => true }]] as const)(
    "the page's one check, while an AI %s: no later call of it is made, no verdict is kept, and nothing goes on the page or is asked again", async (_when, script) => {
      const { debate, take } = await pageToReview();
      const { by, after, gone, holding } = actedDuring(DIG_CHECK, { title: "Never on the page", line: "Only this dig says it.", ...script }, take);
      const { run } = await visitorDig(debate, by);
      expect(gone()).toContain(TAKEN_OFF);
      expect([after(), holding()]).toEqual([[], []]);
      expect([await verdictsOf(run), await outcomeOf(run)]).toEqual([[], "UNAVAILABLE"]);
      expect(await callsOf(run, "CONTRIBUTION_CHECK")).toBe(1);
      await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: () => new Date(Date.now() + 25 * 60 * 60_000) });
      await pageSweep();
      expect(after()).toEqual([]);
      expect(JSON.stringify(await page(debate))).not.toContain("Only this dig says it.");
      const later = await visitorDig(debate, world({ title: "The dig after" }));
      expect(await outcomeOf(later.run)).toBe("ALLOWED");
    }, LOOK_LIMIT_MS);

  it("the look fails between two calls of the page's one check: no verdict, and the next try asks only the kind of text not answered yet", async () => {
    const debate = await published();
    const { by, after } = actedDuring(DIG_CHECK, { title: "Checked in two tries" }, async () => {
      vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readContribution").mockRejectedValueOnce(Object.assign(new Error("connection lost"), { code: "08006" }));
    });
    const { run } = await visitorStarts(debate);
    await settled(run, by, {});
    expect(after()).toEqual([]);
    expect([await verdictsOf(run), await outcomeOf(run)]).toEqual([[], null]);
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: () => new Date(Date.now() + 60 * 60_000) });
    expect([checkedParts(by).length, new Set(checkedParts(by)).size]).toEqual([2, 2]);
    expect(by.sent.map(contractOf).filter((contract) => contract === TEXT_WRITE || contract === OWN_CHECK)).toEqual([TEXT_WRITE, OWN_CHECK]);
    expect([await verdictsOf(run), await outcomeOf(run)]).toEqual([[{ round: 1, verdict: "ALLOWED" }], "ALLOWED"]);
  }, LOOK_LIMIT_MS);

  it("the look itself fails: the checker is not asked and nothing is stored; the next try asks the checker alone", async () => {
    const debate = await published();
    const { by, after } = actedDuring(TEXT_WRITE, { title: "Written once" }, async () => {
      vi.spyOn(PostgresPublicDebateRunnerRepository.prototype, "readContribution").mockRejectedValueOnce(Object.assign(new Error("connection lost"), { code: "08006" }));
    });
    const { run } = await visitorStarts(debate);
    await settled(run, by, {});
    expect(after()).toEqual([]);
    expect(await rowsWrittenBy(run)).toEqual([{ step: 0, outcome: null, failure_code: null, kept: false }]);
    await sweepPublicTree({ ...by.composed.publicTree, staleMs: 0, now: () => new Date(Date.now() + 60 * 60_000) });
    expect(by.sent.map(contractOf).filter((contract) => contract === TEXT_WRITE || contract === OWN_CHECK)).toEqual([TEXT_WRITE, OWN_CHECK]);
    expect(await rowsWrittenBy(run)).toEqual([{ step: 0, outcome: "READY", failure_code: null, kept: true }]);
  }, LOOK_LIMIT_MS);
});

/* ----------------------------------------------------------------- a dig on a private copy */

describe("a dig on a person's private copy writes the copy's whole answer again", () => {
  const ports = () => privateCopyPortsOf({ offered: true, pool: request, systemTarget: api, readPublicDebate: (ref) => application().readPublicDebate(ref), readPublicDebateAsOf: (ref, asOf, added) => application().readPublicDebateAsOf(ref, asOf, added),
    readPublicPageForDig: (ref, view) => application().readPublicPageForDig(ref, view), isUnderReview: (ref) => application().isUnderReview(ref) });
  /** A dig kept private, as the asks route starts one, then settled; what its AIs read. */
  async function copyDig(who: StoryEncryptedOwner, debate: Debate, by: World, place: Readonly<{ card?: string; copyOfTheReleaseBefore?: boolean; marked?: true; under?: Readonly<{ run: string; position: string }>;
    /** The words of an open point, dug by the place the person's page of the copy gives it (before there is one: the public page), through the real admission (Task 31g). */ point?: string }> = {}): Promise<Readonly<{ run: string; material: PublicMaterial }>> {
    const run = randomUUID();
    const dug = place.point === undefined ? null : await pointAdmitted(who, debate, place.point);
    const card = dug !== null ? dug.card : place.card === undefined ? undefined : { place: place.card, text: CARD_TEXT };
    const positionRef = dug?.positionRef ?? place.under?.position ?? (place.card === undefined ? debate.position : publicAddedPathRefOf(place.card)!);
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
        ...(card === undefined ? {} : { card }), ...(dug?.openPoint === undefined ? {} : { openPoint: dug.openPoint }), log: (line) => { throw new Error(line); } })).toMatchObject({ outcome: "JOINED" });
    });
    const material = (await openHeldMaterial(runner, run))! as PublicMaterial;
    await settled(run, by, place.copyOfTheReleaseBefore === true ? {} : undefined);
    return { run, material };
  }
  /** The copy's page as its person opens it; null: there is no copy yet. */
  const copyShown = async (who: StoryEncryptedOwner, debate: Debate): Promise<PublicDebate | null> => {
    const read = await asOwner(who, () => privateCopyDebateOf(ports(), who.ownerRef, debate.ref));
    if (read.kind === "NOT_FOUND") return null;
    if (read.kind !== "DEBATE") throw new Error("the copy does not read");
    return read.debate;
  };
  // Without where a dig on each open point starts (Task 31g): only the copy's read says it, and no text of the copy is in it.
  const copyOf = async (who: StoryEncryptedOwner, debate: Debate): Promise<PublicDebate> => withoutOpenPlaces((await copyShown(who, debate))!);
  const openOf = (shown: PublicDebate | null): PageEndGame["open"] => (shown?.end_game as PageEndGame | undefined)?.open ?? [];
  async function pointAdmitted(who: StoryEncryptedOwner, debate: Debate, text: string): Promise<Extract<PublicDigAdmission, { kind: "ADMIT" }>> {
    const [copy, shown] = [await copyShown(who, debate), await application().readPublicDebate(debate.ref)];
    const item = openOf(copy ?? shown).find((one) => one.text === text)!;
    const admission = await admitPublicDig({ parent: { public_ref: debate.ref, places: [item.dig_place!], mode: "quick", keep_private: true }, free: false }, { readPublicDebate: async () => shown,
      tree: new PostgresPublicTreeRepository(api), pageOpenPoints: true, readCopy: async () => copy });
    if (admission.kind !== "ADMIT") throw new Error(`not admitted: ${JSON.stringify(admission)}`);
    return admission;
  }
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

  const [YOLKS, SALT] = ["The yolk count is still argued.", "Nobody checked the salt."] as const;
  /** The open points of the copy's answer after a dig that settled one of them. */
  let afterItsDig: Readonly<{ dug: string; open: readonly string[] }> | null = null;
  it("an open point (Task 31g): of the page's answer, then of the copy's own, each to its end on the copy, under the name the server makes; no public check runs and the public page, its pieces and its report stay as they were", async () => {
    const [debate, bo] = [await published(), await account()];
    await reportOn(debate);
    const before = JSON.stringify(await application().readPublicDebate(debate.ref));
    const by = world({ title: "My own loaf", wouldChange: "A second loaf rested longer." });
    const first = await copyDig(bo, debate, by, { point: SALT });
    expect(first.material.card).toEqual({ place: publicOpenPointPlaceOf(SALT), text: SALT });
    expect((await answerOf(first.run)).map((row) => row.outcome)).toEqual(["READY"]);
    // The copy's answer is a version of its own now, and so are its points and their places.
    const shown = (await copyShown(bo, debate))!;
    const [version] = await answerOf(first.run);
    const mine = openOf(shown).findIndex((item) => item.text.startsWith("Rest it as long as it needs"));
    expect(openOf(shown)[mine]!.dig_place).toBe(`eg:${version!.update_id}:${String(mine)}`);
    expect(shown.contributions!.map((one) => one.position_ref)).toEqual([publicAddedPathRefOf(publicOpenPointPlaceOf(SALT))]);
    const text = openOf(shown)[mine]!.text;
    const next = world({ title: "My second loaf", wouldChange: "A second loaf rested longer." });
    const second = await copyDig(bo, debate, next, { point: text });
    // What the dig starts from is that answer, its places in the notebook beside it, for the runner alone.
    expect(publicEndGameOf(second.material.end_game_base!.end_game as EndGame)).toEqual(withoutOpenPlaces(shown).end_game);
    expect([second.material.card?.text, second.material.open_point?.text].filter((one) => one !== undefined)).toEqual([text]);
    expect((await answerOf(second.run)).map((row) => row.outcome)).toEqual(["READY"]);
    const after = (await copyShown(bo, debate))!;
    expect(after.end_game).toMatchObject({ title: "My second loaf" });
    await sweeps(next);
    expect([...by.sent, ...next.sent].map(contractOf)).not.toContain("public.dig-check.v1");
    expect(JSON.stringify(await application().readPublicDebate(debate.ref))).toBe(before);
    expect([await versionsOf(debate), await partsOf(debate.root)]).toEqual([[], ["endgame:first", "notebook:first"]]);
    expect(await rowsOf("SELECT 1 FROM identity.public_contribution WHERE dig_run_id=ANY($1::uuid[])", [[first.run, second.run]])).toEqual([]);
    expect(JSON.stringify([first.material, second.material, by.sent, next.sent, after])).not.toContain(PRIVATE_POINT);
  }, 600_000);

  it("a dig on an open point of the copy's own answer that settles it: the reply names what it settled, leaves nothing of it open, and the answer is written and checked", async () => {
    // The page's notebook holds its open points as the publish writes them: a gap each, of no path.
    const gaps = [entry("N4", { kind: "GAP", status: "OPEN", text: YOLKS }), entry("N5", { kind: "GAP", status: "NOT_ARGUED", text: SALT })];
    const [debate, bo] = [await published({ more: gaps }), await account()];
    // Another dig first, so that the answer dug from is the copy's own, with its points' places in the notebook.
    const { run: first } = await copyDig(bo, debate, world({ title: "My own loaf" }), { card: "w" });
    const [version] = await answerOf(first);
    const listed = openOf(await copyShown(bo, debate)).map((item) => item.text);
    expect(listed).toEqual([YOLKS, SALT]);
    const settles = "Fourteen yolks hold a kilo of flour.";
    const by = world({ title: "My settled loaf", items: adds("Yolks: 14"), fate: "HELD_UP", settles });
    const { run, material } = await copyDig(bo, debate, by, { point: YOLKS, marked: true });
    expect(material.card).toEqual({ place: publicOpenPointPlaceOf(YOLKS), text: YOLKS });
    expect((material.end_game_base!.end_game as EndGame).open[0]).toMatchObject({ text: YOLKS, dig: { ref: "N4", path_id: null } });
    // What it settled was kept: the answer was written, and checked, from a notebook that says so on the path the point became. No line is still open.
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    const given = JSON.parse(by.written().get("notebook")!) as ReadonlyArray<{ text: string }>;
    expect(given.map((one) => one.text)).toEqual(expect.arrayContaining([YOLKS, "Yolks: 14"]));
    expect(by.sent.some((packet) => contractOf(packet).startsWith("path-rewrite.checker.") && JSON.stringify(packet).includes(settles))).toBe(true);
    const ends = await answerOf(run);
    expect([ends.map((row) => row.outcome), ends[0]!.update_id === version!.update_id]).toEqual([["READY"], false]);
    const after = (await copyShown(bo, debate))!.end_game as PageEndGame;
    expect(after).toMatchObject({ title: "My settled loaf" });
    const lines = after.parts.flatMap((part) => part.lines);
    expect(lines.map((line) => line.text)).toContain("Yolks: 14");
    expect(lines.map((line) => line.state)).not.toContain("STILL_OPEN");
    afterItsDig = { dug: YOLKS, open: after.open.map((item) => item.text) };
    // The other point, which no dig touched, is listed whatever becomes of this one.
    expect(afterItsDig.open).toContain(SALT);
  }, 600_000);

  it("and the copy's answer lists the point it settled no more", () => {
    expect(afterItsDig).not.toBeNull();
    expect(afterItsDig!.open).not.toContain(afterItsDig!.dug);
  });

  it("the copy: what only the reply of the whole answer says is settled closes no point; no line of it is marked as changed", async () => {
    const [debate, bo] = [await published({ more: [entry("N4", { kind: "GAP", status: "OPEN", text: YOLKS })] }), await account()];
    const { run } = await copyDig(bo, debate, world({ title: "My open loaf", items: adds("Yolks: 14"), fate: "HELD_UP", replySettles: "Fourteen yolks hold a kilo of flour." }), { point: YOLKS, marked: true });
    const [row] = await answerOf(run);
    expect(row!.outcome).toBe("READY");
    expect(openOf(await copyShown(bo, debate)).map((item) => item.text)).toContain(YOLKS);
    const [endGame, notebook] = [(await results().readEndGame(run, row!.update_id))!, (await results().readNotebook(run, row!.update_id))!];
    expect(notebook.entries.find((one) => one.ref === "N4")).toMatchObject({ status: "OPEN" });
    expect(JSON.stringify(endGame)).not.toContain('"changed"');
  }, 600_000);

  it("the copy: a dig that settles an open point by confirming what its path already says closes it there, by the calls any dig makes; another pass buys nothing; one that settles nothing writes no answer", async () => {
    const [debate, bo, ana] = [await published(CRUSTED), await account(), await account()];
    const before = JSON.stringify(await page(debate));
    const by = confirming("My confirmed loaf");
    const { run, material } = await copyDig(bo, debate, by, { point: CRUST, marked: true });
    expect(material.open_point).toEqual({ text: CRUST, path_id: debate.position });
    const [row, ...others] = await answerOf(run);
    expect([row!.outcome, others]).toEqual(["READY", []]);
    expect((await copyShown(bo, debate))!.end_game).toMatchObject({ title: "My confirmed loaf" });
    expect(openOf(await copyShown(bo, debate)).map((item) => item.text)).toEqual([SALT]);
    expect((await results().readNotebook(run, row!.update_id))!.entries.find((one) => one.text === CRUST)).toMatchObject({ ref: "N4", status: "ARGUED" });
    expect([by.answerCalls(), await callsOf(run, "ANSWER_UPDATE")]).toEqual([[WRITE, CHECK], 2]);
    const bought = by.sent.length;
    await advanceHeldDig(by.composed.publicTree, run);
    await sweepHeldCopies({ ...by.composed.publicTree, staleMs: 0 });
    expect([by.sent.length, (await answerOf(run)).length, (await endsOf(run)).map((end) => end.outcome)]).toEqual([bought, 1, ["WRITTEN"]]);

    const nothing = confirming("Never written", { settles: undefined as never });
    const { run: idle } = await copyDig(ana, debate, nothing, { point: CRUST, marked: true });
    expect([nothing.answerCalls(), await answerOf(idle), (await endsOf(idle)).map((end) => end.outcome)]).toEqual([[], [], ["WRITTEN"]]);
    expect(openOf(await copyShown(ana, debate)).map((item) => item.text)).toEqual([CRUST, SALT]);
    expect(JSON.stringify(await page(debate))).toBe(before);
  }, 600_000);

  // The join of 25 Dec 2026, case 6.
  it("the copy: one half of a question three paths answer in two ways: that half is closed, the other stays open and can be dug, and no line is marked", async () => {
    const [debate, bo] = [await published(HALVED), await account()];
    const { run } = await copyDig(bo, debate, halving("My weighed loaf"), { point: HALVES[0], marked: true });
    const [row] = await answerOf(run);
    const shown = (await copyShown(bo, debate))!.end_game as PageEndGame;
    expect([row!.outcome, shown.title]).toEqual(["READY", "My weighed loaf"]);
    expect(shown.open.filter((item) => item.mark !== "SETTLED_LEFT_OUT").map((item) => [item.text, item.mark, item.dig_place !== undefined])).toEqual([[HALVES[1], "NOT_CHECKED", true]]);
    const [endGame, notebook] = [(await results().readEndGame(run, row!.update_id))!, (await results().readNotebook(run, row!.update_id))!];
    expect(["N4", "N5"].map((ref) => notebook.entries.find((one) => one.ref === ref)!.status)).toEqual(["ARGUED", "NOT_ARGUED"]);
    expect(JSON.stringify(endGame)).not.toContain('"changed"');
  }, 600_000);

  const againOf = (who: StoryEncryptedOwner, debate: Debate, run: string) => asOwner(who, () => privateCopyRetry(ports(), { ownerRef: who.ownerRef, publicationRef: debate.ref, runId: run, now: new Date() }));
  const endsOf = (run: string) => rowsOf<{ outcome: string; failure_code: string | null }>("SELECT outcome, failure_code FROM held_copy.dig_end WHERE run_id=$1 ORDER BY round", [run]);

  it.each([["is closed", undefined], ["is gone and another is listed", "A second loaf rested longer."]] as const)("a dig on an open point that stopped is continued on the copy after that point %s on the public page: on the words it was started on, what was paid is not bought again, and nothing the page took since is in it", async (_what, wouldChange) => {
    const [debate, bo] = [await published(), await account()];
    const by = world({ title: "Never written", checkOwn: false });
    const { run, material } = await copyDig(bo, debate, by, { point: SALT });
    // Its checker cannot answer, and the try is given up.
    await advanceHeldDig({ ...by.composed.publicTree, giveUpMs: 0 }, run);
    expect((await endsOf(run)).map((end) => end.outcome)).toEqual(["UNWRITTEN"]);
    await visitorDig(debate, world({ title: "The page moved on", ...(wouldChange === undefined ? {} : { wouldChange }) }));
    expect(openOf(await page(debate)).map((item) => item.text)).not.toContain(SALT);
    expect(openOf(await page(debate)).length > 0).toBe(wouldChange !== undefined);
    expect(await againOf(bo, debate, run)).toEqual({ state: "REOPENED" });
    const later = world({ title: "Mine, continued" });
    expect(await advanceHeldDig(later.composed.publicTree, run)).toBe("FINISHED");
    expect((await endsOf(run)).at(-1)).toEqual({ outcome: "WRITTEN", failure_code: null });
    expect((await openHeldMaterial(runner, run))!.card).toEqual(material.card);
    // Its own rewrite was written and paid for in the first try: only its check is asked again.
    expect([by.sent, later.sent].map((sent) => sent.filter((packet) => contractOf(packet) === TEXT_WRITE).length)).toEqual([1, 0]);
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: "Mine, continued" });
    expect(JSON.stringify([later.sent, await copyOf(bo, debate)])).not.toContain("The page moved on");
  }, 600_000);

  it("the team takes the point's words off the public page while the dig on it runs on the copy: no new turn is given them and the copy shows them nowhere; the dig, continued, ends with its own reason", async () => {
    const [debate, bo] = [await published(), await account()];
    let taken: number | null = null;
    const by: World = world({ title: "Never written", meanwhile: async (contract) => {
      if (taken !== null || contract !== TEXT_WRITE) return;
      taken = by.sent.length;
      await reviewed(debate, "CORRECT", { kind: "SNAPSHOT", id: debate.ref, pointer: "/answer/summary_segments/1/text", text: "Corrected words" });
    } });
    const { run } = await copyDig(bo, debate, by, { point: SALT });
    expect(taken).not.toBeNull();
    expect(JSON.stringify(by.sent[taken! - 1])).toContain(SALT);
    // The review is asked about before every packet of a turn (review-look.ts): the check of the text that was being written is never asked, and no other call has them.
    const holding = () => by.sent.slice(taken!).filter((packet) => JSON.stringify(packet).includes(SALT)).map(contractOf);
    expect(holding()).toEqual([]);
    expect(JSON.stringify(await page(debate))).not.toContain(SALT);
    await sweepHeldCopies({ ...by.composed.publicTree, staleMs: 0 });
    expect(await endsOf(run)).toEqual([{ outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_REVIEWED" }]);
    expect(await againOf(bo, debate, run)).toEqual({ state: "REOPENED" });
    const fresh = (await openHeldMaterial(runner, run))!;
    expect(fresh).not.toHaveProperty("card");
    expect(await advanceHeldDig(by.composed.publicTree, run)).toBe("ENDED_UNWRITTEN");
    expect((await endsOf(run)).at(-1)).toEqual({ outcome: "UNWRITTEN", failure_code: "HELD_COPY_CARD_UNREAD" });
    expect(holding()).toEqual([]);
    expect(JSON.stringify(fresh)).not.toContain(SALT);
    expect(JSON.stringify(await copyOf(bo, debate))).not.toContain(SALT);
    expect(JSON.stringify(await page(debate))).not.toContain(SALT);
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

  // The look at join step 4 (J-2), the twin of F-1.
  it("such a copy and a dig that settles its point by confirming its path: its own text is stored, it ends as written, no answer is written, and the point stays open", async () => {
    const [debate, bo] = [await published(CRUSTED), await account()];
    const by = confirming("Never written");
    const { run, material } = await copyDig(bo, debate, by, { point: CRUST, marked: true, copyOfTheReleaseBefore: true });
    expect(material).not.toHaveProperty("end_game_base");
    expect((await endsOf(run)).map((end) => [end.outcome, end.failure_code])).toEqual([["WRITTEN", null]]);
    expect(await rowsOf("SELECT outcome, changed FROM held_copy.line_update WHERE run_id=$1", [run])).toEqual([{ outcome: "READY", changed: false }]);
    expect([by.answerCalls(), await answerOf(run)]).toEqual([[], []]);
    expect(openOf(await copyShown(bo, debate)).map((item) => item.text)).toEqual([CRUST, SALT]);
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

  it.each([["its own rewrite is written", TEXT_WRITE, {}], ["its own rewrite is checked, the reply unreadable", OWN_CHECK, { checkOwn: false }], ["the copy's answer is written", WRITE, {}],
    ["the copy's answer is checked, the reply unreadable", CHECK, { checkEndGame: false }]] as const)("the team takes words off the public page while %s: no later call is made, and the copy keeps nothing of that turn", async (_when, during, script) => {
    const [{ debate, take }, bo] = [await pageToReview(), await account()];
    const { by, after, gone, holding } = actedDuring(during, { title: "Never written", ...script }, take);
    const { run } = await copyDig(bo, debate, by);
    expect(gone()).not.toEqual([]);
    expect([after(), holding()]).toEqual([[], []]);
    expect((await endsOf(run)).map((end) => end.failure_code)).toEqual(["HELD_COPY_PAGE_REVIEWED"]);
    expect((await answerOf(run)).filter((row) => row.outcome !== "FAILED")).toEqual([]);
    expect(await partsOf(run)).toEqual([]);
    for (const words of gone()) expect(JSON.stringify([await copyOf(bo, debate), await page(debate)]), words).not.toContain(words);
  }, LOOK_LIMIT_MS);

  it("the page is only hidden while the copy's answer is written: the dig waits unasked, and once the page is back as it was the check alone is bought", async () => {
    const [{ debate }, bo] = [await pageToReview(), await account()];
    const { by, after } = actedDuring(WRITE, { title: "Written once, privately" }, () => act(debate, "HIDE"));
    const { run } = await copyDig(bo, debate, by);
    expect(after()).toEqual([]);
    expect([await endsOf(run), await answerOf(run)]).toEqual([[], []]);
    await act(debate, "REPUBLISH");
    await advanceHeldDig(by.composed.publicTree, run);
    expect(by.answerCalls()).toEqual([WRITE, CHECK]);
    expect((await answerOf(run)).map((row) => row.outcome)).toEqual(["READY"]);
    expect((await copyOf(bo, debate)).end_game).toMatchObject({ title: "Written once, privately" });
  }, LOOK_LIMIT_MS);
});
