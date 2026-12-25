import { createHash, randomUUID } from "node:crypto";
import {
  AnswerFloorSchema,
  PUBLIC_STORY_NOT_CHECKED_BADGE,
  PublicAdvicePieceSchema,
  publicAdvicePieceOf,
  PublicDebatePageSchema,
  PublicDebateSchema,
  PublicEndGamePieceSchema,
  PublicStoryShortSchema,
  ReadingLevelSchema,
  StoryLanguageTagSchema,
  endGamePlainTexts,
  publicBranchesOf,
  publicNotebookOf,
  publicTrustCounts,
  type Answer,
  type AnswerFloor,
  type DebateMapView,
  type Edge,
  type EndGame,
  type MakerLineage,
  type Node,
  type OtherCompanyChecked,
  type PublicDebate,
  type PublicMakerLineage,
  type PublicNode,
  type PublicStoryShort,
  type PublicTrustCounts,
  type PublicationRefusalStatement,
  type ReadingLevel,
  type PurposeLines
} from "@debateai/contract";
import { PublicRunCallsSchema, type PublicRunCalls, type RunTotals, type SettledItem } from "@debateai/contract";
import { readRunCallRows, readRunTotals, runCallsOf } from "@debateai/serve";
import {
  hashToken,
  PublicationCipher,
  type CryptoEnvelope
} from "@debateai/crypto";
import {
  crossAccount,
  isDatabaseFailure,
  isRunContentLeaseHeld,
  PostgresPublicationRepository,
  type AuthSourceContext,
  type PublicPageUpdateRead,
  type PublicReportCopyRead,
  type PublicCardsRead,
  type PublicReportOutcomeRead,
  type PublicResultPieceRead
} from "@debateai/db";
import type { PublicRefusalReason } from "@debateai/contract";
import { reasonOfRecord } from "./refusal-reasons.js";
import { NO_MAP_VIEWS, answerNodeIds, type MapViewReader } from "./map-views.js";
import { TypedDomainError } from "@debateai/kernel";
import type { AuthenticatedSession } from "./sessions.js";
import { MadeByNewerReleaseError, madeByNewerRelease } from "./made-by-newer-release.js";
import {
  mergedPublicPage, publicDebateOfStoredCopy, publicEndGameOf, storedPublicCopyOf, type AddedPageUpdate, type PublicPageForDig, type PublicPageRead, type PublicReviewOverlay
} from "./public-tree.js";
import { questionWithPurposeLines } from "./purpose-lines.js";
import { createPublicKeyAlarm, type PublicKeyFault } from "./public-key-alarm.js";
import { passedCopyKeyOf, ranOutOfTime, type PublicationCheckResult, type PublicationContentCheck, type RefusedKind } from "./publication-check/check.js";
import type { CleanableCopy } from "./cleaned-version/prepare.js";
import type { CleanedVersionAtPublish } from "./cleaned-version/publish.js";
import type { RequestedPublishOutcome } from "./publish-request.js";
import type { SynthesisPublishGate } from "./synthesis-check/publish-gate.js";
import type { WaitingPublishOutcome } from "./publish-wait.js";
type LabeledNumber = Node["base_score"];
function redactLabeledNumber(
  n: LabeledNumber,
  opts: Readonly<{ redactSource: boolean }>
): LabeledNumber {
  return {
    value: n.value,
    kind: n.kind,
    source: opts.redactSource ? "REDACTED_OWNER_ONLY" : n.source,
    producer: n.producer,
    provenance_ref: "REDACTED_OWNER_ONLY",
    replay_handle: "REDACTED_OWNER_ONLY"
  };
}

function redactLineageForPublic(lineage: MakerLineage): PublicMakerLineage {
  return { maker: lineage.maker, model_id: lineage.model_id };
}

function redactNodeForPublic(node: Node): PublicNode {
  return {
    node_id: node.node_id,
    claim: node.claim,
    way_of_knowing: node.way_of_knowing,
    base_score: redactLabeledNumber(node.base_score, { redactSource: true }),
    final_strength: node.final_strength === null
      ? null
      : redactLabeledNumber(node.final_strength, { redactSource: true }),
    provenance_ref: "REDACTED_OWNER_ONLY",
    maker_lineage: node.maker_lineage === null ? null : redactLineageForPublic(node.maker_lineage),
    review: node.review === null
      ? null
      : {
          outcome: node.review.outcome,
          reasons: node.review.reasons,
          provenance_ref: "REDACTED_OWNER_ONLY",
          reviewer_lineage: redactLineageForPublic(node.review.reviewer_lineage)
        },
    locator: node.locator,
    stranger_restatement: { check_status: node.stranger_restatement.check_status },
    defeater_refs: node.defeater_refs,
    defeater_exhaustion_marked: node.defeater_exhaustion_marked,
    disagreement: null,
    condition_marks: node.condition_marks,
    abstention: node.abstention === null ? null
      : {
          kind: node.abstention.kind,
          question_class: node.abstention.question_class,
          risk_tier: node.abstention.risk_tier,
          price: node.abstention.price,
          register_row_key: node.abstention.register_row_key,
          register_version: node.abstention.register_version,
          register_source_ref: node.abstention.register_source_ref,
          unlock_condition: node.abstention.unlock_condition,
          ledger_unknown_ref: "REDACTED_OWNER_ONLY"
        },
    staleness_state: node.staleness_state,
    relevant_as_of: node.relevant_as_of,
    // Plan 2026-10-30 W3-3: a point's web sources and the server's checked flag, as the owner's answer serves them (the
    // publication check judges every source text, 432c6bdec); absent on a point without them, so older snapshots match.
    ...(node.sources === undefined ? {} : { sources: node.sources.map((source) => ({ ...source })) }),
    ...(node.looked_up_checked === undefined ? {} : { looked_up_checked: node.looked_up_checked })
  };
}

function redactEdgeForPublic(edge: Edge): Edge {
  return {
    edge_id: edge.edge_id,
    from_node_ref: edge.from_node_ref,
    target_kind: edge.target_kind,
    target_ref: edge.target_ref,
    relation: edge.relation,
    strength: edge.strength.status !== "PRESENT"
      ? edge.strength
      : {
          status: "PRESENT",
          number: redactLabeledNumber(edge.strength.number, { redactSource: false })
        },
    provenance_ref: "REDACTED_OWNER_ONLY",
    placeholder: edge.placeholder
  };
}

/**
 * Verdict story (spec 2026-09-26 §10): where publish reads the short story of
 * the answer being published. Owner-scoped; null when there is no READY or
 * READY_WITH_RESERVATION story for that exact answer version.
 */
export interface PublicationStoryReader {
  readStoryShort(input: Readonly<{
    answerId: string;
    answerVersion: number;
    ownerRef: string;
  }>): Promise<PublicStoryShort | null>;
  /**
   * Whether that story was served not checked (its checker could never be asked): the snapshot then marks it among its answer's
   * badges (`PUBLIC_STORY_NOT_CHECKED_BADGE`), so the public page says so in place of the reservation line. Absent: never.
   */
  readStoryNotChecked?(input: Readonly<{
    answerId: string;
    answerVersion: number;
    ownerRef: string;
  }>): Promise<boolean>;
}

const NO_PUBLICATION_STORIES: PublicationStoryReader = Object.freeze({
  readStoryShort: async () => null
});

/** A diagnostic the log may carry: an identifier-shaped code or class name, never free text. */
const STORY_READ_DIAGNOSTIC_SHAPE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
/** How many debates of a public list page are read at once (each holds one connection of the API's system pool). */
const LIST_READS_AT_ONCE = 4;

/**
 * Whether the published debate can be one that ran on the AIs of one company, by its own points alone: no two companies wrote them. A
 * point whose company cannot be read rules nothing out.
 */
function mayBeOneCompanys(debate: PublicDebate): boolean {
  return new Set((debate.answer.nodes ?? []).flatMap((node) => node.maker_lineage?.maker || [])).size < 2;
}

/**
 * What a failed publish-time story read logs: the error's typed code, or its
 * class name, and never its message, which may carry a query, an id or story
 * text. Anything that is not identifier-shaped logs as UNEXPECTED_ERROR.
 */
export function storyReadDiagnostic(error: unknown): string {
  const candidate = error instanceof TypedDomainError
    ? error.code
    : error instanceof Error ? error.name : null;
  return candidate !== null && STORY_READ_DIAGNOSTIC_SHAPE.test(candidate) ? candidate : "UNEXPECTED_ERROR";
}

/** The API's operational log line (one JSON object), as the story route writes it. */
function logStoryNotPublished(requestId: string, diagnostic: string): void {
  console.error(JSON.stringify(Object.freeze({
    event: "api.publication.story_not_published",
    requestId,
    diagnostic
  })));
}

/** `unread`: told when a part of the copy was left out because its read failed, not because there is none. */
type Unread = Readonly<{ unread?: () => void }>;

/**
 * A story that cannot be read never blocks publishing: the snapshot keeps
 * today's summary. A reader that throws, or answers with anything the public
 * schema refuses, publishes no story rather than failing the snapshot's parse,
 * and the log records only a bounded diagnostic.
 */
async function readPublishableStory(
  stories: PublicationStoryReader,
  input: Readonly<{ answer: Answer; owner: { userId: string; ownerRef: string }; source: AuthSourceContext }> & Unread
): Promise<PublicStoryShort | null> {
  let story: PublicStoryShort | null;
  try {
    story = await stories.readStoryShort({
      answerId: input.answer.answer_id,
      answerVersion: input.answer.answer_version,
      ownerRef: input.owner.ownerRef
    });
  } catch (error) {
    logStoryNotPublished(input.source.requestId, storyReadDiagnostic(error));
    input.unread?.();
    return null;
  }
  if (story === null) return null;
  const parsed = PublicStoryShortSchema.safeParse(story);
  if (parsed.success) return parsed.data;
  logStoryNotPublished(input.source.requestId, "STORY_PUBLIC_SHORT_REFUSED");
  return null;
}

/**
 * Whether the published story was served not checked, read only for a story published as not fully double-checked. A read that fails
 * marks nothing: the public page then shows the reservation line, as for any story a checker objected to.
 */
async function readPublishableNotChecked(
  stories: PublicationStoryReader,
  story: PublicStoryShort | null,
  input: Readonly<{ answer: Answer; owner: { userId: string; ownerRef: string } }> & Unread
): Promise<boolean> {
  if (story?.double_checked !== false || stories.readStoryNotChecked === undefined) return false;
  try {
    return await stories.readStoryNotChecked({
      answerId: input.answer.answer_id,
      answerVersion: input.answer.answer_version,
      ownerRef: input.owner.ownerRef
    }) === true;
  } catch {
    input.unread?.();
    return false;
  }
}

/**
 * The question's language tag for the snapshot (spec 2026-09-26 §14.3), copied
 * from the run so the public page can show the short story's fixed text in it.
 * Like the story, it never blocks publishing: a failed read, or a stored tag the
 * snapshot schema refuses, publishes no language, and the log records only a
 * bounded diagnostic.
 */
async function readPublishableLanguage(
  repository: PostgresPublicationRepository,
  input: Readonly<{ runId: string; owner: { userId: string; ownerRef: string }; source: AuthSourceContext }> & Unread
): Promise<string | null> {
  let tag: string | null;
  try {
    tag = await repository.readArgumentLanguageTag(input.runId, input.owner.userId, input.owner.ownerRef);
  } catch (error) {
    logLanguageNotPublished(input.source.requestId, storyReadDiagnostic(error));
    input.unread?.();
    return null;
  }
  if (tag === null) return null;
  const parsed = StoryLanguageTagSchema.safeParse(tag);
  if (parsed.success) return parsed.data;
  logLanguageNotPublished(input.source.requestId, "LANGUAGE_TAG_REFUSED");
  return null;
}

function logLanguageNotPublished(requestId: string, diagnostic: string): void {
  console.error(JSON.stringify(Object.freeze({
    event: "api.publication.language_not_published",
    requestId,
    diagnostic
  })));
}

/**
 * V4 start step, Task 75d (owner's second-round answers: "A public page shows each debate at the level it was asked at"): the
 * run's reading level, copied into the snapshot as its language is, read as the publisher (owner-scoped). Like the language it
 * never blocks publishing: a run asked without one publishes none (the page reads Plain words), and a value that is not a level
 * or a failed read publishes none too, the log recording only a bounded diagnostic.
 */
async function readPublishableReadingLevel(
  repository: PostgresPublicationRepository,
  input: Readonly<{ runId: string; owner: { userId: string; ownerRef: string }; source: AuthSourceContext }> & Unread
): Promise<ReadingLevel | null> {
  let level: string | null;
  try {
    level = await repository.readRunReadingLevel(input.runId, input.owner.userId, input.owner.ownerRef);
  } catch (error) {
    logReadingLevelNotPublished(input.source.requestId, storyReadDiagnostic(error));
    input.unread?.();
    return null;
  }
  if (level === null) return null;
  const parsed = ReadingLevelSchema.safeParse(level);
  if (parsed.success) return parsed.data;
  logReadingLevelNotPublished(input.source.requestId, "READING_LEVEL_REFUSED");
  return null;
}

function logReadingLevelNotPublished(requestId: string, diagnostic: string): void {
  console.error(JSON.stringify(Object.freeze({
    event: "api.publication.reading_level_not_published",
    requestId,
    diagnostic
  })));
}

/**
 * Engine money rule, Task M5 (spec 2026-09-26 §14.4.4): the FLOOR of a
 * components-only answer — its label and its leading position — copied from
 * the owner's disclosure record, so the public page can say "Our best answer"
 * with the position's own statement, and whether that label's basis was thin
 * (M5 review, I2). Never its cause. A served answer carries its own label and
 * is never read. Like the story and the language, it never blocks publishing:
 * a failed read, a floor the snapshot schema refuses, or a leading position
 * that is not among the published nodes publishes no floor, and the log
 * records only a bounded diagnostic.
 */
