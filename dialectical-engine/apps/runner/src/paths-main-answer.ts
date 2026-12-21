import { randomBytes as cryptoRandomBytes } from "node:crypto";
import { debateResultText, type DebateResult, type PathOutcome, type PurposeLines } from "@debateai/contract";
import { TypedDomainError, replyLanguageCheckFor, type PathId } from "@debateai/kernel";
import type { ProviderGateway, TokenCounter } from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import type { ComposedSegment } from "@debateai/serve";
import {
  REPORT_ANSWER_PROSE, REPORT_CHECKER_PROSE, investigationReportCallSiteKey, writeOverallAnswer, type OverallAnswerWritten, type ReportAnswerDraft,
  type ReportCallMaterial, type ReportSite, type StoryCheckerBackups, type StoryRoleMaker
} from "@debateai/story";
import { ANSWER_BACKUPS_PER_SITE } from "./answer-backups.js";
import { engineContractHash } from "./engine-contracts.js";
import { closingRandomBytes } from "./investigation-close.js";
import { dossierRefsOf, investigationReportGuard, type DossierInput, type DossierPath, type DossierSource } from "./investigation-dossier.js";
import type { PathOutcomesJob } from "./path-outcomes.js";
import type { PathRewritePoint, PathRewriteQuestion } from "./path-rewrite-material.js";
import { fitDossierToTokenLine } from "./token-line.js";

/**
 * V4 start step, Task 50 (spec 2026-11-03 §4.3): THE MAIN ANSWER OF A PATH RUN, written when every path's own chain has ended (Task
 * 54). It is the owner's approved "Overall view, every point" writer (31 Oct), which weighs every path and leaves none out: the
 * report's own answer step, `writeOverallAnswer`, on report.answer.v4 and report.answer-check.v3 byte for byte. Haiku writes and GLM
 * checks (the seats the paths' answers so far sit in), 2 rounds on a paid plan and 1 on Free; a backup checker of a third company
 * when GLM's check cannot be completed (`checkerBackups`: in every round, each remaining company in turn, the story's rule, at most
 * ANSWER_BACKUPS_PER_SITE per check, in the first writer's loop and the backup writers' alike); and
 * when Haiku's first draft cannot be had (its reply refused after every repair, cut off with no room left, or Haiku not reached),
 * a writer of a third company writes it, at most two of them in turn (`boundedBackupWriters`), by the rule every report and dig
 * step has (`writerBackups`, `runWithBackupWriters`), on the rounds after the first writer's.
 *
 * THE MATERIAL is the report's dossier (investigation-dossier.ts), built by code from the paths (`pathsDossierInput`): the question
 * (the person's care sentence is inside it, owner answer Q4), then each path in the person's order as a first-debate path: its answer
 * so far (the outcome's line, summary and fate; the path's question and SET_ASIDE when it FAILED or has none), its points and their
 * pages; the person's own words on a path in `views`, marked as theirs, never beside the path, with the answer so far's verdict on them
 * when it gave one (Task 55e, as reports since Task 55b); no first-debate answer and no digs. The
 * length line is the receipt's words ("about <answerWords> words"). It is fitted under the 100K line by the dossier's ladder and then
 * by the real count near the line (`fitDossierToTokenLine`, R22 decision 28), and every round of one answer is framed under one fence
 * (`closingRandomBytes` over one seed), so round 2 reads round 1's material from the cache.
 *
 * THE CALLS are the first debate's own answer calls: the writer at `COMPOSER:SYNTHESIZER:INITIAL:1` (then `RETRY:<r>`), the checker at
 * `POST_COMPOSE_R9:EVALUATOR:<r>`, on the served lane, so they draw on the answer's own money (SERVE) and are never walled, as R22's.
 * THE SEGMENTS are the answer's, `s1..` in order, the first alone load-bearing; each names the run's nodes its refs rest on (a path's
 * A-ref → its root, a P-ref → the point), and a ref with no node (a page, a path whose root dropped) is left out.
 *
 * Never throws for a provider or a refused call (`writeOverallAnswer`'s rule); material that fits no ladder place ends FAILED with no
 * call. Logs codes, ids and counts only.
 *
 * Task 50b (owner, 4 Nov, "Goal in answer": "Always say it"): when the person said what they care about (`goalStated`, read from the
 * run's purpose lines by `pathsGoalStated`), the writer and the checker are the next versions, report.answer.v5 and
 * report.answer-check.v4 (Task 50b's, sealed 17 Nov on the owner's approval): the same words with one sentence each, that the answer says
 * how that goal fares across the paths. The material, the calls and the money are the same.
 */

