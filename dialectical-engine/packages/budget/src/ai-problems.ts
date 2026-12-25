/**
 * THE OWNER'S AI PROBLEMS PAGE: the database's answer (migration 0234's read, through migrations 0240's and 0302's next versions and the
 * door staff.read_ai_problems_v4) turned into what the Team page's "AI problems" tab shows.
 *
 * Plain words: every send of every AI call is one row of the ledger. The database counts the sends of a span of days by call site
 * and AI, adds up the problem sends (cut off at the output limit, refused by the step's own check, not answered by the vendor, a
 * backup asked) with how each ended, lists the newest problem sends one by one and the tasks that ended failed, and counts apart the
 * replies the site put right before it read them, which are no problem sends. This file names
 * each call site's step by its short name and its plain words, with the one mapping the cost read-out uses (`callSiteFamily`,
 * `COST_STEP_NAMES` and `COST_STEP_WORDS`),
 * adds the call sites of one step together, and puts the worst lines first. Pure: it reads nothing and writes nothing.
 */
import { TypedDomainError } from "@debateai/kernel";
import { refusalIssuesOf, type RefusalIssue } from "@debateai/ledger";
import { COST_STEP_NAMES, COST_STEP_WORDS, callSiteFamily } from "./cost-readout.js";

/** What went wrong with one send. */
export const AI_PROBLEM_KINDS = Object.freeze(["CUT_OFF", "FORM_REFUSED", "NO_ANSWER", "BACKUP_ASKED"] as const);
export type AiProblemKind = typeof AI_PROBLEM_KINDS[number];
/** A reply that came back in another form than asked and was put right by code before it was read: a line of its own, never a problem. */
export const AI_RESCUED_KIND = "RESCUED" as const;
/** How a problem send ended: the same AI asked again, the repair AI, a backup AI, never answered, or not known. */
export const AI_PROBLEM_ENDINGS = Object.freeze(["ASKED_AGAIN", "REPAIRED", "BACKUP", "NOT_ANSWERED", "UNKNOWN"] as const);
export type AiProblemEnding = typeof AI_PROBLEM_ENDINGS[number];

/** The step of a send whose call site key is empty. */
export const AI_PROBLEM_NO_CALL_SITE = "NO_CALL_SITE" as const;
/** How many summary lines the page shows at most (the worst first), how many rules of a refused step, and the longest site shown. */
export const AI_PROBLEM_LINES_SHOWN = 300 as const;
export const AI_PROBLEM_RULES_SHOWN = 5 as const;
/** The most codes of a "Rescued" line. */
export const AI_RESCUED_CODES_SHOWN = 8 as const;
const SITE_CHARS = 400;

/** One summary line as the database adds it up: one call site, one AI, one kind. */
export interface AiProblemsLineAnswer {
  site: string;
  model: string;
  kind: string;
  times: number;
  asked_again: number;
  repaired: number;
  backup: number;
  not_answered: number;
  unknown: number;
  backup_sends: number;
  charge_micros: number;
  levels: readonly string[];
  limit_max: number | null;
  peak: Readonly<{ thinking_tokens: number; limit: number }> | null;
  issues: readonly Readonly<{ entry: string; times: number }>[];
  unrecorded: number;
}

/** One of the newest problem sends, as the database lists it. */
export interface AiProblemsRowAnswer {
  at: string;
  run_id: string | null;
  root_run_id: string | null;
  started_at: string | null;
  plan_tier: string | null;
  publication_ref: string | null;
  site: string;
  model: string;
  level: string | null;
  kind: string;
  backup: boolean;
  issues: readonly string[] | null;
  input_tokens: number | null;
  output_tokens: number | null;
  thinking_tokens: number | null;
  limit: number | null;
  charge_micros: number | null;
  ended: string;
  reply_ref: string | null;
}

type TaskList<T> = Readonly<{ count: number; newest: readonly T[] }>;
export type AiProblemsReportAnswer = Readonly<{ report_id: string; root_run_id: string; version: number; failure_code: string | null; at: string }>;
export type AiProblemsStoryAnswer = Readonly<{ story_id: string; run_id: string; failure_code: string | null; at: string }>;
export type AiProblemsDebateAnswer = Readonly<{ work_item_id: string; run_id: string; reason: string | null; started_at: string | null }>;

/** The accepted replies of one call site by one AI that the site put right, and how many carry each code of what was put right. */
export type AiRescuedAnswer = Readonly<{ site: string; model: string; times: number; levels: readonly string[]; issues: readonly Readonly<{ entry: string; times: number }>[] }>;