async function readPublishableFloor(
  repository: PostgresPublicationRepository,
  input: Readonly<{ runId: string; answer: Answer; owner: { userId: string; ownerRef: string }; source: AuthSourceContext }> & Unread
): Promise<AnswerFloor | null> {
  if (input.answer.terminal !== "COMPONENTS_ONLY") return null;
  let floor: Readonly<{ verdictState: string; leadingNodeId: string; basisIncomplete: boolean | null }> | null;
  try {
    floor = await repository.readAnswerFloor({
      runId: input.runId,
      answerId: input.answer.answer_id,
      userId: input.owner.userId,
      ownerRef: input.owner.ownerRef
    });
  } catch (error) {
    logFloorNotPublished(input.source.requestId, storyReadDiagnostic(error));
    input.unread?.();
    return null;
  }
  if (floor === null) return null;
  // A floor whose label receipt is missing has no known basis (`null`): the
  // schema refuses it, so no floor goes out without its thin-basis flag.
  const parsed = AnswerFloorSchema.safeParse({
    verdict_state: floor.verdictState, leading_node_id: floor.leadingNodeId, basis_incomplete: floor.basisIncomplete
  });
  if (!parsed.success) {
    logFloorNotPublished(input.source.requestId, "FLOOR_REFUSED");
    return null;
  }
  if (!input.answer.nodes.some((node) => node.node_id === parsed.data.leading_node_id)) {
    logFloorNotPublished(input.source.requestId, "FLOOR_NODE_NOT_PUBLISHED");
    return null;
  }
  return parsed.data;
}

function logFloorNotPublished(requestId: string, diagnostic: string): void {
  console.error(JSON.stringify(Object.freeze({
    event: "api.publication.floor_not_published",
    requestId,
    diagnostic
  })));
}

/**
 * Debate shape P2c (spec 2026-10-12 §3.3 step 8): the map view copied into the snapshot, so
 * the public page can list what was raised but not debated and title each position. Like the
 * story and the floor, it never blocks publishing. A failed read publishes no view, and the
 * log records only a bounded diagnostic, never the error's text. It is read as the publisher
 * (owner-scoped, like the story and the floor), so the map reader's own owner check applies
 * here too (pre-flight PF-C16), and against the answer's nodes, as the owner's route reads it.
 * The snapshot then goes through the publication content check with the rest (Task 4).
 */
export async function readPublishableMapView(
  mapViews: MapViewReader,
  input: Readonly<{ runId: string; answer: Answer; owner: { userId: string; ownerRef: string }; source: AuthSourceContext }> & Unread
): Promise<DebateMapView | null> {
  try {
    return await mapViews.readMapView({
      runId: input.runId,
      nodeIds: answerNodeIds(input.answer),
      ownership: { ownerRef: input.owner.ownerRef, legacyAskerId: null }
    });
  } catch (error) {
    console.error(JSON.stringify(Object.freeze({
      event: "api.publication.map_view_not_published",
      requestId: input.source.requestId,
      diagnostic: storyReadDiagnostic(error)
    })));
    input.unread?.();
    return null;
  }
}

/**
 * The calls a snapshot stores: each path's, and the totals without `first_searches`. A snapshot is read by every release that serves the
 * page, the one before this one too, whose strict totals shape knows no such member: stored, it would make every page published since
 * unreadable after a switch back. The page's copies carry the count (public-page-counts.ts, read tolerantly), and from the snapshot alone the
 * line knows it when the debate had no dig or sent no search (lib/v4/runTotals.ts). None without a path's calls.
 */
export function publishableCallsOf(paths: PublicRunCalls["paths"], totals: RunTotals | null): PublicRunCalls | null {
  if (paths.length === 0) return null;
  const { first_searches: _first, ...stored } = totals ?? { ais: 0, calls: 0, searches: 0, pages: 0, digs: 0 };
  return PublicRunCallsSchema.parse({ paths, ...(totals === null ? {} : { totals: stored }) });
}

/**
 * Each path's AI calls for the public snapshot, and the totals of the debate and the digs made on it so far (readRunTotals):
 * counts only, read under the owner's own check (runCallsOf, packages/serve). The snapshot is written once, so its totals
 * stay as they were when the owner published. A debate with no path's calls, or a read that fails, publishes none, with one
 * content-free journal line for a failure; totals that cannot be read are left out the same way, the paths' calls kept.
 */
async function readPublishableCalls(
  repository: PostgresPublicationRepository,
  input: Readonly<{ runId: string; owner: { userId: string; ownerRef: string }; source: AuthSourceContext }>
): Promise<PublicRunCalls | null> {
  try {
    const read = await repository.readOwnRun(input.runId, input.owner.userId, input.owner.ownerRef, async (executor) => ({
      rows: await readRunCallRows(executor, input.runId),
      totals: await readRunTotals(executor, input.runId).catch((error: unknown) => {
        console.error(JSON.stringify(Object.freeze({
          event: "api.publication.totals_not_published",
          requestId: input.source.requestId,
          diagnostic: storyReadDiagnostic(error)
        })));
        return null;
      })
    }));
    if (read === null) return null;
    const { rows, totals } = read;
    const calls = runCallsOf({ runRef: input.runId, tries: rows.tries, pathOfNode: (nodeId) => rows.rootPlaceOf.get(nodeId) ?? null });
    return publishableCallsOf(calls.paths, totals);
  } catch (error) {
    console.error(JSON.stringify(Object.freeze({
      event: "api.publication.calls_not_published",
      requestId: input.source.requestId,
      diagnostic: storyReadDiagnostic(error)
    })));
    return null;
  }
}

export type PublicDebateBody = Omit<PublicDebate, "public_ref" | "author_pseudonym" | "published_at">;

/**
 * Stage 1, Task 13: a debate's end game as the publish reads it (0280). `readEndGame`: the end game of the debate's FIRST version, by that
 * version's own name; null when there is none or it does not read. `runHasEndGame`: whether the debate asked for a thing at all.
 */
export type PublicEndGameReader = Readonly<{
  readEndGame(runId: string, version: "first"): Promise<EndGame | null>;
  runHasEndGame(runId: string): Promise<boolean>;
}>;
/** `unread` is told of every part of the text left out because a read failed; the counts of AI calls are no text, so theirs is not told. */
type PublicBodyInput = Unread & Readonly<{
  runId: string;
  answer: Answer;
  owner: { userId: string; ownerRef: string };
  readers: { stories: PublicationStoryReader; repository: PostgresPublicationRepository; mapViews: MapViewReader; endGames?: PublicEndGameReader };
  source: AuthSourceContext;
}>;

/**
 * The end game that goes public with a debate, and its advice flag. What goes public is the answer's first text, so its structure is the
 * first version's: the version in force may be written from the owner's private digs, and the answer's own `end_game` is that version's. The
 * two must be one reply's: a structure whose plain texts are not the very texts published is left out. The flag is written for every debate
 * that asked for a thing, also where its answer came out an ordinary one or its structure does not read, so the page keeps the advice line:
 * what the version in force says of harm, else its own line, else the first version's mark. Null: the debate asked for nothing.
 * `openPaths`: by its place in the published list, the path each open point belongs to: a name and no text, for the page's piece alone.
 */
async function readPublishableEndGame(input: PublicBodyInput): Promise<Readonly<{ endGame: EndGame | null; advice: boolean | null; openPaths: OpenPaths }>> {
  const reader = input.readers.endGames;
  const { answer } = input;
  if (reader === undefined || answer.branches === undefined) return { endGame: null, advice: null, openPaths: [] };
  const tell = (diagnostic: string): void => { console.error(JSON.stringify({ event: "api.publication.end_game_not_published", requestId: input.source.requestId, diagnostic })); };
  let first: EndGame | null = null;
  try {
    first = await reader.readEndGame(input.runId, "first");
  } catch (error) {
    tell(storyReadDiagnostic(error));
    input.unread?.();
  }
  let had = first !== null || answer.end_game !== undefined || answer.advice_line === true;
  if (!had) {
    try {
      had = await reader.runHasEndGame(input.runId);
    } catch (error) {
      tell(storyReadDiagnostic(error));
      input.unread?.();
    }
  }
  const advice = had ? answer.end_game?.harm ?? (answer.advice_line === true || first?.harm === true) : null;
  if (first === null) return { endGame: null, advice, openPaths: [] };
  const plain = endGamePlainTexts(first);
  const same = plain.length === answer.composed_text.length && answer.composed_text.every((segment, at) => segment.text === plain[at]);
  if (!same) tell("NOT_THE_TEXT");
  return { endGame: same ? publicEndGameOf(first) : null, advice, openPaths: same ? first.open.map((item) => item.dig?.path_id ?? null) : [] };
}
type OpenPaths = readonly (NonNullable<EndGame["open"][number]["dig"]>["path_id"])[];

/** The same owner-scoped body is used for a published copy and a staff review snapshot. */
export async function buildPublicDebateBody(input: PublicBodyInput): Promise<PublicDebateBody> {
  return (await buildPublicDebate(input)).body;
}

/**
 * That body, and what no body holds and is written beside the page's copies: the page's advice flag (null: the debate asked for nothing) and the
 * path each open point belongs to (`readPublishableEndGame`).
 */
export async function buildPublicDebate(input: PublicBodyInput): Promise<Readonly<{ body: PublicDebateBody; advice: boolean | null; openPaths: OpenPaths }>> {
  const storyShort = await readPublishableStory(input.readers.stories, input);
  const storyNotChecked = await readPublishableNotChecked(input.readers.stories, storyShort, input);
  const language = await readPublishableLanguage(input.readers.repository, input);
  const floor = await readPublishableFloor(input.readers.repository, input);
  const mapView = await readPublishableMapView(input.readers.mapViews, input);
  const readingLevel = await readPublishableReadingLevel(input.readers.repository, input);
  const calls = input.answer.branches === undefined ? null : await readPublishableCalls(input.readers.repository, input);
  const { endGame, advice, openPaths } = await readPublishableEndGame(input);
  const body = PublicDebateSchema.omit({ public_ref: true, author_pseudonym: true, published_at: true }).parse({
    question: input.answer.question_line,
    answer: {
      terminal: input.answer.terminal,
      // The label is worked out from the paths before the answer is written: where no AI could check that answer, its copy never says that it
      // is a clear one.
      verdict: endGame?.unchecked === true && input.answer.verdict_state === "SUPPORTED" ? "CONTESTED" : input.answer.verdict_state,
      verdict_available: input.answer.verdict_state !== null,
      confidence_band: input.answer.confidence_band,
      summary_segments: input.answer.composed_text.map((segment) => ({ text: segment.text })),
      // A story served not checked is marked here, beside its `double_checked: false` (`PUBLIC_STORY_NOT_CHECKED_BADGE`).
      badges: storyNotChecked && !input.answer.badges.includes(PUBLIC_STORY_NOT_CHECKED_BADGE)
        ? [...input.answer.badges, PUBLIC_STORY_NOT_CHECKED_BADGE] : input.answer.badges,
      residual_objections: input.answer.residual_objections,
      reversal_point: input.answer.reversal_point,
      as_of: input.answer.as_of,
      nodes: input.answer.nodes.map(redactNodeForPublic),
      edges: input.answer.edges.map(redactEdgeForPublic),
      tree_included: true
    },
    ...(storyShort === null ? {} : { story_short: storyShort }),
    ...(language === null ? {} : { language }),
    ...(floor === null ? {} : { floor }),
    ...(mapView === null ? {} : { map_view: mapView }),
    // V4 start step, Task 63 (spec 2026-11-03 §7): a path debate publishes its paths, the person's own among them, and the publication
    // check reads them (material.ts). Never the "+ N more" list, the point-of-view line, the carry-on box, the evidence or the root's
    // node id (publicBranchesOf). An R22 answer has no paths, so its snapshot keeps its bytes.
    ...(input.answer.branches === undefined ? {} : { branches: publicBranchesOf(input.answer.branches, ...settledOf(endGame === null ? [] : input.answer.branches.paths)) }),
    // V4 start step, Task 75d: the level the debate was asked at, last; none for a debate asked without one.
    ...(readingLevel === null ? {} : { reading_level: readingLevel }),
    // Each path's AI calls (contract run-calls.ts), counts only, on a path debate; none when they cannot be read.
    ...(calls === null ? {} : { calls }),
    // The end game of the text above, with what each path settled for it (on the paths), so the publication check reads them (material.ts).
    // Neither is stored in the first copy (storedPublicCopyOf): they go beside it (0281), and a debate that asked for nothing keeps its bytes.
    ...(endGame === null ? {} : { end_game: endGame })
  });
  return Object.freeze({ body, advice, openPaths });
}
/** What each path settled for the thing the person asked for, by its path id: its text, and the same item by item. */
const settledOf = (paths: NonNullable<Answer["branches"]>["paths"]): readonly [Readonly<Record<string, string>>, Readonly<Record<string, readonly SettledItem[]>>] => [
  Object.fromEntries(paths.flatMap((path) => path.outcome?.settled === undefined ? [] : [[path.path_id, path.outcome.settled]])),
  Object.fromEntries(paths.flatMap((path) => path.settled_items === undefined ? [] : [[path.path_id, path.settled_items]]))
];

/**
 * FIX-HS2-p1 sd-B1 (ruling R-P): how the publish path holds the run's private-content lease. `run` opens one lease
 * (a pooled client) for the callback; `readAnswer` reads the owner's answer under it. `publish` builds the snapshot
 * under one lease, awaits the content check under NONE, and commits under a fresh one after re-reading the answer.
 * Absent, the phases run as given (callers that hold no lease, e.g. the database suites).
 */
export type PublicationContentLease = Readonly<{
  run<T>(use: () => Promise<T>): Promise<T>;
  readAnswer(): Promise<Answer | null>;
}>;

/** Migration 0281: what is written beside a page's first copy, each sealed under the publication's key. */
type SealedPagePieces = Readonly<{ first: CryptoEnvelope | null; advice: CryptoEnvelope }>;
/** 0281's own check of a row's content, its 2 MiB bound included; an envelope sealed here meets every other part of it. */
const refusedBySize = (error: unknown): boolean => typeof error === "object" && error !== null
  && (error as { readonly code?: unknown }).code === "23514" && (error as { readonly constraint?: unknown }).constraint === "public_debate_result_content_check";
/**
 * The pieces of a debate that goes public: its end game with what its paths settled and the page's own notebook (`publicNotebookOf`), built
 * from the very copy the check read, and its advice flag. Null: the debate asked for nothing. An end game that does not make a piece is told
 * with a code and no text, and the flag goes alone: nothing here stops a publish. Each open point keeps the path it belongs to, a name and no
 * more, so a dig on it lands there (a list of another length is not the one the paths were read from, and keeps none).
 */
