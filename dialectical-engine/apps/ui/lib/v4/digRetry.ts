import type { StartPaths } from "@debateai/contract";
import { sameItemText } from "./askText.js";
import { findOpenQuestion } from "./mapModel.js";
import { PATH_PLAN_LIMITS } from "./pathPlan.js";
import { openPick, pointNodeOf, suggestionPick } from "./suggestions.js";
import { briefPlaceOf } from "./digBriefPlace.js";
import type { DigBriefChoice, DigLink, DigMode, DigTarget, DigView, PendingDig, V4DigPick, V4Map } from "./types.js";

/*
 * Owner review 3 Nov 2026 (dig-f12, wait-f18): a dig that did not finish is not a dead end. Its panel offers "Try this dig
 * again", which digs the same picks with the same Quick/Thorough choice through the usual Undo window (nothing is sent
 * before it ends). After a second failure of the same dig the panel says "This keeps failing…" instead.
 *
 * The same picks: a dig started in this visit is remembered exactly as it was sent (in memory only, like the dig links of
 * this visit: never in the browser's storage). A dig from another visit or device is rebuilt from what its link keeps (its
 * places and the texts it dug) against the map: an open question by its place, a suggestion of its path by its text, and
 * any other text as the person's own view at that path; it is offered only when it would ask exactly what the failed run
 * asked (else nothing is offered). Server need (track report): the dig's picks on its run read or its dig-link record, so
 * any dig can be tried again exactly as sent.
 */

/** What a failed dig's panel offers. */
export type DigRetry =
  /**
   * "Try this dig again": this target, with this mode (null: unknown, the page's own choice then). V4 start step, Task 79
   * review: `paths`, the paths a path debate's dig went with (DIG_PICKS), sent again with it; absent, none were sent or known.
   * V4 start step, Task 57i (the owner's answer of 7 Nov afternoon, "Continue the same dig"): `continues`, the dig's own run read
   * says it can continue where it stopped, so the press continues THAT dig (its run, its place and id on the map) instead of
   * sending a new one; `target` and `mode` then only name it in the Undo note. Absent: a fresh dig, as before.
   */
  | Readonly<{ kind: "OFFER"; target: DigTarget; mode: DigMode | null; paths?: StartPaths; continues?: true; brief?: DigBriefChoice;
    /** The failed dig's own question, sent again word for word (a dig whose question cannot be written again from its places: one from its brief). */
    questionLine?: string }>
  /**
   * The same dig failed twice: "This keeps failing. Write your report…". V4 start step, Task 57m (owner 8 Nov: "We should stop after 2
   * continues that fail"): `afterContinues`, its own run read says two continues of it failed again (`keeps_failing`), so the line says we
   * are looking into it; nothing more is offered either way (no Continue, no fresh dig: "he clearly cannot"). Migration 0261: `ended`, the
   * team ended it, so the line says it cannot continue and nothing was taken from the quota; no tick.
   */
  | Readonly<{ kind: "KEEPS_FAILING"; afterContinues?: true; ended?: true }>
  /** A later try of the same dig is running or done: nothing more is offered here. */
  | Readonly<{ kind: "RETRIED" }>
  /** It had more cards than one dig now looks into, each a path of its own: no try of it can start, so the panel says to tick again. */
  | Readonly<{ kind: "TOO_MANY_CARDS" }>
  /** Not a failed dig, or its picks are no longer on the map. */
  | Readonly<{ kind: "NONE" }>;

const NONE: DigRetry = Object.freeze({ kind: "NONE" });
const RETRIED: DigRetry = Object.freeze({ kind: "RETRIED" });
const TOO_MANY_CARDS: DigRetry = Object.freeze({ kind: "TOO_MANY_CARDS" });
const KEEPS_FAILING: DigRetry = Object.freeze({ kind: "KEEPS_FAILING" });
const KEEPS_FAILING_AFTER_CONTINUES: DigRetry = Object.freeze({ kind: "KEEPS_FAILING", afterContinues: true });
const ENDED: DigRetry = Object.freeze({ kind: "KEEPS_FAILING", ended: true });

/** A dig as sent, remembered for this visit (Task 79 review: with the paths it went with, when it sent any). */
export type SentDig = Readonly<{ target: DigTarget; mode: DigMode; paths?: StartPaths; brief?: DigBriefChoice; questionLine?: string }>;

