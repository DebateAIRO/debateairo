import { createHash } from "node:crypto";
import {
  AnswerDigSchema, AnswerMainAnswerSchema, AnswerPathRewritesSchema, DigResultFields, DigSuggestionSchema, MainAnswerVersionSchema, PathRewriteSchema, PathRewritesSchema,
  PathSettlesSchema, StoryBodySchema, WEB_CONTRACT_LIMITS, trustOfPoint, type AnswerDig, type AnswerMainAnswer, type AnswerPathRewrites, type DigSuggestion, type MainAnswerVersion, type PathSettles,
  openNowOf, type DugCard, type OpenNow, type PathRewrite, type PathRewrites, type RewritePointTrust, type TrustRulePoint
} from "@debateai/contract";
import type { AnswerVersionKey, DigPickAuthor, DigPickKind, MainAnswerUpdateRead, PathLineEntry, PathRewriteEntry } from "@debateai/db";

/**
 * SERVE: THE PATH REWRITES TO THE ANSWER (dig-model revision 2026-10-30, task W4-5; owner answers Q-D2 to Q-D13). Plain
 * words: what 0134 keeps of each dig's rewrite (identity.path_rewrite, the codes in clear and the text sealed under the
 * DIG's run key, opened by the repository in ./index.ts) becomes
 *  - on a debate's answer, `path_rewrites`: each path a dig rewrote, its rewrites newest last (in the order the digs
 *    finished), its current text (the newest READY or READY_WITH_RESERVATION; a turn still WRITING or one that FAILED
 *    leaves the text as it was, with its state), `changed_below` when a dig further down changed a path inside this path's
 *    dig (Q-D5: marked, never rewritten), and "paths changed since the answer was written" (Q-D11);
 *  - on a dig's own answer, `dig`: what it dug (its parent, the path, the places, its level, its picks and who wrote each)
 *    and its rewrite of that path, whose `dig_paths` are the dig's own paths with the lines and fates the rewrite call
 *    wrote (Q-D2). Its points and its answer text are served as usual (Q-D13): nothing here touches them.
 *
 * Worked out by code, never by an AI (Q-D3): the rewritten path's fate is 0134's clear `fate_after` column (a sealed text
 * naming another fate is not served); `changed` compares the new text with the one the rewrite was written on (the newest
 * checked rewrite before it, else the debate's story line); the verdict "Your point of view" is shown only when a pick
 * carries the person's own words (Q-D4), its outcome and scope as 0134's codes (the page turns them into the approved
 * lines of draft 5.3), its own words quoted from the picks.
 *
 * W4-8 (owner Q-D3): the rewritten path's trust words are code's too. A finished rewrite serves the points "What the dig
 * changed" rests on (`rests_on`, kept in its sealed text since W4-8; a text sealed before rests on none) and `trust`: every
 * point the path now counts with its word, by the contract's one rule (`trustOfPoint`, the page's too): the path's own
 * points (the story path's) first, each weighed with the checks of the debate the path is on, then the dig's points the
 * rewrite rests on, each weighed with the dig's own checks, so "Sure" needs a checked looked-up extract of the very debate
 * that holds the point. Only the path's own position takes the rewrite's FELL. Words only; when the path's points or a
 * debate's points cannot be read, no `trust` is served and the page counts the path's own points as before.
 *
 * Rules this file keeps:
 *  - never a number of the engine: no lineage, round count, artifact, failure code or score reaches the answer;
 *  - an answer whose debate no dig touched serves exactly as before: no `path_rewrites`, no `dig`;
 *  - a stored value that does not make a valid shape is left out (that path, that dig), never failing the answer, as
 *    A21's projection does.
 * Pure: the repository reads and opens the rows; this file only shapes them.
 *
 * R22 decisions 2 and 3: a path's history is its whole line (0138): a dig's own rewrites and the rows a change climbed up from below, in the
 * order their turns were taken (`turnsOnTheLine`), each of those marked CHILD_PATH, its "really changed" the stored one, and no verdict
 * (the person's own words are answered on the path they dug). And the debate's `main_answer`: the versions a changed first-debate path made,
 * oldest first, the newest the one that stands (`serveMainAnswer`). Never who paid, never a score.
 */

/* ----------------------------------------------------------------- what the rewrite seals (W3-5 writes it) */

/** identity.path_rewrite's sealed value (apps/runner/src/path-rewrite.ts `PathRewriteContent`), refs already ids. */
export type StoredPathRewriteText = Readonly<{
  text: Readonly<{ line: string; summary: string; fate: string }>;
  what_changed: readonly string[];
  view_reason: string | null;
  dig_paths: readonly Readonly<{ position_ref: string; line: string; fate: string }>[];
  /** W4-8: the points the rewrite rests on, by id; a text sealed before W4-8 has none (read as none). */
  rests_on: readonly string[];
  /** What the dig gave back (a v4 rewrite): only the members that read as the contract's; none on a text sealed before them. */
  result?: StoredDigResult;
  /** What the path settles, item by item, on a rewrite asked in items; absent on every other, and when that part does not read. */
  settles?: PathSettles;
}>;

/** A sealed text's dig result, as the contract reads it: its word, what it settled, the narrower point it left open. */
export type StoredDigResult = Readonly<{ result?: string; basis?: string; settled?: string; still_open?: Readonly<{ text: string; would_settle: string }> }>;

