import { DIG_LEVEL_MAX, DIG_SUGGESTIONS_WATCH_MS, webRanOnFree, type Answer, type PathRewrite } from "@debateai/contract";
import { selectionForChange } from "./changes.js";
import { rewriteByDig } from "./mapModel.js";
import { isSameCompanyRewrite, restsOnSameCompanyOnly } from "./sameCompanyDig.js";
import type { V4Change, V4Map, V4Path, V4Selection } from "./types.js";

/*
 * V4 screen review, owner picks of 3 Nov 2026 (docs/research/2026-11-03-v4-ux-review/OWNER-PICKS-2026-11-03.md):
 * - journey-f17 / wait-f4: one ready moment for the answer, a dig and the report (a small note, the tab title, one line
 *   for screen readers, focus kept, a dot on that place until opened, kept with the account).
 * - wait-f15 / map-f21: the first arrival of the answer, and the short answer being finished, are never news; only digs
 *   and rewrites that land after the person has seen the map are.
 * - journey-f10 / dig-f3: "What your digs did", one name and one set of sentences: Corrected, Added to, Confirmed (the
 *   three result tags of journey-f11), and the win sentence "Confirmed: the answer holds."
 * - dig-f1: the main answer rewritten after a dig is news at the question, and the last stop of the tour.
 * - dig-f19 / map-f17: the paths changed since the report, named, with no count.
 * - map-f19: "Since you last looked", from the last visit the account keeps (migration 0131).
 * Everything here is worked out by code from what the page already reads; nothing is kept in the browser.
 */

/**
 * journey-f11: the three result tags a dig gives a path, and UNCHANGED: the dig changed nothing, and "Confirmed" may not be said of it (one
 * company wrote the debate, or only the writer's own company agreed with what the dig found): only that the path did not change.
 */
export const DIG_RESULTS = ["CORRECTED", "ADDED_TO", "CONFIRMED", "UNCHANGED"] as const;
export type DigResult = (typeof DIG_RESULTS)[number];

type FinishedRewrite = Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }>;

function isFinished(rewrite: PathRewrite): rewrite is FinishedRewrite {
  return rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION";
}

/**
 * What a finished rewrite made of its path: CONFIRMED when the dig changed nothing, CORRECTED when it changed where the
 * path landed, ADDED_TO when it changed the path but not where it landed. Null while it is written, or when it failed. `oneCompany`: one
 * company wrote the path or the dig (`isSameCompanyRewrite`), so nothing says that it is confirmed.
 */
export function digResultOf(rewrite: PathRewrite, oneCompany = false): DigResult | null {
  if (!isFinished(rewrite)) return null;
  if (!rewrite.changed) return oneCompany || restsOnSameCompanyOnly(rewrite) ? "UNCHANGED" : "CONFIRMED";
  return rewrite.fate_before !== rewrite.text.fate ? "CORRECTED" : "ADDED_TO";
}

export type PathResult = Readonly<{ path: V4Path; result: DigResult }>;

/** Each path a dig settled, with what its newest finished rewrite made of it, in the map's order (each position once). */
export function pathResults(map: V4Map): readonly PathResult[] {
  const seen = new Set<string>();
  const results: PathResult[] = [];
  for (const path of map.paths) {
    const key = path.positionRef ?? path.id;
    if (seen.has(key)) continue;
    const newest = (path.rewrites?.history ?? []).filter(isFinished).at(-1);
    if (newest === undefined) continue;
    seen.add(key);
    results.push({ path, result: digResultOf(newest, isSameCompanyRewrite(path, newest))! });
  }
  return results;
}

/** The win sentence's moment: every path a dig settled held as it was, so the answer holds. */
export function answerHolds(results: readonly PathResult[]): boolean {
  return results.length > 0 && results.every((entry) => entry.result === "CONFIRMED");
}

// ── What is news ────────────────────────────────────────────────────────────────────────────────────────────────

/** dig-f1: the item that stands for the main answer in the page's snapshot (never kept by the account: 0131's ids are digs, paths, open questions and points). */
export const MAIN_ANSWER_PREFIX = "main:";

/** dig-f1: the main answer's item (its current version), or none when the answer has no main answer part. */
export function mainAnswerItems(answer: Answer | null | undefined): Readonly<Record<string, string>> {
  const main = answer?.main_answer;
  if (answer === null || answer === undefined || main === undefined) return {};
  return { [`${MAIN_ANSWER_PREFIX}${answer.answer_id}`]: main.current === null ? "none" : `v${main.current.version}` };
}

/** dig-f1: a change is being written into the main answer, so the page keeps reading it (every 15 s). */
export function mainAnswerWriting(answer: Answer | null | undefined): boolean {
  return answer?.main_answer?.writing === true;
}

/**
 * Until when a dig's own page keeps reading its answer for the AI's suggestions on the dig's own paths, in epoch milliseconds. They
 * are asked only once the dig's rewrite is stored, so they can land after the page read the finished rewrite. The server says when
 * some may still arrive (`dig.suggestions_pending`); they come within DIG_SUGGESTIONS_WATCH_MS of the rewrite, so the watch ends
 * there even if the server never says they are in. Null when there is nothing to watch for: none pending, the rewrite not finished,
 * or a dig on Free or at the deepest level, which get no AI suggestions.
 */