function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** The places a later dig of the same map, running or done, looked into since `dig`. */
export function dugSince(dig: DigView, digs: readonly DigView[]): ReadonlySet<string> {
  const at = digs.findIndex((other) => other.link.childRunId === dig.link.childRunId);
  return new Set(digs.slice(at + 1).filter((other) => other.state !== "FAILED").flatMap((other) => other.link.openQuestionIds));
}

/**
 * The dig a finished dig of open questions makes when it is dug again: those still on the map, a path each, as the same cards ticked again
 * are; null when none is. More than one dig may look into (`most`): together one path, as that dig had. `apart`: each card is a dig of its
 * own there and adds one path, once, so the cards a later dig looked into are left out.
 */
export function digAgainTarget(dig: DigView, digs: readonly DigView[], map: V4Map, apart: boolean, most: number): DigTarget | null {
  const gone: ReadonlySet<string> = apart ? dugSince(dig, digs) : new Set();
  const questions = dig.link.openQuestionIds.flatMap((id) => (gone.has(id) ? [] : findOpenQuestion(map, id) ?? []));
  if (questions.length === 0) return null;
  return questions.length === 1 || questions.length > most ? Object.freeze({ kind: "open", questions })
    : Object.freeze({ kind: "picks", path: null, picks: questions.map(openPick) });
}

/** Whether two digs dug the same: the same earlier debate, the same places (in any order) and the same texts (in order). */
export function sameDig(a: DigLink, b: DigLink): boolean {
  if (a.parentRunId.toLowerCase() !== b.parentRunId.toLowerCase()) return false;
  const places = (link: DigLink) => [...new Set(link.openQuestionIds)].sort().join("\u0000");
  const texts = (link: DigLink) => link.questions.map(oneLine).filter((text) => text.length > 0);
  const left = texts(a);
  const right = texts(b);
  return places(a) === places(b) && left.length === right.length && left.every((text, index) => text === right[index]);
}

/**
 * The dig `link` made, rebuilt against `map` (another visit's dig): null when a place it dug is no longer on the map, or it
 * names no text. Open questions are found by their place; at a path, each text is an open question of it, else one of
 * its suggestions as written, else the person's own view.
 */
export function rebuildDigTarget(link: DigLink, map: V4Map): DigTarget | null {
  const named = link.questions.map(oneLine).filter((text) => text.length > 0);
  if (named.length === 0) return null;
  const pathPlaces = link.openQuestionIds.filter((place) => place.startsWith("path:"));
  const placed = link.openQuestionIds.filter((place) => !place.startsWith("path:")).map((place) => findOpenQuestion(map, place));
  const questions = placed.filter((question): question is NonNullable<typeof question> => question !== null);
  if (pathPlaces.length === 0) {
    // Open questions only: every place must still be an open question of this map, one per text.
    if (questions.length !== placed.length || questions.length !== named.length) return null;
    // Several are a path each, as the same cards ticked again are; one is dug as itself.
    return questions.length === 1 ? Object.freeze({ kind: "open", questions }) : Object.freeze({ kind: "picks", path: null, picks: questions.map(openPick) });
  }
  // At a path, a place may also be where a suggestion rests (a point that is not open): only the path must be there.
  const pathId = pathPlaces[0]!.slice("path:".length);
  const path = map.paths.find((candidate) => candidate.id === pathId);
  if (path === undefined) return null;
  // A dig found again by its question's text names the path's line first, before its picks.
  const texts = named.length > 1 && sameItemText(named[0]!, path.line) ? named.slice(1) : named;
  // The whole path: its one text is the path's own line.
  if (questions.length === 0 && texts.length === 1 && sameItemText(texts[0]!, path.line)) return Object.freeze({ kind: "path", path });
  const picks = texts.map((text, index): V4DigPick => {
    const open = questions.find((question) => sameItemText(text, question.text));
    if (open !== undefined) return openPick(open);
    const suggestion = (path.suggestions ?? []).find((candidate) => sameItemText(text, candidate.text));
    if (suggestion !== undefined) return suggestionPick(path.id, suggestion);
    // Its own key, so sending it never takes a pick of the person's current choice off the tray.
    return Object.freeze({ kind: "OWN_VIEW", key: `retry:${link.childRunId}:${index}`, group: path.id, text });
  });
  // The point first and then only angles that rest on it: what the point's own button sends, dug as that point again.
  const [first, ...rest] = picks;
  const node = first?.kind === "OPEN" ? pointNodeOf(first.question) : null;
  const ofPoint = node !== null && rest.length > 0 && rest.every((pick) => pick.kind === "SUGGESTION" && pick.suggestion.points?.includes(node) === true);
  return Object.freeze({ kind: "picks", path, picks, ...(ofPoint ? { ofPoint: true as const } : {}) });
}