/**
 * What a sealed rewrite or a main-answer version says the dig gave back (./dig-result.ts in the contract): each member kept only when it
 * reads as the contract's, so a stray value costs that member, never the rewrite. Empty on a text sealed before them.
 */
export function digResultOf(value: unknown): StoredDigResult {
  if (!isRecord(value)) return {};
  const result = DigResultFields.result.safeParse(value.result);
  const basis = DigResultFields.basis.safeParse(value.basis);
  const settled = DigResultFields.settled.safeParse(value.settled);
  const stillOpen = DigResultFields.still_open.safeParse(value.still_open);
  return Object.freeze({ ...(result.success && result.data !== undefined ? { result: result.data } : {}),
    ...(result.success && result.data !== undefined && basis.success && basis.data !== undefined ? { basis: basis.data } : {}),
    ...(settled.success && settled.data !== undefined ? { settled: settled.data } : {}),
    ...(stillOpen.success && stillOpen.data !== undefined ? { still_open: stillOpen.data } : {}) });
}

/* ----------------------------------------------------------------- the input */

/** One turn on a path as 0134 lists it, its sealed text opened (null: still writing, FAILED, or not opened). */
export type RewriteTurn = Readonly<{
  entry: PathRewriteEntry;
  opened: unknown;
  /** The person's own words among the dig's picks, in their order (their own view, their edit of a suggestion); null: unread. */
  ownWords: readonly string[] | null;
  /** R22 decision 2: a row a change climbed up from below: code's stored "really changed" (null while writing or FAILED). */
  climbed?: Readonly<{ changed: boolean | null }>;
}>;

/** A dig's picks as 0135 keeps them, each text opened under the dig's key. */
export type StoredDigPick = Readonly<{ kind: DigPickKind; place: string; author: DigPickAuthor; text: string }>;

/**
 * The newest report written for the investigation (0133's closings): its version and when its report was stored. W5-1:
 * `covered` is the newest rewrite that version read (0136's covered_rewrite_recorded_at): null when it read none;
 * absent when unknown, and then the written time stands in.
 */
export type WrittenReport = Readonly<{ version: number; writtenAt: string; covered?: Readonly<{ recordedAt: string }> | null }>;

/**
 * W4-8: one debate's points as the trust rule reads them, by node id in lower case, whether it ran on Free, and whether its receipt
 * says it ran on the AIs of one company. The serve read that builds these (index.ts `trustSourcesOf`) does not set that fact, because
 * that file's text is the serve seal; it is not needed there: every point it reads carries the company that wrote it and the one that
 * checked it, both always on record, and the rule goes by those two (`checkedBySameCompany`). So a one-company dig's points never read
 * "Sure" inside a debate of several companies when the same company checked them.
 */
export type DebatePoints = Readonly<{ points: ReadonlyMap<string, TrustRulePoint>; free: boolean; oneCompany?: boolean }>;

/** W4-8: a story path's own points: its position (the node a FELL fate is about) and every node the story names on it. */
export type StoryPathPoints = Readonly<{ positionRef: string; nodeRefs: readonly string[] }>;

/**
 * W4-8: what one path's trust words are counted from. `own`: the path's points (null: the path is no story path read here);
 * `parent`: the points of the debate the path is on; `digOf`: a dig's own points (null: not read). Absent or null: no word.
 */
export type PathTrustSources = Readonly<{
  own: StoryPathPoints | null;
  parent: DebatePoints | null;
  digOf: (digRunId: string) => DebatePoints | null;
}>;

/* ----------------------------------------------------------------- reading the stored values */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const lower = (id: string): string => id.toLowerCase();
const isFinishedState = (state: string): state is "READY" | "READY_WITH_RESERVATION" =>
  state === "READY" || state === "READY_WITH_RESERVATION";

/** A stored time as the contract's ISO form (0134's jsonb gives `+00:00` and microseconds), or null. */
function isoOf(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** The same words, whatever the spacing. */
const sameWords = (left: string, right: string): boolean =>
  left.trim().replace(/\s+/gu, " ") === right.trim().replace(/\s+/gu, " ");

function storedText(value: unknown): StoredPathRewriteText | null {
  if (!isRecord(value) || !isRecord(value.text) || !Array.isArray(value.what_changed) || !Array.isArray(value.dig_paths)) return null;
  const restsOn = storedRestsOn(value);
  if (restsOn === null) return null;
  const { line, summary, fate } = value.text;
  if (typeof line !== "string" || typeof summary !== "string" || typeof fate !== "string") return null;
  if (!value.what_changed.every((sentence): sentence is string => typeof sentence === "string")) return null;
  if (!(value.view_reason === null || typeof value.view_reason === "string")) return null;
  const digPaths = value.dig_paths.flatMap((path: unknown) => isRecord(path) && typeof path.position_ref === "string"
    && typeof path.line === "string" && typeof path.fate === "string"
    ? [{ position_ref: path.position_ref, line: path.line, fate: path.fate }] : [null]);
  if (digPaths.some((path) => path === null)) return null;
  const settles = value.settles === undefined ? null : PathSettlesSchema.safeParse(value.settles);
  return { text: { line, summary, fate }, what_changed: value.what_changed, view_reason: value.view_reason,
    dig_paths: digPaths as StoredPathRewriteText["dig_paths"], rests_on: restsOn, result: digResultOf(value),
    ...(settles?.success === true ? { settles: settles.data } : {}) };
}

/**
 * W4-3: the suggestions a dig's own sealed rewrite offers for one of its paths (the contract's shape, checked one by one;
 * one that does not parse is left out). None on a text sealed before W4-3, on Free, or at level 10.
 * None either on a text that carries no `dig_suggestions`: those rows have theirs in the suggestions store, whose newest set of a
 * path is offered in place of these (dig-suggestions.ts).
 */
export function digSuggestionsOf(opened: unknown, positionRef: string): readonly DigSuggestion[] {
  if (!isRecord(opened) || !Array.isArray(opened.dig_suggestions)) return [];
  const wanted = lower(positionRef);
  return opened.dig_suggestions.flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.position_ref !== "string" || lower(entry.position_ref) !== wanted || !Array.isArray(entry.suggestions)) return [];
    return entry.suggestions.flatMap((suggestion: unknown) => {
      const parsed = DigSuggestionSchema.safeParse(suggestion);
      return parsed.success ? [parsed.data] : [];
    });
  });
}