export function digSuggestionsWatchUntil(answer: Answer | null | undefined): number | null {
  const dig = answer?.dig;
  if (dig === undefined || dig.suggestions_pending !== true || dig.level >= DIG_LEVEL_MAX || webRanOnFree(answer?.web)) return null;
  const rewrite = dig.rewrite;
  if (rewrite === null || !isFinished(rewrite)) return null;
  const at = Date.parse(rewrite.rewritten_at);
  return Number.isNaN(at) ? null : at + DIG_SUGGESTIONS_WATCH_MS;
}

/** True while the first answer is still arriving or has just finished arriving: its short answer is being written, or that state just changed. */
export function firstAnswerArriving(before: V4Map["storyState"] | null, now: V4Map["storyState"]): boolean {
  return before === "WRITING" || now === "WRITING" || (before !== null && before !== now);
}

/**
 * wait-f15 / map-f21: while the first answer arrives (the short answer written, the paths filling in), what it changes is
 * the person's first sight of it, never news. Only digs (finishing, failing, rewriting) and the main answer's rewrite are.
 */
export function laterNewsOnly(changes: readonly V4Change[]): readonly V4Change[] {
  return changes.filter((change) => change.id.startsWith("dig:") || change.id.startsWith(MAIN_ANSWER_PREFIX));
}

/** dig-f1: the question itself (the main answer at the top) is the tour's last stop; the other stops keep their order. */
export function rootLast(stops: readonly V4Selection[]): readonly V4Selection[] {
  return stops.includes("root") ? [...stops.filter((stop) => stop !== "root"), "root"] : stops;
}

/** The places these changes are at, each once, in the order they came, the question itself last (RULES-11: a stop is a place). */
export function stopsOfChanges(map: V4Map, changes: readonly V4Change[]): readonly V4Selection[] {
  const stops: V4Selection[] = [];
  for (const change of changes) {
    const stop = selectionForChange(map, change);
    if (!stops.includes(stop)) stops.push(stop);
  }
  return rootLast(stops);
}

/** The words of a dig that has finished one way or another (lib/v4/changes.ts digWord). */
const FINISHED_DIG_WORDS: ReadonlySet<string> = new Set(["DONE", "FAILED", "CHANGED", "NO_CHANGE", "REWRITE_FAILED"]);

/** journey-f17: the news that is a ready moment of its own: a dig finished (one way or another), or the main answer rewritten. */
export function readyNewsOf(changes: readonly V4Change[]): readonly V4Change[] {
  return changes.filter((change) => change.id.startsWith(MAIN_ANSWER_PREFIX)
    || (change.id.startsWith("dig:") && FINISHED_DIG_WORDS.has(change.now)));
}

/**
 * dig-f3: the finished-dig notice speaks as a result. One dig: what it made of its path ("Done: “…” changed." or "…
 * holds."), only that it finished when nothing may say that the path holds (UNCHANGED), or that it didn't finish; several: "Done: your digs
 * finished."; the main answer alone: "The answer was updated."; anything else (a dig started from another page): "Something new on the map."
 */
export type NewsHeadline =
  | Readonly<{ kind: "CHANGED" | "HOLDS"; path: V4Path }>
  | Readonly<{ kind: "FAILED"; path: V4Path | null }>
  | Readonly<{ kind: "MANY" | "ONE_DONE" | "ANSWER" | "OTHER" }>;

export function newsHeadlineOf(map: V4Map, changes: readonly V4Change[]): NewsHeadline {
  const finished = new Map<string, V4Change>();
  for (const change of changes) {
    if (change.id.startsWith("dig:") && FINISHED_DIG_WORDS.has(change.now)) finished.set(change.id, change);
  }
  if (finished.size >= 2) return { kind: "MANY" };
  const only = [...finished.values()][0];
  if (only !== undefined) {
    const rewritten = rewriteByDig(map, only.id.slice("dig:".length));
    if (only.now === "FAILED" || only.now === "REWRITE_FAILED") return { kind: "FAILED", path: rewritten?.path ?? null };
    const result = rewritten === null ? null : digResultOf(rewritten.rewrite, isSameCompanyRewrite(rewritten.path, rewritten.rewrite));
    if (rewritten === null || result === null || result === "UNCHANGED") return { kind: "ONE_DONE" };
    return { kind: result === "CONFIRMED" ? "HOLDS" : "CHANGED", path: rewritten.path };
  }
  if (changes.some((change) => change.id.startsWith(MAIN_ANSWER_PREFIX))) return { kind: "ANSWER" };
  return { kind: "OTHER" };
}

/**
 * map-f19: what a dig made of each path since the account's last visit (only the news that visit gave), by path id.
 * A path a later dig settled again shows the newest result.
 */