/** staff.read_ai_problems_v4's answer: 0234's read's, through 0240's and 0302's next versions. */
export interface AiProblemsSpanAnswer {
  from: string;
  to: string;
  sends: number;
  problems: number;
  calls: readonly Readonly<{ site: string; model: string; sends: number }>[];
  lines: readonly AiProblemsLineAnswer[];
  latest: readonly AiProblemsRowAnswer[];
  /** Absent in an earlier version's answer, which does not count them. */
  rescued?: readonly AiRescuedAnswer[];
  tasks: Readonly<{ reports: TaskList<AiProblemsReportAnswer>; stories: TaskList<AiProblemsStoryAnswer>; debates: TaskList<AiProblemsDebateAnswer> }>;
}

export type AiProblemEnded = Readonly<Record<Lowercase<AiProblemEnding>, number>>;
export type AiProblemRule = Readonly<{ code: string; path: string | null; count: number }>;

/** One line of "Where it goes wrong": one step, one AI, one kind. */
export interface AiProblemLine {
  step: string;
  name: string | null;
  words: string | null;
  model: string;
  kind: AiProblemKind;
  levels: readonly string[];
  count: number;
  sends: number;
  ended: AiProblemEnded;
  backup_sends: number;
  charge_micros: number;
  cut_off: Readonly<{ limit: number | null; most_thinking: Readonly<{ thinking_tokens: number; limit: number }> | null }> | null;
  refused: Readonly<{ issues: readonly AiProblemRule[]; unrecorded: number }> | null;
}

/** One "Rescued" line: one step and one AI. `count` of the step's `sends` by that AI came back in another form than asked and were used. */
export interface AiRescuedLine {
  step: string;
  name: string | null;
  words: string | null;
  model: string;
  kind: typeof AI_RESCUED_KIND;
  levels: readonly string[];
  count: number;
  sends: number;
  issues: readonly Readonly<{ code: string; count: number }>[];
}

/** One of "Latest problems". `issues` null: no rule on record (a reply refused before rules were kept, or a kind with none). */
export interface AiProblemRow {
  at: string;
  run_id: string | null;
  root_run_id: string | null;
  started_at: string | null;
  plan_tier: string | null;
  publication_ref: string | null;
  step: string;
  name: string | null;
  words: string | null;
  site: string | null;
  model: string;
  level: string | null;
  kind: AiProblemKind;
  backup: boolean;
  issues: readonly RefusalIssue[] | null;
  input_tokens: number | null;
  output_tokens: number | null;
  thinking_tokens: number | null;
  limit: number | null;
  charge_micros: number | null;
  ended: AiProblemEnding;
  reply_ref: string | null;
}

export interface AiProblemsPageView {
  days: number;
  from: string;
  to: string;
  sends: number;
  problems: number;
  lines_total: number;
  lines: readonly AiProblemLine[];
  latest: readonly AiProblemRow[];
  rescued: readonly AiRescuedLine[];
  tasks: AiProblemsSpanAnswer["tasks"];
}

function invalid(what: string): TypedDomainError {
  return new TypedDomainError("AI_PROBLEMS_ANSWER_INVALID", `${what} is not what the read gives`);
}

function whole(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid(what);
  return value;
}

function wholeOrNull(value: unknown, what: string): number | null {
  return value === null || value === undefined ? null : whole(value, what);
}

function kindOf(value: unknown): AiProblemKind {
  if (!(AI_PROBLEM_KINDS as readonly unknown[]).includes(value)) throw invalid("kind");
  return value as AiProblemKind;
}

function endingOf(value: unknown): AiProblemEnding {
  if (!(AI_PROBLEM_ENDINGS as readonly unknown[]).includes(value)) throw invalid("ended");
  return value as AiProblemEnding;
}

const byText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

/**
 * The step a call site belongs to, its short name and its plain words: the cost read-out's family of the key (its key without the
 * indexes that tell one call of a step from the next, a seat's and a backup checker's suffix dropped) and that family's name and
 * words. A family the words do not know keeps its code, with no name and no words: the page prints the code, so nothing is dropped.
 */
export function aiProblemStepOf(site: string): Readonly<{ step: string; name: string | null; words: string | null }> {
  const step = site === "" ? AI_PROBLEM_NO_CALL_SITE : callSiteFamily(site) || site;
  return Object.freeze({ step, name: Object.hasOwn(COST_STEP_NAMES, step) ? COST_STEP_NAMES[step]! : null,
    words: Object.hasOwn(COST_STEP_WORDS, step) ? COST_STEP_WORDS[step]! : null });
}

/**
 * A send nothing later answered, at a step the words do not know, ended in a way this page cannot tell: such a step may be rescued
 * by a call the database's rules do not follow. "Never answered" is said only of the steps the page knows.
 */