/** W4-8: the ids a sealed text rests on: none when it was sealed before W4-8; null when the value is no list of ids. */
function storedRestsOn(value: Readonly<Record<string, unknown>>): readonly string[] | null {
  if (!("rests_on" in value) || value.rests_on === undefined) return [];
  const restsOn = value.rests_on;
  return Array.isArray(restsOn) && restsOn.every((id): id is string => typeof id === "string") ? restsOn : null;
}

/** W4-8: the points an opened rewrite text rests on (none when it makes no rewrite): which digs' points are to be read. */
export function restsOnOf(opened: unknown): readonly string[] {
  return storedText(opened)?.rests_on ?? [];
}

/**
 * The rewrite's id while its turn is still writing: the runner's own, one per dig (apps/runner/src/path-rewrite.ts
 * `pathRewriteIdOf`), so a rewrite keeps one id from WRITING to its stored row. Pinned equal by the unit test.
 */
export function pathRewriteIdOfDig(digRunId: string, attempt = 1): string {
  // 0197: one id per dig and attempt; attempt 1 keeps the id a dig always had.
  const seed = attempt === 1 ? `debateai.path-rewrite.v1:${lower(digRunId)}` : `debateai.path-rewrite.v1:${lower(digRunId)}:attempt-${String(attempt)}`;
  const hex = createHash("sha256").update(seed, "utf8").digest("hex");
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The person's own words among a dig's picks, in order: their own view and their edit of a suggestion (Q-D4). */
export function ownWordsOf(picks: readonly Pick<StoredDigPick, "author" | "text">[]): readonly string[] {
  return picks.filter((pick) => pick.author !== "AI_SUGGESTION").map((pick) => pick.text);
}

/**
 * Each path of a story by the id the map and 0134 name it with: the story path's position_ref, `<ref>#2` for a position
 * argued twice (apps/api/src/dig-admission.ts `digPathIndexOf`, the runner's `storyPathOf`), to its line. None when the
 * stored body is not a story's.
 */
export function storyPathLinesOf(body: unknown): ReadonlyMap<string, string> {
  const parsed = StoryBodySchema.nullable().safeParse(body);
  const lines = new Map<string, string>();
  if (!parsed.success || parsed.data === null) return lines;
  const seen = new Map<string, number>();
  for (const path of parsed.data.short.paths) {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    lines.set(times === 1 ? path.position_ref : `${path.position_ref}#${String(times)}`, path.line);
  }
  return lines;
}

/**
 * W4-8: each path of a story by the map's id (as `storyPathLinesOf` names them) to its own points: its position and the
 * nodes the story names on it, in the story's order. None when the stored body is not a story's.
 */
export function storyPathPointsOf(body: unknown): ReadonlyMap<string, StoryPathPoints> {
  const parsed = StoryBodySchema.nullable().safeParse(body);
  const points = new Map<string, StoryPathPoints>();
  if (!parsed.success || parsed.data === null) return points;
  const seen = new Map<string, number>();
  for (const path of parsed.data.short.paths) {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    points.set(times === 1 ? path.position_ref : `${path.position_ref}#${String(times)}`,
      { positionRef: path.position_ref, nodeRefs: [...path.node_refs] });
  }
  return points;
}

/* ----------------------------------------------------------------- a rewritten path's trust words (W4-8, Q-D3) */

/**
 * The points a rewritten path counts, each once with its word: the path's own points as the story names them (the
 * debate's checks; the position takes the rewrite's FELL), then the dig's points the rewrite rests on (the dig's checks;
 * a point the rewrite names that is none of the dig's is the path's own, already counted, or unknown, and is left out).
 * Null when the path's points, the path's debate, or the dig's points it rests on cannot be read: no word is served then.
 */
export function rewriteTrustOf(input: Readonly<{
  fate: string;
  digRunId: string;
  restsOn: readonly string[];
  sources: PathTrustSources;
}>): RewritePointTrust[] | null {
  const { own, parent } = input.sources;
  if (own === null || parent === null) return null;
  const counted = new Set<string>();
  const trust: RewritePointTrust[] = [];
  const count = (nodeId: string, point: TrustRulePoint, debate: DebatePoints, fell: boolean) => {
    counted.add(lower(nodeId));
    const placed = trustOfPoint(point, { free: debate.free, fell, oneCompany: debate.oneCompany === true });
    trust.push({ node_id: nodeId, word: placed.trust, ...(placed.mark === undefined ? {} : { mark: placed.mark }) });
  };
  for (const nodeId of own.nodeRefs) {
    const point = parent.points.get(lower(nodeId));
    if (point === undefined || counted.has(lower(nodeId))) continue;
    count(nodeId, point, parent, input.fate === "FELL" && lower(nodeId) === lower(own.positionRef));
  }
  const digNamed = input.restsOn.filter((nodeId) => !counted.has(lower(nodeId)) && !parent.points.has(lower(nodeId)));
  if (digNamed.length === 0) return trust;
  const dig = input.sources.digOf(input.digRunId);
  if (dig === null) return null;
  for (const nodeId of digNamed) {
    const point = dig.points.get(lower(nodeId));
    if (point === undefined || counted.has(lower(nodeId))) continue;
    count(nodeId, point, dig, false);
  }
  return trust;
}

/* ----------------------------------------------------------------- the investigation's tree */

type Member = Readonly<{ run_id: string; parent_run_id: string | null }>;

/** Each debate's dig level in its investigation (0133's members): the first debate 0, a dig its parent's level + 1. */
export function digLevelsOf(members: readonly Member[]): ReadonlyMap<string, number> {
  const parentOf = new Map(members.map((member) => [lower(member.run_id), member.parent_run_id === null ? null : lower(member.parent_run_id)]));
  const levels = new Map<string, number>();
  for (const runId of parentOf.keys()) {
    let level = 0;
    let at: string | null | undefined = parentOf.get(runId);
    // A level past the deepest one, or a loop, is no level: the tree is read, never trusted to end.
    while (at !== null && at !== undefined && level <= WEB_CONTRACT_LIMITS.investigationDigsMax) {
      level += 1;
      at = parentOf.get(at);
    }
    if (at === null) levels.set(runId, level);
  }
  return levels;
}

/** Every dig below each of `digRunIds` in the investigation (its digs, theirs, and so on), each once. */
export function digsBelowOf(members: readonly Member[], digRunIds: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const children = new Map<string, string[]>();
  for (const member of members) {
    if (member.parent_run_id === null) continue;
    const parent = lower(member.parent_run_id);
    children.set(parent, [...(children.get(parent) ?? []), lower(member.run_id)]);
  }
  const below = new Map<string, readonly string[]>();
  for (const digRunId of digRunIds.map(lower)) {
    const found = new Set<string>();
    const queue = [...(children.get(digRunId) ?? [])];
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (found.has(next) || next === digRunId) continue;
      found.add(next);
      queue.push(...(children.get(next) ?? []));
    }
    below.set(digRunId, [...found]);
  }
  return below;
}

