/**
 * EVERY AI CALL OF ONE DEBATE: the database's answer (staff.read_debate_ai_calls_v3, migration 0240: 0238's read, which is 0236's
 * with what each call wrote to the vendor's prompt cache, with a path debate's backup writer and a contribution check's second
 * maker marked as backups) turned into what the "Every AI call" table of the Team page shows.
 *
 * Plain words: every send of every AI call is one row of the ledger. The database lists one debate's calls (the debate and its
 * digs) in the order they ended, 500 at a time, each with when, which run, its call site, the AI, the thinking level, how it
 * ended, the kind of problem as the AI problems tab names it, its tokens (what it read from the vendor's prompt cache and what it
 * wrote to it among them) and limit, whether it was a second send, a backup or a repair, its charge for the Owner, and the id of
 * its stored reply. This file names each call site's step by its short name and its plain words, with the one mapping the AI
 * problems tab uses (`aiProblemStepOf`), and holds every value to its shape. Pure: it reads nothing and writes nothing.
 */
import { TypedDomainError } from "@debateai/kernel";
import { AI_PROBLEM_KINDS, aiProblemStepOf, type AiProblemKind } from "./ai-problems.js";

/** How a call's ledger row ended. The AI problems tab's kinds are read from the first four. */
export const AI_CALL_OUTCOMES = Object.freeze(["OK", "FAILED", "TIMED_OUT", "REFUSED", "BLOCKED", "SKIPPED_BY_BUDGET"] as const);
export type AiCallOutcome = typeof AI_CALL_OUTCOMES[number];
/** How many calls one page lists, as the database lists them. */
export const AI_CALLS_PAGE_ROWS = 500 as const;
/** The longest call site shown; a longer one is left out of the row (its step still names it). */
const SITE_CHARS = 400;

/**
 * One call as the database lists it. `charge_micros` only in the Owner's answer. `cache_write_tokens` only in 0238's read: an
 * answer without it (0236's) reads as not reported.
 */
export interface AiCallAnswer {
  sequence: number;
  run_id: string;
  started_at: string;
  finished_at: string;
  site: string;
  model: string;
  level: string | null;
  outcome: string;
  kind: string | null;
  second_send: boolean;
  backup: boolean;
  repair: boolean;
  input_tokens: number | null;
  output_tokens: number | null;
  thinking_tokens: number | null;
  cached_tokens: number | null;
  cache_write_tokens?: number | null;
  limit: number | null;
  reply_ref: string | null;
  charge_micros?: number | null;
}

/** One run of the debate's tree: the root (no parent) or a dig, with when it was asked and whether it was dug on a public page. */
export type AiCallsRunAnswer = Readonly<{ run_id: string; parent_run_id: string | null; started_at: string | null; public_dig: boolean }>;

/** staff.read_debate_ai_calls_v3's answer (0236's door's but for each call's `cache_write_tokens`), without its `money`. */
export interface AiCallsAnswer {
  root_run_id: string;
  runs: readonly AiCallsRunAnswer[];
  calls: number;
  problems: number;
  only_problems: boolean;
  rows: readonly AiCallAnswer[];
  next: number | null;
}

/** One row of "Every AI call": the call with its step's code, short name and plain words. */
export interface AiCallRow {
  sequence: number;
  run_id: string;
  started_at: string;
  finished_at: string;
  step: string;
  name: string | null;
  words: string | null;
  site: string | null;
  model: string;
  level: string | null;
  outcome: AiCallOutcome;
  kind: AiProblemKind | null;
  second_send: boolean;
  backup: boolean;
  repair: boolean;
  input_tokens: number | null;
  output_tokens: number | null;
  thinking_tokens: number | null;
  cached_tokens: number | null;
  cache_write_tokens: number | null;
  limit: number | null;
  charge_micros: number | null;
  reply_ref: string | null;
}

export interface AiCallsPageView {
  root_run_id: string;
  runs: readonly AiCallsRunAnswer[];
  calls: number;
  problems: number;
  only_problems: boolean;
  rows: readonly AiCallRow[];
  next: number | null;
}

function invalid(what: string): TypedDomainError {
  return new TypedDomainError("AI_CALLS_ANSWER_INVALID", `${what} is not what the read gives`);
}

function whole(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid(what);
  return value;
}

function wholeOrNull(value: unknown, what: string): number | null {
  return value === null || value === undefined ? null : whole(value, what);
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw invalid(what);
  return value;
}

function textOrNull(value: unknown, what: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw invalid(what);
  return value;
}

/**
 * One page of a debate's calls arranged for the table: each call's step named as the AI problems tab names it, the call site kept
 * only when it fits a cell, and every count, flag and code held to its shape. The rows stay in the order the database made them.
 */
export function buildAiCallsPage(answer: AiCallsAnswer): AiCallsPageView {
  if (!Array.isArray(answer.rows) || answer.rows.length > AI_CALLS_PAGE_ROWS || !Array.isArray(answer.runs)) throw invalid("rows");
  const rows = answer.rows.map((row): AiCallRow => {
    const site = String(row.site);
    const { step, name, words } = aiProblemStepOf(site);
    if (!(AI_CALL_OUTCOMES as readonly unknown[]).includes(row.outcome)) throw invalid("outcome");
    if (row.kind !== null && !(AI_PROBLEM_KINDS as readonly unknown[]).includes(row.kind)) throw invalid("kind");
    return Object.freeze({
      sequence: whole(row.sequence, "sequence"), run_id: String(row.run_id), started_at: String(row.started_at), finished_at: String(row.finished_at),
      step, name, words, site: site === "" || site.length > SITE_CHARS ? null : site, model: String(row.model), level: textOrNull(row.level, "level"),
      outcome: row.outcome as AiCallOutcome, kind: row.kind as AiProblemKind | null,
      second_send: flag(row.second_send, "second_send"), backup: flag(row.backup, "backup"), repair: flag(row.repair, "repair"),
      input_tokens: wholeOrNull(row.input_tokens, "input_tokens"), output_tokens: wholeOrNull(row.output_tokens, "output_tokens"),
      thinking_tokens: wholeOrNull(row.thinking_tokens, "thinking_tokens"), cached_tokens: wholeOrNull(row.cached_tokens, "cached_tokens"),
      cache_write_tokens: wholeOrNull(row.cache_write_tokens, "cache_write_tokens"),
      limit: wholeOrNull(row.limit, "limit"), charge_micros: wholeOrNull(row.charge_micros, "charge_micros"), reply_ref: textOrNull(row.reply_ref, "reply_ref")
    });
  });
  return Object.freeze({
    root_run_id: String(answer.root_run_id),
    runs: Object.freeze(answer.runs.map((run) => Object.freeze({ run_id: String(run.run_id), parent_run_id: textOrNull(run.parent_run_id, "parent_run_id"),
      started_at: textOrNull(run.started_at, "started_at"), public_dig: flag(run.public_dig, "public_dig") }))),
    calls: whole(answer.calls, "calls"), problems: whole(answer.problems, "problems"), only_problems: flag(answer.only_problems, "only_problems"),
    rows: Object.freeze(rows), next: wholeOrNull(answer.next, "next")
  });
}
