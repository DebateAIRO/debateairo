import {
  PATH_ID_PATTERN, PurposeLinesSchema, purposeLinesMaterial, cutQuoteAtWordEdge, readingLevelOf,
  StoryBodySchema, StoryFateSchema, type EndGame, type Notebook, type PathId, type PathOutcome, type PurposeLines, type StoryFate, type TrustWord
} from "@debateai/contract";
import {
  INVESTIGATION_REPORT_CARRIER, MAIN_ANSWER_UPDATE_CARRIER, PATH_RESULT_CARRIERS, PATH_REWRITE_CARRIER, PATH_UPDATE_CARRIER, PostgresDigModelRunnerRepository, PostgresDigPicksRunnerRepository,
  PostgresInvestigationReportRunnerRepository, PostgresInvestigationRunnerRepository, PostgresLateWorkRunnerRepository, PostgresPassageRetentionRepository, PostgresPathResultsRepository, PostgresPublicDebateRunnerRepository,
  PostgresStartPathsStore, PostgresTreeUpdateRunnerRepository, PostgresWebEvidenceRepository, RUN_PURPOSE_LINES_CARRIER, RunRepository, WEB_EVIDENCE_CARRIERS,
  WEB_SHOWN_QUOTE_CARRIER, decryptContentForRun, decryptLeasedContentForRun, encryptAttestedContentForRun,
  prepareLeasedContentEncryptionForRun, readMapRootsInForce, reportEndGamePartOf, withRunContentLease, type CryptoEnvelope, type DigPicksRead, type InvestigationReportsRead,
  type PathLineEntry, type PathRewriteEntry, type PathRootInForce, type Pool, type StoredStartPathSet, type UnreportedClosing, type WebSealed
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import type { AttemptProjection, ProviderGateway, ProviderCallRequest, TokenCounter } from "@debateai/providers";
import { projectedCallCeilingMicros, type ProviderTargetPrice } from "@debateai/budget";
import { CryptoAuthenticationError } from "@debateai/crypto";
import { citedCodesOf, endGameIsOfText, storedVersionTextOf } from "@debateai/serve";
import { notebookWithPublicDig } from "./notebook.js";
import { ownPageRowsOf, type OwnPageRows } from "./own-page-rows.js";
import {
  storedReportAnswerOf, type EndGameBasis, type InvestigationCloseInput, type InvestigationCloseSettings, type InvestigationCloseSources,
  type InvestigationReportContent, type InvestigationReportPayer, type InvestigationReportSettled
} from "./investigation-close.js";
import {
  END_GAME_NOTEBOOK_UNREAD, dossierDigResultOf, type DossierAddedPage, type DossierDig, type DossierDigResult, type DossierPath, type DossierRewrite, type DossierSource, type DossierText, type DossierView
} from "./investigation-dossier.js";
import { isCardPlace, pathRewriteBodyBytes, type PathRewriteDigPath, type PathRewritePoint } from "./path-rewrite-material.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL } from "./path-rewrite-composition.js";
import { configuredStepRoles, type ReturnedForSteps, type RunSeatedModels } from "./final-step-backups.js";
import { pathsGoalStated } from "./paths-main-answer.js";
import { backfillShownQuotes } from "./passage-sweep.js";
import { itemsOfRow, openPointCardOf, pathOutcomeBaseOf, picksFoundOn, pointsOf, pointsUnderRoot, storedDigPathsOf, type OpenPointCard } from "./path-rewrite-sources.js";
import { trustWordsOf } from "./trust-words.js";
import { readReplayBook, readTrySubjects } from "./run-replay.js";
import { settleLateSiteShare } from "./late-work-sources.js";
import type { LateReportPorts } from "./late-work.js";
import { addedPagesOf } from "./web-researched-read.js";
import { typedFailureCodeOf } from "./failure-site.js";

// The report's trust words, read by ./trust-words.ts; kept importable from here, where the report's sources are read.
export { trustWordsOf };

/**
 * THE CLOSING'S SOURCES IN POSTGRESQL, AND THE CLOSING COMPOSED (plan 2026-10-30 task W5-1), on the runner's pool
 * (debateai_runtime), each sealed value opened under its own run's key. Every read is deterministic for the same stored
 * rows (fixed orders everywhere), so a closing run again builds the same dossier:
 *  - the main question: the root's own ask (its line, its reading level; Free when its plan is);
 *  - the first debate: the root's latest story (its short answer, "what would change it", and each path in the map's
 *    order with the map's ids, "<ref>#2" for a position argued twice), each path's whole points (path-rewrite-sources'
 *    `pointsOf`: the node's own words, the point it argues, disputed when the second AI disputed it) and the sources they
 *    cite, each as its shown quote and reader 1's page note;
 *  - each dig (0133's members): its picks and path (0135), its level (0134), its rewrite (0134, opened under the dig's
 *    key), the text the rewrite was written on (the base rewrite's, else the parent's story line), and its own paths with
 *    every point on them, as 0135 stored them for the rewrite (a dig under the main question has none stored: its own story's);
 *  - a path's newest text when a later update wrote it (0138's line: a climb, a public dig; a public dig its check did not
 *    allow is left out whole);
 *  - the debate's place, time and purpose lines (0138, decision 5; an old debate has none);
 *  - the earlier report's answer (0136, opened under the root's key), from version 2 on (F8 A).
 *
 * V4 start step, Task 55b: on a path debate (its chosen paths stored, 0159) the first debate's paths are the paths the person chose,
 * each by its path id, read from 0160 (`v2FirstPathsOf`): its points under its root in force, its text its answer so far unless a later
 * climb or rewrite wrote a newer one, a FAILED path named as not finished, the person's own words beside the verdict on them, and what
 * each version keeps (path id, trust word, own words). A path debate's path b<n> was first written as its answer so far, so that is the
 * text a dig's rewrite of it was written on. A path left out before Start and dug under the main question ("+ N more", spec §4.4) is a
 * new first-level path. An R22 debate is read as before, byte for byte.
 *
 * DECISION 6, AI TEXT ONLY: nothing here opens a passage. Quotes come from 0139's shown quotes, cut to 120 characters when
 * they were written, never from identity.web_extract or a pack; 0135's stored paths keep no words of their extracts (version 2). An extract
 * a stopped runner left without its shown quote gets it first (passage-sweep.ts `backfillShownQuotes`, the one reader of the
 * passage here, which only cuts it to the quote), so no reader of the report loses a source to a crash.
 * tests/architecture/report-reads-ai-text-only.test.ts holds this file to it.
 */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const unread = (what: string): never => { throw new TypedDomainError("INVESTIGATION_REPORT_SOURCE_UNREAD", what); };
const LOCATOR_EXTRACT_IDS = /(?<![A-Za-z0-9])S[0-9]{1,4}-[0-9]{1,4}(?![0-9])/gu;

type StoryRead = Readonly<{
  answer: Readonly<{ headline: string; summary: string; change: string; confidence: string }>;
  paths: readonly Readonly<{ ref: string; positionNodeId: string; line: string; fate: StoryFate; nodeRefs: readonly string[] }>[];
}>;

/** The run's latest story: its short answer and its paths by the map's ids; null when it has none. */
async function storyOf(pool: Pool, runId: string): Promise<StoryRead | null> {
  const row = (await pool.query<{ story_id: string; content: unknown; content_ciphertext: CryptoEnvelope | null }>(
    `SELECT story.story_id::text AS story_id, story.content, story.content_ciphertext
       FROM serve.answer_story AS story
      WHERE story.run_id = $1
      ORDER BY story.answer_version DESC, story.created_at DESC
      LIMIT 1`, [runId])).rows[0];
  if (row === undefined) return null;
  const content = await withRunContentLease(pool, [runId], () =>
    decryptContentForRun<unknown>(pool, runId, "serve.answer_story", row.story_id, row.content_ciphertext, row.content));
  const body = StoryBodySchema.nullable().safeParse(isRecord(content) ? content.body : undefined);
  if (!body.success || body.data === null) return null;
  const seen = new Map<string, number>();
  const paths = body.data.short.paths.map((path) => {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    return Object.freeze({ ref: times === 1 ? path.position_ref : `${path.position_ref}#${String(times)}`, positionNodeId: path.position_ref,
      line: path.line, fate: path.fate, nodeRefs: Object.freeze([...path.node_refs]) });
  });
  return Object.freeze({ answer: Object.freeze({ headline: body.data.short.headline, summary: body.data.short.summary,
    change: body.data.short.change.text, confidence: body.data.short.confidence }), paths: Object.freeze(paths) });
}

/**
 * The objections still standing under the run's main question, in its newest answer's order (the map's "o:<n>"), opened under the run's
 * key; none when they cannot be read (what is open now then lists only what would change the answer).
 */
async function objectionsOf(pool: Pool, runId: string): Promise<readonly string[]> {
  try {
    const row = (await pool.query<{ fact_bundle_id: string; residual_objections: string[] | null; content_ciphertext: CryptoEnvelope | null }>(
      `SELECT facts.fact_bundle_id::text AS fact_bundle_id, facts.residual_objections, facts.content_ciphertext
         FROM serve.answer AS answer JOIN serve.fact_bundle AS facts ON facts.fact_bundle_id = answer.fact_bundle_id
        WHERE answer.run_id = $1 ORDER BY answer.answer_version DESC LIMIT 1`, [runId])).rows[0];
    if (row === undefined) return [];
    const opened = await withRunContentLease(pool, [runId], () => decryptContentForRun<{ facts: string[]; residualObjections: string[] }>(pool, runId,
      "serve.fact_bundle", row.fact_bundle_id, row.content_ciphertext, { facts: [], residualObjections: row.residual_objections ?? [] }));
    return Object.freeze(Array.isArray(opened.residualObjections) ? opened.residualObjections.filter((text): text is string => typeof text === "string") : []);
  } catch {
    return [];
  }
}

/**
 * The sources each point's locator names, each as its shown quote (0139) and reader 1's page note, in the locator's order; then those only its
 * words name, marked so: the report lists them for the reader, and no AI is given them.
 */
async function sourcesOfPoints(pool: Pool, runId: string, points: readonly Readonly<{ id: string; text: string }>[]): Promise<readonly DossierSource[]> {
  if (points.length === 0) return [];
  const pointIds = points.map((point) => point.id);
  const located = (await pool.query<{ node_id: string; locator: string | null }>(
    "SELECT node_id::text AS node_id, locator FROM core.node WHERE run_id = $1 AND node_id = ANY($2::uuid[]) ORDER BY node_id",
    [runId, [...pointIds]])).rows;
  const callerId = new Map(pointIds.map((id) => [id.toLowerCase(), id] as const));
  const named = points.flatMap(({ id, text }) => {
    const locator = located.find((candidate) => candidate.node_id.toLowerCase() === id.toLowerCase())?.locator ?? null;
    const inLocator = new Set(locator?.match(LOCATOR_EXTRACT_IDS) ?? []);
    return citedCodesOf({ text, locator }).map((label) => ({ pointId: callerId.get(id.toLowerCase()) ?? id, label, onlyInWords: !inLocator.has(label) }));
  });
  if (named.length === 0) return [];
  // A runner stopped between an extract and its shown quote leaves no quote: written now, so the report still lists the source.
  await backfillShownQuotes(pool, runId);
  const quotes = await new PostgresPassageRetentionRepository(pool).readShownQuotes(runId);
  if (quotes === null || quotes.length === 0) return [];
  const evidence = await new PostgresWebEvidenceRepository(pool).read(runId);
  if (evidence === null) return [];
  return withRunContentLease(pool, [runId], async () => {
    const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
    try {
      const sources: DossierSource[] = [];
      for (const { pointId, label, onlyInWords } of named) {
        const shown = quotes.find((candidate) => candidate.label === label);
        const page = shown === undefined ? undefined : evidence.pages.find((candidate) => candidate.page_id === shown.page_id);
        if (shown === undefined || page === undefined) continue;
        const quote = decryptLeasedContentForRun<unknown>(cipher, WEB_SHOWN_QUOTE_CARRIER, shown.extract_id, shown.content, null);
        const about = decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content, null);
        if (!isRecord(quote) || typeof quote.quote !== "string" || quote.quote.trim() === "" || !isRecord(about) || typeof about.site !== "string") continue;
        const reading = evidence.readings.find((candidate) => candidate.page_id === page.page_id && candidate.reader === 1
          && candidate.outcome === "READ" && candidate.content !== null);
        const opened = reading === undefined ? null
          : decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content, null);
        sources.push(Object.freeze({ pointId, site: about.site, link: typeof about.url === "string" ? about.url : null,
          title: typeof about.title === "string" ? about.title : null, quote: cutQuoteAtWordEdge(quote.quote),
          line: isRecord(opened) && typeof opened.line === "string" && opened.line.trim() !== "" ? opened.line : null,
          code: label, ...(onlyInWords ? { onlyInWords: true as const } : {}) }));
      }
      await cipher.assertLive();
      return Object.freeze(sources);
    } finally {
      await cipher.close();
    }
  });
}

