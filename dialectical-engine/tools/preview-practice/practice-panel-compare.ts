/**
 * Preview practice, mode "panel-compare": does scoring a path's arguments in ONE call per scoring model (per path) give the
 * scores that one call per argument (today's panel) gave?
 *
 * Plain words: every transcript.json under --transcripts (a practice debate run with --transcript; --run keeps only one run id)
 * is read again. Each panel call the debate made is one argument scored by one other model: its prompt, its accepted reply and
 * its tokens are in the transcript. For every path and every model that scored arguments of that path, the same model is asked
 * once more, with the grouped draft prompt (packages/judgement panel-path-prompts.ts): the same question (and what the person
 * asked for, when the recorded calls were told it), each argument's same statement (and cited passage), the same length target,
 * in that model's own shuffled order, never its author. An argument the grouped reply does not score usably is asked again with today's single prompt, the very one recorded (the fallback the
 * grouped mode would make). Nothing the debate stored changes: the transcript is only read, and the calls go to the practice's
 * own gates with no database.
 *
 * The report says, for every argument, each model's grade both ways (the engine's honest grade, from the run's own scoring when
 * the transcript carries it, else the start values), and over them: the mean absolute difference (in all, per model, per path),
 * the rank correlation of the arguments within each path per model, how many argument pairs change order, whether a path's
 * strongest argument changes, how many arguments' grade (the median over their models) crosses the threshold (`--threshold`,
 * the hidden-point threshold's start value 0.35 by default), and the calls and tokens each way. Two signs of a grouped call's
 * own bias are measured too: the grade's shift by the place an argument was shown in (first, middle, last), and how often the
 * critic's basis says REAL_ATTACK (a single call supplies no attack, so a grouped call that reads another argument as one
 * shows up here). With --control, today's single call is asked once more for every pair: the model's own noise, the yardstick
 * the grouped call's difference is read against. Counts, codes and grades only: no reply text in report.md;
 * panel-compare.jsonl holds the same rows as they come.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  JUDGE_ARTIFACT_READING, JUDGE_ASSESSMENT_PROSE, classifyPanelPathReply, classifyStructuredArtifact, framePanelPathCall, honestGrade,
  judgeAssessmentSchema, panelPathWithFallback, parseStructuredArtifact, readPanelPathAssessments, type JudgeAssessment
} from "@debateai/judgement";
import { QUESTION_LANGUAGE_FIELD, questionLanguageFromRun, replyLanguageCheckFor, type QuestionLanguage } from "@debateai/kernel";
import {
  appendFramedRejection, createPreviewGuardedFetch, readPromptFrame, rememberingAcceptedReply, schemaFailureLocator, structureRepairOriginalKey,
  type CallBound, type PreviewBudgetPort, type PreviewBudgetPorts, type PreviewProviderTestConfig, type PromptPacket, type ProviderDiscoveryTarget
} from "@debateai/providers";
import { engineReceiptSchema, engineSettingsOf, engineSettingsOfReceipt, type EngineScoring } from "@debateai/register";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { errorCodeOf, practiceJobGateway, type PracticeSink } from "./practice-formats.js";
import type { PracticeGateObserver } from "./practice-gate-observer.js";
import { openingsDryPacket, openingsDryVendorReply } from "./practice-openings-dry.js";
import type { PracticeReport } from "./practice-report.js";
import { parsePracticeEnginePolicyText } from "./practice-engine.js";
import { PracticeJsonlWriter } from "./practice-samples-log.js";
import { PracticeRefusal } from "./practice-settings.js";
import type { PracticeTranscript, TranscriptAttempt } from "./practice-transcript.js";
import { PRACTICE_EXIT_CODES, type PracticeVerdict } from "./practice-verdict.js";

export const PRACTICE_PANEL_COMPARE_SCHEMA = "preview-practice-panel-compare-v1" as const;
export const PRACTICE_PANEL_COMPARE_FILES = Object.freeze({ transcript: "transcript.json", log: "panel-compare.jsonl" });
/** The hidden-point threshold's start value (the register's hiddenNodeScoreThreshold in the start rows). */
export const PRACTICE_PANEL_COMPARE_DEFAULTS = Object.freeze({ threshold: 0.35 } as const);
/** The most a grouped call may ask for, whatever the single calls' ceilings add up to (the final writers' own standard). */
const GROUP_TOKEN_CEILING_MAX = 32_768;
const PANEL_PREFIX = "PANEL:";

/** One model's recorded per-argument score of one argument, with what it cost. */
export type PanelCompareRecorded = Readonly<{
  providerRef: string; model: string; maker: string;
  /** The single call's prompt, exactly as recorded (the fallback sends it again). */
  packet: PromptPacket;
  tokenCeiling: number | null; guidedWords: number | null;
  assessment: JudgeAssessment;
  tries: number; inputTokens: number; outputTokens: number;
}>;
/** One argument as the panel scored it: its place, its material and every model's recorded score. */
export type PanelCompareArgument = Readonly<{
  key: string; rootIndex: number; pathRef: string;
  /** `wanted`: what the person asked for, as the debate's judges were told it (a debate that works for an answer); null when they were not. */
  questionLine: string; wanted: string | null; questionLanguage: QuestionLanguage | null; statement: string;
  citedExtract: string | null; lengthText: string | null;
  graders: readonly PanelCompareRecorded[];
}>;
export type PanelCompareSkipped = Readonly<{ debate: string; key: string | null; code: string }>;
/** What one transcript gives: its run, its arguments and what could not be read. */
export type PanelComparePlan = Readonly<{ debate: string; runId: string; arguments: readonly PanelCompareArgument[];
  skipped: readonly PanelCompareSkipped[] }>;