/** One path as the main answer reads it: its menu text, its root, its answer so far, the person's own words, its points and pages. */
export type PathsDossierPath = Readonly<{
  pathId: PathId;
  /** The root that argued it; null: the root dropped (its A-ref then names no node). */
  rootNodeId: string | null;
  title: string;
  question: string;
  /** The person's own words on this path (their own path, their rewrite), as they wrote them; none: []. */
  ownWords: readonly string[];
  /** Its answer so far (Task 49); null: none stored. */
  outcome: PathOutcome | null;
  /** The points under the root (the root excluded), each right after the one it argues, with code's trust word. */
  points: readonly PathRewritePoint[];
  sources: readonly DossierSource[];
}>;

export type PathsMainAnswerInput = Readonly<{
  runId: string;
  free: boolean;
  /** The receipt's answer words. */
  answerWords: number;
  question: PathRewriteQuestion;
  paths: readonly PathsDossierPath[];
  seats: PathOutcomesJob["seats"];
  /** Task 50b: the person said what they care about (`pathsGoalStated` over the run's purpose lines); absent: no goal stated. */
  goalStated?: boolean;
  gateway: ProviderGateway;
  tokenCount: TokenCounter | undefined;
  /**
   * The run's members a backup checker may be, each called through `gateway`, and every member's company: when GLM's check cannot
   * be completed, one model of a third company runs it, at POST_COMPOSE_R9:EVALUATOR:<r>:BACKUP, at most ANSWER_BACKUPS_PER_SITE
   * per check. Absent: no backup checker.
   */
  checkerBackups?: StoryCheckerBackups;
  /**
   * The run's members a backup writer may be, each called through `gateway`, and every member's company: when Haiku's first draft
   * cannot be had, a writer of neither Haiku's nor GLM's company writes the answer, then the next company's when that one fails too,
   * at most two (`boundedBackupWriters`), on the rounds after Haiku's (`COMPOSER:SYNTHESIZER:RETRY:<r>`), checked as Haiku's would
   * be. Absent: no backup writer.
   */
  writerBackups?: StoryCheckerBackups;
  log: (event: string, detail: Record<string, unknown>) => void;
  /**
   * Intent first, part 3a (plan decisions 4 and 9): the result the person asked for, shown above the answer. The writer and its check
   * read its text (`debateResultText`) and ask the variants told of it; a check that names the part "result" hands its problem back
   * (`resultObjection`). Absent: today's main answer, byte for byte.
   */
  result?: DebateResult;
  /**
   * Final review B-M4 (completion round): the answer's words when the result is left out of the dossier (the receipt's, not shortened
   * by the result's on Free: an answer not told of the result gets today's length). Absent: `answerWords`.
   */
  answerWordsWithoutResult?: number;
}>;

export const PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE = "PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE" as const;
/** Final review B-M4: the dossier could not hold the result's text, so the answer is written as for a debate with none (the result still shows). */
export const PATHS_MAIN_ANSWER_RESULT_LEFT_OUT = "PATHS_MAIN_ANSWER_RESULT_LEFT_OUT" as const;
/**
 * The subject every call of a path run's main answer names (its attempts' key, beside the run and the call site): the same in every
 * copy of the run, so each AI's allowance at a site holds across copies, and a resumed copy's replay book for it (`readReplayBook`)
 * hands back what an earlier copy's calls answered.
 */
export const PATHS_MAIN_ANSWER_SUBJECT = "paths-main-answer";