/**
 * W4-4: the investigation's added pages (the first debate's named by their path; a dig's by none), debate by debate, each opened under its own key.
 * V4 start step, Task 55b: a path debate's pages are kept by path id, which is its path's name in the dossier too: labelled through its roots
 * in force (0160), so a path whose root dropped names none.
 */
async function addedPagesOfInvestigation(pool: Pool, root: string, digs: readonly string[], pathDebate: boolean): Promise<readonly DossierAddedPage[]> {
  const pages: DossierAddedPage[] = [];
  for (const runId of [root, ...digs]) {
    const evidence = await new PostgresWebEvidenceRepository(pool).read(runId);
    if (evidence === null || !evidence.researched.some((row) => row.outcome === "ADDS")) continue;
    const rootOf = runId !== root ? null : pathDebate
      ? new Map((await new PostgresPathResultsRepository(pool).readPathRoots(runId)).filter((entry) => !entry.stale).map((entry) => [entry.pathId as string, entry.pathId as string] as const))
      : new Map((await readMapRootsInForce(pool, runId)).map((entry) => [entry.answerId, entry.rootNodeId] as const));
    const added = await withRunContentLease(pool, [runId], async () => {
      const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
      try {
        const opened = await addedPagesOf(pool, runId, evidence, (carrier, id, envelope) => decryptLeasedContentForRun<unknown>(cipher, carrier, id, envelope, null));
        await cipher.assertLive();
        return opened;
      } finally {
        await cipher.close();
      }
    });
    for (const page of added) pages.push(Object.freeze({ path: rootOf?.get(page.pathRef) ?? null, site: page.site, title: page.title, note: page.note, quotes: page.quotes }));
  }
  return Object.freeze(pages);
}

type LineRead = Readonly<{ newest: ReadonlyMap<string, DossierText>; hiddenDigs: ReadonlySet<string>; last: ReadonlyMap<string, PathLineEntry> }>;

/**
 * Each path's newest text on one debate when a later update wrote it (0138), and the digs its line says are not to be read. `last`: each
 * path's newest finished, visible entry, a rewrite or an update (V4 start step, Task 55b, for a path debate's paths). Both texts are
 * those of the author's own page (`page`, ./own-page-rows.ts).
 */