/** The root an argument's call-site key names (its author key, from "PANEL:<key>:<provider>"); null for a cross-reply. */
export function panelCompareRootOf(argumentKey: string): number | null {
  if (argumentKey === "root" || argumentKey === "JUDGE") return 0;
  if (argumentKey === "JUDGE:root:secondary") return 1;
  if (argumentKey.startsWith("JUDGE:cross-root:")) return null;
  const root = /^JUDGE:root:(\d+)$/u.exec(argumentKey) ?? /(?:^|:)root(\d+)(?::|$)/u.exec(argumentKey);
  return root === null ? null : Number(root[1]);
}

const n = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const fieldOf = (fields: readonly Readonly<{ name: string; content: string }>[], name: string): string | null =>
  fields.find((field) => field.name === name)?.content ?? null;

class PlanSkip extends Error {
  constructor(readonly code: string) { super(code); }
}

/** A recorded reply read as the single panel read it (its schema, its reading); null when it cannot be. */
function recordedAssessmentOf(attempt: TranscriptAttempt, questionLine: string, language: QuestionLanguage | null): JudgeAssessment | null {
  const content = attempt.reply?.content;
  if (typeof content !== "string") return null;
  const parsed = parseStructuredArtifact(content, judgeAssessmentSchema, undefined, JUDGE_ARTIFACT_READING);
  if (parsed.kind !== "PARSED") return null;
  return replyLanguageCheckFor(questionLine, language, JUDGE_ASSESSMENT_PROSE)(parsed.value).length > 0 ? null : Object.freeze(parsed.value);
}

/**
 * The arguments of one saved debate and every model's recorded score of each, from its PANEL calls. A call whose first prompt
 * is missing, redacted or no longer matches its recorded fingerprint, whose accepted reply is not a whole reply (a patch, a
 * structure repair) or cannot be read again, or that answers a cross-reply, is listed and left out. Pure.
 */
export function practicePanelComparePlan(debate: string, transcript: PracticeTranscript): PanelComparePlan {
  const skipped: PanelCompareSkipped[] = [];
  const bySite = new Map<string, TranscriptAttempt[]>();
  for (const attempt of [...transcript.attempts].sort((a, b) => a.sequence - b.sequence)) {
    const base = seatBaseCallSiteKey(structureRepairOriginalKey(attempt.callSiteKey));
    if (!base.startsWith(PANEL_PREFIX) || !base.endsWith(`:${attempt.providerRef}`)) continue;
    const list = bySite.get(base) ?? [];
    list.push(attempt);
    bySite.set(base, list);
  }
  const argumentsByKey = new Map<string, { argument: Omit<PanelCompareArgument, "graders">; graders: PanelCompareRecorded[] }>();
  for (const [site, attempts] of bySite) {
    const providerRef = attempts[0]!.providerRef;
    const key = site.slice(PANEL_PREFIX.length, site.length - providerRef.length - 1);
    try {
      const rootIndex = panelCompareRootOf(key);
      if (rootIndex === null) throw new PlanSkip("PRACTICE_PANEL_COMPARE_CROSS_REPLY");
      const first = attempts.find((entry) => entry.replyForm === "ORIGINAL" && Array.isArray(entry.prompt?.messages));
      if (first === undefined) throw new PlanSkip("PRACTICE_PANEL_COMPARE_NO_PROMPT");
      const packet: PromptPacket = Object.freeze({ messages: first.prompt!.messages as PromptPacket["messages"] });
      if (JSON.stringify(packet.messages).includes("[REDACTED:") || canonicalPromptFingerprint(packet.messages) !== first.prompt!.fingerprint) {
        throw new PlanSkip("PRACTICE_PANEL_COMPARE_PROMPT_UNREADABLE");
      }
      let fields: readonly Readonly<{ name: string; content: string }>[];
      try { fields = readPromptFrame(packet).fields; } catch { throw new PlanSkip("PRACTICE_PANEL_COMPARE_PROMPT_UNREADABLE"); }
      const questionLine = fieldOf(fields, "question_line");
      const statement = fieldOf(fields, "statement");
      if (questionLine === null || statement === null) throw new PlanSkip("PRACTICE_PANEL_COMPARE_PROMPT_UNREADABLE");
      const languageText = fieldOf(fields, QUESTION_LANGUAGE_FIELD);
      const named = languageText === null ? null : JSON.parse(languageText) as { code?: unknown; name?: unknown };
      const language = named !== null && typeof named.code === "string" && typeof named.name === "string"
        ? questionLanguageFromRun(named.code, named.name) : null;
      const accepted = [...attempts].reverse().find((entry) => entry.outcome === "OK" && entry.parse.status === "PARSED");
      if (accepted === undefined) throw new PlanSkip("PRACTICE_PANEL_COMPARE_NOT_ANSWERED");
      if (accepted.replyForm !== "ORIGINAL" && accepted.replyForm !== "FULL") throw new PlanSkip("PRACTICE_PANEL_COMPARE_REPLY_NOT_WHOLE");
      const assessment = recordedAssessmentOf(accepted, questionLine, language);
      if (assessment === null) throw new PlanSkip("PRACTICE_PANEL_COMPARE_REPLY_UNREADABLE");
      const ceiling = (first.metadata as { token_ceiling?: unknown } | null)?.token_ceiling;
      const entry = argumentsByKey.get(key) ?? { argument: Object.freeze({ key, rootIndex, pathRef: `b${String(rootIndex + 1)}`, questionLine,
        wanted: fieldOf(fields, "wanted"), questionLanguage: language, statement, citedExtract: fieldOf(fields, "cited_extract"),
        lengthText: fieldOf(fields, "length") }), graders: [] };
      entry.graders.push(Object.freeze({
        providerRef, model: first.model, maker: first.maker ?? "UNKNOWN", packet,
        tokenCeiling: typeof ceiling === "number" && Number.isSafeInteger(ceiling) && ceiling > 0 ? ceiling : null, guidedWords: first.guidedWords,
        assessment, tries: attempts.length,
        inputTokens: attempts.reduce((sum, one) => sum + n(one.usage.inputTokens), 0),
        outputTokens: attempts.reduce((sum, one) => sum + n(one.usage.outputTokens), 0)
      }));
      argumentsByKey.set(key, entry);
    } catch (error) {
      skipped.push(Object.freeze({ debate, key: `${key}:${providerRef}`, code: error instanceof PlanSkip ? error.code : "PRACTICE_PANEL_COMPARE_PROMPT_UNREADABLE" }));
    }
  }
  const argumentsRead = [...argumentsByKey.values()].map(({ argument, graders }) => Object.freeze({ ...argument, graders: Object.freeze(graders) }));
  if (argumentsRead.length === 0 && skipped.length === 0) skipped.push(Object.freeze({ debate, key: null, code: "PRACTICE_PANEL_COMPARE_NO_PANEL_CALLS" }));
  return Object.freeze({ debate, runId: transcript.run.runId, arguments: Object.freeze(argumentsRead), skipped: Object.freeze(skipped) });
}