/**
 * The paths of a debate a dig further down changed (Q-D5): a path is marked when a dig below the dig that took a turn on
 * it has a finished rewrite (READY or READY_WITH_RESERVATION) of its own. `finished` holds those digs' run ids.
 */
export function changedBelowPathsOf(turns: readonly Pick<PathRewriteEntry, "run_id" | "position_ref">[],
  below: ReadonlyMap<string, readonly string[]>, finished: ReadonlySet<string>): ReadonlySet<string> {
  const marked = new Set<string>();
  for (const turn of turns) {
    if ((below.get(lower(turn.run_id)) ?? []).some((runId) => finished.has(lower(runId)))) marked.add(turn.position_ref);
  }
  return marked;
}

/** The investigation's newest written report (0133: a closing whose report the runner stored), or null before any. */
export function latestWrittenReportOf(closings: readonly Readonly<{ report_version: number; report_written_at: string | null }>[],
  covered?: ReadonlyMap<number, string | null>): WrittenReport | null {
  let latest: WrittenReport | null = null;
  for (const closing of closings) {
    const writtenAt = isoOf(closing.report_written_at);
    if (writtenAt === null || (latest !== null && closing.report_version <= latest.version)) continue;
    const known = covered?.has(closing.report_version) === true;
    const recordedAt = known ? isoOf(covered!.get(closing.report_version)) : null;
    latest = { version: closing.report_version, writtenAt, ...(known ? { covered: recordedAt === null ? null : { recordedAt } } : {}) };
  }
  return latest;
}

/* ----------------------------------------------------------------- a rewrite kept for a later try */

/**
 * 0197: the failures on our side a later try or attempt can get past, as the runner's (apps/runner/src/dig-retry.ts RETRIABLE_FAILURES,
 * pinned equal by tests/unit/private-dig-retry-line.test.ts), and how long and how many attempts a FAILED rewrite still waits for another.
 */
export const REWRITE_RETRIABLE_FAILURES: ReadonlySet<string> = new Set(["INPUT_UNREAD", "PARENT_UNREAD", "DIG_UNREAD", "DIG_PATHS_UNREAD", "ROLE_UNAVAILABLE",
  "UNEXPECTED_ERROR", "CHECK_UNAVAILABLE", "TRANSPORT_DEATH", "WRITE_REJECTED"]);
export const REWRITE_RETRY_LINE = Object.freeze({ attemptsMost: 3, lookBackMs: 14 * 24 * 60 * 60_000, writingLongMs: 30 * 60_000 });