async function lineOf(pool: Pool, runId: string, page: OwnPageRows): Promise<LineRead> {
  const stored = (await new PostgresTreeUpdateRunnerRepository(pool).readLine(runId)) ?? [];
  const line = await page.lineOf(runId, stored);
  const hiddenDigs = new Set(stored.filter((entry) => entry.hidden || entry.held).map((entry) => entry.run_id.toLowerCase()));
  const lastOf = new Map<string, PathLineEntry>();
  for (const entry of line) {
    if (entry.hidden || entry.held || (entry.state !== "READY" && entry.state !== "READY_WITH_RESERVATION")) continue;
    lastOf.set(entry.position_ref, entry);
  }
  const newest = new Map<string, DossierText>();
  for (const [ref, entry] of lastOf) {
    if (entry.source !== "PATH_UPDATE" || entry.entry_id === null || entry.content === null) continue;
    const opened = await withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id,
      PATH_UPDATE_CARRIER, entry.entry_id!, entry.content, null)).catch(() => null);
    const text = isRecord(opened) && isRecord(opened.text) ? opened.text : null;
    const fate = StoryFateSchema.safeParse(entry.fate_after ?? text?.fate);
    if (text !== null && typeof text.line === "string" && fate.success) {
      newest.set(ref, Object.freeze({ line: text.line, summary: typeof text.summary === "string" ? text.summary : null, fate: fate.data, ...itemsOfRow(opened) }));
    }
  }
  return Object.freeze({ newest, hiddenDigs, last: lastOf });
}

/**
 * V4 start step, Task 55b: a path debate's path's newest text, by its id: a climb's (`newest`), or a dig's rewrite (its card's text after)
 * when the line's newest entry is one; none when nothing came after its answer so far.
 */
function newestOfPaths(line: LineRead, digs: readonly DossierDig[]): ReadonlyMap<string, DossierText> {
  const newest = new Map<string, DossierText>();
  for (const [ref, entry] of line.last) {
    const text = entry.source === "PATH_UPDATE" ? line.newest.get(ref) ?? null
      : digs.find((dig) => dig.rewrite !== null && entry.entry_id !== null && dig.rewrite.rewriteId.toLowerCase() === entry.entry_id.toLowerCase())?.rewrite?.after ?? null;
    if (text !== null) newest.set(ref, text);
  }
  return newest;
}

/**
 * V4 start step, Task 55b (Task 50's dossier path rule): a path debate's first-level paths, the paths the person chose in their order,
 * each by its path id. Its points are those under its root in force (0160; none when its root dropped). Its text is the newest climb's or
 * rewrite's when one came (`newest`), else its answer so far (the outcome's line, summary and fate); a FAILED path, or one with no answer
 * so far, is named as not finished: its question, SET_ASIDE. The person's own words go to `views` beside the outcome's verdict on them,
 * and what each version keeps (`stored`) is beside them, never read by the material. Sources are left to the caller (none here).
 */
export async function v2FirstPathsOf(input: Readonly<{ set: StoredStartPathSet; roots: readonly PathRootInForce[]; outcomes: ReadonlyMap<PathId, PathOutcome>;
  newest: ReadonlyMap<string, DossierText>; pointsOf(rootNodeId: string): Promise<readonly PathRewritePoint[]> }>): Promise<readonly DossierPath[]> {
  const rootOf = new Map(input.roots.filter((root) => !root.stale).map((root) => [root.pathId as string, root.rootNodeId] as const));
  const paths: DossierPath[] = [];
  for (const path of input.set.paths) {
    const outcome = input.outcomes.get(path.pathId) ?? null;
    const text = outcome === null || outcome.state === "FAILED" ? null : outcome.text;
    const rootNodeId = rootOf.get(path.pathId) ?? null;
    const view: DossierView | null = outcome?.view === null || outcome?.view === undefined ? null
      : Object.freeze({ outcome: outcome.view.outcome, scope: outcome.view.scope, reason: outcome.view.reason });
    const ownWords = Object.freeze([...path.ownWords]);
    paths.push(Object.freeze({
      ref: path.pathId,
      storyLine: text?.line ?? path.question,
      storyFate: text?.fate ?? "SET_ASIDE",
      points: rootNodeId === null ? Object.freeze([]) : await input.pointsOf(rootNodeId),
      sources: Object.freeze([]),
      current: input.newest.get(path.pathId) ?? (text === null ? null : Object.freeze({ line: text.line, summary: text.summary, fate: text.fate })),
      ownWords,
      ...(view === null ? {} : { view }),
      stored: Object.freeze({ pathId: path.pathId, trust: outcome?.trust ?? null, ownWords, view })
    }));
  }
  return Object.freeze(paths);
}

/**
 * The debate's step-2 lines (decisions 5 and 29), opened under its key, as the material's three fields; all null for an old debate. V4
 * start step, Task 50c: and whether the person said what they care about (the page's mark on the care answer, `pathsGoalStated`), which
 * picks the answer's goal versions and never reaches the material.
 */
async function purposeLinesOf(pool: Pool, runId: string, questionLine: string)
  : Promise<Readonly<{ place: string | null; time: string | null; purpose: string | null; goalStated: boolean; lines: PurposeLines | null }>> {
  const sealed = await new PostgresTreeUpdateRunnerRepository(pool).readPurposeLines(runId);
  const none = Object.freeze({ place: null, time: null, purpose: null, goalStated: false, lines: null });
  if (sealed === null) return none;
  const opened = await withRunContentLease(pool, [runId], () => decryptContentForRun<unknown>(pool, runId, RUN_PURPOSE_LINES_CARRIER, runId.toLowerCase(), sealed, null));
  const lines = PurposeLinesSchema.safeParse(opened);
  return lines.success ? Object.freeze({ ...purposeLinesMaterial(questionLine, lines.data), goalStated: pathsGoalStated(lines.data), lines: lines.data }) : none;
}

type StoredRewrite = Readonly<{ text: DossierText; whatChanged: readonly string[]; viewReason: string | null;
  digPaths: readonly Readonly<{ positionRef: string; line: string; fate: StoryFate }>[];
  /** What the dig gave back, when the sealed text carries it (a v4 rewrite). */
  result: DossierDigResult | null }>;

function storedRewriteOf(value: unknown): StoredRewrite | null {
  if (!isRecord(value) || !isRecord(value.text) || !Array.isArray(value.what_changed) || !Array.isArray(value.dig_paths)) return null;
  const fate = StoryFateSchema.safeParse(value.text.fate);
  if (typeof value.text.line !== "string" || typeof value.text.summary !== "string" || !fate.success) return null;
  const digPaths = value.dig_paths.flatMap((path: unknown) => {
    const pathFate = isRecord(path) ? StoryFateSchema.safeParse(path.fate) : null;
    return isRecord(path) && typeof path.position_ref === "string" && typeof path.line === "string" && pathFate?.success === true
      ? [Object.freeze({ positionRef: path.position_ref, line: path.line, fate: pathFate.data })] : [];
  });
  return Object.freeze({
    text: Object.freeze({ line: value.text.line, summary: value.text.summary, fate: fate.data, ...itemsOfRow(value) }),
    whatChanged: Object.freeze(value.what_changed.filter((sentence): sentence is string => typeof sentence === "string")),
    viewReason: typeof value.view_reason === "string" ? value.view_reason : null,
    digPaths: Object.freeze(digPaths),
    result: dossierDigResultOf(value)
  });
}

/** An investigation's material read by its root: what a closing reads, and what an automatic main-answer update reads too. */
export type InvestigationInputReader = (rootRunId: string, earlier: Readonly<{ version: number; segments: readonly string[] }> | null)
  => Promise<InvestigationCloseInput | null>;