function endingAt(ended: AiProblemEnding, words: string | null): AiProblemEnding {
  return ended === "NOT_ANSWERED" && words === null ? "UNKNOWN" : ended;
}

function thinkingShare(peak: Readonly<{ thinking_tokens: number; limit: number }>): number {
  return peak.limit > 0 ? peak.thinking_tokens / peak.limit : 0;
}

/** A refused reply's rule from its stored entry (`code` or `code@path`), read as the ledger reads it; null for anything else. */
function ruleOf(entry: unknown): RefusalIssue | null {
  return refusalIssuesOf([entry])?.[0] ?? null;
}

type Accumulated = {
  step: string; name: string | null; words: string | null; model: string; kind: AiProblemKind; levels: Set<string>; count: number;
  ended: Record<Lowercase<AiProblemEnding>, number>; backup_sends: number; charge_micros: number; limit: number | null;
  most_thinking: { thinking_tokens: number; limit: number } | null; rules: Map<string, { code: string; path: string | null; count: number }>;
  unrecorded: number;
};

const ENDED_ZERO = (): Record<Lowercase<AiProblemEnding>, number> => ({ asked_again: 0, repaired: 0, backup: 0, not_answered: 0, unknown: 0 });

/** The rescued replies' lines, the call sites of one step added together by AI, the most first; at most `AI_PROBLEM_LINES_SHOWN`. */
function rescuedLines(rescued: readonly AiRescuedAnswer[], sends: ReadonlyMap<string, number>): readonly AiRescuedLine[] {
  const lines = new Map<string, Readonly<{ of: ReturnType<typeof aiProblemStepOf>; model: string; levels: Set<string>; codes: Map<string, number> }> & { count: number }>();
  for (const line of rescued) {
    const of = aiProblemStepOf(String(line.site));
    const model = String(line.model);
    const key = JSON.stringify([of.step, model]);
    const into = lines.get(key) ?? { of, model, levels: new Set<string>(), codes: new Map<string, number>(), count: 0 };
    lines.set(key, into);
    into.count = whole(into.count + whole(line.times, "times"), "times");
    for (const level of line.levels) if (typeof level === "string" && level !== "") into.levels.add(level);
    for (const issue of line.issues) {
      const rule = ruleOf(issue.entry);
      if (rule !== null) into.codes.set(rule.code, whole((into.codes.get(rule.code) ?? 0) + whole(issue.times, "times"), "times"));
    }
  }
  return Object.freeze([...lines].map(([key, { of, model, levels, codes, count }]): AiRescuedLine => Object.freeze({
    ...of, model, kind: AI_RESCUED_KIND, levels: Object.freeze([...levels].sort(byText)), count, sends: sends.get(key) ?? 0,
    issues: Object.freeze([...codes].map(([code, times]) => Object.freeze({ code, count: times }))
      .sort((left, right) => right.count - left.count || byText(left.code, right.code)).slice(0, AI_RESCUED_CODES_SHOWN))
  })).sort((left, right) => right.count - left.count || byText(left.step, right.step) || byText(left.model, right.model)).slice(0, AI_PROBLEM_LINES_SHOWN));
}

/**
 * A span of days arranged for the page.
 *
 * Lines: the database's lines of each call site added together by step, AI and kind; `sends` is every send of that step by that
 * AI in the span (the rate's whole). Worst first: the most sends never answered, then the most problems, then the most money,
 * then by step, AI and kind. At most `AI_PROBLEM_LINES_SHOWN` lines; `lines_total` says how many there were.
 */