function sealedPiecesOf(cipher: Readonly<{ encrypt(value: unknown): CryptoEnvelope }>, staged: StagedPublication): SealedPagePieces | null {
  if (staged.advice === null) return null;
  const { publicDebate: debate } = staged;
  const advice = cipher.encrypt(publicAdvicePieceOf(staged.advice));
  if (debate.end_game === undefined) return { first: null, advice };
  try {
    const settled = Object.fromEntries((debate.branches?.paths ?? []).flatMap((path) => path.settled === undefined ? [] : [[path.path_id, path.settled]]));
    const items = (debate.branches?.paths ?? []).flatMap((path) => path.settled_items === undefined ? [] : [[path.path_id, path.settled_items]]);
    const { end_game: game } = debate;
    const kept = "corrected" in game || game.open.length !== staged.openPaths.length ? game
      : { ...game, open: game.open.map((item, at) => (staged.openPaths[at] === null ? item : { ...item, dig: { ref: null, path_id: staged.openPaths[at] } })) };
    return { first: cipher.encrypt(PublicEndGamePieceSchema.parse({ v: 1, end_game: kept, settled,
      ...(items.length === 0 ? {} : { settled_items: Object.fromEntries(items) }), notebook: publicNotebookOf(debate, debate.end_game, settled, Object.fromEntries(items)) })), advice };
  } catch (error) {
    console.error(JSON.stringify({ event: "api.publication.result_not_recorded", id: staged.publicationRef, diagnostic: storyReadDiagnostic(error) }));
    return { first: null, advice };
  }
}

function logCheckFailed(requestId: string, diagnostic: string): void {
  console.error(JSON.stringify(Object.freeze({
    event: "api.publication.check_failed",
    requestId,
    diagnostic
  })));
}

/**
 * What one publish attempt ends in (hate-speech S02, SPEC-v2 R6). A refusal
 * carries only the closed-code statement of reasons (R9); an unavailable check
 * carries the digest of the copy this attempt built before its check (migration
 * 0237: a wait is bound to that copy, never to one built after the tries).
 * `null` stays today's "not found / not allowed".
 */
export type PublicationPublishResult =
  | Readonly<{ state: "PUBLISHED"; public_ref: string }>
  | Readonly<{ state: "REFUSED"; statement: PublicationRefusalStatement }>
  | Readonly<{ state: "CHECK_UNAVAILABLE"; public_copy_digest?: string }>;

/**
 * Decision 13: what the page shows besides its first snapshot, read through 0137's and 0147's definers; absent: the snapshot alone. A page whose copies cannot be read still serves its snapshot.
 */
export type PublicPageReader = Readonly<{
  readUpdates(publicationRef: string): Promise<readonly PublicPageUpdateRead[]>;
  readReports(publicationRef: string): Promise<readonly PublicReportCopyRead[]>;
  /** Migration 0206: the outcome of each report the page shows (its reservation). Absent, or a read that fails: the reports read as their copies say. */
  readReportOutcomes?(publicationRef: string): Promise<readonly PublicReportOutcomeRead[]>;
  /** Migration 0297: which cards are being dug, and which rows a dig of several wrote. Read with the page's copies: one that fails is a page not read. Absent: none. */
  readCards?(publicationRef: string): Promise<PublicCardsRead | null>;
  /** Decision 33: what the review changed. Null: not public now. */
  readOverlay?(publicationRef: string): Promise<PublicReviewOverlay | null>;
  isHeld?(publicationRef: string): Promise<boolean>;
  /**
   * Migration 0281: the pieces beside the page's copies, each sealed under the publication's key: "first", "advice", and a later version's under
   * its public reference. Absent, or a read that fails: the page shows its plain text.
   */
  readResult?(publicationRef: string): Promise<readonly PublicResultPieceRead[]>;
  /**
   * Migration 0281: the one write of the debate's own two pieces, right after the publish, by the debate's owner `ownerRef` (their own request,
   * or a publishing sweep): its first end game (null: none to keep) and its advice flag.
   */
  recordResult?(publicationRef: string, ownerRef: string, first: CryptoEnvelope | null, advice: CryptoEnvelope): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND">;
  /** Whether the page's first debate asked for a thing, asked only when the page has no readable advice flag. Absent: it did not. */
  runHasEndGame?(runId: string): Promise<boolean>;
  /**
   * Whether the page's first debate keeps a part of an end game, its receipt left out: what a dig on the page writes the whole answer again by,
   * as the runner asks it (0280). Asked for a dig alone. Absent, or a read that fails: the page's advice flag decides, as before.
   */
  runKeepsEndGame?(runId: string): Promise<boolean>;
}>;

/**
 * A moment of a public page: the newest change it showed then (`seq`, its number among the page's changes; 0: the first snapshot only) and
 * when (`at`). The page as of it holds the changes up to `seq` and the reports recorded by `at`, with the review's corrections of today.
 */
export type PublicPageAsOf = Readonly<{ seq: number; at: string }>;
/** That page with rows put on top: a person's private copy, as its own digs left it. */
export type PublicPageView = Readonly<{ asOf: PublicPageAsOf; added: readonly AddedPageUpdate[] }>;
/**
 * What a read of the page is asked for beside the page: its one-company fact and advice line (true unless said), whether it is for a row of
 * the list, and what a dig on it starts from.
 */
type PublicPageAsked = Readonly<{ withOneCompany?: boolean; listRow?: boolean; forDig?: boolean }>;

/**
 * A snapshot built and not yet published: what it holds, its advice flag, the path each open point of it belongs to, its new reference, when it was made, and the pen name it was made
 * under. `whole` false: a part of its text could not be read, so it is not the copy the debate has.
 */
type StagedPublication = Readonly<{ publicDebate: PublicDebate; advice: boolean | null; openPaths: OpenPaths; publicationRef: string; occurredAt: Date; pseudonym: string;
  whole: boolean }>;

/**
 * That snapshot as its plain text alone: without the end game and what each path settled for it. Its advice flag stays, so the page is
 * published as an ordinary answer's is, with the advice line where it belongs.
 */
function plainTextOf(staged: StagedPublication): StagedPublication {
  const { end_game: _endGame, ...debate } = staged.publicDebate;
  return Object.freeze({ ...staged, publicDebate: { ...debate, ...(debate.branches === undefined ? {} : { branches: { ...debate.branches,
    paths: debate.branches.paths.map(({ settled: _settled, settled_items: _items, ...path }) => path) } }) } });
}

/** Migration 0237: what a Publish that waited for its checks needs to go public without a session: the sweep's own two steps. */
export type WaitingPublicationStore = Readonly<{
  prepare(runId: string, publicationRef: string): Promise<Readonly<{ outcome: "PREPARED" | "NOT_WAITING" | "ALREADY_PUBLIC" | "NO_SESSION" | "COLLISION"; grantTokenHash: string | null }>>;
  publish(input: Readonly<{ runId: string; publicationRef: string; grantTokenHash: string; content: CryptoEnvelope; presentedAt: Date;
    expectedPseudonym: string }>): Promise<"PUBLISHED" | "CHANGED" | "NOT_WAITING" | "NO_INTENT">;
}>;

/** JSON with every object's keys in one order, so the same value always gives the same text. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Migration 0237: what identifies the public copy a person pressed Publish on, so a Publish that waits for its checks publishes only
 * that copy. The SHA-256 of the whole snapshot an owner's Publish builds (buildPublicDebateBody: the question and the paths' titles,
 * the answer and its points, the story, the map view, the floor, the language, the reading level, the AI calls and the totals line of
 * the debate and its digs, and the result the debate hands over, which goes beside the copy) and of the pen name it goes out under, as
 * 0085's transition compares it. Left out on purpose: the copy's new
 * reference and its time (new at every build), and each point's liveness (`staleness_state`, `relevant_as_of`: read from the live
 * subjects store, which moves by itself), so a wait is not ended by what changes on its own.
 */
export function publicCopyDigestOf(debate: PublicDebate, pseudonym: string): string {
  const { public_ref: _ref, published_at: _at, author_pseudonym: _name, ...body } = debate;
  const answer = { ...body.answer, nodes: body.answer.nodes?.map(({ staleness_state: _state, relevant_as_of: _asOf, ...node }) => node) };
  return createHash("sha256").update(canonicalJson({ v: 1, body: { ...body, answer }, pseudonym }), "utf8").digest("hex");
}

/**
 * Migration 0296: what identifies the copy a person agreed to, for a press the site keeps for as long as it takes. As publicCopyDigestOf,
 * and without the counts of AI calls, AIs, searches and digs: they move while the request waits, with each call of the debate and of its
 * private digs, and are no part of what the person agreed to. The published copy carries the counts of the moment it goes public.
 */
export function agreedCopyDigestOf(debate: PublicDebate, pseudonym: string): string {
  const { calls: _calls, ...agreed } = debate;
  return createHash("sha256").update(`agreed:2:${publicCopyDigestOf(agreed, pseudonym)}`, "utf8").digest("hex");
}

/** The debate's own copy, with what a cleaned version of it is bound to. */
const cleanableCopyOf = (staged: StagedPublication, answer: Answer): CleanableCopy => {
  const digestOf = (debate: PublicDebate): string => agreedCopyDigestOf(debate, staged.pseudonym);
  return Object.freeze({ debate: staged.publicDebate, digest: digestOf(staged.publicDebate), answerId: answer.answer_id, answerVersion: answer.answer_version, digestOf });
};
export type PublishedCleanedVersion = Readonly<{ proposalId: string; copyDigest: string; cleanedDigest: string; mark: CryptoEnvelope }>;

/** What publishing a request the site keeps needs (migration 0296): the two steps of the try that holds it. */
export type RequestedPublicationStore = Readonly<{
  prepare(publicationRef: string): Promise<Readonly<{ outcome: "PREPARED" | "NOT_TAKEN" | "ALREADY_PUBLIC" | "COLLISION"; grantTokenHash: string | null }>>;
  /** `cleaned`: the copy is a cleaned version the person said yes to. That yes is asked again, and the page's mark written, in the publish's own transaction. */
  publish(input: Readonly<{ publicationRef: string; grantTokenHash: string; content: CryptoEnvelope; presentedAt: Date; expectedPseudonym: string;
    cleaned?: PublishedCleanedVersion }>): Promise<"PUBLISHED" | "NOT_TAKEN" | "CHANGED" | "NO_INTENT">;
}>;

/** Decision 13: what a Free debate's publishing needs without a session: the sweep's own, one per pass. */
export type FreePublicationStore = Readonly<{
  prepare(runId: string, publicationRef: string): Promise<Readonly<{ outcome: "PREPARED" | "NOT_WAITING" | "ALREADY_PUBLIC" | "NO_SESSION" | "COLLISION"; grantTokenHash: string | null }>>;
  publish(input: Readonly<{ runId: string; publicationRef: string; grantTokenHash: string; content: CryptoEnvelope; presentedAt: Date }>): Promise<"PUBLISHED" | "NOT_WAITING" | "NO_INTENT">;
  refuse(runId: string): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND">;
}>;

/**
 * WAITING_FOR_CHECK: the end-of-debate check may still answer, or the answer moved on while the checks ran.
 * WAITING_FOR_APPROVAL: that check flagged it, and no staff approval covers the flag yet. REMOVED: that check asked for
 * its deletion, which the erasure carries out. Each of them, like CHECK_UNAVAILABLE, publishes nothing and records nothing
 * on the Free ask, so a later pass asks again.
 */
export type FreePublishOutcome = "PUBLISHED" | "REFUSED" | "CHECK_UNAVAILABLE" | "WAITING_FOR_CHECK" | "WAITING_FOR_APPROVAL"
  | "REMOVED" | "NOT_WAITING" | "NO_SESSION";

/**
 * The end-of-debate check as a Free debate's way to the public page asks it (main.ts): the answer's hold (HELD while the
 * worker's check may still answer, REMOVED once the check asked for the debate's deletion), then the gate an owner's
 * Publish passes (synthesis-check/publish-gate.ts).
 */
export type FreeEndCheck = Readonly<{
  stateOf(input: Readonly<{ runId: string; answerId: string; answerVersion: number }>): Promise<"SHOW" | "HELD" | "REMOVED">;
  decide: SynthesisPublishGate["decide"];
}>;