export function postgresInvestigationCloseSources(pool: Pool, log?: (event: string, detail: Record<string, unknown>) => void): InvestigationCloseSources & Readonly<{ investigationInputOf: InvestigationInputReader }> {
  const runs = new RunRepository(pool);
  const picks = new PostgresDigPicksRunnerRepository(pool);
  const digModel = new PostgresDigModelRunnerRepository(pool);
  const investigations = new PostgresInvestigationRunnerRepository(pool);
  const startPaths = new PostgresStartPathsStore(pool);
  const pathResults = new PostgresPathResultsRepository(pool);

  const openRewrite = async (entry: PathRewriteEntry): Promise<StoredRewrite | null> => {
    if (entry.rewrite_id === null || entry.content === null || entry.content === undefined) return null;
    const opened = await withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id,
      PATH_REWRITE_CARRIER, entry.rewrite_id!, entry.content as CryptoEnvelope, null));
    return storedRewriteOf(opened);
  };

  /**
   * The text a turn was written on: its base rewrite's, else the parent's story line for the path (or its stored fate). V4 start step,
   * Task 55b: on a path debate's path b<n>, its answer so far (`parentPathOf`'s base text).
   */
  const beforeOf = async (entry: PathRewriteEntry, parentTurns: readonly PathRewriteEntry[], storyLine: (runId: string, ref: string) =>
    Promise<Readonly<{ line: string; summary: string | null; fate: StoryFate }> | null>): Promise<DossierText> => {
    if (entry.based_on_rewrite_id !== null) {
      const base = parentTurns.find((candidate) => candidate.rewrite_id?.toLowerCase() === entry.based_on_rewrite_id!.toLowerCase());
      const text = base === undefined ? null : await openRewrite(base);
      if (text !== null) return text.text;
    }
    const story = await storyLine(entry.parent_run_id, entry.position_ref);
    return Object.freeze({ line: story?.line ?? "", summary: story?.summary ?? null, fate: story?.fate ?? entry.fate_before ?? "SET_ASIDE" });
  };

  /**
   * V4 start step, Task 55b: a run's chosen paths and their answers so far; null for a run that is no path debate (ids read first, no lease).
   * Review of Task 55b: one memo per read of the investigation, never one for the reader's life (main.ts composes it once): a dig's answers
   * so far come in while it is argued, and the person's words are not kept in memory after the read.
   */
  const pathRunReader = () => {
    const pathRuns = new Map<string, Promise<Readonly<{ set: StoredStartPathSet; outcomes: ReadonlyMap<PathId, PathOutcome> }> | null>>();
    return (runId: string) => {
      if (!pathRuns.has(runId.toLowerCase())) {
        pathRuns.set(runId.toLowerCase(), (async () => {
          if (await startPaths.readStartPathIds(runId) === null) return null;
          const set = await startPaths.readStartPaths(runId);
          return set === null ? null : Object.freeze({ set, outcomes: await pathResults.readPathOutcomes(runId) });
        })());
      }
      return pathRuns.get(runId.toLowerCase())!;
    };
  };

  /**
   * What a dig under the main question that added a path gave back, from the main-answer version written for it (PATH_ADDED, its
   * trigger the dig), opened under the root's key. Null when there is none finished, it carries none, or it cannot be read.
   */
  const addedPathResultOf = async (root: string, digRunId: string): Promise<DossierDigResult | null> => {
    try {
      const version = ((await new PostgresTreeUpdateRunnerRepository(pool).readMainAnswers(root)) ?? []).filter((row) => row.trigger_kind === "PATH_ADDED"
        && row.trigger_run_id.toLowerCase() === digRunId.toLowerCase() && (row.outcome === "READY" || row.outcome === "READY_WITH_RESERVATION") && row.content !== null).at(-1);
      if (version === undefined) return null;
      const opened = await withRunContentLease(pool, [root], () => decryptContentForRun<unknown>(pool, root, MAIN_ANSWER_UPDATE_CARRIER, version.update_id, version.content, null));
      return isRecord(opened) ? dossierDigResultOf(opened.dig_result) : null;
    } catch {
      return null;
    }
  };

  /**
   * The versions of the debate's answer that count, oldest first, the last the one in force (none: the first answer is): those whose content
   * stands on the author's own page (./own-page-rows.ts). `byVisitor`: a dig on the debate's public page wrote it.
   */
  const versionsOf = async (root: string) => ownPageRowsOf(pool, root, log).versions();

  /**
   * Whether every end game the debate has came with a visitor's dig on its public page, whatever that dig's check said and whether or not staff
   * closed its version since: the debate's own answer never was one. False when no version is named (the debate is erased, or its list says
   * nothing): that is no proof. The names are read before the rows, so a version stored in between is never one without its row.
   */
  const endGamesAreVisitorsAlone = async (root: string): Promise<boolean> => {
    const versions = await pathResults.readEndGameVersions(root);
    if (versions.size === 0) return false;
    const contributions = new PostgresPublicDebateRunnerRepository(pool);
    const writtenBy = new Map(((await new PostgresTreeUpdateRunnerRepository(pool).readMainAnswers(root)) ?? [])
      .map((row) => [row.update_id.toLowerCase(), row.trigger_run_id] as const));
    for (const version of versions) {
      const digRunId = writtenBy.get(version);
      if (digRunId === undefined || await contributions.readContribution(digRunId) === null) return false;
    }
    return true;
  };

  /** Opened under the root's key; null when it does not open. Any other failure is thrown. */
  const openedOrNull = (root: string, open: () => Promise<unknown>): Promise<unknown> => withRunContentLease(pool, [root], open).catch((error: unknown) => {
    if (error instanceof CryptoAuthenticationError) return null;
    throw error;
  });
  /**
   * The first answer's texts as they were stored, the newest served one's; "WITHHELD" when a number it was served with was put out of force: the
   * page then holds back its text and its structure (packages/serve `readAnswerProjection`), never an older answer's in their place.
   */
  const firstTextOf = async (root: string): Promise<readonly string[] | "WITHHELD"> => {
    const row = (await pool.query<{ composed_text_id: string; segments: unknown; content_ciphertext: CryptoEnvelope | null; withheld: boolean }>(
      `SELECT composed.composed_text_id::text AS composed_text_id, composed.segments, composed.content_ciphertext,
              EXISTS (SELECT 1 FROM serve.served_number AS number JOIN serve.served_number_event AS event ON event.served_number_id = number.served_number_id
                WHERE number.answer_id = answer.answer_id AND number.answer_version = answer.answer_version AND event.status = 'EVICTED') AS withheld
         FROM serve.answer AS answer JOIN serve.composed_text AS composed ON composed.composed_text_id = answer.composed_text_id
        WHERE answer.run_id = $1 ORDER BY answer.answer_version DESC LIMIT 1`, [root])).rows[0];
    if (row === undefined) return [];
    if (row.withheld) return "WITHHELD";
    const opened = await openedOrNull(root, () => decryptContentForRun<unknown>(pool, root, "serve.composed_text", row.composed_text_id, row.content_ciphertext,
      { segments: row.segments }));
    return isRecord(opened) && Array.isArray(opened.segments)
      ? opened.segments.flatMap((segment: unknown) => (isRecord(segment) && typeof segment.text === "string" ? [segment.text] : [])) : [];
  };

  /**
   * The end game a report is told of: that of the version in force, and of no other; no notebook is read for it. Null when the debate never had
   * one, and, told by the run, the version and a code alone, when this version has none that reads or the page withholds its structure too: it is
   * not the served text's own (`endGameIsOfText`), or a number of the first answer was put out of force. Null too, and the structure not read, when
   * the public page shows that version as its plain text alone (`holdsParts`). A failure of the database is thrown: the report is then tried
   * later, never written without.
   */
  const answerEndGameOf = async (root: string): Promise<EndGame | null> => {
    if (!await pathResults.readHasEndGame(root)) return null;
    const inForce = (await versionsOf(root)).at(-1) ?? null;
    const row = inForce?.row ?? null;
    const version = row?.update_id ?? "first";
    if (inForce !== null && !await inForce.holdsParts()) {
      log?.("INVESTIGATION_REPORT_END_GAME_PASSED_OVER", { runId: root, version });
      return null;
    }
    const endGame = await pathResults.readEndGame(root, version);
    if (endGame === null) {
      log?.("INVESTIGATION_REPORT_END_GAME_UNREAD", { runId: root, version });
      return null;
    }
    const text = row === null ? await firstTextOf(root) : storedVersionTextOf([{ row, opened: await openedOrNull(root, () =>
      decryptContentForRun<unknown>(pool, root, MAIN_ANSWER_UPDATE_CARRIER, row.update_id, row.content!, null)) }], version);
    if (text !== "WITHHELD" && endGameIsOfText(endGame, text)) return endGame;
    log?.("INVESTIGATION_REPORT_END_GAME_UNREAD", { runId: root, version, code: text === "WITHHELD" ? "NUMBER_EVICTED" : "TEXT_MISMATCH" });
    return null;
  };

  /**
   * The answer an owner's dig writes again: the version in force and its end game, and the notebook of the newest version that no visitor of
   * the debate's public page wrote, with what each later allowed visitor's version settled and left open (`EndGameBasis`). A version whose
   * content is gone, or one that is not on the author's own page (`versionsOf`), is none. A version that was written as an ordinary answer has no notebook, so the
   * one before it is taken, and the material brings what its dig changed. Null when no version of the debate has an end game, or none but
   * those visitors' digs wrote: the debate's own answer is an ordinary one, and its owner's dig writes the ordinary update. Of a version the public
   * page shows as its plain text alone, neither the notebook nor the structure is read (`holdsParts`): the dig goes on from its two texts. Ids and codes alone
   * are logged. Throws END_GAME_NOTEBOOK_UNREAD when the debate has an end game of its owner's and none of its owner's notebooks reads.
   */
  const endGameBasisOf = async (root: string): Promise<EndGameBasis | null> => {
    if (!await pathResults.readHasEndGame(root)) return null;
    const versions = await versionsOf(root);
    const passedOver = (version: string): void => { log?.("END_GAME_NOTEBOOK_PASSED_OVER", { runId: root, version }); };
    let notebook: Notebook | null = null;
    let ownersVersion = "first";
    let next = versions.length;
    while (notebook === null && next >= 0) {
      next -= 1;
      const owners = next < 0 ? null : versions[next]!;
      if (owners?.byVisitor === true) continue;
      ownersVersion = owners === null ? "first" : owners.row.update_id;
      notebook = await pathResults.readNotebook(root, ownersVersion);
      if (notebook === null) passedOver(ownersVersion);
    }
    if (notebook === null) {
      if (await endGamesAreVisitorsAlone(root)) return null;
      throw new TypedDomainError(END_GAME_NOTEBOOK_UNREAD, "The debate has an end game and no notebook of its owner's reads");
    }
    const ownersEndGame = await pathResults.readEndGame(root, ownersVersion);
    for (const { row, byVisitor, holdsParts } of versions.slice(next + 1)) {
      if (!byVisitor) continue;
      if (!await holdsParts()) { passedOver(row.update_id); continue; }
      const visitors = await pathResults.readNotebook(root, row.update_id);
      const opened = await withRunContentLease(pool, [root], () => decryptContentForRun<unknown>(pool, root, MAIN_ANSWER_UPDATE_CARRIER, row.update_id, row.content!, null));
      if (visitors === null || !isRecord(opened) || typeof opened.position_ref !== "string") { passedOver(row.update_id); continue; }
      notebook = notebookWithPublicDig(notebook, visitors, opened.position_ref, ownersEndGame?.open);
    }
    const inForce = versions.at(-1);
    const version = inForce?.row.update_id ?? "first";
    const endGame = version === ownersVersion ? ownersEndGame : inForce !== undefined && await inForce.holdsParts() ? await pathResults.readEndGame(root, version) : null;
    return Object.freeze({ endGame, notebook, version, ownersEndGame });
  };

  const readInput = async (root: string, earlierAnswer: Parameters<InvestigationInputReader>[1], forReport: boolean): Promise<InvestigationCloseInput | null> => {
    const pathRunOf = pathRunReader();
    const ask = await runs.readStoredAsk(root);
    const investigation = await investigations.ofRun(root);
    if (ask === null || investigation === null) return null;
    const story = await storyOf(pool, root);
    const stories = new Map<string, StoryRead | null>([[root.toLowerCase(), story]]);
    const storyLine = async (runId: string, ref: string) => {
      // V4 start step, Task 55b: a path debate's path b<n> was first written as its answer so far.
      const pathRun = PATH_ID_PATTERN.test(ref) ? await pathRunOf(runId).catch(() => null) : null;
      const base = pathRun === null ? null : pathOutcomeBaseOf(pathRun.set, pathRun.outcomes, ref);
      if (base !== null) return base;
      if (!stories.has(runId.toLowerCase())) stories.set(runId.toLowerCase(), await storyOf(pool, runId).catch(() => null));
      const path = stories.get(runId.toLowerCase())?.paths.find((candidate) => candidate.ref === ref);
      return path === undefined ? null : Object.freeze({ line: path.line, summary: null, fate: path.fate });
    };
    // What stands on the author's own page, read once for this input: no later dig of the public page is in it, nor one the page did not take.
    const page = ownPageRowsOf(pool, root, log);
    const rootLine = await lineOf(pool, root, page);
    // V4 start step, Task 55b: a path debate's first-level paths are the paths the person chose (below, once the digs are read).
    const chosen = await pathRunOf(root);
    const paths: DossierPath[] = [];
    /** Each first-level path's points by the run they were argued in: the root's, and a "+ N more" dig's own. */
    const firstPointRuns: Array<readonly [string, readonly string[]]> = [];
    for (const path of chosen === null ? story?.paths ?? [] : []) {
      const pointIds = path.nodeRefs.filter((id) => id.toLowerCase() !== path.positionNodeId.toLowerCase());
      const points = await pointsOf(pool, root, pointIds);
      paths.push(Object.freeze({ ref: path.ref, storyLine: path.line, storyFate: path.fate, points,
        sources: await sourcesOfPoints(pool, root, points), current: rootLine.newest.get(path.ref) ?? null }));
    }
    const digs: DossierDig[] = [];
    const turnsOfParent = new Map<string, readonly PathRewriteEntry[]>();
    const members = [...investigation.members].filter((member) => member.parent_run_id !== null)
      .sort((a, b) => (a.run_id < b.run_id ? -1 : a.run_id > b.run_id ? 1 : 0));
    // A public dig its check did not allow is not part of the debate (decision 13), nor anything dug from it.
    const lines = new Map<string, Awaited<ReturnType<typeof lineOf>>>();
    for (const member of members) lines.set(member.run_id.toLowerCase(), await lineOf(pool, member.run_id, page));
    const hidden = new Set([...rootLine.hiddenDigs, ...[...lines.values()].flatMap((line) => [...line.hiddenDigs])]);
    for (let grew = hidden.size > 0; grew;) {
      grew = false;
      for (const member of members) {
        if (!hidden.has(member.run_id.toLowerCase()) && hidden.has(member.parent_run_id!.toLowerCase())) {
          hidden.add(member.run_id.toLowerCase());
          grew = true;
        }
      }
    }
    const picksOf = new Map<string, DigPicksRead | null>();
    /** The digs under the main question that were started from an open point of the answer. */
    const pointCards = new Map<string, OpenPointCard>();
    for (const member of members) {
      if (hidden.has(member.run_id.toLowerCase())) continue;
      const own = await picks.read(member.run_id);
      picksOf.set(member.run_id.toLowerCase(), own);
      const level = await digModel.readDigLevel(member.run_id);
      const read = await digModel.readPathRewrites(member.run_id);
      const turn = read?.own ?? null;
      const parentRunId = own?.parentRunId ?? member.parent_run_id!;
      const newest = lines.get(member.run_id.toLowerCase())!.newest;
      if (!turnsOfParent.has(parentRunId.toLowerCase())) {
        turnsOfParent.set(parentRunId.toLowerCase(), (await digModel.readPathRewrites(parentRunId))?.paths ?? []);
      }
      let rewrite: DossierRewrite | null = null;
      if (turn !== null && turn.state !== "WRITING" && turn.rewrite_id !== null && turn.recorded_at !== null) {
        const before = await beforeOf(turn, turnsOfParent.get(parentRunId.toLowerCase())!, storyLine);
        const opened = turn.state === "FAILED" ? null : await openRewrite(turn).catch(() => null);
        const finished = opened !== null && turn.fate_after !== null;
        rewrite = Object.freeze({
          rewriteId: turn.rewrite_id, recordedAt: new Date(Date.parse(turn.recorded_at)).toISOString(),
          state: finished ? turn.state : "FAILED",
          before,
          after: finished ? Object.freeze({ ...opened.text, fate: turn.fate_after! }) : null,
          whatChanged: finished ? opened.whatChanged : [],
          view: finished && turn.verdict_outcome !== null && turn.verdict_scope !== null && opened.viewReason !== null
            ? Object.freeze({ outcome: turn.verdict_outcome, scope: turn.verdict_scope, reason: opened.viewReason }) : null,
          // Each of the dig's own paths at its newest text, when a deeper dig's change climbed to it.
          digPaths: finished ? Object.freeze(opened.digPaths.map((path) => {
            const update = newest.get(path.positionRef);
            return update === undefined ? path : Object.freeze({ positionRef: path.positionRef, line: update.line, fate: update.fate });
          })) : []
        });
      }
      const stored = own?.input?.value;
      const storedPaths: readonly PathRewriteDigPath[] = stored === undefined || stored === null ? [] : (() => {
        try { return storedDigPathsOf(stored); } catch { return []; }
      })();
      let digPaths: readonly PathRewriteDigPath[] = storedPaths;
      if (digPaths.length === 0) {
        // No paths stored (a dig under the main question, or one from before 0135): its own story's.
        if (!stories.has(member.run_id.toLowerCase())) stories.set(member.run_id.toLowerCase(), await storyOf(pool, member.run_id).catch(() => null));
        const ownStory = stories.get(member.run_id.toLowerCase()) ?? null;
        const fromStory: PathRewriteDigPath[] = [];
        for (const path of ownStory?.paths ?? []) {
          const ids = path.nodeRefs.filter((id) => id.toLowerCase() !== path.positionNodeId.toLowerCase());
          fromStory.push(Object.freeze({ positionRef: path.ref, statement: path.line, points: await pointsOf(pool, member.run_id, ids), extracts: Object.freeze([]) }));
        }
        digPaths = fromStory;
      }
      // Only what the AIs wrote: a stored path's extract words are dropped here, unread; its sources are the shown quotes.
      const aiText = Object.freeze(digPaths.map((path) => Object.freeze({ positionRef: path.positionRef, statement: path.statement,
        points: path.points, extracts: Object.freeze([]) })));
      const ownMaterial: DossierDig["ownMaterial"] = aiText.length === 0 ? null : Object.freeze({
        answer: Object.freeze([]),
        paths: aiText,
        sources: await sourcesOfPoints(pool, member.run_id, aiText.flatMap((path) => path.points))
      });
      // What the dig gave back: its own rewrite's; for a dig under the main question that added a path (no rewrite of its own), the
      // main-answer version written for it. And the card under the main question it was dug from, when its first pick names one.
      const fromRewrite = turn !== null && turn.state !== "FAILED" && turn.state !== "WRITING" ? (await openRewrite(turn).catch(() => null))?.result ?? null : null;
      const result = fromRewrite ?? (own?.positionRef === null ? await addedPathResultOf(root, member.run_id) : null);
      const pointCard = own?.positionRef === null && own.picks.length === 0 && parentRunId.toLowerCase() === root.toLowerCase()
        ? await openPointCardOf(pool, root, member.run_id, member.places ?? []) : null;
      if (pointCard !== null) pointCards.set(member.run_id.toLowerCase(), pointCard);
      const cardPick = pointCard?.card ?? (own?.positionRef === null ? own.picks.find((pick) => isCardPlace(pick.place)) : undefined);
      // Of several picks on a path, which it found something on: each is argued by a path of its own.
      const pathRun = own === null || own.positionRef === null || own.picks.length < 2 ? null : await pathRunOf(member.run_id).catch(() => null);
      const foundOn = pathRun === null ? null : picksFoundOn(pathRun.set, pathRun.outcomes, own!.picks);
      digs.push(Object.freeze({
        runId: member.run_id, parentRunId, positionRef: own?.positionRef ?? null, level: Math.max(1, level),
        finishedAt: new Date(Date.parse(turn?.taken_at ?? member.joined_at)).toISOString(),
        picks: Object.freeze((own?.picks ?? []).map((pick) => Object.freeze({ text: pick.text, by: pick.author }))),
        ...(foundOn === null || foundOn.length === own!.picks.length ? {} : { foundOn }),
        rewrite, ownMaterial,
        ...(result === null ? {} : { result }),
        ...(cardPick === undefined || parentRunId.toLowerCase() !== root.toLowerCase() ? {} : { card: Object.freeze({ place: cardPick.place, text: cardPick.text }) })
      }));
    }
    let cards: readonly DossierDig[] = digs;
    if (chosen === null) {
      firstPointRuns.push([root, paths.flatMap((path) => path.points.map((point) => point.id))]);
    } else {
      // V4 start step, Task 55b (Task 50's dossier path rule): the paths the person chose, each by its path id, at its newest text.
      const rootNewest = newestOfPaths(rootLine, digs);
      const rootRoots = await pathResults.readPathRoots(root);
      const ofRoot = await v2FirstPathsOf({ set: chosen.set, roots: rootRoots, outcomes: chosen.outcomes,
        newest: rootNewest, pointsOf: (rootNodeId) => pointsUnderRoot(pool, root, rootNodeId) });
      for (const path of ofRoot) {
        paths.push(Object.freeze({ ...path, sources: await sourcesOfPoints(pool, root, path.points) }));
      }
      firstPointRuns.push([root, paths.flatMap((path) => path.points.map((point) => point.id))]);
      // Spec §4.4: a path the person left out before Start ("+ N more") is dug under the main question, and shows up as a new first-level
      // path: each of that dig's own paths joins the chosen ones (in the order the digs joined), named by the item its pick named, and
      // the digs dug from it hang under it. The dig itself is no card. A dig there that is no path debate stays a card, as on R22.
      // Only a dig whose paths all have an outcome is given names, so a second dig of an item is "#2" only once the first one has them too:
      // an update of a debate without an end game finds the path its dig added by the item's bare name, and stores its result word by it.
      const taken = new Set(paths.map((path) => path.ref));
      const moved = new Map<string, Readonly<{ parentRunId: string; positionRef: string }>>();
      const moreDigs = [...digs].filter((dig) => dig.positionRef === null && dig.parentRunId.toLowerCase() === root.toLowerCase())
        .sort((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt) || (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0));
      const asPaths = new Set<string>();
      for (const dig of moreDigs) {
        const pathRun = await pathRunOf(dig.runId).catch(() => null);
        if (pathRun === null) continue;
        // Review of Task 55b: a dig still being argued stays a card (its picks only, as a running dig on R22), so none of its points, which
        // no AI has checked yet, are weighed; it is a first-level path once every path of it has its answer so far.
        if (pathRun.set.paths.some((path) => !pathRun.outcomes.has(path.pathId))) continue;
        asPaths.add(dig.runId.toLowerCase());
        const digNewest = newestOfPaths(lines.get(dig.runId.toLowerCase())!, digs);
        const ofDig = await v2FirstPathsOf({ set: pathRun.set, roots: await pathResults.readPathRoots(dig.runId), outcomes: pathRun.outcomes,
          newest: digNewest, pointsOf: (rootNodeId) => pointsUnderRoot(pool, dig.runId, rootNodeId) });
        const picked = picksOf.get(dig.runId.toLowerCase())?.picks ?? [];
        // A dig asked from its brief keeps no pick: the one card it was joined under is what each of its paths was dug from.
        const joinedAt = members.find((member) => member.run_id.toLowerCase() === dig.runId.toLowerCase())?.places ?? [];
        for (const path of ofDig) {
          const own = pathRun.set.paths.find((candidate) => candidate.pathId === path.ref);
          const ownPicks = (own?.viewpoints ?? []).flatMap((viewpoint) => picked.find((pick) => pick.pickNo === viewpoint.pickNo) ?? []);
          const pointCard = pointCards.get(dig.runId.toLowerCase());
          const card = pointCard?.card ?? ownPicks.find((pick) => isCardPlace(pick.place));
          const place = ownPicks.map((pick) => pick.place).find((candidate) => candidate.startsWith("more-"));
          const name = place ?? `${path.ref}@${dig.runId.toLowerCase()}`;
          let ref = name;
          for (let times = 2; taken.has(ref); times += 1) ref = `${name}#${String(times)}`;
          taken.add(ref);
          moved.set(`${dig.runId.toLowerCase()}\u0000${path.ref}`, Object.freeze({ parentRunId: root, positionRef: ref }));
          const ids = path.points.map((point) => point.id);
          paths.push(Object.freeze({ ...path, ref, sources: await sourcesOfPoints(pool, dig.runId, path.points),
            added: Object.freeze({ runId: dig.runId, pathId: path.ref, name, question: own?.question ?? path.storyLine,
              places: Object.freeze(ownPicks.length > 0 ? [...new Set(ownPicks.map((pick) => pick.place))] : picked.length === 0 && joinedAt.length === 1 ? [...joinedAt] : []),
              ...(card === undefined ? {} : { card: Object.freeze({ place: card.place, text: card.text }) }), ...(pointCard === undefined ? {} : { point: pointCard.point }) }),
            ...(path.stored === undefined ? {} : { stored: Object.freeze({ ...path.stored, pathId: null }) }) }));
          firstPointRuns.push([dig.runId, ids]);
        }
      }
      cards = Object.freeze(digs.filter((dig) => !asPaths.has(dig.runId.toLowerCase())).map((dig) => {
        const to = dig.positionRef === null ? undefined : moved.get(`${dig.parentRunId.toLowerCase()}\u0000${dig.positionRef}`);
        return to === undefined ? dig : Object.freeze({ ...dig, ...to });
      }));
    }
    const purpose = await purposeLinesOf(pool, root, ask.questionLine);
    // Only a path debate can have an end game. A dig writes it again from its notebook; a report is told the one in force.
    const endGame = chosen === null || forReport ? null : await endGameBasisOf(root);
    const answerEndGame = chosen === null || !forReport ? null : await answerEndGameOf(root);
    const trustWords = new Map<string, TrustWord>();
    const sameCompanyAgreed = new Set<string>();
    if (forReport) {
      const free = ask.planTier === "free";
      const readWords = async (runId: string, ids: readonly string[]): Promise<void> => {
        const read = await trustWordsOf(pool, runId, free, ids);
        for (const [id, word] of read.words) trustWords.set(id, word);
        for (const id of read.sameCompanyAgreed) sameCompanyAgreed.add(id);
      };
      try {
        for (const [runId, ids] of firstPointRuns) await readWords(runId, ids);
        for (const dig of cards) {
          const ids = dig.ownMaterial?.paths.flatMap((path) => path.points.map((point) => point.id)) ?? [];
          await readWords(dig.runId, ids);
        }
      } catch (error) {
        log?.("INVESTIGATION_REPORT_TRUST_WORDS_UNREAD", { runId: root, code: error instanceof TypedDomainError ? error.code : error instanceof Error ? error.name : "UNTYPED" });
        trustWords.clear();
        sameCompanyAgreed.clear();
      }
    }
    return Object.freeze({
      free: ask.planTier === "free",
      questionLine: ask.questionLine,
      // V4 start step, Task 50c: the ROOT's purpose lines carry the person's marked care answer, so the report's answer and every main-answer
      // update say how that goal fares. Absent when not, so a read without a goal keeps its members (and every byte sent) as before.
      ...(purpose.goalStated ? { goalStated: true } : {}),
      endGame,
      ...(answerEndGame === null ? {} : { answerEndGame }),
      input: Object.freeze({
        question: Object.freeze({ line: ask.questionLine, place: purpose.place, time: purpose.time, purpose: purpose.purpose,
          readingLevel: readingLevelOf(ask.depthParams), language: null }),
        // The objections, for what is open now, only once a dig gave back a result or took a card (else the dossier never reads them).
        first: Object.freeze({ runId: root, answer: story === null ? null : !digs.some((dig) => dig.result !== undefined || dig.card !== undefined) ? story.answer
          : Object.freeze({ ...story.answer, objections: await objectionsOf(pool, root) }), paths: Object.freeze(paths) }),
        digs: Object.freeze(cards),
        earlier: earlierAnswer,
        ...(trustWords.size === 0 ? {} : { trustWords }),
        ...(sameCompanyAgreed.size === 0 ? {} : { sameCompanyAgreed }),
        // W4-4 (owner Q-D9): the pages the person added to researched are weighed here. Absent when there are none, so a report without them keeps its bytes.
        ...await (async () => {
          const addedPages = await addedPagesOfInvestigation(pool, root, members.filter((member) => !hidden.has(member.run_id.toLowerCase())).map((member) => member.run_id),
            chosen !== null);
          return addedPages.length === 0 ? {} : { addedPages };
        })()
      })
    });
  };

  return Object.freeze({
    investigationInputOf: (root, earlier) => readInput(root, earlier, false),
    inputOf: async (closing: UnreportedClosing, earlier: InvestigationReportsRead | null): Promise<InvestigationCloseInput | null> => {
      const root = closing.rootRunId;
      // F8 A: the newest finished version before this one, opened under the root's key.
      let earlierAnswer: Readonly<{ version: number; segments: readonly string[] }> | null = null;
      const prior = (earlier?.reports ?? []).filter((entry) => entry.report_version < closing.reportVersion
        && entry.outcome !== "FAILED" && entry.content !== null).sort((a, b) => b.report_version - a.report_version)[0];
      if (prior !== undefined) {
        const opened = await withRunContentLease(pool, [root], () => decryptContentForRun<unknown>(pool, root, INVESTIGATION_REPORT_CARRIER,
          prior.report_id, prior.content as CryptoEnvelope, null)).catch(() => null);
        const segments = storedReportAnswerOf(opened);
        if (segments !== null) earlierAnswer = Object.freeze({ version: prior.report_version, segments });
      }
      return readInput(root, earlierAnswer, true);
    }
  });
}

