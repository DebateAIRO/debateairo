import {
  ACCOUNT_MEMORY_LIMITS, DIG_LEVEL_MAX, FREE_DIG_PICKS_MAX, PUBLIC_OPEN_POINT_PLACE, ReadingLevelSchema, openPointPathOf, parseEndGamePlace, type Answer, type AnswerLength, type AskParent,
  type CorrectedEndGame, type DepthParams, type DigPick, type EndGame, type EndGamePlace, type PathId, type PublicDebate, type ReadingLevel
} from "@debateai/contract";
import { openQuestionTextsOf, type OpenQuestionHolder } from "./open-question-picks.js";

/**
 * Plan 2026-10-30 dig-model revision, task W3-2 — A DIG'S ADMISSION, before anything is charged.
 *
 * `POST /v1/asks` with a `parent` is a dig of the parent debate. Before the question check (which costs a site call) and
 * before the room, in this order:
 *  1. Free combines at most FREE_DIG_PICKS_MAX picks (owner answer Q19) — no read needed.
 *  2. The parent is the person's: `PostgresDigModelRepository.readDigLevel` answers null otherwise (the closed 404).
 *  3. The parent is above the deepest level: a parent at DIG_LEVEL_MAX (10) cannot be dug, 409 DIG_TOO_DEEP. This is
 *     the dig level, how many digs sit above a debate; it is not how far one debate's argument tree grows.
 *  4. Every pick, and every place the dig names, is on ONE path of the parent's map (owner Q-D1): a dig only combines
 *     picks from the same path. Where a place hangs is read from the parent's story the way the map reads it
 *     (apps/ui/lib/v4/mapModel.ts): "path:<id>" is that path; "open:<id>", the narrower point a dig left open on it, is
 *     that path too; "p:<node>" is every story path whose points include the
 *     node, or the question itself when none does (or there is no story yet); an objection ("o:<n>"), "w" and anything
 *     else hang under the question itself. The places must share one anchor.
 *     An open point of the answer ("eg:<version>:<index>") comes alone and is looked up in the answer in force: it hangs under the path it
 *     belongs to, or under the question itself when it belongs to none. Gone from there, it is refused in words of its own.
 * At start the dig's own row is already written, by the statement that created its run (the security review's F2, a dig
 * is never published: the submit marks the run, `digRun`, and 0171's patch of 0123's core.create_encrypted_run writes
 * identity.dig_run with it); then `joinAtStart` joins the dig to its parent's investigation through
 * `PostgresInvestigationRepository.join` (0134's join_investigation_nested, which writes 0131's dig link too and answers
 * TOO_DEEP itself under its locks). There are no search words: what is searched stays the planner's decision.
 *
 * W3-7: once the dig joined, `recordDigPicksAtStart` keeps what it was made of (0135, `PostgresDigPicksRepository`): the
 * path its places share (`digAnchorOf`, the one its path rewrite changes; none when they hang under the main question)
 * and each pick with who wrote it (`digPickAuthorOf`). The runner reads them back when the dig settles.
 */

/** The parent map's paths as the dig rule reads them: each path's id (the map's) and the points it holds. */
export type DigPathIndex = ReadonlyArray<Readonly<{ pathId: string; nodeRefs: readonly string[] }>>;

/**
 * An open point of the answer in force that a dig can start from: the version it stands in, the notebook entry behind it (null: none), the
 * path it belongs to (null: none, it hangs under the main question) and its words. The words never go into the dig's stored ask.
 */
export type OpenPoint = Readonly<{ version: string; ref: string | null; pathId: PathId | null; text: string }>;

/** How the place of an open point of the answer begins (the contract's `endGamePlaceOf`): no other place does. */
const END_GAME_PLACE = "eg:";
/** Whether anything the dig names, a place of its own or a pick's, is an open point of an answer. */
export const namesOpenPoint = (asked: Pick<AskParent, "places" | "picks">): boolean =>
  [...asked.places, ...(asked.picks ?? []).map((pick) => pick.place)].some((place) => place.startsWith(END_GAME_PLACE));

/**
 * Whether anything the dig names is an open point by the server's own name for it ("op:<digest of its words>"). Only the server makes such a
 * name, from the page: from outside it is taken from nobody, whoever asks and whatever it digests to.
 */
export const namesServerMadePlace = (asked: Readonly<{ places: readonly string[]; picks?: AskParent["picks"] }>): boolean =>
  [...asked.places, ...(asked.picks ?? []).map((pick) => pick.place)].some((place) => PUBLIC_OPEN_POINT_PLACE.test(place));