/**
 * What a private dig's unfinished rewrite tells the person (0197): a turn still writing after a later attempt opened, or for longer than
 * a rewrite takes, is DELAYED; a FAILED one is DELAYED while another attempt is opened, or may still be (fewer than three, within 14 days,
 * a failure a try can get past), and NOT_FINISHED once none can come. Undefined: writing as usual, or an entry read before 0197.
 */
export function retryOf(entry: PathRewriteEntry, now: number = Date.now()): "DELAYED" | "NOT_FINISHED" | undefined {
  if (entry.attempt === undefined) return undefined;
  if (entry.state === "WRITING") {
    const taken = Date.parse(entry.taken_at);
    return entry.attempt > 1 || (Number.isFinite(taken) && now - taken >= REWRITE_RETRY_LINE.writingLongMs) ? "DELAYED" : undefined;
  }
  if (entry.state !== "FAILED") return undefined;
  if (entry.attempt_open === true) return "DELAYED";
  const code = /^PATH_REWRITE_([A-Z_]+)$/u.exec(entry.failure_code ?? "")?.[1];
  const failed = Date.parse(entry.recorded_at ?? "");
  return entry.attempt < REWRITE_RETRY_LINE.attemptsMost && code !== undefined && REWRITE_RETRIABLE_FAILURES.has(code)
    && Number.isFinite(failed) && now - failed < REWRITE_RETRY_LINE.lookBackMs ? "DELAYED" : "NOT_FINISHED";
}

/* ----------------------------------------------------------------- one path's rewrites */

type BaseText = Readonly<{ line: string; summary: string | null }>;

/**
 * One turn as the contract's rewrite, or null when its stored value makes none. `base` undefined: the earlier text is
 * unknown; `trustSources` undefined: no trust word is worked out (W4-8).
 */
function rewriteOf(turn: RewriteTurn, level: number | null, base: BaseText | undefined, trustSources?: PathTrustSources): PathRewrite | null {
  const entry = turn.entry;
  const digFinishedAt = isoOf(entry.taken_at);
  const rewriteId = entry.rewrite_id ?? pathRewriteIdOfDig(entry.run_id, entry.attempt ?? 1);
  const retry = retryOf(entry);
  if (level === null || digFinishedAt === null) return null;
  const common = { rewrite_id: rewriteId, dig_run_id: entry.run_id, dig_level: level, dig_finished_at: digFinishedAt,
    ...(turn.climbed === undefined ? {} : { cause: "CHILD_PATH" as const }) };
  let shaped: unknown;
  if (entry.state === "WRITING") {
    shaped = { ...common, state: "WRITING", ...(retry === "DELAYED" ? { retry } : {}) };
  } else if (entry.state === "FAILED") {
    shaped = { ...common, state: "FAILED", failed_at: isoOf(entry.recorded_at), ...(retry === undefined ? {} : { retry }) };
  } else {
    const stored = storedText(turn.opened);
    // The fate is code's (Q-D3): 0134's clear column; a sealed text that names another one is not served.
    if (stored === null || entry.fate_after === null || entry.fate_before === null || stored.text.fate !== entry.fate_after) return null;
    const changed = turn.climbed?.changed ?? (entry.fate_after !== entry.fate_before || base === undefined || !sameWords(base.line, stored.text.line)
      || (base.summary !== null && !sameWords(base.summary, stored.text.summary)));
    const ownWords = turn.ownWords ?? [];
    const view = entry.verdict_outcome !== null && entry.verdict_scope !== null && stored.view_reason !== null && ownWords.length > 0
      ? { outcome: entry.verdict_outcome, scope: entry.verdict_scope, reason: stored.view_reason, own_words: [...ownWords] } : null;
    const trust = trustSources === undefined ? null
      : rewriteTrustOf({ fate: entry.fate_after, digRunId: entry.run_id, restsOn: stored.rests_on, sources: trustSources });
    shaped = {
      ...common, state: entry.state, rewritten_at: isoOf(entry.recorded_at), changed,
      text: { line: stored.text.line, summary: stored.text.summary, fate: entry.fate_after },
      what_changed: [...stored.what_changed], fate_before: entry.fate_before, view,
      dig_paths: stored.dig_paths.map((path) => ({ position_ref: path.position_ref, line: path.line, fate: path.fate })),
      rests_on: [...new Set(stored.rests_on)],
      ...(trust === null ? {} : { trust }),
      // What the dig gave back, on a dig's own rewrite stored with it; a row a change climbed up from below has none of its own.
      ...(turn.climbed === undefined ? stored.result ?? {} : {}),
      // 0260: a dig's own rewrite served with no check (its checker could never be asked) says so; a climbed row never carries the mark.
      ...(turn.climbed === undefined && entry.not_checked === true ? { not_checked: true as const } : {})
    };
  }
  const parsed = PathRewriteSchema.safeParse(shaped);
  return parsed.success ? parsed.data : null;
}

/**
 * One path's rewrites in the order their digs finished (0134's turns, by path_seq), each its turn's (null where the
 * stored value makes no rewrite). `storyLine` is the debate's story line for the path: the text the first rewrite was
 * written on. `trust` (W4-8): what each finished rewrite's trust words are counted from; absent, none are served.
 */