/** The closing's spend so far: INVESTIGATION_REPORT charges on the root run since its open closing began (0136). */
async function closingSpentMicros(pool: Pool, rootRunId: string): Promise<number> {
  const since = await new PostgresInvestigationReportRunnerRepository(pool).readClosingSince(rootRunId);
  if (since === null) return 0;
  const row = (await pool.query<{ spent: string | null }>(
    `SELECT COALESCE(sum(charge_micros), 0)::text AS spent FROM ledger.model_spend
      WHERE run_id = $1 AND spend_source = 'INVESTIGATION_REPORT' AND recorded_at >= $2`, [rootRunId, since])).rows[0];
  return Number(row?.spent ?? 0);
}

/**
 * The closing composed (main.ts): Claude Haiku 5.5 writes, GLM checks (owner F6; the rewrite's models), the backups are the
 * runner's configured members that the root's own settings version seats (final-step-backups.ts), each version sealed under the
 * root's key, the recorded calls its replay book. Absent when the configured targets hold no Haiku or no GLM.
 */
export function composeInvestigationClose(input: Readonly<{
  pool: Pool;
  targets: readonly Readonly<{ providerRef: string; model: string }>[];
  members: readonly Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>[];
  /** Each target's price (hosted); a target without one is counted at zero (local mode: free models). */
  priceOf: (providerRef: string) => ProviderTargetPrice | null;
  /** The plans' reserves (`closingReservesOf`), read at the runner's boot. */
  reserveMicros: Readonly<{ paid: number; free: number }>;
  /** Decision 28: Anthropic's free token count for the writer's calls (main.ts). */
  tokenCount?: TokenCounter;
  /** Who pays when it is not the debate's owner (PUBLIC, decision 13). */
  payerOf?: (closing: UnreportedClosing, read: InvestigationCloseInput) => Promise<InvestigationReportPayer>;
  /** After a closing's row stands (RETENTION's wipe, decision 7; PUBLIC's reopening). */
  onReportSettled?: (settled: InvestigationReportSettled) => Promise<void> | void;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the runner's run → version map's reader
   * (main.ts `pieceSettingsVersionOf`); each row written notes the version of the run its calls were charged to. Absent: none (NULL).
   */
  settingsVersionOf?: (runId: string) => number | undefined;
  /** The models each root's own settings version seats: a backup writer or checker is one of them. Absent: any configured member. */
  seatedModelsOf?: RunSeatedModels;
  /** Late, not lost (0242): whether the gates have room for a late try now (main.ts); absent: always. */
  roomFor?: () => Promise<boolean>;
  /** Another company's AIs take over the checks of a one-company debate's report (final-step-backups.ts). Absent: nobody looks. */
  returned?: ReturnedForSteps;
  log: (event: string, detail: Record<string, unknown>) => void;
}>): InvestigationCloseSettings | undefined {
  const writerRoleRef = input.targets.find((target) => target.model === PATH_REWRITE_WRITER_MODEL)?.providerRef;
  const checkerRoleRef = input.targets.find((target) => target.model === PATH_REWRITE_CHECKER_MODEL)?.providerRef;
  if (writerRoleRef === undefined || checkerRoleRef === undefined) return undefined;
  const pool = input.pool;
  return Object.freeze({
    reports: new PostgresInvestigationReportRunnerRepository(pool),
    sources: postgresInvestigationCloseSources(pool, input.log),
    seal: (rootRunId: string, reportId: string, content: InvestigationReportContent): Promise<WebSealed> =>
      withRunContentLease(pool, [rootRunId], async () => {
        const sealed = await encryptAttestedContentForRun(pool, rootRunId, INVESTIGATION_REPORT_CARRIER, reportId, content);
        if (sealed === null) throw new TypedDomainError("INVESTIGATION_REPORT_ENCRYPTION_REQUIRED", "A report is kept only under its root's run key");
        return sealed;
      }),
    // The way back (final review C-I1): the end game a report was told of, beside the report (0280's part), never in its content.
    sealEndGame: (rootRunId: string, reportId: string, endGame: EndGame): Promise<WebSealed> =>
      withRunContentLease(pool, [rootRunId], async () => {
        const sealed = await encryptAttestedContentForRun(pool, rootRunId, PATH_RESULT_CARRIERS.part, reportEndGamePartOf(reportId), endGame);
        if (sealed === null) throw new TypedDomainError("INVESTIGATION_REPORT_ENCRYPTION_REQUIRED", "A report's end game is kept only under its root's run key");
        return sealed;
      }),
    roles: configuredStepRoles({ members: input.members, targets: input.targets, pool,
      ...(input.returned === undefined ? {} : { returned: input.returned }),
      ...(input.seatedModelsOf === undefined ? {} : { seatedModelsOf: input.seatedModelsOf }) }),
    writerRoleRef,
    checkerRoleRef,
    admission: Object.freeze({
      spentMicros: (rootRunId: string) => closingSpentMicros(pool, rootRunId),
      projectedMicros: (request: ProviderCallRequest) => investigationReportProjectedMicros(request, input.priceOf(request.providerRef)),
      attemptMicros: (attempt: AttemptProjection) => investigationReportAttemptMicros(attempt, input.priceOf(attempt.providerRef))
    }),
    reserveMicros: input.reserveMicros,
    replayBookOf: (rootRunId: string, subject: string | readonly string[]) => readReplayBook(pool, rootRunId, subject),
    // Late, not lost (0242): a version whose answer failed on our side is tried again for a day, from its own due time, before it is
    // stored FAILED.
    lateWork: Object.freeze({ ...lateReportPortsOf(pool, input.roomFor),
      readDue: (limit: number) => new PostgresLateWorkRunnerRepository(pool).readReportsDue(limit) }),
    ...(input.tokenCount === undefined ? {} : { tokenCount: input.tokenCount }),
    ...(input.payerOf === undefined ? {} : { payerOf: input.payerOf }),
    ...(input.onReportSettled === undefined ? {} : { onReportSettled: input.onReportSettled }),
    ...(input.settingsVersionOf === undefined ? {} : { settingsVersionOf: input.settingsVersionOf }),
    climbsOpen: async (rootRunId: string) => {
      const tree = new PostgresTreeUpdateRunnerRepository(pool);
      const members = (await new PostgresInvestigationRunnerRepository(pool).ofRun(rootRunId))?.members ?? [];
      let open = 0;
      for (const member of members) open += ((await tree.readLine(member.run_id)) ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.state === "WRITING").length;
      return open;
    },
    log: input.log
  });
}