/** The one resolver: the open point at `place` in `endGame`, the answer of `version`. Null: another version, no such item, or one no dig starts from. */
export function openPointAt(endGame: EndGame, version: string, place: EndGamePlace): OpenPoint | null {
  const item = place.version === version ? endGame.open[place.index] : undefined;
  // The contract holds `path_id` to the form of a path's id; only its type says string.
  return item?.dig === undefined ? null : Object.freeze({ version, ref: item.dig.ref, pathId: item.dig.path_id as PathId | null, text: item.text });
}

/**
 * The narrower point an earlier dig left open on a path ("open:<path>") as the answer in force lists it: the item with that very text on that
 * path. Null when it lists none, or when the answer has no such list.
 */
export function openPointOnPath(answer: Pick<Answer, "end_game" | "end_game_version" | "open_now">, pathId: string): OpenPoint | null {
  const left = answer.open_now?.find((item) => item.kind === "STILL_OPEN" && item.under === pathId);
  if (left === undefined || answer.end_game === undefined || answer.end_game_version === undefined) return null;
  const index = answer.end_game.open.findIndex((item) => item.text === left.text && item.dig?.path_id === pathId);
  return openPointAt(answer.end_game, answer.end_game_version, { version: answer.end_game_version, index });
}

/** The words of every point an end game shows as open: none from one staff corrected, nor a point the debate settled and the answer leaves out. */
export const openTextsOf = (endGame: EndGame | CorrectedEndGame | null | undefined): ReadonlySet<string> =>
  new Set(endGame === null || endGame === undefined || "corrected" in endGame ? [] : endGame.open.flatMap((item) => (item.mark === "SETTLED_LEFT_OUT" ? [] : [item.text])));

/**
 * The end game, stage 2 (Rulings 139, 140, 197): the owner's own page of their PUBLISHED debate, each open point on its side. A point the public
 * page's own answer shows too, found by its words, keeps `dig` as it is: its dig is public. Any other, and every point once staff corrected
 * that page or it shows no end game, gains `only_you`: its dig is seen by the person alone. A page that holds a private dig of its author
 * (`holdsPrivateDig`) has no public side at all. "UNREAD", where that or the public page could not be told: no point keeps `dig` for that
 * moment, so nothing is ever offered on a side that was guessed.
 */
export function digSidesOf(own: EndGame, publicEndGame: EndGame | CorrectedEndGame | null, holdsPrivateDig: boolean | "UNREAD"): EndGame {
  const shown = openTextsOf(publicEndGame);
  return { ...own, open: own.open.map((item) => {
    if (item.dig === undefined) return item;
    if (holdsPrivateDig === "UNREAD") {
      const { dig: _dig, ...rest } = item;
      return rest;
    }
    return holdsPrivateDig || !shown.has(item.text) ? { ...item, dig: { ...item.dig, only_you: true as const } } : item;
  }) };
}

/** Which side a dig on an open point of the person's own published debate takes. NOT_ASKED: no such place, or the debate is not public. */
export type OpenPointSide = "PUBLIC" | "ONLY_YOU" | "GONE" | "UNREAD" | "NO_PAGE" | "NOT_ASKED";
/**
 * That side for one place, as `digSidesOf` tells it, worked out at the ask and at the brief from the store and the page as anyone reads it. GONE:
 * the answer in force has no such point. UNREAD: it has, and its side cannot be told now. NO_PAGE (`publicPage` null): it has, and the page is not
 * there to be read, now or later.
 */
export function openPointSideOf(own: EndGame | null, version: string, publicPage: PublicDebate | "UNREAD" | null, place: EndGamePlace, holdsPrivateDig: boolean | "UNREAD"): OpenPointSide {
  const point = own === null ? null : openPointAt(own, version, place);
  if (point === null) return "GONE";
  if (holdsPrivateDig === "UNREAD") return "UNREAD";
  if (holdsPrivateDig) return "ONLY_YOU";
  if (publicPage === "UNREAD") return "UNREAD";
  if (publicPage === null) return "NO_PAGE";
  return openTextsOf(publicPage.end_game).has(point.text) ? "PUBLIC" : "ONLY_YOU";
}

/**
 * The path a dig is about when all it names, its places and its picks', is the narrower point left open there ("open:<path>"); else null. A view
 * of the person's own at that place is a question of its own, never that point.
 */