/** One path, one scoring model: the arguments it scores, in the plan's order. */
export type PanelCompareGroup = Readonly<{ debate: string; runId: string; pathRef: string; providerRef: string; model: string; maker: string;
  keys: readonly string[] }>;

/** The groups a plan asks: per path, per model that scored at least one of its arguments, in the order they come. Pure. */
export function practicePanelCompareGroups(plan: PanelComparePlan): readonly PanelCompareGroup[] {
  const groups = new Map<string, { group: Omit<PanelCompareGroup, "keys">; keys: string[] }>();
  for (const argument of plan.arguments) {
    for (const grader of argument.graders) {
      const id = `${argument.pathRef}\u0000${grader.providerRef}`;
      const known = groups.get(id) ?? { group: { debate: plan.debate, runId: plan.runId, pathRef: argument.pathRef, providerRef: grader.providerRef,
        model: grader.model, maker: grader.maker }, keys: [] };
      known.keys.push(argument.key);
      groups.set(id, known);
    }
  }
  return Object.freeze([...groups.values()].map(({ group, keys }) => Object.freeze({ ...group, keys: Object.freeze(keys) })));
}

/** One argument scored by one model, both ways. */
export type PanelCompareScore = Readonly<{
  debate: string; pathRef: string; key: string; maker: string; model: string;
  perArgument: number; perPath: number | null;
  /** How the per-path score came: the grouped call, today's single call as its fallback, or not at all. */
  via: "PATH" | "SINGLE" | "NONE";
  /** Its place in the grouped call (0 first) and how many it was shown with; null unless the grouped call scored it. */
  shownAt?: number | null; shownWith?: number | null;
  /** Whether the critic's basis was REAL_ATTACK: in the recorded single call, and in the per-path score. */
  realAttack?: Readonly<{ perArgument: boolean; perPath: boolean | null }>;
  /** --control: today's single call asked once more (null: not asked, or no usable reply). */
  perArgumentAgain?: number | null;
}>;
/** What one group cost. */
export type PanelCompareCost = Readonly<{ debate: string; pathRef: string; maker: string; arguments: number;
  perArgument: Readonly<{ calls: number; tries: number; inputTokens: number; outputTokens: number }>;
  perPath: Readonly<{ groupCalls: number; fallbackCalls: number; tries: number; inputTokens: number; outputTokens: number }>;
  failedCode: string | null }>;