/**
 * Task 50b: whether the person said what they care about: an answer in the run's purpose lines that the page marked as the answer to
 * "What do you care about most?" (`cares: true`, offered or typed). Never read from the words of the question, the answers or any line.
 * Task 50c: the report and every main-answer update read it too, over the ROOT debate's purpose lines (investigation-close-sources.ts).
 */
export function pathsGoalStated(lines: PurposeLines | null): boolean {
  return (lines?.answers ?? []).some((answer) => answer.cares === true);
}

/* ----------------------------------------------------------------- the material */

function dossierPathOf(path: PathsDossierPath): DossierPath {
  const text = path.outcome?.text ?? null;
  // Task 55e: the answer so far's verdict on the person's own words sits beside them in `views`, as a report's and an answer update's
  // do since Task 55b (`DossierPath.view`); none: the words alone.
  const view = path.outcome?.view ?? null;
  return Object.freeze({
    ref: path.pathId,
    storyLine: text?.line ?? path.question,
    storyFate: text?.fate ?? "SET_ASIDE",
    points: path.points,
    sources: path.sources,
    current: text === null ? null : Object.freeze({ line: text.line, summary: text.summary, fate: text.fate }),
    ownWords: Object.freeze([...path.ownWords]),
    ...(view === null ? {} : { view: Object.freeze({ outcome: view.outcome, scope: view.scope, reason: view.reason }) })
  });
}

/**
 * A path run's dossier input: the paths as the first debate's, in the person's order; no first-debate answer, no digs, no earlier report.
 * Part 3a: with a result, its text (`debateResultText`), which the answer's writer and its check read; absent: none.
 */
export function pathsDossierInput(input: Readonly<{ runId: string; question: PathRewriteQuestion; paths: readonly PathsDossierPath[];
  answerWords: number; result?: DebateResult }>): DossierInput {
  return Object.freeze({
    question: input.question,
    first: Object.freeze({ runId: input.runId, answer: null, paths: Object.freeze(input.paths.map(dossierPathOf)) }),
    digs: Object.freeze([]),
    earlier: null,
    answerWords: input.answerWords,
    ...(input.result === undefined ? {} : { result: debateResultText(input.result) })
  });
}

/** Each ref the answer may rest on that names a node of the run: a path's A-ref → its root, a P-ref → the point. */
function refToNodeOf(input: DossierInput, paths: readonly PathsDossierPath[]): ReadonlyMap<string, string> {
  const refs = dossierRefsOf(input, []);
  const nodes = new Map<string, string>();
  for (const path of paths) {
    const pathRef = refs.pathRef.get(path.pathId);
    if (pathRef !== undefined && path.rootNodeId !== null) nodes.set(pathRef, path.rootNodeId);
    for (const point of path.points) {
      const pointRef = refs.pointRef.get(point.id.toLowerCase());
      if (pointRef !== undefined && !nodes.has(pointRef)) nodes.set(pointRef, point.id);
    }
  }
  return nodes;
}

/**
 * The main answer's backup writers: at most ANSWER_BACKUPS_PER_SITE of the members, in their own order, each of another company
 * than the writer's, the checker's and every one chosen before it. The writers' rule then asks them in turn, so no more than that
 * many backup writers are ever asked for one answer.
 */
export function boundedBackupWriters(backups: StoryCheckerBackups, writerRef: string, checkerRef: string): StoryCheckerBackups {
  const known = [...(backups.makers ?? []), ...backups.candidates];
  const makerOf = (ref: string): string | null => known.find((member) => member.providerRef === ref)?.maker ?? null;
  // A one-company debate (`sameCompany`): every member is that company's, so only the writer and the checker themselves are left out.
  const sameCompany = backups.sameCompany === true;
  const taken = new Set(sameCompany ? [] : [makerOf(writerRef), makerOf(checkerRef)].filter((maker): maker is string => maker !== null));
  const chosen: StoryCheckerBackups["candidates"][number][] = [];
  for (const candidate of backups.candidates) {
    if (chosen.length >= ANSWER_BACKUPS_PER_SITE) break;
    if (candidate.providerRef === writerRef || candidate.providerRef === checkerRef || taken.has(candidate.maker)) continue;
    if (!sameCompany) taken.add(candidate.maker);
    chosen.push(candidate);
  }
  return Object.freeze({ candidates: Object.freeze(chosen), ...(backups.makers === undefined ? {} : { makers: backups.makers }),
    ...(sameCompany ? { sameCompany: true as const } : {}) });
}