export function openPointPathDug(parent: AskParent): string | null {
  if (parent.picks?.some((pick) => pick.kind === "OWN_VIEW") === true) return null;
  const [place, ...others] = new Set([...parent.places, ...(parent.picks ?? []).map((pick) => pick.place)]);
  return place === undefined || others.length > 0 ? null : openPointPathOf(place);
}

export interface DigAdmissionPorts {
  /** The parent's level (0 when it is in no investigation); null when it is not this account's. */
  readDigLevel(ownerRef: string, runId: string): Promise<number | null>;
  /** The parent's story paths; null when the parent has no story (yet). */
  readPathIndex?(ownerRef: string, parentRunId: string): Promise<DigPathIndex | null>;
  /**
   * The end game, stage 1: whether the first debate the dig digs into has an end game (its parts' names), so the expected figure plans the
   * answer written again (`ExpectedQuestion.rootResult`). `parentRunId`: the dig's own parent, or the first debate of a public page. Absent:
   * never said (none planned).
   */
  readDigRootHasEndGame?(parentRunId: string): Promise<boolean>;
  /** The open point of the parent's answer in force at that place (`openPointAt`), from the store. Absent, or null: every such place is gone. */
  readOpenPoint?(ownerRef: string, runId: string, place: EndGamePlace): Promise<OpenPoint | null>;
}

export type DigAdmission =
  /** `positionRef`: the path of the parent's map the dig's places share (`digAnchorOf`); null: the main question itself. */
  /** `openPoint`: the open point of the answer the dig starts from; absent for every other place. */
  | Readonly<{ kind: "ADMIT"; parentLevel: number; positionRef: string | null; openPoint?: OpenPoint }>
  | Readonly<{ kind: "NOT_FOUND" }>
  | Readonly<{ kind: "TOO_DEEP" }>
  /**
   * The request is not one the page sends: more picks than Free combines, or picks from more than one path. Or the page is older than the answer:
   * the open point it names is not there any more.
   */
  | Readonly<{ kind: "MALFORMED"; reason: "FREE_PICKS_OVER" | "PICKS_NOT_ON_ONE_PATH" | "OPEN_POINT_GONE" }>;

/** What a place hangs under on the parent's map: path ids, or the question itself. */
const QUESTION = "\u0000question";

/**
 * The paths a story lists, with the map's ids: a position argued by two paths names the second "<ref>#2", the third
 * "<ref>#3", exactly as the map does (mapModel.ts `storyPaths`).
 */
export function digPathIndexOf(paths: ReadonlyArray<Readonly<{ position_ref: string; node_refs: readonly string[] }>>): DigPathIndex {
  const seen = new Map<string, number>();
  return Object.freeze(paths.map((path) => {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    return Object.freeze({ pathId: times === 1 ? path.position_ref : `${path.position_ref}#${times}`, nodeRefs: Object.freeze([...path.node_refs]) });
  }));
}

function anchorsOf(place: string, index: DigPathIndex | null): ReadonlySet<string> {
  if (place.startsWith("path:")) return new Set([place.slice("path:".length)]);
  // A narrower point a dig left open ("open:<path ref>") hangs under that path: its dig lands as a dig on the path.
  const openUnder = openPointPathOf(place);
  if (openUnder !== null) return new Set([openUnder]);
  if (place.startsWith("p:") && index !== null) {
    const node = place.slice("p:".length);
    const paths = index.filter((path) => path.nodeRefs.includes(node)).map((path) => path.pathId);
    if (paths.length > 0) return new Set(paths);
  }
  return new Set([QUESTION]);
}

/** The anchors every place of the dig (its own places and each pick's) shares; null when it names no place. */
function sharedAnchorsOf(parent: AskParent, index: DigPathIndex | null): ReadonlySet<string> | null {
  const places = [...parent.places, ...(parent.picks ?? []).map((pick) => pick.place)];
  let shared: ReadonlySet<string> | null = null;
  for (const place of places) {
    const anchors = anchorsOf(place, index);
    const before: ReadonlySet<string> | null = shared;
    shared = before === null ? new Set(anchors) : new Set([...before].filter((anchor: string) => anchors.has(anchor)));
    if (shared.size === 0) return shared;
  }
  return shared;
}

/** Owner Q-D1: every place of the dig (its own places and each pick's) shares one anchor on the parent's map. */
export function digPicksOnOnePath(parent: AskParent, index: DigPathIndex | null): boolean {
  const shared = sharedAnchorsOf(parent, index);
  return shared === null || shared.size > 0;
}