export function pathHistoryOf(input: Readonly<{
  turns: readonly RewriteTurn[];
  levelOf: (digRunId: string) => number | null;
  storyLine: string | null;
  trust?: PathTrustSources;
}>): readonly Readonly<{ turn: RewriteTurn; rewrite: PathRewrite | null }>[] {
  const texts = new Map<string, BaseText>();
  return [...input.turns].sort((left, right) => left.entry.path_seq - right.entry.path_seq).map((turn) => {
    const entry = turn.entry;
    const base: BaseText | undefined = entry.based_on_rewrite_id === null
      ? (input.storyLine === null ? undefined : { line: input.storyLine, summary: null })
      : texts.get(lower(entry.based_on_rewrite_id));
    const rewrite = rewriteOf(turn, input.levelOf(entry.run_id), base, input.trust);
    if (rewrite !== null && isFinishedState(rewrite.state) && "text" in rewrite) {
      texts.set(lower(rewrite.rewrite_id), { line: rewrite.text.line, summary: rewrite.text.summary });
    }
    return { turn, rewrite };
  });
}

/* ----------------------------------------------------------------- the path's whole line (R22 decision 2) */

/**
 * A debate's rewrites and climbed rows as one list of turns, each path's in its line's order (`path_seq` the place in that line), each based
 * on the finished turn before it, so `pathHistoryOf` serves them as one history. `line` null: 0134's turns as they are (no line to read).
 * A public dig's row the check has not allowed is not listed. Pure over what the two readers gave.
 */
export function turnsOnTheLine(entries: readonly PathRewriteEntry[], line: readonly PathLineEntry[] | null, parentRunId: string):
  readonly Readonly<{ entry: PathRewriteEntry; climbed: boolean; changed: boolean | null }>[] {
  if (line === null) return entries.map((entry) => ({ entry, climbed: false, changed: null }));
  const own = new Map(entries.map((entry) => [lower(entry.run_id), entry] as const));
  const merged: Array<Readonly<{ entry: PathRewriteEntry; climbed: boolean; changed: boolean | null }>> = [];
  const seq = new Map<string, number>();
  const newest = new Map<string, string>();
  for (const turn of line) {
    if (turn.held || turn.hidden) continue;
    const pathSeq = (seq.get(turn.position_ref) ?? 0) + 1;
    const base = newest.get(turn.position_ref) ?? null;
    const dug = turn.source === "PATH_REWRITE" ? own.get(lower(turn.run_id)) : undefined;
    if (turn.source === "PATH_REWRITE" && dug === undefined) continue;
    seq.set(turn.position_ref, pathSeq);
    const entry: PathRewriteEntry = dug !== undefined ? { ...dug, path_seq: pathSeq, based_on_rewrite_id: base } : {
      run_id: turn.run_id, parent_run_id: parentRunId, position_ref: turn.position_ref, path_seq: pathSeq, taken_at: turn.taken_at, state: turn.state,
      rewrite_id: turn.entry_id, parent_answer_version: null, based_on_rewrite_id: base, failure_code: turn.failure_code, fate_before: turn.fate_before,
      fate_after: turn.fate_after, verdict_outcome: null, verdict_scope: null, writer_lineage: null, checker_lineage: null, rounds: null, artifact_refs: null,
      recorded_at: turn.recorded_at, content: turn.content
    };
    if (isFinishedState(entry.state) && entry.rewrite_id !== null) newest.set(turn.position_ref, entry.rewrite_id);
    merged.push({ entry, climbed: dug === undefined, changed: dug === undefined ? turn.changed : null });
  }
  return merged;
}

/**
 * What each rewritten path settles now, from its newest finished turn (`turns`, each path's in its line's order), by position: null when that
 * rewrite says nothing item by item. A path no finished rewrite wrote is not in it; a turn still writing, or one that failed, changes nothing.
 */
export function newestSettlesOf(turns: readonly Pick<RewriteTurn, "entry" | "opened">[]): ReadonlyMap<string, PathSettles | null> {
  return new Map(turns.flatMap(({ entry, opened }) => {
    const stored = storedText(opened);
    return stored === null ? [] : [[entry.position_ref, stored.settles ?? null] as const];
  }));
}

/* ----------------------------------------------------------------- the main answer (R22 decision 3) */

/** The trigger a version's sealed text names, and what it says. */
export type MainAnswerRow = Readonly<{ row: MainAnswerUpdateRead; opened: unknown }>;

function mainAnswerVersionOf({ row, opened }: MainAnswerRow): MainAnswerVersion | null {
  if (!isFinishedState(row.outcome) || !isRecord(opened) || !Array.isArray(opened.segments)) return null;
  const base = {
    version: row.answer_seq, updated_at: isoOf(row.recorded_at), trigger: opened.trigger, position_ref: opened.position_ref,
    segments: opened.segments.map((text: unknown) => ({ text })),
    ...(row.outcome === "READY_WITH_RESERVATION" ? { with_reservation: true } : {})
  };
  // What moved and, for a dig that added a path, what it gave back: read when they read as the contract's, else the version without them.
  const digResult = isRecord(opened.dig_result) ? { ...digResultOf(opened.dig_result), place: opened.dig_result.place ?? null } : undefined;
  const parsed = MainAnswerVersionSchema.safeParse({ ...base, ...(typeof opened.moved === "string" ? { moved: opened.moved } : {}),
    ...(digResult === undefined ? {} : { dig_result: digResult }) });
  if (parsed.success) return parsed.data;
  const plain = MainAnswerVersionSchema.safeParse(base);
  return plain.success ? plain.data : null;
}