export interface PublicationApplication {
  reconcileKeyCleanup(limit?: number): Promise<number>;
  reconcileKeyProvisionCleanup(limit?: number): Promise<number>;
  preflightGrant(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
    grantToken: string;
    action: "PUBLISH";
  }>): Promise<boolean>;
  auditPreflightDenial(input: Readonly<{
    authenticated: AuthenticatedSession;
    requestId: string | undefined;
  }>): Promise<boolean>;
  /**
   * Security review F2: `dig` (true) only for a dig, which is never published, so the page offers no Publish.
   * `public_stage` KEPT_PRIVATE only for a private Free debate the publication check refused, which stays private for good, with
   * `public_stage_reason` beside it when the check's codes are known (migration 0206).
   * `may_publish` (true) only for the owner's own finished private debate that is not a dig and did not run on Free: where the page
   * offers "Make public".
   */
  readOwnedVisibility(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
  }>): Promise<Readonly<{
    state: "PRIVATE" | "PUBLISHED";
    public_ref: string | null;
    dig?: boolean;
    public_stage?: "KEPT_PRIVATE";
    public_stage_reason?: PublicRefusalReason;
    may_publish?: boolean;
  }> | null>;
  /**
   * The session owner's own debate published at this reference (its run id), or null: no such page, a page not public now, or a page someone
   * else owns, alike. Absent: the route answers null for every page.
   */
  readOwnedPublication?(input: Readonly<{
    publicationRef: string;
    authenticated: AuthenticatedSession;
  }>): Promise<string | null>;
  /**
   * Security review F2 (migration 0171): is this debate of the session's owner a dig? The owner decided that a dig is never published; the route
   * asks right after the grant's check, before it reads the answer or runs a check. Absent: the route does not ask (publish still refuses a dig).
   */
  isDig?(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
  }>): Promise<boolean>;
  /**
   * Migration 0237: the digest of the public copy this Publish would put out, which a wait is bound to. Absent: no press is kept as
   * a wait (the route answers 503 as before).
   */
  publicCopyDigest?(input: Readonly<{
    runId: string; answer: Answer; authenticated: AuthenticatedSession; source: AuthSourceContext; contentLease?: PublicationContentLease;
  }>): Promise<string | null>;
  /** Migration 0296: the digest of the copy the person agrees to (agreedCopyDigestOf), and the pen name the copy goes out under: what a press the site keeps is bound to. */
  publicCopyOf?(input: Parameters<NonNullable<PublicationApplication["publicCopyDigest"]>>[0]): Promise<Readonly<{ digest: string; pseudonym: string }> | null>;
  publish(input: Readonly<{
    runId: string;
    answer: Answer;
    authenticated: AuthenticatedSession;
    grantToken: string;
    source: AuthSourceContext;
    /** hate-speech S02 (SPEC-v2 R1, D-S02-22): required, so every caller names the check it runs. */
    contentCheck: PublicationContentCheck;
    /** FIX-HS2-p1 sd-B1: the route's lease; the judge is awaited outside it. */
    contentLease?: PublicationContentLease;
  }>): Promise<PublicationPublishResult | null>;
  /**
   * Null: not public now, or it cannot be read. `sayUnavailable`: a debate that only cannot be read for the moment rejects with
   * PublicDebateUnavailableError instead, so null then says that it is not there to be read.
   */
  readPublicDebate(publicationRef: string, read?: Readonly<{ sayUnavailable?: true }>): Promise<PublicDebate | null>;
  /**
   * The page as it was at a moment (`PublicPageAsOf`) with rows put on top (`mergedPublicDebate`'s `added`), for a dig kept on the person's
   * private copy of the debate. Null when the page is not public now or any part of it cannot be read: never the snapshot alone.
   */
  readPublicDebateAsOf?(publicationRef: string, asOf: PublicPageAsOf, added: readonly AddedPageUpdate[]): Promise<PublicDebate | null>;
  /**
   * The page a dig's material is built from (stage 1, one answer), by the same read and the same rules: as it reads now, or, with `view`, as
   * `readPublicDebateAsOf` gives it; with what the dig writes the whole answer again from beside it, which no page is ever served.
   */
  readPublicPageForDig?(publicationRef: string, view?: PublicPageView, read?: Readonly<{ sayUnavailable?: true }>): Promise<PublicPageForDig | null>;
  /**
   * The public page's upvote count (owner, 30 Nov 2026: the count on the page's byline): how many accounts upvote this public
   * debate now, read apart from the page itself, so a count that cannot be read never takes the page down. Null when it
   * cannot be read or the debate is not public now; the route then sends the page without a count. Absent: no count is sent.
   */
  readVoteCount?(publicationRef: string): Promise<number | null>;
  /**
   * Which cards under the main question are not free now, read apart from the page, so that states that cannot be read never take the page
   * down. Null when they cannot be read or the debate is not public now; the route then says nothing of them.
   */
  readPublicCards?(publicationRef: string): Promise<PublicCardsRead | null>;
  /** Decision 33: is this a public debate hidden under review? Only the plain line follows. */
  isUnderReview?(publicationRef: string): Promise<boolean>;
  /** One page of the public list; with `languages`, only the debates in them, each with its language, and every language's count. */
  list(limit: number, offset: number, languages?: readonly string[]): Promise<Readonly<{
    items: readonly Readonly<{
      public_ref: string;
      author_pseudonym: string;
      question: string;
      published_at: string;
      models?: readonly string[];
      verdict: PublicDebate["answer"]["verdict"];
      confidence_band: string | null;
      vote_count?: number;
      trust_counts?: PublicTrustCounts;
      totals?: RunTotals;
      language?: string;
      main_answer_one_company?: true;
      one_company?: true;
      answer_unchecked?: true;
    }>[];
    total: number;
    languages?: readonly Readonly<{ code: string; total: number }>[];
  }>>;
}

/**
 * Side-by-side final fix wave P5: what readPublicDebate needs to tell a newer release's snapshot from this release's own
 * (or an older one's) — this API's release key and a reader of a run's `core.run.release_key` (the runtime pool's
 * PostgresAskApplication.readRunReleaseKey, wired in main.ts). The rule is the owner reads' (madeByNewerRelease).
 */
export type PublicSnapshotReleases = Readonly<{
  ownReleaseKey: string;
  readRunReleaseKey(runId: string): Promise<string | null>;
  /**
   * Whether the published debate's own run says only AIs from one company took part (its receipt's `one_company` member), read at
   * each read of a debate it can be true of (`mayBeOneCompanys`) and never stored with the page. Absent: never said.
   */
  readRunOneCompany?(runId: string): Promise<boolean>;
  /** What AIs of another company checked in that run, read only once the page says one company wrote it. Absent: never said. */
  readRunOtherCompanyChecked?(runId: string): Promise<OtherCompanyChecked | null>;
}>;

/**
 * The public debate cannot be read for the moment, and nothing is said of whether it is public: public reads are held after a restore, or the
 * database, the key store or the content lease failed. The routes that show it answer a retryable 503, never their own "not found".
 */
export class PublicDebateUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super("PUBLIC_DEBATE_UNAVAILABLE", options);
    this.name = "PublicDebateUnavailableError";
  }
}

/** The database's own failure, not a fault of this code: the pool's typed one, or a driver error of a class that passes. */
function databaseFailed(error: unknown): boolean {
  const code = (error as Readonly<{ code?: unknown }> | null)?.code;
  return isDatabaseFailure(error) || (error instanceof Error && typeof code === "string" && /^(?:08|40|53|55|57|58)[0-9A-Z]{3}$/u.test(code));
}

export class PostgresPublicationApplication implements PublicationApplication {
  readonly #keyAlarm = createPublicKeyAlarm();

  constructor(
    private readonly repository: PostgresPublicationRepository,
    private readonly cipher: PublicationCipher,
    private readonly clock: () => Date = () => new Date(),
    private readonly cleanupRepository: PostgresPublicationRepository = repository,
    private readonly stories: PublicationStoryReader = NO_PUBLICATION_STORIES,
    private readonly mapViews: MapViewReader = NO_MAP_VIEWS,
    /** Final fix wave P5: null (no release to compare with) reads an unparsable snapshot as before C14: not found. */
    private readonly releases: PublicSnapshotReleases | null = null,
    /** Decision 13: the page's copies; null: the snapshot alone. */
    private readonly publicPage: PublicPageReader | null = null,
    /** NV-07: true while a detected restore holds public reads (owner releases it). */
    private readonly publicReadsHeld: () => boolean = () => false,
    /** Stage 1, Task 13: the end game a debate goes public with; null: a debate goes public as its plain text alone. */
    private readonly endGames: PublicEndGameReader | null = null
  ) {}

  /**
   * The debates whose publishing check ran out of time on their text with its end game, by run id: each is asked next, and goes public, as
   * its plain text (`plainTextOf`). In memory: after a restart the structure is tried once more. Forgotten once published or refused.
   * "WAIT": it belongs to a Publish that waits for its checks (0237) and ends with that wait. While one waits the route takes no other
   * press, so the next press an owner makes comes after it, however it ended, and is checked whole again.
   */
  readonly #tooLongWithEndGame = new Map<string, "TRY" | "WAIT">();