/* ----------------------------------------------------------------- the calls and the segments */

/** The first debate's own answer keys: the writer `COMPOSER:SYNTHESIZER:INITIAL:1`, then `RETRY:<r>`; the checker `POST_COMPOSE_R9:EVALUATOR:<r>`. */
export function pathsMainAnswerCallSiteOf(site: ReportSite, round: number): string {
  // The report's own round rule (1 to 4: two rounds, then a backup writer's two).
  investigationReportCallSiteKey(site, round);
  if (site === "ANSWER") return `COMPOSER:SYNTHESIZER:${round === 1 ? "INITIAL" : "RETRY"}:${String(round)}`;
  if (site === "ANSWER_CHECK") return `POST_COMPOSE_R9:EVALUATOR:${String(round)}`;
  // A path run's dossier has no deeper paths to ask for, and the main answer has no story.
  throw new TypedDomainError("PATHS_MAIN_ANSWER_SITE_INVALID", "A path run's main answer has a writer and a checker only");
}

/** The answer's segments as the run serves them: `s1..`, the first alone load-bearing, each ref turned into its node, the rest left out. */
export function pathsComposedSegments(draft: ReportAnswerDraft, refToNode: ReadonlyMap<string, string>): readonly ComposedSegment[] {
  return Object.freeze(draft.segments.map((segment, at) => Object.freeze({
    segmentId: `s${String(at + 1)}`,
    text: segment.text,
    loadBearing: at === 0,
    assertedNodeRefs: Object.freeze([...new Set(segment.rests_on.flatMap((ref) => {
      const node = refToNode.get(ref);
      return node === undefined ? [] : [node];
    }))]),
    servedNumberRefs: Object.freeze([])
  })));
}

/** No material at all: what a main answer whose dossier fits no ladder place ends with (nothing reads it). */
const NO_MATERIAL: ReportCallMaterial = Object.freeze({
  answerWriter: Object.freeze([]),
  answerCheckerOf: () => Object.freeze([]),
  storyWriterOf: () => Object.freeze([]),
  storyCheckerOf: () => Object.freeze([]),
  index: Object.freeze({ refs: new Set<string>(), cardRefs: Object.freeze([]) })
});

function tooLarge(): OverallAnswerWritten {
  const outcome = Object.freeze({ outcome: "FAILED" as const, failureCode: PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE,
    cause: PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE, rounds: Object.freeze([]) });
  return Object.freeze({ outcome, rounds: outcome.rounds, backup: null, material: NO_MATERIAL, askArtifactRef: null, resultObjection: null });
}

/**
 * The main answer: its material, the writer's and the checker's rounds, its segments (none when it FAILED), and the problem of a check
 * that named the part "result" (null when none did, and always with no result).
 */