/**
 * `Answer.main_answer`: every version the tree's changes wrote, oldest first, the newest the answer that stands; a FAILED one changes nothing
 * and is not listed. `writing`: a path of this debate is being rewritten, so a new version may follow. Null while there is nothing to say.
 */
export function serveMainAnswer(rows: readonly MainAnswerRow[], writing: boolean): AnswerMainAnswer | null {
  const history = rows.flatMap((entry) => { const version = mainAnswerVersionOf(entry); return version === null ? [] : [version]; })
    .slice(-WEB_CONTRACT_LIMITS.mainAnswerVersionsMax);
  if (history.length === 0 && !writing) return null;
  const parsed = AnswerMainAnswerSchema.safeParse({ current: history.at(-1) ?? null, history, ...(writing ? { writing: true } : {}) });
  return parsed.success ? parsed.data : null;
}

/**
 * Which version's text the answer serves (packages/db `AnswerVersionKey`), so that version's end game is read and no other's: the update
 * `served.current` was read from, else "first", the answer's own first text. `served` is `serveMainAnswer`'s of the same `rows`: a version it
 * passed over (failed, not opened, not readable) is not the one whose text is served.
 */
export function servedVersionKeyOf(rows: readonly MainAnswerRow[], served: AnswerMainAnswer | null): AnswerVersionKey {
  const current = served?.current?.version;
  return rows.find(({ row }) => row.answer_seq === current)?.row.update_id ?? "first";
}

/** The texts of version `key` as they were stored, before `serveMainAnswer` reads them (the contract trims each); none for "first" or a version not among `rows`. */
export function storedVersionTextOf(rows: readonly MainAnswerRow[], key: AnswerVersionKey): readonly string[] {
  const opened = rows.find(({ row }) => row.update_id === key)?.opened;
  return isRecord(opened) && Array.isArray(opened.segments) ? opened.segments.filter((text): text is string => typeof text === "string") : [];
}

/**
 * The main answer with each version a dig of one company wrote marked `one_company` (`triggers`: each version's trigger run by its number,
 * as identity.main_answer_update keeps it; `oneCompanyRuns`: the trigger runs whose own receipt has the member). The same object when none is.
 */
export function mainAnswerWithCompanies(main: AnswerMainAnswer, triggers: ReadonlyMap<number, string>,
  oneCompanyRuns: ReadonlySet<string>): AnswerMainAnswer {
  const ofOne = (version: MainAnswerVersion): boolean => oneCompanyRuns.has(triggers.get(version.version) ?? "");
  if (!main.history.some(ofOne)) return main;
  const marked = (version: MainAnswerVersion): MainAnswerVersion => (ofOne(version) ? { ...version, one_company: true } : version);
  return { ...main, current: main.current === null ? null : marked(main.current), history: main.history.map(marked) };
}

/** The main answer with whose dig each version was written after, by its number; a version not in `dugBy` says nobody's. The same object when none is. */
export function mainAnswerWithDiggers(main: AnswerMainAnswer, dugBy: ReadonlyMap<number, "OWNER" | "VISITOR">): AnswerMainAnswer {
  if (!main.history.some((version) => dugBy.has(version.version))) return main;
  const marked = (version: MainAnswerVersion): MainAnswerVersion => {
    const by = dugBy.get(version.version);
    return by === undefined ? version : { ...version, dug_by: by };
  };
  return { ...main, current: main.current === null ? null : marked(main.current), history: main.history.map(marked) };
}

/* ----------------------------------------------------------------- the answer's rewrites */

/**
 * A debate's `path_rewrites`, or null when no dig took a turn on any of its paths (the answer then serves as before).
 * `turns` are 0134's turns on the debate's paths in its order; `storyLines` the debate's story lines by path id;
 * `changedBelow` the paths a dig further down changed; `report` the investigation's newest written report.
 * "Paths changed since the answer was written": every path with a finished rewrite (a dig always follows the answer it
 * digs), or, once a report is written, every path with a finished rewrite stored after it. `trustOf` (W4-8): what a
 * path's trust words are counted from, by its id; absent, none are served.
 */
export function servePathRewrites(input: Readonly<{
  turns: readonly RewriteTurn[];
  levelOf: (digRunId: string) => number | null;
  storyLines: ReadonlyMap<string, string>;
  changedBelow: ReadonlySet<string>;
  report: WrittenReport | null;
  trustOf?: (positionRef: string) => PathTrustSources;
}>): AnswerPathRewrites | null {
  const byPath = new Map<string, RewriteTurn[]>();
  for (const turn of input.turns) byPath.set(turn.entry.position_ref, [...(byPath.get(turn.entry.position_ref) ?? []), turn]);
  const paths: PathRewrites[] = [];
  for (const [positionRef, turns] of byPath) {
    if (paths.length >= WEB_CONTRACT_LIMITS.pathsMax) break;
    const history = pathHistoryOf({ turns, levelOf: input.levelOf, storyLine: input.storyLines.get(positionRef) ?? null,
      ...(input.trustOf === undefined ? {} : { trust: input.trustOf(positionRef) }) });
    // One rewrite that makes no shape leaves the whole path out: its history would not follow on.
    if (history.some((step) => step.rewrite === null)) continue;
    const rewrites = history.map((step) => step.rewrite!);
    const newest = rewrites.filter((rewrite) => isFinishedState(rewrite.state)).at(-1);
    const parsed = PathRewritesSchema.safeParse({
      position_ref: positionRef,
      current: newest !== undefined && "text" in newest ? newest.text : null,
      history: rewrites,
      ...(input.changedBelow.has(positionRef) ? { changed_below: true } : {})
    });
    if (parsed.success) paths.push(parsed.data);
  }
  if (paths.length === 0) return null;
  // W5-1: a report counts the rewrites it covered (the newest one it read, 0136), not those stored before it was written:
  // 0 right after a report, 1 after the next rewrite. A report that read none counts every rewrite; unknown: its time.
  const report = input.report;
  const since = report === null ? null
    : report.covered === undefined ? Date.parse(report.writtenAt)
      : report.covered === null ? Number.NEGATIVE_INFINITY : Date.parse(report.covered.recordedAt);
  const count = paths.filter((path) => path.history.some((rewrite) => "rewritten_at" in rewrite
    && (since === null || Date.parse(rewrite.rewritten_at) > since))).length;
  const parsed = AnswerPathRewritesSchema.safeParse({
    paths, changed_since: { count, since_report_version: input.report?.version ?? null }
  });
  return parsed.success ? parsed.data : null;
}