/**
 * W3-7: the one path of the parent's map a dig rewrites, the map's path id: the path every place shares, the first in the
 * story's order when a point the dig names is on two. Null when its places hang under the main question itself (no path
 * to rewrite), or when it names none.
 */
export function digAnchorOf(parent: AskParent, index: DigPathIndex | null): string | null {
  const shared = sharedAnchorsOf(parent, index);
  if (shared === null || shared.size === 0 || shared.has(QUESTION)) return null;
  const ordered = [...(index ?? []).map((path) => path.pathId).filter((pathId) => shared.has(pathId)),
    ...[...shared].filter((pathId) => !(index ?? []).some((path) => path.pathId === pathId)).sort()];
  return ordered[0] ?? null;
}

/** The contract's DIG_PICK_AUTHORS. */
export type DigPickAuthor = "AI_SUGGESTION" | "PERSON_EDITED" | "PERSON_OWN_VIEW";

/**
 * W3-7: who wrote a pick. The person's own view is theirs. A chosen suggestion is the AI's only when its text is the stored
 * suggestion's, word for word (both trimmed, as the contract keeps them); otherwise the person edited it. With no stored
 * suggestion to compare with, the text is what the person sent, and it is never passed off as an AI's: PERSON_EDITED.
 */
export function digPickAuthorOf(pick: DigPick, storedSuggestionText: string | null): DigPickAuthor {
  if (pick.kind === "OWN_VIEW") return "PERSON_OWN_VIEW";
  return storedSuggestionText !== null && storedSuggestionText.trim() === pick.text.trim() ? "AI_SUGGESTION" : "PERSON_EDITED";
}

/** Task 75d: the answer length each reading level picks, as the V4 pages ask it (apps/ui/lib/v4/askConfig.ts). */
const ANSWER_LENGTH_BY_LEVEL: Readonly<Record<ReadingLevel, AnswerLength>> = Object.freeze({
  plain: "short",
  background: "standard",
  expert: "detailed"
});

/**
 * V4 start step, Task 75c (owner answer Q15, 5 Nov: the level "should propagate throughout the whole debate and shouldn't be
 * changed"): a dig is written at its parent debate's reading level, whatever the request names (another is ignored, never
 * refused). `parent` is the parent's stored depth_params: its level replaces the asked one, and a parent asked without one (or
 * with a stored value that is not a level) gives the dig none, the default as today. Null (the parent could not be read): the
 * asked params stay as they are. Task 75d: an asked answer length becomes the one the parent's level picks (below).
 */
export function digDepthParamsAtParentLevel(asked: DepthParams, parent: Readonly<Record<string, unknown>> | null): DepthParams {
  if (parent === null) return asked;
  const level = ReadingLevelSchema.safeParse(parent.readingLevel);
  const { readingLevel: _asked, answerLength, ...rest } = asked;
  // Task 75d (owner's second-round answers: "every dig is stored and priced at its debate's level"): the length a price counts is
  // the one the debate's level picks, whatever length the request names; a debate without a level reads as Plain words. A request
  // that names no length (no length switch in force) gets none.
  const length = answerLength === undefined ? {} : { answerLength: ANSWER_LENGTH_BY_LEVEL[level.success ? level.data : "plain"] };
  return Object.freeze(level.success ? { ...rest, ...length, readingLevel: level.data } : { ...rest, ...length });
}

/** The dig's checks, cheapest first; nothing is written and nothing charged. */
export async function admitDig(input: Readonly<{ ownerRef: string; parent: AskParent; free: boolean }>,
  ports: DigAdmissionPorts): Promise<DigAdmission> {
  if (input.free && (input.parent.picks?.length ?? 0) > FREE_DIG_PICKS_MAX) {
    return Object.freeze({ kind: "MALFORMED" as const, reason: "FREE_PICKS_OVER" as const });
  }
  const level = await ports.readDigLevel(input.ownerRef, input.parent.parent_run_id);
  if (level === null) return Object.freeze({ kind: "NOT_FOUND" as const });
  if (level >= DIG_LEVEL_MAX) return Object.freeze({ kind: "TOO_DEEP" as const });
  const picks = input.parent.picks ?? [];
  if (namesOpenPoint(input.parent)) {
    if (picks.length > 0 || input.parent.places.length !== 1) return Object.freeze({ kind: "MALFORMED" as const, reason: "PICKS_NOT_ON_ONE_PATH" as const });
    const place = parseEndGamePlace(input.parent.places[0]!);
    const openPoint = place === null ? null : await ports.readOpenPoint?.(input.ownerRef, input.parent.parent_run_id, place) ?? null;
    return openPoint === null ? Object.freeze({ kind: "MALFORMED" as const, reason: "OPEN_POINT_GONE" as const })
      : Object.freeze({ kind: "ADMIT" as const, parentLevel: level, positionRef: openPoint.pathId, openPoint });
  }
  const index = ports.readPathIndex === undefined ? null : await ports.readPathIndex(input.ownerRef, input.parent.parent_run_id);
  if (!digPicksOnOnePath(input.parent, index)) {
    return Object.freeze({ kind: "MALFORMED" as const, reason: "PICKS_NOT_ON_ONE_PATH" as const });
  }
  return Object.freeze({ kind: "ADMIT" as const, parentLevel: level, positionRef: digAnchorOf(input.parent, index) });
}