export async function runPathsMainAnswer(input: PathsMainAnswerInput): Promise<Readonly<{ written: OverallAnswerWritten;
  segments: readonly ComposedSegment[]; resultObjection: string | null }>> {
  const log: PathsMainAnswerInput["log"] = (event, detail) => {
    try {
      input.log(event, { runId: input.runId, ...detail });
    } catch {
      // A failing log sink never costs the run its answer.
    }
  };
  const inputOf = (result: DebateResult | undefined): DossierInput => pathsDossierInput({ runId: input.runId, question: input.question,
    paths: input.paths, answerWords: result === undefined ? input.answerWordsWithoutResult ?? input.answerWords : input.answerWords,
    ...(result === undefined ? {} : { result }) });
  const fitWith = async (result: DebateResult | undefined) => await fitDossierToTokenLine(inputOf(result), input.tokenCount, log);
  // Final review B-M4, as a main-answer update does (path-climb.ts): a dossier that cannot hold the result's text is fitted once more
  // without it, and the answer is written and checked as for a debate with none (today's contracts); the result is still shown above it.
  let result = input.result;
  let built = await fitWith(result);
  if (built.kind === "TOO_LARGE" && result !== undefined) {
    log(PATHS_MAIN_ANSWER_RESULT_LEFT_OUT, { bodyBytes: built.bodyBytes });
    result = undefined;
    built = await fitWith(undefined);
  }
  if (built.kind === "TOO_LARGE") {
    log(PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE, { bodyBytes: built.bodyBytes });
    return Object.freeze({ written: tooLarge(), segments: Object.freeze([]), resultObjection: null });
  }
  const writer: StoryRoleMaker = Object.freeze({ provider: input.gateway, providerRef: input.seats.writer.providerRef });
  const checker: StoryRoleMaker = Object.freeze({ provider: input.gateway, providerRef: input.seats.checker.providerRef });
  const language = input.question.language;
  const writerBackups = input.writerBackups === undefined ? undefined : boundedBackupWriters(input.writerBackups, writer.providerRef, checker.providerRef);
  const written = await writeOverallAnswer({
    runId: input.runId, subjectItemId: PATHS_MAIN_ANSWER_SUBJECT, contractHash: engineContractHash(), callSiteOf: pathsMainAnswerCallSiteOf,
    maxRounds: input.free ? INVESTIGATION_REPORT_POLICY.freeMaxRounds : INVESTIGATION_REPORT_POLICY.maxRounds,
    // The first debate's check keeps the bound the price shown before Start counts, not the report's larger one.
    checkerBound: INVESTIGATION_REPORT_POLICY.firstDebateCheckerBound,
    later: false, goalStated: input.goalStated === true, writer, checker,
    backupCandidates: writerBackups?.candidates ?? [], backupMakers: writerBackups?.makers,
    ...(writerBackups?.sameCompany === true ? { backupSameCompany: true as const } : {}),
    // A resumed copy: a writer whose allowance here an earlier copy spent goes on to the backup writers it is owed, as the classic
    // answer's backups do (SPENT_EARLIER); what an earlier copy's calls answered comes back from the record (the caller's replay).
    writerSpentEarlier: true,
    // At most ANSWER_BACKUPS_PER_SITE backup checkers per check, in the first writer's loop and the backup writers', as the
    // answer's other backups: the price shown before Start counts them.
    ...(input.checkerBackups === undefined ? {} : { checkerBackups: input.checkerBackups, checkerBackupLimit: ANSWER_BACKUPS_PER_SITE }),
    material: built.material,
    // Part 3a: the writer and its check are told of the result above the answer (wordings L and N).
    ...(result === undefined ? {} : { result: true as const }),
    // The first debate's answer calls are the writer and the checker on the served lane: the answer's own money, never walled.
    send: (maker, request) => maker.provider.call(Object.freeze({ ...request, lane: "served" as const })),
    guard: investigationReportGuard,
    // One seed per answer: every round is framed under one fence and canary.
    randomBytes: closingRandomBytes(cryptoRandomBytes(32)),
    answerLanguageCheck: replyLanguageCheckFor(input.question.line, language, REPORT_ANSWER_PROSE),
    checkerLanguageCheck: replyLanguageCheckFor(input.question.line, language, REPORT_CHECKER_PROSE),
    log
  });
  const outcome = written.outcome;
  if (outcome.outcome === "FAILED") {
    log("PATHS_MAIN_ANSWER_FAILED", { failureCode: outcome.failureCode, cause: outcome.cause, rounds: written.rounds.length });
    return Object.freeze({ written, segments: Object.freeze([]), resultObjection: written.resultObjection });
  }
  if (written.resultObjection !== null) log("PATHS_MAIN_ANSWER_RESULT_OBJECTED", { rounds: written.rounds.length });
  return Object.freeze({ written, segments: pathsComposedSegments(outcome.body, refToNodeOf(inputOf(result), input.paths)),
    resultObjection: written.resultObjection });
}