/* ----------------------------------------------------------------- a dig's own answer */

/**
 * A dig's `dig`: its parent, the path its picks are on (null: they hang under the main question, which no rewrite
 * changes), the places it was dug at, its level, its picks with who wrote each, and its rewrite as the parent's path
 * history serves it (null before its turn). Null when it is no dig of the new model (no picks kept) or makes no shape.
 */
export function serveDig(input: Readonly<{
  parentRunId: string;
  positionRef: string | null;
  places: readonly string[];
  level: number | null;
  picks: readonly StoredDigPick[];
  rewrite: PathRewrite | null;
}>): AnswerDig | null {
  if (input.level === null) return null;
  const parsed = AnswerDigSchema.safeParse({
    parent_run_id: input.parentRunId,
    position_ref: input.positionRef,
    places: [...input.places],
    level: input.level,
    picks: input.picks.map((pick) => ({ kind: pick.kind, place: pick.place, text: pick.text, by: pick.author })),
    rewrite: input.rewrite
  });
  return parsed.success ? parsed.data : null;
}

/* ----------------------------------------------------------------- what would change the answer now */

/**
 * A person's own debate's `open_now` and `dug_cards`, from what its answer already serves: each path's newest rewrite that carries a
 * dig's result (its narrower open point, under that path), each main-answer version written for a dig under the main question that
 * added a path (the card it took, and its narrower open point, under the path it made), and the cards under the main question (the
 * objections, "o:<n>" in the answer's order, and what would change the answer, "w") that no dig took. Nothing when no dig has given
 * back a result yet: the answer then reads as before, and the first answer's "what would change it" stands. Pure.
 */
export function debateOpenNowOf(input: Readonly<{
  pathRewrites: AnswerPathRewrites | undefined;
  mainAnswer: AnswerMainAnswer | undefined;
  /** What would change the answer as the map shows it (the story's line); null: none. */
  change: string | null;
  objections: readonly string[];
  /** What the notebook of the answer in force says is argued: a dig from the answer's own list settled it, and a narrower point with those words on that path is open no more. */
  argued?: readonly Readonly<{ path_id: string | null; text: string }>[];
}>): Readonly<{ open_now?: OpenNow; dug_cards?: DugCard[] }> {
  // Every result on each path, from a dig's own rewrite of it or from the main-answer version a card dig under the main question wrote
  // for the path it added: the NEWEST decides what is open there (a newer dig that left nothing open closes an older point). A rewrite or
  // version stored without a result decides nothing, so an older point stays until a newer result says otherwise.
  type Result = Readonly<{ at: number; still_open: Readonly<{ text: string; would_settle: string }> | null }>;
  const newest = new Map<string, Result>();
  const note = (under: string, at: number, open: Result["still_open"]) => {
    const known = newest.get(under);
    if (known === undefined || at >= known.at) newest.set(under, { at, still_open: open });
  };
  for (const path of input.pathRewrites?.paths ?? []) {
    for (const rewrite of path.history) {
      if (!("result" in rewrite) || rewrite.result === undefined) continue;
      note(path.position_ref, Date.parse(rewrite.rewritten_at), rewrite.still_open ?? null);
    }
  }
  const dug = new Map<string, DugCard>();
  for (const version of input.mainAnswer?.history ?? []) {
    const result = version.dig_result;
    if (result === undefined) continue;
    if (result.place !== null) dug.set(result.place, { place: result.place, result: result.result });
    note(version.position_ref, Date.parse(version.updated_at), result.still_open ?? null);
  }
  if (newest.size === 0) return {};
  const isArgued = (under: string, text: string): boolean => input.argued?.some((entry) => entry.path_id === under && entry.text.trim() === text.trim()) === true;
  const stillOpen = [...newest].flatMap(([under, { still_open: open }]) => open === null || isArgued(under, open.text) ? [] : [{ under, still_open: open }]);
  const cards = [...input.objections.map((text, index) => ({ place: `o:${String(index)}`, text })),
    ...(input.change === null ? [] : [{ place: "w", text: input.change }])];
  return Object.freeze({ open_now: openNowOf({ stillOpen, cards, dugPlaces: new Set(dug.keys()) }),
    ...(dug.size === 0 ? {} : { dug_cards: [...dug.values()] }) });
}