export type DigJoinOutcome = "JOINED" | "ALREADY" | "NOT_OWNED" | "CLOSED" | "CONFLICT" | "TOO_DEEP";
export interface DigJoinPort {
  join(input: Readonly<{ ownerRef: string; parentRunId: string; childRunId: string; places: readonly string[];
    mode: "quick" | "thorough" }>): Promise<Readonly<{ outcome: DigJoinOutcome; investigationId: string | null; digLevel: number | null }>>;
  /** 0133's reopen_investigation: a closed investigation opens again (its earlier report versions are kept). */
  reopen(ownerRef: string, investigationId: string): Promise<"REOPENED" | "ALREADY_OPEN" | "NOT_OWNED">;
}

/**
 * At start (the dig's run exists, started or waiting in line, and its own row is written): the dig joins its parent's
 * investigation, and its dig link is written with it. Its places are the dig's own and its picks', each once, in order.
 * A join that does not take (two quick clicks raced past level 10, the parent closed, erased or changed hands
 * meanwhile) leaves the run as it is, out of the investigation and a dig all the same by its own row; the line names
 * only the outcome code, never the question. Its link is then the page's own after-start call's (POST
 * /v1/runs/{id}/dig-links), which asks the same of both debates as the join. The link's places are the dig's own, or (a
 * page that names none) its picks', each once, at most the link's 16. Digging into a CLOSED investigation (after "Write
 * my report") reopens it first, then joins: a new dig always belongs to its parent's investigation, at any level.
 *
 * `anchor`: the path the admission found the dig on. An open point of the answer is written with that path beside it, once, here: its place
 * names nothing any more once a newer answer is in force, and the page then still finds the dig under its path. Every other place says its
 * path itself, and is written as it was sent.
 */
export async function joinAtStart(input: Readonly<{ ownerRef: string; parent: AskParent; childRunId: string; anchor?: string | null }>,
  port: DigJoinPort, log: (line: string) => void = (line) => console.error(line)): Promise<DigJoinOutcome> {
  const named = input.parent.places.length > 0 ? input.parent.places : (input.parent.picks ?? []).map((pick) => pick.place);
  const path = input.anchor != null && named.length === 1 && named[0]!.startsWith(END_GAME_PLACE) ? [`path:${input.anchor}`] : [];
  const places = [...new Set([...named, ...path])].slice(0, ACCOUNT_MEMORY_LIMITS.digPlacesMax);
  const join = () => port.join({ ownerRef: input.ownerRef, parentRunId: input.parent.parent_run_id, childRunId: input.childRunId,
    places, mode: input.parent.mode });
  let joined = await join();
  if (joined.outcome === "CLOSED" && joined.investigationId !== null
    && await port.reopen(input.ownerRef, joined.investigationId) !== "NOT_OWNED") {
    joined = await join();
  }
  if (joined.outcome !== "JOINED" && joined.outcome !== "ALREADY") {
    log(JSON.stringify({ kind: "DEBATEAI_DIG_JOIN", code: `DIG_JOIN_${joined.outcome}` }));
  }
  return joined.outcome;
}

/** W3-7: 0135's picks writer (`PostgresDigPicksRepository.record`). */
export interface DigPicksPort {
  record(input: Readonly<{ ownerRef: string; runId: string; parentRunId: string; positionRef: string | null;
    picks: readonly Readonly<{ kind: DigPick["kind"]; suggestionId: string | null; place: string; author: DigPickAuthor; text: string }>[] }>):
    Promise<"RECORDED" | "ALREADY" | "NOT_OWNED" | "NOT_A_DIG" | "NOT_SEALED">;
}
/** The text of a dig suggestion the parent offers (W4-3), or null when it offers none under that id. */
export type DigSuggestionTextReader = (ownerRef: string, parentRunId: string, suggestionId: string) => Promise<string | null>;