/**
 * What the panel of `dig` offers (`digs`: every dig of this map, oldest first, as the page lists them). A later try of the
 * same dig that has not failed means it was tried again; two failures of the same dig mean it keeps failing. A dig sent in
 * this visit is tried again exactly as sent; one rebuilt from its link only when `asksTheSame` says the rebuilt dig would
 * ask exactly what the failed one asked (the page compares the question it would send with the failed run's own).
 */
export function digRetryOf(dig: DigView, digs: readonly DigView[], map: V4Map, sent: SentDig | null,
  asksTheSame: (target: DigTarget) => boolean): DigRetry {
  if (dig.state !== "FAILED") return NONE;
  const at = digs.findIndex((other) => other.link.childRunId === dig.link.childRunId);
  const same = digs.filter((other) => sameDig(other.link, dig.link));
  const later = at === -1 ? [] : digs.slice(at + 1).filter((other) => sameDig(other.link, dig.link));
  if (later.some((other) => other.state !== "FAILED")) return RETRIED;
  // 0261: the team ended it: nothing more is offered, and it says so.
  if (dig.ended === true) return ENDED;
  // Task 57m: two continues of it failed again: nothing more is offered.
  if (dig.keepsFailing === true) return KEEPS_FAILING_AFTER_CONTINUES;
  if (same.filter((other) => other.state === "FAILED").length >= 2) return KEEPS_FAILING;
  // Task 57i: a dig the server can continue is continued, never asked again.
  const continues = dig.continuable === true ? { continues: true as const } : {};
  if (sent !== null) {
    // A dig started from its brief is tried again with the same question.
    return Object.freeze({ kind: "OFFER", target: sent.target, mode: sent.mode, ...(sent.paths === undefined ? {} : { paths: sent.paths }),
      ...(sent.brief === undefined ? {} : { brief: sent.brief }), ...(sent.questionLine === undefined ? {} : { questionLine: sent.questionLine }), ...continues });
  }
  const target = rebuildDigTarget(dig.link, map);
  if (target === null) return NONE;
  // Continuing asks nothing again, so the rebuilt target only has to name the dig; a fresh dig must ask exactly the same.
  if (dig.continuable === true || asksTheSame(target)) return Object.freeze({ kind: "OFFER", target, mode: dig.link.mode, ...continues });
  // A dig of one point whose question is not the one its place would write (a dig started from its brief): its place is still on the
  // map and its own question is known, so it is asked again with that very question, its own words and carried lines kept. A dig of
  // several picks that cannot be rebuilt exactly still offers nothing: its picks would not go as they went.
  const own = dig.questionLine?.trim() ?? "";
  return own.length === 0 || briefPlaceOf(target) === null ? NONE : Object.freeze({ kind: "OFFER", target, mode: dig.link.mode, questionLine: own });
}

/**
 * What is offered when the dig goes again as one dig: nothing to press when it would need more paths than a dig looks into. A dig that
 * continues starts nothing new, and one whose cards were linked goes with the paths it had.
 */
export function asOneDig(retry: DigRetry): DigRetry {
  if (retry.kind !== "OFFER" || retry.continues === true || retry.target.kind !== "picks") return retry;
  const paths = (retry.brief?.paths ?? retry.paths)?.paths.length ?? retry.target.picks.length;
  return paths > PATH_PLAN_LIMITS.pathsMax ? TOO_MANY_CARDS : retry;
}

/** The pending dig a retry makes: the same target, mode and paths (Task 79 review), through the usual Undo window. */
export function retryPending(offer: Extract<DigRetry, { kind: "OFFER" }>, mode: DigMode, now: number, undoMs: number): PendingDig {
  return Object.freeze({ target: offer.target, mode, sendsAt: now + undoMs, ...(offer.paths === undefined ? {} : { paths: offer.paths }),
    ...(offer.brief === undefined ? {} : { brief: offer.brief }), ...(offer.questionLine === undefined ? {} : { questionLine: offer.questionLine }) });
}