/**
 * The late-work ports of a closing (0242) on the runner's pool: the late item's rows, the subjects of its earlier tries, and the gates'
 * room for a try (absent: always).
 */
export function lateReportPortsOf(pool: Pool, roomFor?: () => Promise<boolean>): LateReportPorts {
  return Object.freeze({
    repository: new PostgresLateWorkRunnerRepository(pool),
    trySubjectsOf: (runId: string, base: string) => readTrySubjects(pool, runId, base),
    // Who pays (late-work.ts `lateSiteShareOf`): the calls a later try bought again at a step an earlier one paid for are the site's.
    settleSiteShare: (runId: string, base: string) => settleLateSiteShare(pool, runId, base),
    ...(roomFor === undefined ? {} : { roomFor })
  });
}

/** A call's projected maximum by the engine's own counting (packages/budget `projectedCallCeilingMicros`); 0 unpriced. */
export function investigationReportProjectedMicros(request: Pick<ProviderCallRequest, "packet" | "bound">, price: ProviderTargetPrice | null): number {
  if (price === null) return 0;
  return projectedCallCeilingMicros(price, { requestBytes: pathRewriteBodyBytes(request.packet), completionTokenCeiling: request.bound.tokenCeiling });
}

/** One send's projected maximum by the same counting, on the body and max_tokens the gateway is about to send; 0 unpriced. */
export function investigationReportAttemptMicros(attempt: Pick<AttemptProjection, "requestBytes" | "completionTokenCeiling">,
  price: ProviderTargetPrice | null): number {
  if (price === null) return 0;
  return projectedCallCeilingMicros(price, { requestBytes: attempt.requestBytes, completionTokenCeiling: attempt.completionTokenCeiling });
}