export function sinceLastLookedOf(map: V4Map, visitChanges: readonly V4Change[]): ReadonlyMap<string, DigResult> {
  const results = new Map<string, DigResult>();
  for (const change of visitChanges) {
    if (!change.id.startsWith("dig:") || (change.now !== "CHANGED" && change.now !== "NO_CHANGE")) continue;
    const rewritten = rewriteByDig(map, change.id.slice("dig:".length));
    if (rewritten === null) continue;
    const newest = (rewritten.path.rewrites?.history ?? []).filter(isFinished).at(-1);
    const result = newest === undefined ? null : digResultOf(newest, isSameCompanyRewrite(rewritten.path, newest));
    if (result !== null) results.set(rewritten.path.id, result);
  }
  return results;
}

// ── "Seen" kept with the account ────────────────────────────────────────────────────────────────────────────────

/** journey-f17: the items of these changes whose place (never the question itself) the person has not opened. */
export function unseenIdsOf(map: V4Map, changes: readonly V4Change[], opened: ReadonlySet<string>): ReadonlySet<string> {
  const unseen = new Set<string>();
  for (const change of changes) {
    const stop = selectionForChange(map, change);
    if (stop !== "root" && !opened.has(stop)) unseen.add(change.id);
  }
  return unseen;
}

/**
 * journey-f17: whether a ready place was seen is kept with the account, in the last visit it already keeps (0131): the
 * map as shown now, except that an item whose news the person has not opened yet keeps the word the account had (or
 * stays out when it had none). The next visit, on any device, still tells that news and still marks its place, until
 * the person opens it.
 */
export function visitItemsToKeep(
  now: Readonly<Record<string, string>>,
  account: Readonly<Record<string, string>>,
  unseen: ReadonlySet<string>
): Readonly<Record<string, string>> {
  const kept: Record<string, string> = {};
  for (const [id, word] of Object.entries(now)) {
    if (!unseen.has(id)) {
      kept[id] = word;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(account, id)) kept[id] = account[id]!;
  }
  return kept;
}

// ── The report is older than the map ────────────────────────────────────────────────────────────────────────────

/** The times of a path's finished rewrites (changed or not), and of those that changed it. */
function rewriteTimes(path: V4Path): Readonly<{ finished: readonly number[]; changed: readonly number[] }> {
  const finished: number[] = [];
  const changed: number[] = [];
  for (const rewrite of path.rewrites?.history ?? []) {
    if (!isFinished(rewrite)) continue;
    const time = Date.parse(rewrite.rewritten_at);
    if (Number.isNaN(time)) continue;
    finished.push(time);
    if (rewrite.changed) changed.push(time);
  }
  return { finished, changed };
}

/**
 * dig-f19 / map-f17: the paths a dig changed since the latest report, named, in the map's order. The server says whether
 * the map moved on since that report (`changed_since`, with its count, which is never shown). None before any report:
 * since the 31 Oct ruling the main answer updates itself after each change.
 *
 * Which paths, from the same read as the count (item 21, the start step's hand-over of 9 Nov). The server counts the paths
 * with a finished rewrite (a confirmation too) after its cut: the newest rewrite the report read when it started (0136),
 * which can be before the version was written, so a rewrite that finished while the version was being written counts.
 * Those are the `count` paths whose newest finished rewrite is newest, and the cut lies after the next path's. Of them,
 * the box names the ones a dig changed after that point (never one it only confirmed). A cut at the version's
 * written time named none of them in that case; one at its `closed_at` alone would name a path the report waited for
 * and read.
 *
 * The review of 9 Nov: the count alone cannot tell, on a path it counts for a later confirmation, whether an older change
 * came after the cut. The counted version's `closed_at` (when it was asked for) is a floor: it reads every rewrite that
 * finished before it starts, so a change before then is in it. `versions` are the investigation read's (useMapReport);
 * without the counted one, the count alone decides.
 */
export function pathsChangedSinceReport(map: V4Map,
  versions: readonly Readonly<{ report_version: number; closed_at: string }>[] = []): readonly V4Path[] {
  const since = map.changedSince ?? null;
  if (since === null || since.since_report_version === null || since.count === 0) return [];
  const seen = new Set<string>();
  const rewritten: { path: V4Path; newest: number; changed: readonly number[]; order: number }[] = [];
  for (const [order, path] of map.paths.entries()) {
    const key = path.positionRef ?? path.id;
    const times = rewriteTimes(path);
    if (times.finished.length === 0 || seen.has(key)) continue;
    seen.add(key);
    rewritten.push({ path, newest: Math.max(...times.finished), changed: times.changed, order });
  }
  rewritten.sort((a, b) => b.newest - a.newest);
  const asked = versions.find((version) => version.report_version === since.since_report_version);
  const floor = asked === undefined ? Number.NaN : Date.parse(asked.closed_at);
  const cut = Math.max(rewritten[since.count]?.newest ?? Number.NEGATIVE_INFINITY, Number.isNaN(floor) ? Number.NEGATIVE_INFINITY : floor);
  return rewritten.slice(0, since.count)
    .filter((entry) => entry.changed.some((time) => time > cut))
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.path);
}