const mean = (values: readonly number[]): number | null => values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};
/** Ranks with ties at their average place (1 = lowest). */
function ranks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const out = new Array<number>(values.length);
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]!.value === order[start]!.value) end += 1;
    for (let at = start; at <= end; at += 1) out[order[at]!.index] = (start + end) / 2 + 1;
    start = end + 1;
  }
  return out;
}
/** Spearman's rank correlation of two lists of grades (Pearson over their ranks); null with fewer than two or no spread. */
export function rankCorrelation(left: readonly number[], right: readonly number[]): number | null {
  if (left.length !== right.length || left.length < 2) return null;
  const a = ranks(left);
  const b = ranks(right);
  const ma = mean(a)!;
  const mb = mean(b)!;
  let top = 0;
  let da = 0;
  let db = 0;
  for (let at = 0; at < a.length; at += 1) {
    top += (a[at]! - ma) * (b[at]! - mb);
    da += (a[at]! - ma) ** 2;
    db += (b[at]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? null : top / Math.sqrt(da * db);
}
/** The pairs whose order flips between two lists of grades (a strict order in one, the other strict way in the other). */
export function orderFlips(left: readonly number[], right: readonly number[]): number {
  let flips = 0;
  for (let i = 0; i < left.length; i += 1) {
    for (let j = i + 1; j < left.length; j += 1) {
      if (Math.sign(left[i]! - left[j]!) * Math.sign(right[i]! - right[j]!) < 0) flips += 1;
    }
  }
  return flips;
}

export type PanelCompareSummary = Readonly<{
  pairs: number; compared: number; viaPath: number; viaFallback: number; notScored: number;
  meanAbsoluteDifference: number | null;
  byMaker: readonly Readonly<{ maker: string; compared: number; meanAbsoluteDifference: number | null }>[];
  byPath: readonly Readonly<{ debate: string; pathRef: string; compared: number; meanAbsoluteDifference: number | null }>[];
  /** Per path and model with two or more arguments: the rank correlation and the pairs that change order. */
  rankings: readonly Readonly<{ debate: string; pathRef: string; maker: string; arguments: number; rankCorrelation: number | null; flips: number;
    pairs: number }>[];
  /** Per argument: the median over its models both ways, and whether it crosses the threshold. */
  argumentsCompared: number; thresholdCrossings: number;
  /** Per path: the pairs of arguments whose order by that median flips, and whether its strongest argument changes. */
  pathOrderFlips: number; pathTopChanges: number; paths: number;
  calls: Readonly<{ perArgument: number; perArgumentTries: number; perPathGroups: number; perPathFallbacks: number; perPathTries: number }>;
  tokens: Readonly<{ perArgument: Readonly<{ input: number; output: number }>; perPath: Readonly<{ input: number; output: number }> }>;
  /** The mean of the per-path rankings' correlations (null: none measured). */
  meanRankCorrelation: number | null;
  /** The grouped call's shift by place: mean (per path − per argument) for the first, the middle and the last argument shown. */
  byPlace: readonly Readonly<{ place: "FIRST" | "MIDDLE" | "LAST"; compared: number; meanSignedDifference: number | null }>[];
  /** How many scores' critic basis is REAL_ATTACK, each way (over the pairs compared). */
  realAttack: Readonly<{ perArgument: number; perPath: number }>;
  /** --control: today's call against itself asked again (null without --control). */
  control: Readonly<{ compared: number; meanAbsoluteDifference: number | null; meanRankCorrelation: number | null }> | null;
}>;

/** The comparison over every score and cost. Pure. */
export function practicePanelCompareSummary(scores: readonly PanelCompareScore[], costs: readonly PanelCompareCost[],
  threshold: number): PanelCompareSummary {
  const compared = scores.filter((score): score is PanelCompareScore & { perPath: number } => score.perPath !== null);
  const mad = (list: readonly (PanelCompareScore & { perPath: number })[]) => mean(list.map((score) => Math.abs(score.perArgument - score.perPath)));
  const makers = [...new Set(compared.map((score) => score.maker))];
  const pathIds = [...new Set(compared.map((score) => `${score.debate}\u0000${score.pathRef}`))];
  const rankings = [...new Set(compared.map((score) => `${score.debate}\u0000${score.pathRef}\u0000${score.maker}`))].map((id) => {
    const [debate, pathRef, maker] = id.split("\u0000") as [string, string, string];
    const mine = compared.filter((score) => score.debate === debate && score.pathRef === pathRef && score.maker === maker);
    const left = mine.map((score) => score.perArgument);
    const right = mine.map((score) => score.perPath);
    return Object.freeze({ debate, pathRef, maker, arguments: mine.length, rankCorrelation: rankCorrelation(left, right),
      flips: orderFlips(left, right), pairs: (mine.length * (mine.length - 1)) / 2 });
  }).filter((row) => row.arguments >= 2);
  // Per argument: the median over its models, both ways, from the models scored both ways only (the same voices on each side).
  const byArgument = new Map<string, (PanelCompareScore & { perPath: number })[]>();
  for (const score of compared) {
    const id = `${score.debate}\u0000${score.pathRef}\u0000${score.key}`;
    byArgument.set(id, [...(byArgument.get(id) ?? []), score]);
  }
  const argumentMedians = [...byArgument.entries()].map(([id, list]) => ({ id, path: id.split("\u0000").slice(0, 2).join("\u0000"),
    perArgument: median(list.map((score) => score.perArgument)), perPath: median(list.map((score) => score.perPath)) }));
  const thresholdCrossings = argumentMedians.filter((row) => (row.perArgument >= threshold) !== (row.perPath >= threshold)).length;
  let pathOrderFlips = 0;
  let pathTopChanges = 0;
  for (const path of pathIds) {
    const mine = argumentMedians.filter((row) => row.path === path);
    pathOrderFlips += orderFlips(mine.map((row) => row.perArgument), mine.map((row) => row.perPath));
    if (mine.length >= 2) {
      const top = (pick: (row: (typeof mine)[number]) => number) => [...mine].sort((a, b) => pick(b) - pick(a) || a.id.localeCompare(b.id))[0]!.id;
      if (top((row) => row.perArgument) !== top((row) => row.perPath)) pathTopChanges += 1;
    }
  }
  const sum = (pick: (cost: PanelCompareCost) => number): number => costs.reduce((total, cost) => total + pick(cost), 0);
  const placeOf = (score: PanelCompareScore): "FIRST" | "MIDDLE" | "LAST" | null => {
    if (score.shownAt === null || score.shownAt === undefined || score.shownWith === null || score.shownWith === undefined) return null;
    return score.shownAt === 0 ? "FIRST" : score.shownAt === score.shownWith - 1 ? "LAST" : "MIDDLE";
  };
  const controlled = compared.filter((score) => typeof score.perArgumentAgain === "number");
  const controlRankings = [...new Set(controlled.map((score) => `${score.debate}\u0000${score.pathRef}\u0000${score.maker}`))].map((id) => {
    const mine = controlled.filter((score) => `${score.debate}\u0000${score.pathRef}\u0000${score.maker}` === id);
    return rankCorrelation(mine.map((score) => score.perArgument), mine.map((score) => score.perArgumentAgain!));
  }).filter((value): value is number => value !== null);
  return Object.freeze({
    pairs: scores.length, compared: compared.length,
    viaPath: scores.filter((score) => score.via === "PATH").length,
    viaFallback: scores.filter((score) => score.via === "SINGLE").length,
    notScored: scores.filter((score) => score.via === "NONE").length,
    meanAbsoluteDifference: mad(compared),
    byMaker: Object.freeze(makers.map((maker) => {
      const mine = compared.filter((score) => score.maker === maker);
      return Object.freeze({ maker, compared: mine.length, meanAbsoluteDifference: mad(mine) });
    })),
    byPath: Object.freeze(pathIds.map((id) => {
      const [debate, pathRef] = id.split("\u0000") as [string, string];
      const mine = compared.filter((score) => score.debate === debate && score.pathRef === pathRef);
      return Object.freeze({ debate, pathRef, compared: mine.length, meanAbsoluteDifference: mad(mine) });
    })),
    rankings: Object.freeze(rankings),
    argumentsCompared: argumentMedians.length, thresholdCrossings, pathOrderFlips, pathTopChanges, paths: pathIds.length,
    calls: Object.freeze({ perArgument: sum((cost) => cost.perArgument.calls), perArgumentTries: sum((cost) => cost.perArgument.tries),
      perPathGroups: sum((cost) => cost.perPath.groupCalls), perPathFallbacks: sum((cost) => cost.perPath.fallbackCalls),
      perPathTries: sum((cost) => cost.perPath.tries) }),
    tokens: Object.freeze({
      perArgument: Object.freeze({ input: sum((cost) => cost.perArgument.inputTokens), output: sum((cost) => cost.perArgument.outputTokens) }),
      perPath: Object.freeze({ input: sum((cost) => cost.perPath.inputTokens), output: sum((cost) => cost.perPath.outputTokens) })
    }),
    meanRankCorrelation: mean(rankings.flatMap((row) => (row.rankCorrelation === null ? [] : [row.rankCorrelation]))),
    byPlace: Object.freeze((["FIRST", "MIDDLE", "LAST"] as const).map((place) => {
      const mine = compared.filter((score) => placeOf(score) === place);
      return Object.freeze({ place, compared: mine.length, meanSignedDifference: mean(mine.map((score) => score.perPath - score.perArgument)) });
    })),
    realAttack: Object.freeze({
      perArgument: compared.filter((score) => score.realAttack?.perArgument === true).length,
      perPath: compared.filter((score) => score.realAttack?.perPath === true).length
    }),
    control: controlled.length === 0 ? null : Object.freeze({ compared: controlled.length,
      meanAbsoluteDifference: mean(controlled.map((score) => Math.abs(score.perArgument - score.perArgumentAgain!))),
      meanRankCorrelation: mean(controlRankings) })
  });
}

/** No pair compared: NOT_PROVEN; a stopped gate or an interrupt: NOT_PROVEN; a pair not scored, or anything left out: a warning. */
export function practicePanelCompareVerdict(input: Readonly<{ groups: number; asked: number; summary: PanelCompareSummary;
  skipped: readonly PanelCompareSkipped[]; stopped: string | null }>): Readonly<{ verdict: PracticeVerdict; exitCode: number; reasons: readonly string[] }> {
  const verdictOf = (verdict: PracticeVerdict, reasons: readonly string[]) =>
    Object.freeze({ verdict, exitCode: PRACTICE_EXIT_CODES[verdict], reasons: Object.freeze([...reasons]) });
  if (input.summary.compared === 0) return verdictOf("NOT_PROVEN", [...new Set(input.skipped.map((entry) => entry.code)), "PRACTICE_PANEL_COMPARE_NOTHING_COMPARED"]);
  if (input.stopped !== null || input.asked < input.groups) return verdictOf("NOT_PROVEN", [input.stopped ?? "PRACTICE_INTERRUPTED"]);
  const warnings = [
    ...(input.summary.notScored > 0 ? [`PRACTICE_PANEL_COMPARE_NOT_SCORED=${String(input.summary.notScored)}`] : []),
    ...new Set(input.skipped.map((entry) => entry.code))
  ];
  return warnings.length === 0 ? verdictOf("PASS", []) : verdictOf("PASS_WITH_WARNINGS", warnings);
}

const fixed = (value: number | null, digits = 3): string => (value === null ? "-" : value.toFixed(digits));
/** report.md's lines (counts, codes and grades only; no reply text). Pure. */
export function practicePanelCompareLines(report: PracticeReport): readonly string[] {
  const summary = report.summary as PanelCompareSummary | undefined;
  if (summary === undefined) return Object.freeze([]);
  const lines = [
    "Grouped panel scoring (one call per model per path) against today's (one call per argument):", "",
    `- arguments scored by a model, both ways: ${String(summary.compared)} of ${String(summary.pairs)} `
      + `(grouped call ${String(summary.viaPath)}, single fallback ${String(summary.viaFallback)}, not scored ${String(summary.notScored)})`,
    `- mean absolute difference of the grade: ${fixed(summary.meanAbsoluteDifference)}; mean rank correlation within a path: `
      + `${fixed(summary.meanRankCorrelation)}`,
    ...(summary.control === null ? [] : [`- today's call asked again (the noise): ${String(summary.control.compared)} pairs, mean absolute `
      + `difference ${fixed(summary.control.meanAbsoluteDifference)}, mean rank correlation ${fixed(summary.control.meanRankCorrelation)}`]),
    `- shift by place in the grouped call (per path − per argument): ${summary.byPlace.map((row) =>
      `${row.place.toLowerCase()} ${fixed(row.meanSignedDifference)} (${String(row.compared)})`).join(", ")}`,
    `- critic's basis REAL_ATTACK: per argument ${String(summary.realAttack.perArgument)}, per path ${String(summary.realAttack.perPath)}`,
    `- arguments whose grade crosses the threshold ${String(report.threshold)}: ${String(summary.thresholdCrossings)} of ${String(summary.argumentsCompared)}`,
    `- paths whose strongest argument changes: ${String(summary.pathTopChanges)} of ${String(summary.paths)}; argument pairs that change order: ${String(summary.pathOrderFlips)}`,
    `- calls: per argument ${String(summary.calls.perArgument)} (${String(summary.calls.perArgumentTries)} tries); per path `
      + `${String(summary.calls.perPathGroups)} grouped + ${String(summary.calls.perPathFallbacks)} fallback (${String(summary.calls.perPathTries)} tries)`,
    `- tokens in/out: per argument ${String(summary.tokens.perArgument.input)}/${String(summary.tokens.perArgument.output)}; `
      + `per path ${String(summary.tokens.perPath.input)}/${String(summary.tokens.perPath.output)}`,
    "", "| model's maker | compared | mean abs. difference |", "|---|---|---|",
    ...summary.byMaker.map((row) => `| ${row.maker} | ${String(row.compared)} | ${fixed(row.meanAbsoluteDifference)} |`),
    "", "| debate | path | model's maker | arguments | rank correlation | pairs that change order |", "|---|---|---|---|---|---|",
    ...summary.rankings.map((row) => `| ${row.debate} | ${row.pathRef} | ${row.maker} | ${String(row.arguments)} | ${fixed(row.rankCorrelation)} | `
      + `${String(row.flips)} of ${String(row.pairs)} |`)
  ];
  const skipped = (Array.isArray(report.skipped) ? report.skipped : []) as readonly PanelCompareSkipped[];
  if (skipped.length > 0) lines.push("", "Left out (codes only):", "", ...skipped.map((entry) => `- ${entry.debate}${entry.key === null ? "" : ` ${entry.key}`}: ${entry.code}`));
  lines.push("");
  return Object.freeze(lines);
}

/**
 * The scripted gates for `panel-compare --dry`: a single panel call is answered with grades read off its statement; a grouped
 * call with the same grade for every node but the LAST one listed, which it leaves out, so the fallback runs too. Nothing is
 * spent, and the per-path grades equal the per-argument ones (a dry run proves the plumbing, never the models).
 */
export function practicePanelCompareDryPorts(): Readonly<{ deepinfra: PreviewBudgetPort; anthropic: PreviewBudgetPort }> {
  let served = 0;
  const gradeOf = (statement: string): number => (statement.length % 7) / 10 + 0.2;
  const assessment = (grade: number) => ({
    steelman: { summary: "Scripted.", fidelity: grade }, critic: { summary: "Scripted.", counterargumentStrength: 1 - grade, basis: "PLAUSIBLE_COUNTER" },
    evidence: { quality: grade, relevance: grade }, context: { fit: grade, ambiguityFlags: [] }, fallacy: { severity: 1 - grade, fatalFlags: [] }
  });
  const port = (provider: "deepinfra" | "anthropic"): PreviewBudgetPort => Object.freeze({
    async execute(request: Parameters<PreviewBudgetPort["execute"]>[0]) {
      served += 1;
      const { model, packet } = openingsDryPacket(request.requestBody);
      const frame = readPromptFrame(packet);
      const nodesText = fieldOf(frame.fields, "nodes");
      let content: string;
      if (nodesText !== null) {
        const nodes = JSON.parse(nodesText) as { id: string; statement: string }[];
        content = JSON.stringify({ assessments: nodes.slice(0, Math.max(1, nodes.length - 1)).map((node) => ({ node: node.id, ...assessment(gradeOf(node.statement)) })) });
      } else {
        content = JSON.stringify(assessment(gradeOf(fieldOf(frame.fields, "statement") ?? "")));
      }
      return { status: 200, body: openingsDryVendorReply(provider, model, content, served) };
    }
  });
  return Object.freeze({ deepinfra: port("deepinfra"), anthropic: port("anthropic") });
}

/**
 * The scoring the grades are read with: a transcript's own (its engine receipt), else the start values' (the engine policy
 * text, tools/preview-practice/engine-policy-start.json by default), so both ways are graded by the same arithmetic.
 */
export function practicePanelCompareScoring(startPolicyText: string): Readonly<{ scoring: EngineScoring;
  scoringOf: (transcript: PracticeTranscript) => EngineScoring | null }> {
  // `makers` only sizes the engine's estimate sites, which no grade reads.
  const scoring = engineSettingsOf(parsePracticeEnginePolicyText(startPolicyText), { makers: 5, mapOpening: false }).scoring;
  return Object.freeze({
    scoring,
    scoringOf: (transcript: PracticeTranscript) => {
      const parsed = engineReceiptSchema.safeParse(transcript.structure?.engineGraph?.engineReceipt);
      return parsed.success ? engineSettingsOfReceipt(parsed.data).scoring : null;
    }
  });
}

/** What a recording gateway's sink spent: tries, and tokens from each reply's usage block. */
function spentOf(sink: PracticeSink): Readonly<{ tries: number; inputTokens: number; outputTokens: number }> {
  let inputTokens = 0;
  let outputTokens = 0;
  for (const artifact of sink.artifacts) {
    const usage = (artifact.metadata as { usage?: unknown } | null)?.usage;
    if (typeof usage !== "object" || usage === null) continue;
    const row = usage as Record<string, unknown>;
    inputTokens += n(row.prompt_tokens) + n(row.input_tokens) + n(row.inputTokens);
    outputTokens += n(row.completion_tokens) + n(row.output_tokens) + n(row.outputTokens);
  }
  return Object.freeze({ tries: sink.ledger.length, inputTokens, outputTokens });
}

export type PracticePanelCompareRunInput = Readonly<{
  config: PreviewProviderTestConfig;
  targets: readonly ProviderDiscoveryTarget[];
  ports: PreviewBudgetPorts;
  observer: PracticeGateObserver;
  /** The judge organ's bound (`practiceRunnerPolicy(config).bounds.JUDGE`); a recorded call's own ceiling wins. */
  bound: CallBound;
  /** The engine's scoring the grades are read with when a transcript carries none of its own. */
  scoring: EngineScoring;
  /** Reads a transcript's own scoring (its engine receipt), or null. */
  scoringOf?: (transcript: PracticeTranscript) => EngineScoring | null;
  transcripts: string;
  /** Only this run id's transcript (null: every one). */
  runId: string | null;
  /** --control: also ask today's single call once more for every pair (the model's own noise). */
  control?: boolean;
  threshold: number;
  folder: string;
  dry: boolean;
  startedAt: Date;
  sleep?: (milliseconds: number) => Promise<void>;
  progress?: (line: string) => void;
  shouldStop?: () => boolean;
}>;

/** The mode: every transcript.json under `transcripts` (sorted; --run keeps one), panel-compare.jsonl as it goes, then the report. */
export async function runPracticePanelCompareMode(input: PracticePanelCompareRunInput): Promise<PracticeReport> {
  let entries: readonly string[];
  try { entries = readdirSync(input.transcripts, { recursive: true, encoding: "utf8" }); } catch {
    throw new PracticeRefusal("PRACTICE_PANEL_COMPARE_NO_INPUT", "the --transcripts folder cannot be read");
  }
  const files = entries.filter((entry) => entry.split(sep).at(-1) === PRACTICE_PANEL_COMPARE_FILES.transcript).sort();
  if (files.length === 0) throw new PracticeRefusal("PRACTICE_PANEL_COMPARE_NO_INPUT", `no ${PRACTICE_PANEL_COMPARE_FILES.transcript} under --transcripts`);
  const plans: { plan: PanelComparePlan; scoring: EngineScoring }[] = [];
  const skipped: PanelCompareSkipped[] = [];
  for (const file of files) {
    const where = dirname(file).split(sep).join("/");
    const debate = where === "." ? basename(resolve(input.transcripts)) : where;
    let transcript: PracticeTranscript;
    try { transcript = JSON.parse(readFileSync(join(input.transcripts, file), "utf8")) as PracticeTranscript; } catch {
      skipped.push(Object.freeze({ debate, key: null, code: "PRACTICE_PANEL_COMPARE_TRANSCRIPT_UNREADABLE" }));
      continue;
    }
    if (input.runId !== null && transcript.run?.runId?.toLowerCase() !== input.runId.toLowerCase()) continue;
    const plan = practicePanelComparePlan(debate, transcript);
    plans.push({ plan, scoring: input.scoringOf?.(transcript) ?? input.scoring });
    skipped.push(...plan.skipped);
  }
  if (input.runId !== null && plans.length === 0) throw new PracticeRefusal("PRACTICE_PANEL_COMPARE_RUN_NOT_FOUND", "no transcript of that run id");
  let log: PracticeJsonlWriter;
  try { log = PracticeJsonlWriter.create(input.folder, PRACTICE_PANEL_COMPARE_FILES.log, "PRACTICE_OUT_ALREADY_HOLDS_PANEL_COMPARE"); } catch (error) {
    if (error instanceof Error && error.message === "PRACTICE_OUT_ALREADY_HOLDS_PANEL_COMPARE") {
      throw new PracticeRefusal("PRACTICE_OUT_ALREADY_HOLDS_PANEL_COMPARE", "use a new --out folder");
    }
    throw error;
  }
  const guardedFetch = createPreviewGuardedFetch(input.ports);
  const contractHash = engineContractHash();
  const scores: PanelCompareScore[] = [];
  const costs: PanelCompareCost[] = [];
  let groupsPlanned = 0;
  let asked = 0;
  let stopped: string | null = null;
  try {
    log.append({ kind: "start", schema: PRACTICE_PANEL_COMPARE_SCHEMA, dry: input.dry, startedAt: input.startedAt.toISOString(),
      transcripts: files.length, runId: input.runId, threshold: input.threshold });
    for (const { plan, scoring } of plans) {
      const byKey = new Map(plan.arguments.map((argument) => [argument.key, argument] as const));
      const groups = practicePanelCompareGroups(plan);
      groupsPlanned += groups.length;
      for (const group of groups) {
        stopped = input.observer.gates().map((gate) => input.observer.stopped(gate)?.reason ?? null).find((reason) => reason !== null) ?? null;
        if (stopped !== null || input.shouldStop?.() === true) break;
        const members = group.keys.map((key) => byKey.get(key)!);
        const recordedOf = (key: string): PanelCompareRecorded => byKey.get(key)!.graders.find((grader) => grader.providerRef === group.providerRef)!;
        const target = input.targets.find((candidate) => candidate.model === group.model);
        if (target === undefined) {
          skipped.push(Object.freeze({ debate: plan.debate, key: `${group.pathRef}:${group.providerRef}`, code: "PRACTICE_PANEL_COMPARE_MODEL_NOT_IN_ROSTER" }));
          asked += 1;
          continue;
        }
        const first = members[0]!;
        const job = practiceJobGateway({ target, config: input.config, guardedFetch, ...(input.sleep === undefined ? {} : { sleep: input.sleep }) });
        const runId = randomUUID();
        let failedCode: string | null = null;
        const shown = new Map<string, Readonly<{ at: number; of: number }>>();
        const askGroup = async (keys: readonly string[]) => {
          const singleCeiling = recordedOf(keys[0]!).tokenCeiling ?? input.bound.tokenCeiling;
          const bound: CallBound = Object.freeze({ ...input.bound, tokenCeiling: Math.min(GROUP_TOKEN_CEILING_MAX, singleCeiling * keys.length) });
          const { framed, order } = framePanelPathCall({
            runId: plan.runId, questionLine: first.questionLine, ...(first.wanted === null ? {} : { wanted: first.wanted }),
            ...(first.questionLanguage === null ? {} : { questionLanguage: first.questionLanguage }),
            ...(first.lengthText === null ? {} : { lengthText: first.lengthText }), pathRef: group.pathRef, providerRef: group.providerRef,
            nodes: keys.map((key) => {
              const argument = byKey.get(key)!;
              return argument.citedExtract === null ? { key, statement: argument.statement } : { key, statement: argument.statement, citedExtract: argument.citedExtract };
            })
          });
          const reading = rememberingAcceptedReply((content, reply) => classifyPanelPathReply(content, reply));
          const guided = recordedOf(keys[0]!).guidedWords;
          const response = await job.gateway.call({ runId, subjectItemId: randomUUID(), callSiteKey: `PANEL-PATH:${group.pathRef}:${group.providerRef}`,
            role: "JUDGE", lane: "served", modelRole: "JUDGE", bound, contractHash, providerRef: target.providerRef, packet: framed.packet,
            buildRepairPacket: (rejected) => appendFramedRejection(framed.packet, schemaFailureLocator(rejected)),
            classifyContent: reading.classifyContent, ...(guided === null ? {} : { guidedWords: guided * keys.length }) });
          order.forEach((key, place) => { shown.set(key, Object.freeze({ at: place, of: order.length })); });
          return readPanelPathAssessments({ content: response.content, reply: reading.acceptedAs(response.content).reply, order,
            questionLine: first.questionLine, questionLanguage: first.questionLanguage });
        };
        const askOneWith = (gateway: typeof job.gateway) => async (key: string): Promise<JudgeAssessment> => {
          const recorded = recordedOf(key);
          const argument = byKey.get(key)!;
          const check = replyLanguageCheckFor(argument.questionLine, argument.questionLanguage, JUDGE_ASSESSMENT_PROSE);
          const reading = rememberingAcceptedReply((content, reply) =>
            classifyStructuredArtifact(content, judgeAssessmentSchema, reply, JUDGE_ARTIFACT_READING, check));
          const response = await gateway.call({ runId, subjectItemId: randomUUID(), callSiteKey: `PANEL:${key}:${group.providerRef}`,
            role: "JUDGE", lane: "served", modelRole: "JUDGE", contractHash, providerRef: target.providerRef, packet: recorded.packet,
            bound: Object.freeze({ ...input.bound, tokenCeiling: recorded.tokenCeiling ?? input.bound.tokenCeiling }),
            buildRepairPacket: (rejected) => appendFramedRejection(recorded.packet, schemaFailureLocator(rejected)),
            classifyContent: reading.classifyContent, ...(recorded.guidedWords === null ? {} : { guidedWords: recorded.guidedWords }) });
          const parsed = parseStructuredArtifact(response.content, judgeAssessmentSchema, reading.acceptedAs(response.content).reply, JUDGE_ARTIFACT_READING);
          if (parsed.kind !== "PARSED") throw new Error("PRACTICE_PANEL_COMPARE_FALLBACK_UNREADABLE");
          return parsed.value;
        };
        const askOne = askOneWith(job.gateway);
        const controlJob = input.control === true
          ? practiceJobGateway({ target, config: input.config, guardedFetch, ...(input.sleep === undefined ? {} : { sleep: input.sleep }) }) : null;
        let result: Awaited<ReturnType<typeof panelPathWithFallback<JudgeAssessment>>> | null = null;
        try {
          result = await panelPathWithFallback<JudgeAssessment>({ keys: group.keys, askGroup, askOne });
        } catch (error) {
          failedCode = errorCodeOf(error);
        }
        asked += 1;
        for (const key of group.keys) {
          const recorded = recordedOf(key);
          const got = result?.assessed.get(key) ?? null;
          let again: number | null = null;
          if (input.control === true) {
            try { again = honestGrade(await askOneWith(controlJob!.gateway)(key), scoring).grade; } catch { again = null; }
          }
          const place = got?.via === "PATH" ? shown.get(key) ?? null : null;
          const row: PanelCompareScore = Object.freeze({ debate: plan.debate, pathRef: group.pathRef, key, maker: group.maker, model: group.model,
            perArgument: honestGrade(recorded.assessment, scoring).grade,
            perPath: got === null ? null : honestGrade(got.value, scoring).grade, via: got === null ? "NONE" as const : got.via,
            shownAt: place?.at ?? null, shownWith: place?.of ?? null,
            realAttack: Object.freeze({ perArgument: recorded.assessment.critic.basis === "REAL_ATTACK",
              perPath: got === null ? null : got.value.critic.basis === "REAL_ATTACK" }),
            ...(input.control === true ? { perArgumentAgain: again } : {}) });
          scores.push(row);
          log.append({ kind: "score", score: row });
        }
        const spent = spentOf(job.sink);
        const cost: PanelCompareCost = Object.freeze({ debate: plan.debate, pathRef: group.pathRef, maker: group.maker, arguments: group.keys.length,
          perArgument: Object.freeze({ calls: group.keys.length, tries: group.keys.reduce((sum, key) => sum + recordedOf(key).tries, 0),
            inputTokens: group.keys.reduce((sum, key) => sum + recordedOf(key).inputTokens, 0),
            outputTokens: group.keys.reduce((sum, key) => sum + recordedOf(key).outputTokens, 0) }),
          perPath: Object.freeze({ groupCalls: result?.groupCalls ?? 0, fallbackCalls: result?.singleCalls ?? 0, ...spent }),
          failedCode: failedCode ?? (result !== null && result.failed.length > 0 ? "PRACTICE_PANEL_COMPARE_FALLBACK_FAILED" : null) });
        costs.push(cost);
        log.append({ kind: "group", cost });
        input.progress?.(`${plan.debate} ${group.pathRef} (${group.maker}): ${String(group.keys.length)} arguments, `
          + `${String(cost.perPath.groupCalls)} grouped + ${String(cost.perPath.fallbackCalls)} fallback`);
      }
      if (stopped !== null || input.shouldStop?.() === true) break;
    }
    const finishedAt = new Date();
    log.append({ kind: "end", finishedAt: finishedAt.toISOString() });
    const summary = practicePanelCompareSummary(scores, costs, input.threshold);
    return Object.freeze({
      schema: "preview-practice-report-v1",                     // PRACTICE_REPORT_SCHEMA, written out (as practice-judge-order.ts does)
      mode: "panel-compare", dry: input.dry, threshold: input.threshold, runId: input.runId, control: input.control === true,
      ...practicePanelCompareVerdict({ groups: groupsPlanned, asked, summary, skipped, stopped }),
      startedAt: input.startedAt.toISOString(), finishedAt: finishedAt.toISOString(),
      transcripts: files.length, summary, scores: Object.freeze(scores), costs: Object.freeze(costs), skipped: Object.freeze(skipped),
      gates: Object.fromEntries(input.observer.gates().map((gate) => [gate, input.observer.summary(gate)]))
    });
  } finally {
    log.close();
  }
}