export function buildAiProblemsPage(answer: AiProblemsSpanAnswer, days: number): AiProblemsPageView {
  const sends = new Map<string, number>();
  for (const call of answer.calls) {
    const key = JSON.stringify([aiProblemStepOf(String(call.site)).step, String(call.model)]);
    sends.set(key, whole((sends.get(key) ?? 0) + whole(call.sends, "sends"), "sends"));
  }
  const lines = new Map<string, Accumulated>();
  for (const line of answer.lines) {
    const kind = kindOf(line.kind);
    const { step, name, words } = aiProblemStepOf(String(line.site));
    const key = JSON.stringify([step, String(line.model), kind]);
    let into = lines.get(key);
    if (into === undefined) {
      into = { step, name, words, model: String(line.model), kind, levels: new Set(), count: 0, ended: ENDED_ZERO(), backup_sends: 0, charge_micros: 0,
        limit: null, most_thinking: null, rules: new Map(), unrecorded: 0 };
      lines.set(key, into);
    }
    into.count = whole(into.count + whole(line.times, "times"), "times");
    into.ended.asked_again += whole(line.asked_again, "asked_again");
    into.ended.repaired += whole(line.repaired, "repaired");
    into.ended.backup += whole(line.backup, "backup");
    // As `endingAt` says of one send: at a step the words do not know, nothing later answering is not known to be the end.
    if (words === null) into.ended.unknown += whole(line.not_answered, "not_answered");
    else into.ended.not_answered += whole(line.not_answered, "not_answered");
    into.ended.unknown += whole(line.unknown, "unknown");
    into.backup_sends += whole(line.backup_sends, "backup_sends");
    into.charge_micros = whole(into.charge_micros + whole(line.charge_micros, "charge_micros"), "charge_micros");
    for (const level of line.levels) if (typeof level === "string" && level !== "") into.levels.add(level);
    const limit = wholeOrNull(line.limit_max, "limit_max");
    if (limit !== null && (into.limit === null || limit > into.limit)) into.limit = limit;
    if (line.peak !== null && line.peak !== undefined) {
      const peak = { thinking_tokens: whole(line.peak.thinking_tokens, "thinking_tokens"), limit: whole(line.peak.limit, "limit") };
      if (into.most_thinking === null || thinkingShare(peak) > thinkingShare(into.most_thinking)) into.most_thinking = peak;
    }
    for (const issue of line.issues) {
      const rule = ruleOf(issue.entry);
      if (rule === null) continue;
      const ruleKey = JSON.stringify([rule.code, rule.path]);
      const known = into.rules.get(ruleKey) ?? { code: rule.code, path: rule.path, count: 0 };
      known.count = whole(known.count + whole(issue.times, "times"), "times");
      into.rules.set(ruleKey, known);
    }
    into.unrecorded += whole(line.unrecorded, "unrecorded");
  }
  const kindOrder = (kind: AiProblemKind): number => AI_PROBLEM_KINDS.indexOf(kind);
  const arranged = [...lines.values()].map((line): AiProblemLine => Object.freeze({
    step: line.step, name: line.name, words: line.words, model: line.model, kind: line.kind,
    levels: Object.freeze([...line.levels].sort(byText)), count: line.count,
    sends: sends.get(JSON.stringify([line.step, line.model])) ?? 0,
    ended: Object.freeze({ ...line.ended }), backup_sends: line.backup_sends, charge_micros: line.charge_micros,
    cut_off: line.kind === "CUT_OFF" ? Object.freeze({ limit: line.limit, most_thinking: line.most_thinking === null ? null : Object.freeze({ ...line.most_thinking }) }) : null,
    refused: line.kind === "FORM_REFUSED" ? Object.freeze({
      issues: Object.freeze([...line.rules.values()].sort((left, right) => right.count - left.count || byText(left.code, right.code)
        || byText(left.path ?? "", right.path ?? "")).slice(0, AI_PROBLEM_RULES_SHOWN).map((rule) => Object.freeze({ ...rule }))),
      unrecorded: line.unrecorded
    }) : null
  })).sort((left, right) => right.ended.not_answered - left.ended.not_answered || right.count - left.count
    || right.charge_micros - left.charge_micros || byText(left.step, right.step) || byText(left.model, right.model)
    || kindOrder(left.kind) - kindOrder(right.kind));
  const latest = answer.latest.map((row): AiProblemRow => {
    const { step, name, words } = aiProblemStepOf(String(row.site));
    const site = String(row.site);
    return Object.freeze({
      at: row.at, run_id: row.run_id, root_run_id: row.root_run_id, started_at: row.started_at, plan_tier: row.plan_tier,
      publication_ref: row.publication_ref, step, name, words, site: site === "" || site.length > SITE_CHARS ? null : site, model: String(row.model),
      level: row.level, kind: kindOf(row.kind), backup: row.backup === true, issues: row.issues === null ? null : refusalIssuesOf(row.issues),
      input_tokens: wholeOrNull(row.input_tokens, "input_tokens"), output_tokens: wholeOrNull(row.output_tokens, "output_tokens"),
      thinking_tokens: wholeOrNull(row.thinking_tokens, "thinking_tokens"), limit: wholeOrNull(row.limit, "limit"),
      charge_micros: wholeOrNull(row.charge_micros, "charge_micros"), ended: endingAt(endingOf(row.ended), words), reply_ref: row.reply_ref
    });
  });
  return Object.freeze({
    days, from: answer.from, to: answer.to, sends: whole(answer.sends, "sends"), problems: whole(answer.problems, "problems"),
    lines_total: arranged.length, lines: Object.freeze(arranged.slice(0, AI_PROBLEM_LINES_SHOWN)), latest: Object.freeze(latest),
    rescued: rescuedLines(answer.rescued ?? [], sends),
    tasks: answer.tasks
  });
}