  /** What this try of a publish has checked and publishes: the snapshot as built, or its plain text once the check ran out of time on it. */
  #copyToTry(runId: string, staged: StagedPublication): StagedPublication {
    return this.#tooLongWithEndGame.has(runId.toLowerCase()) ? plainTextOf(staged) : staged;
  }

  /** Migration 0237: this debate's press is kept as a wait now, and what its check found belongs to that wait. */
  publishWaitOpened(runId: string): void {
    if (this.#tooLongWithEndGame.has(runId.toLowerCase())) this.#tooLongWithEndGame.set(runId.toLowerCase(), "WAIT");
  }

  /** What a check of that copy means for the next try. */
  #afterCheck(runId: string, tried: StagedPublication, checked: PublicationCheckResult, by: "TRY" | "WAIT"): void {
    if (checked.outcome === "BLOCK" || checked.outcome === "UNSURE") this.#tooLongWithEndGame.delete(runId.toLowerCase());
    else if (tried.publicDebate.end_game !== undefined && ranOutOfTime(checked)) this.#tooLongWithEndGame.set(runId.toLowerCase(), by);
  }

  /** The body every publish builds, with the application's own readers, and its advice flag (`buildPublicDebate`). */
  async #buildPublicDebateBody(input: Omit<PublicBodyInput, "readers">): ReturnType<typeof buildPublicDebate> {
    return buildPublicDebate({ ...input, readers: { stories: this.stories, repository: this.repository, mapViews: this.mapViews,
      ...(this.endGames === null ? {} : { endGames: this.endGames }) } });
  }

  /**
   * Decision 13: A FREE DEBATE GOES PUBLIC when finished, with no session: the same body and the same publication check as an owner's publish, the clarifying answers published with the
   * question and checked with it. A refusal keeps it private for good; an unavailable check records nothing, and the sweep tries again. 0137's core.publish_free_debate does the rest.
   * Before the publication check, the end-of-debate check must allow this answer through the gate an owner's Publish passes (#endCheckOf); under the lease that
   * publishes, the answer must still be the one both checks read and the debate neither held nor removed by that check, as an owner's Publish re-reads its answer there.
   */
  async publishFreeDebate(input: Readonly<{
    runId: string; answer: Answer; owner: { userId: string; ownerRef: string }; purposeLines: PurposeLines | null; source: AuthSourceContext; contentCheck: PublicationContentCheck;
    /** Required, so every caller names the end-of-debate check it asks. */
    endCheck: FreeEndCheck;
    store: FreePublicationStore; lease: PublicationContentLease;
  }>): Promise<FreePublishOutcome> {
    const owner = input.owner;
    if (input.answer.run_ref !== input.runId || input.answer.terminal === "BLOCKED") {
      await input.store.refuse(input.runId);
      return "REFUSED";
    }
    if (isRunContentLeaseHeld()) throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
    const ended = await this.#endCheckOf(input);
    if (ended !== null) return ended;
    const built = await input.lease.run(async () => {
      const pseudonym = await this.repository.readAuthorPseudonym(input.runId, owner.userId, owner.ownerRef);
      if (pseudonym === null) return null;
      const { body, advice, openPaths } = await this.#buildPublicDebateBody({ runId: input.runId, answer: input.answer, owner, source: input.source });
      const publicationRef = randomUUID();
      const occurredAt = this.clock();
      return Object.freeze({ publicationRef, occurredAt, pseudonym, advice, openPaths, whole: true, publicDebate: PublicDebateSchema.parse({ public_ref: publicationRef, author_pseudonym: pseudonym, published_at: occurredAt.toISOString(), ...body,
        question: questionWithPurposeLines(body.question, input.purposeLines ?? undefined) }) });
    });
    if (built === null) return "NOT_WAITING";
    const staged = this.#copyToTry(input.runId, built);
    if (isRunContentLeaseHeld()) throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
    let checked: Awaited<ReturnType<PublicationContentCheck["check"]>>;
    try {
      checked = await input.contentCheck.check({ runId: input.runId, snapshot: staged.publicDebate });
    } catch (error) {
      logCheckFailed(input.source.requestId, storyReadDiagnostic(error));
      return "CHECK_UNAVAILABLE";
    }
    // Deleted while it was checked.
    if (checked.outcome === "UNAVAILABLE" && checked.debate_gone === true) return "NOT_WAITING";
    this.#afterCheck(input.runId, staged, checked, "TRY");
    if (checked.outcome === "BLOCK" || checked.outcome === "UNSURE") {
      await input.store.refuse(input.runId);
      return "REFUSED";
    }
    if (checked.outcome !== "ALLOW") return "CHECK_UNAVAILABLE";
    return input.lease.run(async () => {
      // The run's content lease is shared: holding it does not stop a verdict, a removal or a new answer version from being
      // written meanwhile (the check's own insert takes the same shared lease). What keeps this publish safe is the gate's
      // rule: its PROCEED rests on the one final verdict of record for this synthesis, or on an approval, which is never
      // withdrawn, and a later version of the answer keeps the same synthesis. These reads catch only what was written
      // before them: an answer that moved on while the checks ran (the next pass checks the new one), or a hold or a
      // removal now in force.
      const current = await input.lease.readAnswer();
      if (current === null) return "NOT_WAITING";
      if (current.run_ref !== input.runId || current.answer_id !== input.answer.answer_id
        || current.answer_version !== input.answer.answer_version) return "WAITING_FOR_CHECK";
      const state = await input.endCheck.stateOf({ runId: input.runId, answerId: input.answer.answer_id, answerVersion: input.answer.answer_version });
      if (state !== "SHOW") return state === "REMOVED" ? "REMOVED" : "WAITING_FOR_CHECK";
      const prepared = await input.store.prepare(input.runId, staged.publicationRef);
      if (prepared.outcome === "NO_SESSION") return "NO_SESSION";
      if (prepared.outcome !== "PREPARED" || prepared.grantTokenHash === null) return "NOT_WAITING";
      const cipher = await this.cipher.create(staged.publicationRef, input.runId);
      try {
        const content = cipher.encrypt(storedPublicCopyOf(staged.publicDebate));
        const pieces = sealedPiecesOf(cipher, staged);
        const published = await input.store.publish({ runId: input.runId, publicationRef: staged.publicationRef, grantTokenHash: prepared.grantTokenHash, content, presentedAt: staged.occurredAt });
        if (published !== "PUBLISHED") await this.cipher.destroy(staged.publicationRef).catch(() => undefined);
        else {
          this.#tooLongWithEndGame.delete(input.runId.toLowerCase());
          await this.#recordPieces(staged.publicationRef, owner.ownerRef, pieces);
        }
        return published === "PUBLISHED" ? "PUBLISHED" : "NOT_WAITING";
      } finally {
        cipher.close();
      }
    });
  }

  /**
   * Migration 0237: the digest of the public copy an owner's Publish would put out now (publicCopyDigestOf), built as that Publish
   * builds it, so a press kept as a wait is bound to what the person pressed on. Null: there is no copy to build (a dig, a debate
   * already public, or not the owner's now).
   */
  async publicCopyDigest(input: Parameters<PostgresPublicationApplication["publicCopyOf"]>[0]): Promise<string | null> {
    const staged = await this.#pressedCopy(input);
    return staged === null ? null : publicCopyDigestOf(staged.publicDebate, staged.pseudonym);
  }

  /**
   * Migration 0296: the copy a kept press is bound to (agreedCopyDigestOf) and its pen name. A copy with a part that could not be read is
   * built once more, and then the press fails: bound to it, the request would end as changed at its first try.
   */
  async publicCopyOf(input: Readonly<{
    runId: string; answer: Answer; authenticated: AuthenticatedSession; source: AuthSourceContext; contentLease?: PublicationContentLease;
  }>): Promise<Readonly<{ digest: string; pseudonym: string }> | null> {
    const first = await this.#pressedCopy(input);
    const staged = first === null || first.whole ? first : await this.#pressedCopy(input);
    if (staged === null) return null;
    if (!staged.whole) throw new Error("PUBLICATION_COPY_UNREAD");
    return Object.freeze({ digest: agreedCopyDigestOf(staged.publicDebate, staged.pseudonym), pseudonym: staged.pseudonym });
  }

  /**
   * The copy a cleaned version is made from, built by the site's own work as a press builds it. LATER: a part of it, or the answer, cannot be
   * read just now, or the debate is public. Null: the answer moved on.
   */
  async cleanableCopy(input: Readonly<{ runId: string; answerId: string; answerVersion: number; owner: Readonly<{ userId: string; ownerRef: string }>;
    lease: PublicationContentLease }>): Promise<CleanableCopy | "LATER" | null> {
    const answer = await input.lease.run(input.lease.readAnswer);
    if (answer === null) return "LATER";
    if (answer.run_ref !== input.runId || answer.answer_id !== input.answerId || answer.answer_version !== input.answerVersion || answer.terminal === "BLOCKED") return null;
    const staged = await input.lease.run(() => this.stageOwnedPublication({ runId: input.runId, answer, owner: input.owner,
      source: { ip: "", userAgent: "", requestId: "cleaned-version-sweep" } }));
    return staged === null || !staged.whole ? "LATER" : cleanableCopyOf(staged, answer);
  }

  async #pressedCopy(input: Parameters<PostgresPublicationApplication["publicCopyOf"]>[0]): Promise<StagedPublication | null> {
    const lease: PublicationContentLease = input.contentLease ?? { run: (use) => use(), readAnswer: async () => input.answer };
    if (input.answer.run_ref !== input.runId || input.answer.terminal === "BLOCKED") return null;
    return lease.run(() => this.stageOwnedPublication({ runId: input.runId, answer: input.answer,
      owner: { userId: input.authenticated.userId, ownerRef: input.authenticated.ownerRef }, source: input.source }));
  }

  /**
   * Migration 0237: ONE TRY OF A PUBLISH THAT WAITS FOR ITS CHECKS, with no session (the sweep, publish-wait.ts). The owner pressed Publish on
   * `answerId` at `answerVersion`; a check could not run then. This try asks what an owner's Publish asks: the debate's answer as its owner
   * reads it now (an answer that changed, or a debate erased or no longer theirs, ends the wait), the snapshot built as an owner's Publish
   * builds it (stageOwnedPublication), which must be the copy the person pressed on (its digest; else the wait ends CHANGED, as it does for
   * a new answer version, before any check and so with no AI call), then the end-of-debate check through the gate an owner's Publish
   * passes, then the publication check on that very snapshot. A refusal ends the wait with the check's statement; a check that cannot run
   * leaves it waiting.
   * Under the lease that publishes, the answer must still be the one both checks read, and the debate neither held nor removed by its
   * check, as an owner's Publish re-reads its answer there; the database then asks every condition of the wait again
   * (0237's identity.publish_wait_holds) and writes what 0137's Free publish writes.
   */
  async publishWaitingDebate(input: Readonly<{
    runId: string; answerId: string; answerVersion: number; owner: { userId: string; ownerRef: string }; source: AuthSourceContext;
    /** The digest of the public copy the person pressed Publish on (publicCopyDigestOf): only that copy goes public. */
    publicCopyDigest: string;
    contentCheck: PublicationContentCheck;
    /** Required, so every caller names the end-of-debate check it asks. */
    endCheck: FreeEndCheck;
    store: WaitingPublicationStore; lease: PublicationContentLease;
  }>): Promise<WaitingPublishOutcome> {
    const unavailable = Object.freeze({ kind: "CHECK_UNAVAILABLE" as const });
    const ended = Object.freeze({ kind: "ENDED" as const });
    const changed = Object.freeze({ kind: "CHANGED" as const });
    const pressedOn = (answer: Answer): boolean => answer.run_ref === input.runId && answer.answer_id === input.answerId
      && answer.answer_version === input.answerVersion;
    let answer: Answer | null;
    try {
      answer = await input.lease.run(input.lease.readAnswer);
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return ended;
      throw error;
    }
    if (answer === null || answer.terminal === "BLOCKED") return ended;
    if (!pressedOn(answer)) return changed;
    const pressed = answer;
    const built = await input.lease.run(() => this.stageOwnedPublication({ runId: input.runId, answer: pressed, owner: input.owner, source: input.source }));
    if (built === null) return ended;
    // What would go public now must be the copy the person pressed Publish on: anything changed since ends the wait, before any check.
    if (publicCopyDigestOf(built.publicDebate, built.pseudonym) !== input.publicCopyDigest) return changed;
    // The same copy; without its end game once a check ran out of time on it whole.
    const staged = this.#copyToTry(input.runId, built);
    if (isRunContentLeaseHeld()) throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
    const endChecked = await this.#endCheckOf({ runId: input.runId, answer, source: input.source, endCheck: input.endCheck, lease: input.lease });
    if (endChecked === "WAITING_FOR_APPROVAL") return Object.freeze({ kind: "APPROVAL_REQUIRED" as const });
    if (endChecked === "REMOVED") return ended;
    if (endChecked !== null) return unavailable;
    if (isRunContentLeaseHeld()) throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
    let checked: Awaited<ReturnType<PublicationContentCheck["check"]>>;
    try {
      checked = await input.contentCheck.check({ runId: input.runId, snapshot: staged.publicDebate });
    } catch (error) {
      logCheckFailed(input.source.requestId, storyReadDiagnostic(error));
      return unavailable;
    }
    // Deleted while it was checked.
    if (checked.outcome === "UNAVAILABLE" && checked.debate_gone === true) return ended;
    this.#afterCheck(input.runId, staged, checked, "WAIT");
    if (checked.outcome === "BLOCK" || checked.outcome === "UNSURE") return Object.freeze({ kind: "REFUSED" as const, statement: checked.statement });
    if (checked.outcome !== "ALLOW") return unavailable;
    return input.lease.run(async (): Promise<WaitingPublishOutcome> => {
      // As publishFreeDebate: the shared lease does not stop a new answer version, a hold or a removal from being written meanwhile; these
      // reads catch what was written before them, and the gate's PROCEED rests on the final verdict of record or on an approval.
      const current = await input.lease.readAnswer();
      if (current === null) return ended;
      if (!pressedOn(current)) return changed;
      const state = await input.endCheck.stateOf({ runId: input.runId, answerId: input.answerId, answerVersion: input.answerVersion });
      if (state === "REMOVED") return ended;
      if (state !== "SHOW") return unavailable;
      const prepared = await input.store.prepare(input.runId, staged.publicationRef);
      if (prepared.outcome === "NOT_WAITING" || prepared.outcome === "ALREADY_PUBLIC") return ended;
      if (prepared.outcome !== "PREPARED" || prepared.grantTokenHash === null) return unavailable;
      const cipher = await this.cipher.create(staged.publicationRef, input.runId);
      try {
        const content = cipher.encrypt(storedPublicCopyOf(staged.publicDebate));
        const pieces = sealedPiecesOf(cipher, staged);
        const published = await input.store.publish({ runId: input.runId, publicationRef: staged.publicationRef, grantTokenHash: prepared.grantTokenHash,
          content, presentedAt: staged.occurredAt, expectedPseudonym: staged.pseudonym });
        if (published !== "PUBLISHED") await this.cipher.destroy(staged.publicationRef).catch(() => undefined);
        else {
          this.#tooLongWithEndGame.delete(input.runId.toLowerCase());
          await this.#recordPieces(staged.publicationRef, input.owner.ownerRef, pieces);
        }
        return published === "PUBLISHED" ? Object.freeze({ kind: "PUBLISHED" as const }) : published === "CHANGED" ? changed
          : published === "NOT_WAITING" ? ended : unavailable;
      } finally {
        cipher.close();
      }
    });
  }

  /**
   * Migration 0296: ONE TRY OF A PRESS THE SITE KEEPS, with no session (publish-request.ts). It asks what an owner's Publish asks, in this
   * order: the answer and the copy are the ones the person agreed to; the end-of-debate check; the publication check, unless this very copy
   * passed it before; and only then whether that first check's mark needs a person on the team, so nobody is asked to read a debate the
   * second check refuses anyway. Under the lease that publishes, the answer is read again and the database asks every condition again.
   */
  async publishRequestedDebate(input: Readonly<{
    runId: string; answerId: string; answerVersion: number; owner: { userId: string; ownerRef: string }; source: AuthSourceContext;
    /** The digest of the copy the person agreed to (agreedCopyDigestOf): only that copy goes public. It is the debate's own copy, or the cleaned one they said yes to. */
    publicCopyDigest: string;
    /** Absent: this site prepares no cleaned versions. */
    cleanedVersion?: CleanedVersionAtPublish;
    /** The key of the copy that passed the publication check before (passedCopyKeyOf), and where a new one is kept the moment it is known. */
    passedCopyKey: string | null; keepPassed(key: string): Promise<void>;
    /** What the check said when it refused this very copy before: the same refusal again, and no AI is asked. */
    refusedBefore: Readonly<{ statement: PublicationRefusalStatement; refused: readonly RefusedKind[] }> | null;
    contentCheck: PublicationContentCheck;
    /** `markedVersion`: after a decision that asks for an approval, the answer version the check marked. */
    endCheck: FreeEndCheck & Readonly<{ markedVersion(): number | null }>;
    store: RequestedPublicationStore; lease: PublicationContentLease;
  }>): Promise<RequestedPublishOutcome> {
    const later = Object.freeze({ kind: "LATER" as const, ours: true });
    /** The end-of-debate check, or what stands beside its answer, may still move by itself. */
    const beingChecked = Object.freeze({ kind: "LATER" as const, ours: false });
    const waiting = Object.freeze({ kind: "WAITING_FOR_AIS" as const });
    const endedAs = (reason: "ANSWER_CHANGED" | "PEN_NAME_CHANGED" | "REMOVED" | "NOT_ALLOWED"): RequestedPublishOutcome => Object.freeze({ kind: "ENDED" as const, reason });
    const pressedOn = (answer: Answer): boolean => answer.run_ref === input.runId && answer.answer_id === input.answerId
      && answer.answer_version === input.answerVersion;
    const removed = async (): Promise<boolean> =>
      await input.endCheck.stateOf({ runId: input.runId, answerId: input.answerId, answerVersion: input.answerVersion }) === "REMOVED";
    let answer: Answer | null;
    try {
      answer = await input.lease.run(input.lease.readAnswer);
    } catch (error) {
      // Erased meanwhile: the site's own look (identity.settle_publish_requests) ends the request with that reason.
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return later;
      throw error;
    }
    if (answer === null) return await removed() ? endedAs("REMOVED") : later;
    if (answer.terminal === "BLOCKED") return endedAs("NOT_ALLOWED");
    if (!pressedOn(answer)) return endedAs("ANSWER_CHANGED");
    const pressed = answer;
    const debateStand = await input.cleanedVersion?.stand() ?? null;
    const own = await input.lease.run(() => this.stageOwnedPublication({ runId: input.runId, answer: pressed, owner: input.owner, source: input.source }));
    // No copy to build: public already, or no longer the owner's. The site's own look says which.
    if (own === null) return later;
    // A part that could not be read just now is no change of the debate.
    if (!own.whole) return later;
    const copy = cleanableCopyOf(own, pressed);
    // A press that is not on the debate's own copy is on the cleaned one the person said yes to. When that yes no longer stands, the press
    // ends: the debate's own copy never goes public, or to the check, in its place.
    const agreed = copy.digest === input.publicCopyDigest ? null : await input.cleanedVersion?.agreed(copy, input.publicCopyDigest) ?? null;
    if (agreed === null && copy.digest !== input.publicCopyDigest) return endedAs("ANSWER_CHANGED");
    // The whole copy is swapped here, once: the check, the sealed copy and the result beside it are all made from what `staged` holds.
    const staged: StagedPublication = agreed === null ? own : Object.freeze({ ...own, publicDebate: agreed.debate });
    if (isRunContentLeaseHeld()) throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
    // AIs do not always answer the same, so a copy that was refused is not put to any of them again, the end-of-debate check's included.
    const { refusedBefore } = input;
    if (refusedBefore !== null && await removed()) return endedAs("REMOVED");
    const endChecked = refusedBefore !== null ? null
      : await this.#endCheckOf({ runId: input.runId, answer, source: input.source, endCheck: input.endCheck, lease: input.lease });
    // The check says the same when its person deleted the debate meanwhile, which the site's own look tells apart.
    if (endChecked === "REMOVED") return await removed() ? endedAs("REMOVED") : beingChecked;
    // The debate just finished and its own check is still running: no AI is missing, and the page goes on saying that it is being checked.
    if (endChecked === "WAITING_FOR_CHECK") return beingChecked;
    if (endChecked !== null && endChecked !== "WAITING_FOR_APPROVAL") return waiting;
    // Always the whole copy, its end game included, and never its plain text (`plainTextOf`): every part that passed is kept between tries, so
    // a check that runs out of time goes on from there, and the kept "passed" stands for exactly the text that is sealed below.
    const passKey = passedCopyKeyOf(input.publicCopyDigest);
    if (refusedBefore !== null || input.passedCopyKey !== passKey) {
      const checked: PublicationCheckResult = refusedBefore !== null ? { outcome: refusedBefore.statement.outcome, ...refusedBefore }
        : await input.contentCheck.check({ runId: input.runId, snapshot: staged.publicDebate });
      // Deleted while it was checked: no AI is missing, and the site's own look ends the request with that reason.
      if (checked.outcome === "UNAVAILABLE" && checked.debate_gone === true) return beingChecked;
      if (checked.outcome === "BLOCK" || checked.outcome === "UNSURE") {
        // WHERE A CLEANED VERSION TAKES OVER: a refusal ends the request, and the site prepares a version without the refused parts beside it
        // (cleaned-version/prepare.ts). The person's yes to that version is a press of its own.
        await input.cleanedVersion?.refused(copy, debateStand, checked.refused ?? [], checked.statement.ground === "TERMS_AND_POSSIBLY_ILLEGAL", agreed);
        return Object.freeze({ kind: "ENDED" as const, reason: "REFUSED" as const, statement: checked.statement, refused: checked.refused ?? [] });
      }
      if (checked.outcome !== "ALLOW") return waiting;
      await input.keepPassed(passKey);
    }
    if (endChecked === "WAITING_FOR_APPROVAL") {
      const reviewOrigin = input.endCheck.markedVersion();
      return reviewOrigin === null ? later : Object.freeze({ kind: "NEEDS_TEAM" as const, reviewOrigin });
    }
    return input.lease.run(async (): Promise<RequestedPublishOutcome> => {
      const current = await input.lease.readAnswer();
      if (current === null) return await removed() ? endedAs("REMOVED") : later;
      if (!pressedOn(current)) return endedAs("ANSWER_CHANGED");
      const state = await input.endCheck.stateOf({ runId: input.runId, answerId: input.answerId, answerVersion: input.answerVersion });
      if (state === "REMOVED") return endedAs("REMOVED");
      if (state !== "SHOW") return beingChecked;
      const prepared = await input.store.prepare(staged.publicationRef);
      if (prepared.outcome === "NOT_TAKEN" || prepared.outcome === "ALREADY_PUBLIC") return Object.freeze({ kind: "NOT_TAKEN" as const });
      if (prepared.outcome !== "PREPARED" || prepared.grantTokenHash === null) return later;
      const cipher = await this.cipher.create(staged.publicationRef, input.runId);
      try {
        const content = cipher.encrypt(storedPublicCopyOf(staged.publicDebate));
        const pieces = sealedPiecesOf(cipher, staged);
        const published = await input.store.publish({ publicationRef: staged.publicationRef, grantTokenHash: prepared.grantTokenHash, content,
          presentedAt: staged.occurredAt, expectedPseudonym: staged.pseudonym,
          ...(agreed === null ? {} : { cleaned: { proposalId: agreed.proposalId, copyDigest: agreed.copyDigest, cleanedDigest: agreed.cleanedDigest, mark: cipher.encrypt(agreed.mark) } }) });
        if (published !== "PUBLISHED") await this.cipher.destroy(staged.publicationRef).catch(() => undefined);
        else {
          this.#tooLongWithEndGame.delete(input.runId.toLowerCase());
          await this.#recordPieces(staged.publicationRef, input.owner.ownerRef, pieces);
        }
        return published === "PUBLISHED" ? Object.freeze({ kind: "PUBLISHED" as const }) : published === "CHANGED" ? endedAs("PEN_NAME_CHANGED")
          : published === "NOT_TAKEN" ? Object.freeze({ kind: "NOT_TAKEN" as const }) : later;
      } finally {
        cipher.close();
      }
    });
  }

  /**
   * The end-of-debate check for a Free debate, through the gate an owner's Publish passes. Null: it allows this answer (a
   * clear answer, no synthesis, or a flag a staff approval covers). While the worker's check may still answer, the debate
   * waits for a later pass. A flag with no approval keeps it waiting, never refused for good, so an approval lets it go
   * public later. A deletion publishes nothing: the erasure takes the debate. A check that cannot answer, or any failure
   * here, records nothing: a later pass asks again, and the gate runs the check itself when none answered and none runs.
   */
  async #endCheckOf(input: Readonly<{
    runId: string; answer: Answer; source: AuthSourceContext; endCheck: FreeEndCheck; lease: PublicationContentLease;
  }>): Promise<FreePublishOutcome | null> {
    try {
      const state = await input.endCheck.stateOf({ runId: input.runId, answerId: input.answer.answer_id, answerVersion: input.answer.answer_version });
      if (state === "HELD") return "WAITING_FOR_CHECK";
      if (state === "REMOVED") return "REMOVED";
      const decision = await input.endCheck.decide({ runId: input.runId, answer: input.answer, contentLease: input.lease, startedAt: this.clock() });
      if (decision === "PROCEED") return null;
      if (decision === "APPROVAL_REQUIRED") return "WAITING_FOR_APPROVAL";
      if (decision === "REMOVED") return "REMOVED";
      return "CHECK_UNAVAILABLE";
    } catch (error) {
      logCheckFailed(input.source.requestId, storyReadDiagnostic(error));
      return "CHECK_UNAVAILABLE";
    }
  }

  /** The publication's key for a sweep's sealing, under its content lease, while it is public. Null: it is not. */
  /** Decision 33: the key for the two accounts' review, of a debate that may be hidden. Their authority was proved by the caller; never a public path. */
  async withReviewKey<T>(publicationRef: string, runId: string, use: (cipher: Awaited<ReturnType<PublicationCipher["open"]>>) => T): Promise<T> {
    return this.repository.withContentLease(publicationRef, async () => {
      const prepared = await this.cipher.open(publicationRef, runId);
      try {
        return use(prepared);
      } finally {
        prepared.close();
      }
    });
  }

  async withPublicationKey<T>(publicationRef: string, use: (cipher: Awaited<ReturnType<PublicationCipher["open"]>>) => T): Promise<T | null> {
    return this.repository.withContentLease(publicationRef, async () => {
      const snapshot = await this.repository.readPublic(publicationRef);
      if (snapshot === null) return null;
      const prepared = await this.cipher.open(publicationRef, snapshot.runId);
      try {
        return use(prepared);
      } finally {
        prepared.close();
      }
    });
  }

  /**
   * The debate a publication's snapshot names and when its snapshot was written; null when it is not public now. The page's sweep
   * reads it, outside any request, for the counts each page copy keeps (./public-page-counts.ts). No content is opened.
   */
  async readPublicationRun(publicationRef: string): Promise<Readonly<{ runId: string; publishedAt: Date }> | null> {
    const snapshot = await this.repository.readPublic(publicationRef);
    return snapshot === null ? null : Object.freeze({ runId: snapshot.runId, publishedAt: snapshot.createdAt });
  }

  /**
   * Migration 0281: the debate's own pieces, written beside the first copy right after the publish. It never fails the publish: a write that
   * fails, or that the database does not record, is told with a code and no text. A write that fails is asked once more, the same. The end
   * game is left out only when the database refuses its size: the advice flag then goes alone, so the page keeps its line under its plain text.
   */
  async #recordPieces(publicationRef: string, ownerRef: string, sealed: SealedPagePieces | null): Promise<void> {
    const record = this.publicPage?.recordResult;
    if (sealed === null || record === undefined) return;
    let first = sealed.first;
    let again = true;
    for (;;) {
      try {
        const outcome = await record.call(this.publicPage, publicationRef, ownerRef, first, sealed.advice);
        if (outcome !== "RECORDED" && outcome !== "ALREADY") {
          console.error(JSON.stringify({ event: "api.publication.result_not_recorded", id: publicationRef, outcome }));
        }
        return;
      } catch (error) {
        console.error(JSON.stringify({ event: "api.publication.result_not_recorded", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
        if (first !== null && refusedBySize(error)) {
          first = null;
          again = true;
        } else if (again) again = false;
        else return;
      }
    }
  }

  /**
   * Migration 0281: the pieces as their rows hold them, read beside the page's other copies; none when they cannot be read (told once,
   * content-free): the page is then served as its plain text. Never throws.
   */
  async #sealedPiecesOf(publicationRef: string): Promise<readonly PublicResultPieceRead[]> {
    const read = this.publicPage?.readResult;
    if (read === undefined) return [];
    try {
      return await read.call(this.publicPage, publicationRef);
    } catch (error) {
      console.error(JSON.stringify({ event: "api.publication.result_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
      return [];
    }
  }

  /** Those rows opened with the publication's key, by their names; one that does not open is left out (told, content-free). */
  #openedPieces(publicationRef: string, sealed: readonly PublicResultPieceRead[], open: (envelope: CryptoEnvelope) => unknown): ReadonlyMap<string, unknown> {
    return new Map(sealed.flatMap((row): Array<[string, unknown]> => {
      try {
        return [[row.piece, open(row.content)]];
      } catch (error) {
        console.error(JSON.stringify({ event: "api.publication.result_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
        return [];
      }
    }));
  }

  /**
   * The first snapshot with what contributions and reports added since, and whether it shows a copy of a several-company dig
   * (`mergedPublicPage`). When they cannot be read for the moment, the debate cannot either: the snapshot alone would take from an open page
   * what it shows, and from a dig or a report the part it is made from. Only a row of the list (`listRow`), or a page whose copies were read
   * and do not open or fit, is then the snapshot alone, with the advice line of a debate that asked for a thing; a row of the list carries no
   * such line, and whether its debate did is never asked. `forDig`: with what a dig on the page starts from, which a debate that keeps no end
   * game never has, also one that asked for a thing and got an ordinary answer.
   */
  async #withPage(snapshot: PublicDebate, publicationRef: string, runId: string, view: PublicPageView | null,
    { listRow, forDig }: Readonly<{ listRow: boolean; forDig: boolean }>): Promise<PublicPageRead | null> {
    const alone = { debate: snapshot, severalCompanyDigShown: false };
    if (this.publicPage === null) return view === null ? alone : null;
    // Decision 33, failing shut: a page whose review cannot be read is not served, because its first snapshot may hold what was corrected.
    let overlay: PublicReviewOverlay | null = { changed: false, corrections: [] };
    try {
      if (this.publicPage.readOverlay !== undefined) overlay = await this.publicPage.readOverlay(publicationRef);
    } catch (error) {
      console.error(JSON.stringify({ event: "api.publication.review_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
      throw new PublicDebateUnavailableError({ cause: error });
    }
    if (overlay === null) return null;
    const reviewed = overlay.changed || overlay.corrections.length > 0;
    // What a dig starts from follows what the debate keeps; where that cannot be read, or nobody can be asked, whether it `asked` for a thing.
    let kept: Promise<boolean | null> | undefined;
    const digBase = async (asked: boolean): Promise<Readonly<{ forDig?: Readonly<{ hadEndGame: boolean }> }>> => {
      const read = this.publicPage?.runKeepsEndGame;
      if (!forDig) return {};
      kept ??= read === undefined ? Promise.resolve(null) : this.#runRead<boolean | null>(() => read.call(this.publicPage, runId)).catch(() => null);
      return { forDig: { hadEndGame: (await kept) ?? asked } };
    };
    // Whether the page's first debate asked for a thing: its own row, in the frame of the run's other facts; only a debate with paths can.
    // Where that cannot be read either, the line is shown (Ruling 37 leans to showing).
    const hadEndGame = async (): Promise<Readonly<{ hadEndGame: boolean; forDig?: Readonly<{ hadEndGame: boolean }> }>> => {
      const read = this.publicPage?.runHasEndGame;
      const had = !listRow && read !== undefined && snapshot.branches !== undefined ? await this.#runRead<boolean | null>(() => read.call(this.publicPage, runId)).catch(() => null) : false;
      return { hadEndGame: had ?? true, ...await digBase(had === true) };
    };
    let prepared: Awaited<ReturnType<PublicationCipher["open"]>> | undefined;
    let copiesRead = false;
    try {
      const page = this.publicPage;
      const readUpdates = Promise.resolve(page.readUpdates(publicationRef));
      const [updates, reports, cards, reportOutcomes, sealedPieces] = await Promise.all([readUpdates, page.readReports(publicationRef),
        // After the updates: a row that lands between the two reads would come without its dig's cards, and one of them would look free. A row of
        // the list shows no path, so it asks nothing of the cards.
        listRow ? null : readUpdates.then(() => page.readCards?.(publicationRef) ?? null),
        Promise.resolve().then(() => page.readReportOutcomes?.(publicationRef) ?? []).catch((error: unknown): readonly PublicReportOutcomeRead[] => {
          // The page is served without the reservation lines (its reports read as their copies say), and the miss is told once, content-free.
          console.error(JSON.stringify({ event: "api.publication.report_outcomes_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
          return [];
        }),
        this.#sealedPiecesOf(publicationRef)]);
      prepared = await this.cipher.open(publicationRef, runId);
      copiesRead = true;
      const opener = prepared;
      const joinedCards = cards?.joined ?? new Map<string, readonly string[]>();
      const pieces = this.#openedPieces(publicationRef, sealedPieces, (envelope) => opener.decrypt(envelope));
      const answer = { pieces, ...(!PublicAdvicePieceSchema.safeParse(pieces.get("advice")).success ? await hadEndGame() : await digBase(true)) };
      if (view !== null) {
        // The page as it was at the moment: its changes up to then and the reports recorded by then, with the rows given on top.
        const at = Date.parse(view.asOf.at);
        return mergedPublicPage(snapshot, { updates: updates.filter((update) => update.update_seq <= view.asOf.seq),
          reports: reports.filter((report) => Date.parse(report.recorded_at) <= at), overlay, reportOutcomes, joinedCards, added: view.added,
          open: (envelope) => opener.decrypt(envelope), ...answer, openPlaces: true });
      }
      // The page as it is now, and a person's private copy above, say where a dig on each open point starts; a row of the list says nothing of it.
      return mergedPublicPage(snapshot, { updates, reports, overlay, reportOutcomes, joinedCards, open: (envelope) => opener.decrypt(envelope), ...answer,
        ...(listRow ? {} : { openPlaces: true }) });
    } catch (error) {
      console.error(JSON.stringify({ event: "api.publication.page_copies_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
      // A copy that was read and does not open or fit stays so; one that could not be read may be read a moment later.
      if (!reviewed && view === null && (copiesRead || listRow)) {
        // The first snapshot alone, read as a page with no rows and no pieces.
        const had = await hadEndGame();
        return had.hadEndGame ? { ...alone, debate: { ...snapshot, advice_line: true },
          ...(had.forDig === undefined ? {} : { endGameBase: mergedPublicPage(snapshot, { updates: [], reports: [], open: () => null, ...had }).endGameBase ?? null }) } : alone;
      }
      if (copiesRead) return null;
      throw new PublicDebateUnavailableError({ cause: error });
    } finally {
      prepared?.close();
    }
  }

  async preflightGrant(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
    grantToken: string;
    action: "PUBLISH";
  }>): Promise<boolean> {
    return this.repository.preflightGrant({
      runId: input.runId,
      userId: input.authenticated.userId,
      sessionId: input.authenticated.session.session_id,
      grantTokenHash: hashToken("step-up-grant", input.grantToken)
    }, input.action);
  }

  async auditPreflightDenial(input: Readonly<{
    authenticated: AuthenticatedSession;
    requestId: string | undefined;
  }>): Promise<boolean> {
    return this.repository.auditAuthenticatedPreflightDenial({
      userId: input.authenticated.userId,
      sessionId: input.authenticated.session.session_id,
      occurredAt: this.clock(),
      requestId: input.requestId
    });
  }

  /**
   * The page's debate is read by the public read's own statement (the published snapshot's run), then kept only when the owner's own
   * visibility read of that run says it is published at this very reference: no other person's ownership is read or told.
   */
  async readOwnedPublication(input: Readonly<{
    publicationRef: string;
    authenticated: AuthenticatedSession;
  }>): Promise<string | null> {
    if (this.publicReadsHeld()) return null;
    // A page hidden for a review shows nobody anything of the debate, its owner's controls included.
    if (await this.isUnderReview(input.publicationRef)) return null;
    const snapshot = await this.repository.readPublic(input.publicationRef);
    if (snapshot === null) return null;
    const visibility = await this.repository.readOwnedVisibility(snapshot.runId, input.authenticated.userId, input.authenticated.ownerRef);
    return visibility !== null && visibility.state === "PUBLISHED" && visibility.publicRef === input.publicationRef ? snapshot.runId : null;
  }

  async readOwnedVisibility(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
  }>): Promise<Readonly<{
    state: "PRIVATE" | "PUBLISHED";
    public_ref: string | null;
    dig?: boolean;
    public_stage?: "KEPT_PRIVATE";
    public_stage_reason?: PublicRefusalReason;
    may_publish?: boolean;
  }> | null> {
    const visibility = await this.repository.readOwnedVisibility(
      input.runId,
      input.authenticated.userId,
      input.authenticated.ownerRef
    );
    const keptPrivate = visibility !== null && visibility.state === "PRIVATE" && visibility.keptPrivate === true;
    // Migration 0206: why, from the codes of the check's record that kept it private, read with the same owner questions.
    const reason = keptPrivate ? reasonOfRecord(visibility.keptPrivateRecord) : undefined;
    return visibility === null ? null : Object.freeze({
      state: visibility.state,
      public_ref: visibility.publicRef,
      // Security review F2: said only of a dig, so a debate that is none reads as before.
      ...(visibility.dig === true ? { dig: true } : {}),
      // Said only of a private Free debate the publication check refused (0189), so the owner's page can say it stays
      // private for good. Every other debate reads as before; the stages before the check are not sent.
      ...(keptPrivate ? { public_stage: "KEPT_PRIVATE" as const } : {}),
      ...(reason === undefined ? {} : { public_stage_reason: reason }),
      // Said only where the owner's page offers "Make public"; every other debate reads as before.
      ...(visibility.state === "PRIVATE" && visibility.mayPublish === true ? { may_publish: true } : {})
    });
  }

  async isDig(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
  }>): Promise<boolean> {
    return await this.repository.readRunIsDig(input.runId, input.authenticated.userId, input.authenticated.ownerRef) === true;
  }

  async publish(input: Readonly<{
    runId: string;
    answer: Answer;
    authenticated: AuthenticatedSession;
    grantToken: string;
    source: AuthSourceContext;
    contentCheck: PublicationContentCheck;
    contentLease?: PublicationContentLease;
  }>): Promise<PublicationPublishResult | null> {
    const lease: PublicationContentLease = input.contentLease
      ?? { run: (use) => use(), readAnswer: async () => input.answer };
    const built = await lease.run(() => this.stagePublication(input));
    if (built === null) return null;
    // Migration 0237: the copy built here, before the check, is the one a wait for the checks is bound to: the whole copy, also where this
    // try goes without its end game.
    const unavailable = () => Object.freeze({ state: "CHECK_UNAVAILABLE" as const,
      public_copy_digest: publicCopyDigestOf(built.publicDebate, built.pseudonym) });
    // A press made after a wait ended starts anew, with the whole copy.
    if (this.#tooLongWithEndGame.get(input.runId.toLowerCase()) === "WAIT") this.#tooLongWithEndGame.delete(input.runId.toLowerCase());
    const staged = this.#copyToTry(input.runId, built);
    // hate-speech S02 (D-S02-14, amended by FIX-HS2-p1 sd-B1): the content check reads the exact snapshot that
    // would be encrypted, holding NO pooled client while the judge answers (ruling R-P), and a refusal returns
    // before any key provision, cipher, encryption or visibility transition exists for the attempt (SPEC-v2 R8).
    if (isRunContentLeaseHeld()) throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
    let checked: Awaited<ReturnType<PublicationContentCheck["check"]>>;
    try {
      checked = await input.contentCheck.check({ runId: input.runId, snapshot: staged.publicDebate });
    } catch (error) {
      // sd-N4: a check that cannot finish (its record write refused) is the typed 503, never a 500.
      logCheckFailed(input.source.requestId, storyReadDiagnostic(error));
      return unavailable();
    }
    // Deleted while it was checked.
    if (checked.outcome === "UNAVAILABLE" && checked.debate_gone === true) return null;
    this.#afterCheck(input.runId, staged, checked, "TRY");
    if (checked.outcome === "BLOCK" || checked.outcome === "UNSURE") {
      return Object.freeze({ state: "REFUSED" as const, statement: checked.statement });
    }
    if (checked.outcome !== "ALLOW") return unavailable();
    return lease.run(async () => {
      const current = await lease.readAnswer();
      if (current === null) return null;
      // The checked snapshot is the one encrypted below; an answer that moved on while the judge worked is not it.
      if (current.run_ref !== input.runId || current.answer_id !== input.answer.answer_id
        || current.answer_version !== input.answer.answer_version) {
        return unavailable();
      }
      return this.commitPublication(input, staged);
    });
  }

  /** Everything the snapshot needs, read under the caller's lease; null is today's "not found / not allowed". */
  private async stagePublication(input: Readonly<{
    runId: string;
    answer: Answer;
    authenticated: AuthenticatedSession;
    grantToken: string;
    source: AuthSourceContext;
  }>): Promise<StagedPublication | null> {
    if (input.answer.run_ref !== input.runId || input.answer.terminal === "BLOCKED") return null;
    if (!await this.preflightGrant({
      runId: input.runId,
      authenticated: input.authenticated,
      grantToken: input.grantToken,
      action: "PUBLISH"
    })) {
      await this.auditPreflightDenial({
        authenticated: input.authenticated,
        requestId: input.source.requestId
      });
      return null;
    }
    return this.stageOwnedPublication({ runId: input.runId, answer: input.answer,
      owner: { userId: input.authenticated.userId, ownerRef: input.authenticated.ownerRef }, source: input.source });
  }

  /**
   * The snapshot of an owner's own debate once the press is known to be theirs: an owner's Publish (after its grant) and a Publish that
   * waited for its checks (publishWaitingDebate) build it alike. Null: a dig, a debate already public, or not the owner's now.
   */
  private async stageOwnedPublication(input: Readonly<{
    runId: string;
    answer: Answer;
    owner: { userId: string; ownerRef: string };
    source: AuthSourceContext;
  }>): Promise<StagedPublication | null> {
    // Security review F2 (0171): a dig is never published, whoever calls; the database refuses its key's provision as well. Only a debate the
    // reader answers is the owner's and no dig goes on.
    if (await this.repository.readRunIsDig(input.runId, input.owner.userId, input.owner.ownerRef) !== false) return null;
    // NV-46: a run that is already public is never judged (the transition would refuse it after the paid check).
    const visibility = await this.repository.readOwnedVisibility(
      input.runId, input.owner.userId, input.owner.ownerRef);
    if (visibility === null || visibility.state === "PUBLISHED") return null;
    const pseudonym = await this.repository.readAuthorPseudonym(
      input.runId,
      input.owner.userId,
      input.owner.ownerRef
    );
    if (pseudonym === null) return null;
    let whole = true;
    const { body, advice, openPaths } = await this.#buildPublicDebateBody({
      runId: input.runId, answer: input.answer, unread: () => { whole = false; },
      owner: input.owner,
      source: input.source
    });
    const publicationRef = randomUUID();
    const occurredAt = this.clock();
    const publicDebate = PublicDebateSchema.parse({
      public_ref: publicationRef,
      author_pseudonym: pseudonym,
      published_at: occurredAt.toISOString(),
      ...body
    });
    return Object.freeze({ publicDebate, advice, openPaths, publicationRef, occurredAt, pseudonym, whole });
  }

  /** Provision, encrypt and publish the snapshot the check allowed, under the caller's (fresh) lease. */
  private async commitPublication(input: Readonly<{
    runId: string;
    authenticated: AuthenticatedSession;
    grantToken: string;
    source: AuthSourceContext;
  }>, staged: StagedPublication
  ): Promise<PublicationPublishResult | null> {
    const { publicDebate, publicationRef, occurredAt, pseudonym } = staged;
    const grantTokenHash = hashToken("step-up-grant", input.grantToken);
    if (!await this.repository.prepareKeyProvision({
      publicationRef,
      runId: input.runId,
      userId: input.authenticated.userId,
      ownerRef: input.authenticated.ownerRef,
      sessionId: input.authenticated.session.session_id,
      grantTokenHash
    })) return null;
    let prepared: Awaited<ReturnType<PublicationCipher["create"]>>;
    try {
      prepared = await this.cipher.create(publicationRef, input.runId);
    } catch (error) {
      await this.repository.abandonKeyProvision(
        publicationRef,input.authenticated.userId
      ).catch(() => false);
      throw error;
    }
    let transitionAttempted = false;
    try {
      // The stored copy holds no author name: the page reads it from the account, so erasing the account removes it.
      const contentCiphertext = prepared.encrypt(storedPublicCopyOf(publicDebate));
      const pieces = sealedPiecesOf(prepared, staged);
      prepared.close();
      transitionAttempted = true;
      const published = await this.repository.publish({
        runId: input.runId,
        userId: input.authenticated.userId,
        ownerRef: input.authenticated.ownerRef,
        sessionId: input.authenticated.session.session_id,
        grantTokenHash,
        occurredAt,
        source: input.source,
        publicationRef,
        expectedPseudonym: pseudonym,
        contentCiphertext
      });
      if (!published) {
        await this.repository.abandonKeyProvision(
          publicationRef,input.authenticated.userId
        );
        await this.reconcileKeyProvisionCleanup();
        return null;
      }
      this.#tooLongWithEndGame.delete(input.runId.toLowerCase());
      await this.#recordPieces(publicationRef, input.authenticated.ownerRef, pieces);
      return Object.freeze({ state: "PUBLISHED" as const, public_ref: publicationRef });
    } catch (error) {
      prepared.close();
      // Resolve an ambiguous COMMIT from fresh DB state. A committed snapshot
      // consumes the intent and keeps its corpus key; otherwise the durable
      // intent is expired and the claimed reconciler performs deletion.
      if (!transitionAttempted
        || await this.repository.readPublic(publicationRef).catch(() => null) === null) {
        await this.repository.abandonKeyProvision(
          publicationRef,input.authenticated.userId
        ).catch(() => false);
        await this.reconcileKeyProvisionCleanup().catch(() => 0);
      }
      throw error;
    }
  }

  async reconcileKeyCleanup(limit = 100): Promise<number> {
    const claimed = await this.cleanupRepository.claimKeyCleanup(limit);
    let completed = 0;
    for (const claim of claimed) {
      try {
        await this.cleanupRepository.withContentLease(claim.publicationRef,async () => {
          const destroyResult = await this.cipher.destroy(claim.publicationRef);
          // The DB cleanup receipt is written only after an independent store
          // readback observes the entire publication directory absent. Any
          // unlink/fsync/lstat ambiguity remains pending without starving the
          // later refs in this deterministic batch.
          if (await this.cipher.exists(claim.publicationRef)) return;
          if (await this.cleanupRepository.completeKeyCleanup(
            claim.publicationRef,claim.claimToken,destroyResult
          )) completed += 1;
        });
      } catch {
        continue;
      }
    }
    return completed;
  }

  async reconcileKeyProvisionCleanup(limit = 100): Promise<number> {
    const claimed = await this.cleanupRepository.claimKeyProvisionCleanup(limit);
    let completed = 0;
    let failed = false;
    for (const intent of claimed) {
      try {
        await this.cleanupRepository.withContentLease(intent.publicationRef,async () => {
          await this.cipher.destroy(intent.publicationRef);
          if (await this.cipher.exists(intent.publicationRef)) return;
          if (await this.cleanupRepository.completeKeyProvisionCleanup(
            intent.publicationRef,intent.claimToken
          )) completed += 1;
        });
      } catch {
        failed = true;
        continue;
      }
    }
    if (failed) throw new TypeError("PUBLICATION_KEY_PROVISION_CLEANUP_PENDING");
    return completed;
  }

  /**
   * The public debate, or null (404) when it is not published, its key or ciphertext does not open, it names another
   * publication, or it stopped being public meanwhile. Side-by-side spec §5, §6 (plan C14): a snapshot that passed all
   * of that but does not parse holds a member this release does not know. Final fix wave P5, the owner reads' rule: when
   * its run is stamped by a NEWER release (madeByNewerRelease) it rejects with `MadeByNewerReleaseError` (409, "open it
   * on the current site"); this release's own, an older one's, `legacy`, or a key that cannot be read or compared is the
   * old not found (null), with one content-free journal line (api.publication.snapshot_unreadable), since it is not a
   * newer release's data. The key is read only after the parse failed, inside the same content lease.
   * Security fixes run 3, K10 (NV-21): the lease is SHARED, so readers never queue behind one another, and the snapshot
   * read and the revalidation run on the lease's own connection, so a read holds one pooled connection, not two. Only
   * key cleanup and erasure hold it exclusively; one that outlasts LEASE_LOCK_WAITS.sharedMs reads as not found, with
   * one content-free journal line (api.publication.lease_contended).
   * Null is therefore no proof that the debate is gone. With `sayUnavailable` it is: a failure that may pass (public reads held after a
   * restore, the database or the key store failing, the lease not had in time) rejects with PublicDebateUnavailableError, and only when the
   * database, asked again, still holds the debate as public or cannot say. So a debate that is not public is "not found" also while its key
   * is being cleaned up, the same as one that never existed.
   */
  async isUnderReview(publicationRef: string): Promise<boolean> {
    return this.publicPage?.isHeld?.(publicationRef) ?? false;
  }

  /**
   * `listRow: true`: read for a row of the list, which carries no advice line. What cannot be read for the moment then leaves the row with
   * what could be (the snapshot alone, no one-company fact), where a page that would show less is not served.
   * `withOneCompany: false`: a reader that needs neither the one-company fact nor the advice line (the page's sweep) reads the page without
   * asking the published run for either.
   */
  async readPublicDebate(publicationRef: string, read?: Readonly<{ listRow?: true; withOneCompany?: false; sayUnavailable?: true }>): Promise<PublicDebate | null> {
    const asked = { withOneCompany: read?.withOneCompany !== false, listRow: read?.listRow === true };
    return (read?.sayUnavailable === true ? await this.#readPublicPageOrSay(publicationRef, null, asked)
      : await this.#readPublicPageOrNull(publicationRef, null, asked))?.debate ?? null;
  }

  /** The read for a caller that tells the two apart: null only when the debate is not there to show. */
  async #readPublicPageOrSay(publicationRef: string, view: PublicPageView | null, asked: PublicPageAsked): Promise<PublicPageForDig | null> {
    // Said of every address alike, before the database is asked: a restored one may hold as public what no longer is.
    if (this.publicReadsHeld()) throw new PublicDebateUnavailableError();
    try {
      return await this.#readPublicPage(publicationRef, view, asked);
    } catch (error) {
      if (!(error instanceof PublicDebateUnavailableError) && !databaseFailed(error)) throw error;
      console.error(JSON.stringify({ event: "api.publication.unavailable", id: publicationRef,
        diagnostic: storyReadDiagnostic(error instanceof PublicDebateUnavailableError ? error.cause : error) }));
      const still = await this.repository.readPublic(publicationRef).then((snapshot) => snapshot !== null, () => true);
      if (!still) return null;
      throw error instanceof PublicDebateUnavailableError ? error : new PublicDebateUnavailableError({ cause: error });
    }
  }

  /** The read for a caller that shows nothing of the difference: a debate that cannot be read for the moment is null too. */
  async #readPublicPageOrNull(publicationRef: string, view: PublicPageView | null, asked: PublicPageAsked = {}): Promise<PublicPageForDig | null> {
    if (this.publicReadsHeld()) return null;
    return this.#readPublicPage(publicationRef, view, asked).catch((error: unknown) => {
      if (error instanceof PublicDebateUnavailableError) return null;
      throw error;
    });
  }

  /** The team hears of a debate that is public and cannot be opened (./public-key-alarm.ts); one taken back meanwhile is no fault. */
  async #keyFailed(fault: PublicKeyFault, runId: string, publicationRef: string, client: Parameters<PostgresPublicationRepository["revalidatePublic"]>[2]): Promise<void> {
    if (await this.repository.revalidatePublic(runId, publicationRef, client).catch(() => false)) this.#keyAlarm(fault, { publicationRef, runId });
  }

  async readPublicDebateAsOf(publicationRef: string, asOf: PublicPageAsOf, added: readonly AddedPageUpdate[]): Promise<PublicDebate | null> {
    return (await this.#readPublicPageOrNull(publicationRef, { asOf, added }))?.debate ?? null;
  }

  async readPublicPageForDig(publicationRef: string, view?: PublicPageView, read?: Readonly<{ sayUnavailable?: true }>): Promise<PublicPageForDig | null> {
    return read?.sayUnavailable === true ? this.#readPublicPageOrSay(publicationRef, view ?? null, { forDig: true })
      : this.#readPublicPageOrNull(publicationRef, view ?? null, { forDig: true });
  }

  /** The one read of the page. It rejects with PublicDebateUnavailableError where the page only cannot be read for the moment. */
  async #readPublicPage(publicationRef: string, view: PublicPageView | null,
    { withOneCompany = true, listRow = false, forDig = false }: PublicPageAsked): Promise<PublicPageForDig | null> {
    return this.repository.withContentLease(publicationRef,async (client) => {
      const snapshot = await this.repository.readPublic(publicationRef, client);
      if (snapshot === null) return null;
      let prepared: Awaited<ReturnType<PublicationCipher["open"]>> | undefined;
      let decrypted: unknown;
      try {
        // Visibility is authorized before external key resolution/decryption.
        prepared = await this.cipher.open(publicationRef, snapshot.runId);
      } catch (error) {
        // A key that is no longer in its store is gone for good; one that is there and could not be read, or a store that is not there,
        // may be read once it is put right.
        const key = await this.cipher.keyState(publicationRef).catch(() => "PRESENT" as const);
        await this.#keyFailed(key === "GONE" ? "KEY_MISSING" : key === "STORE_ABSENT" ? "KEY_STORE_ABSENT" : "KEY_UNREADABLE", snapshot.runId, publicationRef, client);
        if (key === "GONE") return null;
        throw new PublicDebateUnavailableError({ cause: error });
      }
      try {
        decrypted = prepared.decrypt(snapshot.contentCiphertext);
        prepared.close();
        prepared = undefined;
        // The row identity is checked on the plaintext as decrypted, before any parse: a snapshot of another
        // publication, or of an earlier publication of this one, is never this debate whatever its shape.
        const claimed = typeof decrypted === "object" && decrypted !== null
          ? decrypted as Readonly<Record<string, unknown>> : {};
        if (claimed.public_ref !== snapshot.publicationRef
          || claimed.published_at !== snapshot.createdAt.toISOString()) return null;
        // A concurrent unpublish can commit while decryption runs. Latest-wins
        // visibility is revalidated before any plaintext leaves the service.
        if (!await this.repository.revalidatePublic(snapshot.runId, publicationRef, client)
          .catch((error: unknown) => { throw new PublicDebateUnavailableError({ cause: error }); })) return null;
      } catch (error) {
        if (error instanceof PublicDebateUnavailableError) throw error;
        await this.#keyFailed("COPY_UNREADABLE", snapshot.runId, publicationRef, client);
        return null;
      } finally {
        prepared?.close();
      }
      const publicDebate = publicDebateOfStoredCopy(decrypted, snapshot.authorPseudonym);
      if (publicDebate.success) {
        const page = await this.#withPage(publicDebate.data, publicationRef, snapshot.runId, view, { listRow: listRow || !withOneCompany, forDig });
        if (page === null) return null;
        const endGameBase = page.endGameBase ?? null;
        // Only AIs from one company took part, as the page shows it (the owner's rule for later digs, "drop the notes"): the published
        // run's own receipt, read at each read and never sealed in a copy, while the page shows no copy of a several-company dig.
        // It is asked only for a debate it can be true of. When it cannot be read for the moment, that page cannot either: without it
        // an open page would lose what it says.
        const oneCompany = withOneCompany && mayBeOneCompanys(publicDebate.data) && !page.severalCompanyDigShown
          && await this.#runOneCompany(snapshot.runId).catch((error: unknown) => {
            if (listRow) return false;
            throw new PublicDebateUnavailableError({ cause: error });
          });
        if (!oneCompany) return { endGameBase, debate: page.debate };
        // A row of the public list says nothing of who checked. The page does, so it waits for this read as for the one above.
        const checked = listRow ? null : await this.#runOtherCompanyChecked(snapshot.runId)
          .catch((error: unknown) => { throw new PublicDebateUnavailableError({ cause: error }); });
        return { endGameBase, debate: PublicDebatePageSchema.parse({ ...page.debate, one_company: true, ...(checked === null ? {} : { other_company_checked: checked }) }) };
      }
      const readKey = await this.#runReleaseKey(snapshot.runId);
      const releaseKey = readKey ?? null;
      if (releaseKey !== null && this.releases !== null && madeByNewerRelease(releaseKey, this.releases.ownReleaseKey)) {
        // The owner reads' line (index.ts withNewerReleaseFallback): content-free — the route, the public id, the key.
        console.error(JSON.stringify({
          event: "api.debate.made_by_newer_release", route: "GET /v1/public/debates/{id}", id: publicationRef, releaseKey
        }));
        throw new MadeByNewerReleaseError(publicDebate.error);
      }
      console.error(JSON.stringify({ event: "api.publication.snapshot_unreadable", id: publicationRef, releaseKey }));
      // Whose snapshot it is could not be read: a newer release's may be read a moment later on the current site.
      if (readKey === undefined) throw new PublicDebateUnavailableError();
      return null;
    },"shared").catch((error: unknown) => {
      if (error instanceof TypedDomainError && error.code === "PUBLICATION_LEASE_CONTENDED") {
        console.error(JSON.stringify({ event: "api.publication.lease_contended", id: publicationRef }));
        throw new PublicDebateUnavailableError({ cause: error });
      }
      throw error;
    });
  }

  /**
   * The public page's upvote count (owner, 30 Nov 2026), read on its own after the page: the repository's count read in the X10
   * frame (packages/db/src/publication.ts readPublicUpvoteCount), never part of readPublic's statement, so a count that cannot be
   * read never takes the page down. Null while public reads are held, when the debate is not public now, and when the read fails
   * (one content-free journal line: the id and the error's code or class name).
   */
  async readVoteCount(publicationRef: string): Promise<number | null> {
    if (this.publicReadsHeld()) return null;
    try {
      return await this.repository.readPublicUpvoteCount(publicationRef);
    } catch (error) {
      console.error(JSON.stringify({ event: "api.publication.vote_count_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
      return null;
    }
  }

  /** Which cards are not free, read on its own beside the page (`readVoteCount`'s rules): null while public reads are held and when the read fails. */
  async readPublicCards(publicationRef: string): Promise<PublicCardsRead | null> {
    if (this.publicReadsHeld()) return null;
    try {
      return await this.publicPage?.readCards?.(publicationRef) ?? null;
    } catch (error) {
      console.error(JSON.stringify({ event: "api.publication.cards_unread", id: publicationRef, diagnostic: storyReadDiagnostic(error) }));
      return null;
    }
  }

  /**
   * The snapshot run's release key, or null when none is wired or there is no such run (P5). Undefined: the read failed.
   */
  async #runReleaseKey(runId: string): Promise<string | null | undefined> {
    const releases = this.releases;
    return releases === null ? null : this.#runRead(() => releases.readRunReleaseKey(runId)).catch(() => undefined);
  }

  /** The published run's one-company fact, in the same cross-account frame as its release key. Throws when it cannot be read. */
  async #runOneCompany(runId: string): Promise<boolean> {
    const read = this.releases?.readRunOneCompany;
    return read === undefined ? false : this.#runRead(() => read(runId));
  }

  /** What AIs of another company checked in the published run, in the same frame. Throws when it cannot be read. */
  async #runOtherCompanyChecked(runId: string): Promise<OtherCompanyChecked | null> {
    const read = this.releases?.readRunOtherCompanyChecked;
    return read === undefined ? null : this.#runRead(() => read(runId));
  }

  /**
   * One read of the published run's own row. Row-level security (X10, merge of security fixes run 3): the run is the author's, another
   * account than the public reader's, so the read runs in the X10 frame, on the runtime pool's cross-account target; there NV-31's router
   * runs it on the shared lease's own connection (taken on that target), so the read still holds one connection.
   */
  async #runRead<T>(read: () => Promise<T>): Promise<T> {
    return crossAccount("X10", read);
  }

  async list(limit: number, offset: number, languages?: readonly string[]): Promise<Readonly<{
    items: readonly Readonly<{
      public_ref: string;
      author_pseudonym: string;
      question: string;
      published_at: string;
      models?: readonly string[];
      verdict: PublicDebate["answer"]["verdict"];
      confidence_band: string | null;
      floor_verdict?: AnswerFloor["verdict_state"];
      vote_count?: number;
      trust_counts?: PublicTrustCounts;
      totals?: RunTotals;
      language?: string;
      main_answer_one_company?: true;
      one_company?: true;
      answer_unchecked?: true;
    }>[];
    total: number;
    languages?: readonly Readonly<{ code: string; total: number }>[];
  }>> {
    if (this.publicReadsHeld()) {
      return Object.freeze({ items: Object.freeze([]), total: 0, ...(languages === undefined ? {} : { languages: Object.freeze([]) }) });
    }
    // The Debates library's languages (design of 11 Dec 2026): asked by language, the database lists only the debates in them, by
    // the language saved with each debate, and counts every language; the row then says its language.
    const page = languages === undefined
      ? await this.repository.listPublicRefs(limit, offset)
      : await this.repository.listPublicRefs(limit, offset, languages);
    // The page's debates are read side by side, at most LIST_READS_AT_ONCE at a time, and kept in the page's order. Each read
    // takes its own shared lease and so its own connection of the API's system pool (8 connections, shared with the
    // background loops and other requests' cross-account reads): 4 at a time leaves that pool half free.
    const debates: (PublicDebate | null)[] = new Array<PublicDebate | null>(page.refs.length).fill(null);
    let next = 0;
    // A read that fails fails the list, as when they were read one after another; the other readers then start no new read.
    let failed = false;
    const reader = async (): Promise<void> => {
      while (!failed && next < page.refs.length) {
        const place = next;
        next += 1;
        // Side-by-side C14: a newer release's snapshot is skipped here like an unreadable one; `total` stays the count.
        // A row says when one company ran its debate, as its page does; the receipt is read only for a debate it can be true of.
        debates[place] = await this.readPublicDebate(page.refs[place]!, { listRow: true }).catch((error: unknown) => {
          if (error instanceof MadeByNewerReleaseError) return null;
          failed = true;
          throw error;
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(LIST_READS_AT_ONCE, page.refs.length) }, reader));
    const items = [];
    for (const [place, publicationRef] of page.refs.entries()) {
      const debate = debates[place] ?? null;
      if (debate === null) continue;
      // The row's "how sure" mix (owner, 30 Nov 2026), counted from the page just read by the contract's one public rule, the
      // rule the page itself counts with, so the row and its page agree. None for a debate published without its tree.
      // The page's mix, whatever the debate: the rule goes by who wrote and who checked each point (`checkedBySameCompany`), and asks
      // whether the debate ran on one company only for a company that cannot be read; the page was then read with that fact, so a point
      // its own company alone checked is never counted as sure.
      const trust = publicTrustCounts(debate);
      items.push(Object.freeze({
        public_ref: debate.public_ref,
        author_pseudonym: debate.author_pseudonym,
        question: debate.question,
        published_at: debate.published_at,
        models: Object.freeze([...new Set((debate.answer.nodes ?? []).flatMap((node) =>
          node.maker_lineage === null ? [] : [node.maker_lineage.model_id]
        ))]),
        verdict: debate.answer.verdict,
        confidence_band: debate.answer.confidence_band,
        // Upvotes (0194): the count read with the page, in the same cross-account frame. `?.` on purpose: a page from a repository that carries no counts reads as 0.
        vote_count: page.upvotes?.[publicationRef] ?? 0,
        // Task M6: the floor's label only (spec §14.4.4), for the library row.
        ...(debate.floor === undefined ? {} : { floor_verdict: debate.floor.verdict_state }),
        ...(trust === null ? {} : { trust_counts: Object.freeze(trust) }),
        // The page's own totals line, from the page just read (its digs counted in as their copies counted them): nothing more is read.
        ...(debate.calls?.totals === undefined ? {} : { totals: debate.calls.totals }),
        ...(page.languageOf?.[publicationRef] === undefined ? {} : { language: page.languageOf[publicationRef] }),
        // The answer the page shows now was rewritten by a dig of one company: from the copy just read, so nothing more is read.
        ...(debate.main_answer_update?.one_company === true ? { main_answer_one_company: true as const } : {}),
        // The debate itself ran on one company's AIs: the very member its page carries.
        ...(debate.one_company === true ? { one_company: true as const } : {}),
        // No AI could check the answer the page shows now: the very member its page carries.
        ...(debate.answer_unchecked === true ? { answer_unchecked: true as const } : {})
      }));
    }
    return Object.freeze({
      items: Object.freeze(items), total: page.total,
      ...(languages === undefined ? {} : { languages: page.languages ?? Object.freeze([]) })
    });
  }
}