/**
 * A suggestion's text as the parent's answer serves it, whichever path offers it; null when none has that id.
 * V4 start step, Task 55 (the page's contract, Task 62): on a path debate a "+ N more to explore" item is offered too; a pick of
 * one names the item's `more_id` as its suggestion (and its place), and its text is the item's question.
 * An open question of the debate is offered too (./open-question-picks.ts); `change`: the story's line on what would change the answer,
 * which the answer itself does not hold.
 */
export type DigSuggestionSource = OpenQuestionHolder & Readonly<{ web?: Readonly<{ paths: readonly Readonly<{ suggestions: readonly Readonly<{
  suggestion_id: string; text: string }>[] }>[] }> | undefined;
  branches?: Readonly<{ more: readonly Readonly<{ more_id: string; question: string }>[] }> | undefined }>;
export function digSuggestionTextOf(answer: DigSuggestionSource | null, suggestionId: string, change: string | null = null): string | null {
  for (const path of answer?.web?.paths ?? []) {
    const found = path.suggestions.find((suggestion) => suggestion.suggestion_id === suggestionId);
    if (found !== undefined) return found.text;
  }
  const more = answer?.branches?.more.find((item) => item.more_id === suggestionId)?.question;
  return more ?? (answer === null ? null : openQuestionTextsOf(answer, change).get(suggestionId) ?? null);
}

/**
 * W4-3: the reader the asks route hands `recordDigPicksAtStart`: what was offered is what the parent's answer serves, the one
 * place every kind of suggestion is worked out or opened (the same read the map page made). Read once per dig, however many
 * picks it has. An answer that cannot be read compares with nothing, so every pick reads as the person's: never passed off as
 * an AI's, and the dig's picks are still kept. `readChange`: the story's line on what would change the answer, read only for a pick of
 * that card; a story that cannot be read offers no such card.
 */
export function digSuggestionTextFromAnswer<Source extends DigSuggestionSource>(readAnswer: (parentRunId: string) => Promise<Source | null>,
  readChange?: (answer: Source) => Promise<string | null>): DigSuggestionTextReader {
  const read = new Map<string, Promise<Source | null>>();
  return async (_ownerRef, parentRunId, suggestionId) => {
    if (!read.has(parentRunId)) read.set(parentRunId, readAnswer(parentRunId).catch(() => null));
    const answer = await read.get(parentRunId)!;
    const change = suggestionId !== "w" || answer === null || readChange === undefined ? null : await readChange(answer).catch(() => null);
    return digSuggestionTextOf(answer, suggestionId, change);
  };
}

/**
 * W3-7: once the dig joined its parent's investigation (JOINED or ALREADY), what it was made of is kept once (0135), each
 * pick's text sealed under the dig's run key by the store. Never throws: a write that does not take, or fails, leaves the
 * run as it is (its rewrite then has no picks to read, and the dig gets its story) and is one code line, never a pick.
 */
export async function recordDigPicksAtStart(input: Readonly<{ ownerRef: string; parent: AskParent; childRunId: string;
  positionRef: string | null }>, port: DigPicksPort, suggestionTextOf?: DigSuggestionTextReader,
log: (line: string) => void = (line) => console.error(line)): Promise<"RECORDED" | "ALREADY" | "NOT_OWNED" | "NOT_A_DIG" | "NOT_SEALED" | "FAILED"> {
  let outcome: Awaited<ReturnType<DigPicksPort["record"]>> | "FAILED";
  try {
    const picks = [];
    for (const pick of input.parent.picks ?? []) {
      const stored = pick.suggestion_id === null || suggestionTextOf === undefined ? null
        : await suggestionTextOf(input.ownerRef, input.parent.parent_run_id, pick.suggestion_id);
      picks.push(Object.freeze({ kind: pick.kind, suggestionId: pick.suggestion_id, place: pick.place, author: digPickAuthorOf(pick, stored),
        text: pick.text }));
    }
    outcome = await port.record({ ownerRef: input.ownerRef, runId: input.childRunId, parentRunId: input.parent.parent_run_id,
      positionRef: input.positionRef, picks });
  } catch {
    outcome = "FAILED";
  }
  if (outcome !== "RECORDED" && outcome !== "ALREADY") log(JSON.stringify({ kind: "DEBATEAI_DIG_PICKS", code: `DIG_PICKS_${outcome}` }));
  return outcome;
}
