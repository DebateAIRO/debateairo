import {
  type PublicDigCalls,
  ContractHttpError, DIG_FREE_PICKS_MAX, DIG_PICKS_ONE_PATH, DIG_TOO_DEEP, openQuestionPickOf, PUBLIC_OPEN_POINT_PLACE, PublicDigParentSchema, publicAddedPathPlaceOf, publicAddedPathRefOf, publicDigCheckedPoints, StartPathsSchema,
  type ContractClient, type DigSuggestion, type PublicContribution, type PublicDigCheckedPoint, type PublicDigSource, type PublicDebate, type PublicDigParent, type PublicReportVersion, type StartPaths, type StoryFate
} from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { throughSignIn } from "../signInAgain.js";
import { t, type MessageCatalog } from "../i18n/translate.js";
import { digLanguageOf, digQuestion } from "./askText.js";
import { publicDigCauseKey, publicDigRefusalCauseOf } from "./digPageChange.js";
import { digResultViewOf, type V4DigResultView } from "./digResult.js";
import { limitLine, limitLineWhileReportWaits, reportWaitLine, type MoneyLine } from "./money.js";
import type { CardTaken } from "./severalDigs.js";
import { sourceTargets } from "./sourceCodes.js";
import { openPick, ownViewPick, publicParentOf, suggestionPick } from "./suggestions.js";
import { TRUST_WORDS, type DigBriefChoice, type DigMode, type DigTarget, type TrustCounts, type V4OpenQuestion, type V4Path } from "./types.js";
import type { AskRoom } from "../billing/room.js";

/*
 * Decisions 13, 16 and 22 of 31 Oct: what a public page shows of the contributions made since its snapshot, and what its Dig and Report presses send.
 * The snapshot itself never changes: each path is read here at its newest text, oldest contribution first (the order the API serves them, and the order
 * apps/api/src/public-tree.ts publicMaterialOf reads them for the runner, so the page and the AIs read the same text). Nothing here carries a run id.
 */

/**
 * The kinds of place a path can be added from: the cards under the main question (what would change the answer, an objection, a path left out
 * before Start), and an open point of the answer that belongs to no path.
 */
export const PUBLIC_ADDED_FROM = ["wouldChange", "objection", "leftOut", "openPoint"] as const;
export type PublicAddedFrom = typeof PUBLIC_ADDED_FROM[number];

/** The kind of place an added path's reference names (the contract's "w", "o:<n>", "more-<id>" or "op:<32 signs>"); null for any other reference. */
export function publicAddedFromOf(ref: string): PublicAddedFrom | null {
  const place = publicAddedPathPlaceOf(ref);
  if (place === null) return null;
  if (PUBLIC_OPEN_POINT_PLACE.test(place)) return "openPoint";
  return place === "w" ? "wouldChange" : place.startsWith("o:") ? "objection" : "leftOut";
}

/**
 * Who added to a path and when; `contributor` null once the name went: the page says "a contributor". `from`: this addition added the path
 * itself, dug from that kind of place; absent on every other addition.
 */
export type PublicAddition = Readonly<{ contributor: string | null; on: string; whatChanged: readonly string[]; from?: PublicAddedFrom;
  /** It added the path from this many cards linked into one; absent: from the one card `from` names, or no path was added. */
  cards?: number;
  /** The contribution's reference (`update_ref`), when it has one: a person's private copy names its own rows by it. */
  ref?: string;
  /** The places (from 0) of `whatChanged` the contribution's author edited (`authorEdits`); absent when none. */
  whatChangedEdited?: readonly number[] }>;

/**
 * Which of a path's texts on the page its author edited (`authorEdits`): its line and summary (from the newest contribution on it), what
 * that contribution settled and the point it left open (with its newest result), and, on a dig's own path, its line and the places (from
 * 0) of its points. Absent when none: the page marks nothing.
 */
export type PublicPathEdits = Readonly<{ line?: true; summary?: true; settled?: true; stillOpen?: true; points?: readonly number[] }>;

/**
 * The texts of a contribution its author edited, by the pointer the contribution names them with: those its owner sent in their own
 * words after the check refused the dig and the check then allowed (`PublicContribution.edited`, by AUTHOR). A text the check's own
 * proposed version gave (by CHECK) is not the author's and is not marked.
 */
export function authorEdits(contribution: Pick<PublicContribution, "edited">): ReadonlySet<string> {
  return new Set((contribution.edited ?? []).filter((mark) => mark.by === "AUTHOR").map((mark) => mark.pointer));
}

/** A path's edits from a set of pointers, under `prefix` (the contribution's own texts: "", a dig path's: "dig_paths/<i>/"); null when none. */
function pathEditsOf(edits: ReadonlySet<string>, prefix: string, withResult: boolean): PublicPathEdits | null {
  const points = [...edits].flatMap((pointer) => {
    const place = pointer.startsWith(`${prefix}points/`) ? Number.parseInt(pointer.slice(prefix.length + "points/".length), 10) : Number.NaN;
    return Number.isInteger(place) ? [place] : [];
  }).sort((a, b) => a - b);
  const found: PublicPathEdits = {
    ...(edits.has(`${prefix}line`) ? { line: true as const } : {}),
    ...(prefix === "" && edits.has("summary") ? { summary: true as const } : {}),
    ...(withResult && edits.has("settled") ? { settled: true as const } : {}),
    ...(withResult && (edits.has("still_open/text") || edits.has("still_open/would_settle")) ? { stillOpen: true as const } : {}),
    ...(points.length === 0 ? {} : { points })
  };
  return Object.keys(found).length === 0 ? null : found;
}

export type PublicPathView = {
  ref: string;
  /** `PublicDigParent.dig_ref` of a dig on this path: null on the debate's own paths, the contribution's reference under a dig. */
  digRef: string | null;
  canDig: boolean;
  line: string;
  fate: StoryFate;
  /** V4 start step (Task 63): a path debate's path name, the title chosen before Start; null on every other path (an R22 debate's, a dig's). */
  title: string | null;
  /**
   * Task 63: the person's own words on this path, each once, never shown as AI text: a path they added or rewrote is theirs whole (its title,
   * then its question), and every view they wrote into a path is theirs (the API's rule, apps/api/src/start-paths-at-ask.ts storedPathOf).
   */
  ownWords: readonly string[];
  /** The newest contribution's own text about the path; null while none changed it. */
  summary: string | null;
  points: readonly string[];
  /** On a dig's own path, the checked extracts its points cite, each under the code the points write ("S1-22"); this dig's alone. Empty elsewhere. */
  sources: readonly PublicDigSource[];
  /**
   * On a dig's own path, its points checked against the page their locator names, each by its place (from 1) and that page's code, a
   * page of `sources` that cites it (`publicDigCheckedPoints`): the page marks them as a first debate's checked point is marked, with that
   * page alone. Absent or empty: none is marked.
   */
  checked?: readonly PublicDigCheckedPoint[];
  /** Newest first. */
  additions: PublicAddition[];
  digs: PublicDigView[];
  /**
   * Not a path: a card under the main question (what would change the answer, an objection), which a dig adds one new path from. `ref` is the
   * card's place on the map ("w", "o:<n>"), its line the card's text. Absent on every path.
   */
  card?: Readonly<{ place: string; kind: "WOULD_CHANGE" | "OBJECTION" }>;
  /**
   * Not a path: a still-argued point under one of the debate's paths, dug on its own. `ref` is the point's place on the map ("p:<node>"), its
   * line the point's text, `path` the position the point belongs to. Absent on every path.
   */
  point?: Readonly<{ place: string; path: string;
    /** The path's own line now: a dig on the point rewrites that whole path, so its outcome is read against this line. */
    pathLine: string }>;
  /** What the newest dig that rewrote or added this path gave back (its own rewrite's result); absent when none carries one. */
  result?: V4DigResultView;
  /** Which of the texts above its author edited; absent when none (`PublicPathEdits`). */
  edited?: PublicPathEdits;
  /** Migration 0260: the text the path shows now is a dig's own rewrite served with no check; absent when it was checked. */
  notChecked?: true;
  /** The text the path shows now came from a dig one company's AIs wrote (its contribution's `one_company`): no fate word calls it sure. */
  textOneCompany?: true;
  /**
   * On a dig's own path: that dig was written by one company's AIs (its contribution's `one_company`): no point of it is marked checked,
   * and a page only one AI read says so. Absent: several companies, a copy kept before the mark, or not a dig's path.
   */
  oneCompany?: true;
};

/**
 * A card under the main question as the dig box takes it: what would change the answer or an objection, by its place on the map, its line the
 * card's text. Null for any other open question (a still-argued point is dug on its path).
 */
export function publicCardView(question: V4OpenQuestion): PublicPathView | null {
  if (question.pathId !== null || (question.kind !== "WOULD_CHANGE" && question.kind !== "OBJECTION") || publicAddedPathRefOf(question.id) === null) return null;
  return { ref: question.id, digRef: null, canDig: true, line: question.text, fate: "SET_ASIDE", title: null, ownWords: [], summary: null, points: [], sources: [],
    additions: [], digs: [], card: { place: question.id, kind: question.kind } };
}

/**
 * A still-argued point under a path as the dig box takes it: the point's place on the map, its line the point's text, and the position it
 * belongs to. Null for any other open question.
 */
export function publicPointView(question: V4OpenQuestion, path: Readonly<{ ref: string; line: string }>): PublicPathView | null {
  if (question.kind !== "STILL_ARGUED" || question.pathId === null || !question.id.startsWith("p:")) return null;
  return { ref: question.id, digRef: null, canDig: true, line: question.text, fate: "SET_ASIDE", title: null, ownWords: [], summary: null, points: [], sources: [],
    additions: [], digs: [], point: { place: question.id, path: path.ref, pathLine: path.line } };
}

/**
 * A narrower point a dig left open under one of the page's own paths, as the dig box takes it: a point dug at the place the read names for
 * it ("open:<path ref>"), so its brief and its dig are about this point and the dig lands on its path. `ref` is the point's id on the map, so
 * the way back after signing in opens it again. Null when the read names no place for it.
 */
export function publicStillOpenView(question: V4OpenQuestion, path: Readonly<{ ref: string; line: string }>): PublicPathView | null {
  const place = question.stillOpen?.place;
  if (place === undefined || question.pathId === null) return null;
  return { ref: question.id, digRef: null, canDig: true, line: question.text, fate: "SET_ASIDE", title: null, ownWords: [], summary: null, points: [], sources: [],
    additions: [], digs: [], point: { place, path: path.ref, pathLine: path.line } };
}

/** The path a dig added from this card under the main question, when the page shows it (its reference names the card); null otherwise. */
export function publicCardPathOf(debate: PublicDebate, place: string): string | null {
  const ref = publicAddedPathRefOf(place);
  return ref !== null && (debate.contributions ?? []).some((contribution) => contribution.added_path === true && contribution.position_ref === ref) ? ref : null;
}

/**
 * The scope of a dig path's Sources list: its dig and its path, so the same code in another dig (each starts again at S1-1), or on another path
 * of this dig, names another item.
 */
export const digSourceScope = (path: Pick<PublicPathView, "digRef" | "ref">): string => `${path.digRef ?? "page"}-${path.ref}`;

/** Each code a dig path's list holds, to its item's id: the codes in its points that link to the list. */
export function digSourceTargets(path: Pick<PublicPathView, "digRef" | "ref" | "sources">): ReadonlyMap<string, string> {
  return sourceTargets(digSourceScope(path), path.sources.map((source) => source.extract_id));
}

/** An allowed dig on a path, with its own paths. */
/** A dig on the page: its reference, its own paths, and its own AI calls as the page's newest copy of it counted them (null: none kept). */
export type PublicDigView = { ref: string | null; paths: PublicPathView[]; calls: PublicDigCalls | null };

function digPathView(path: NonNullable<PublicContribution["dig_paths"]>[number], digRef: string | null, basis: PublicContribution["basis"],
  edited: PublicPathEdits | null = null, oneCompany = false): PublicPathView {
  // A contribution whose result rests on reasoning alone marks none of its points, whatever its paths say; nor does a dig of one company,
  // whose points no AI of another company checked (a checked point reads "Sure").
  const checked = oneCompany ? [] : publicDigCheckedPoints(path, basis);
  return { ref: path.position_ref, digRef, canDig: digRef !== null, line: path.line, fate: path.fate, title: null, ownWords: [], summary: null, points: path.points,
    sources: path.sources ?? [], ...(checked.length === 0 ? {} : { checked }), additions: [], digs: [], ...(edited === null ? {} : { edited }),
    ...(oneCompany ? { oneCompany: true as const } : {}) };
}

/** Task 63: a chosen path's title and the person's own words in it; none for a story path that is no chosen path. */
function branchWordsOf(debate: PublicDebate, ref: string): Pick<PublicPathView, "title" | "ownWords"> {
  const branch = debate.branches?.paths.find((path) => path.path_id === ref);
  if (branch === undefined) return { title: null, ownWords: [] };
  const theirs = branch.author === "PERSON_EDITED" || branch.author === "PERSON_OWN_VIEW" ? [branch.title, branch.question] : [];
  const views = branch.viewpoints.filter((viewpoint) => viewpoint.own).map((viewpoint) => viewpoint.question);
  return { title: branch.title, ownWords: [...new Set([...theirs, ...views])] };
}

/**
 * The debate's paths at their newest text, each with who added to it, and the digs under it with their own paths: the story's paths in their order,
 * then the paths digs added from cards under the main question, in the order they were added. A contribution on a path the page does not have is
 * left out. Empty for a snapshot with no story and no added path.
 */
export function publicPathViews(debate: PublicDebate): readonly PublicPathView[] {
  const paths: PublicPathView[] = (debate.story_short?.paths ?? []).map((path) => ({
    ref: path.position_ref, digRef: null, canDig: true, line: path.line, fate: path.fate, ...branchWordsOf(debate, path.position_ref), summary: null, points: [],
    sources: [], additions: [], digs: []
  }));
  const digs: PublicDigView[] = [];
  const pathOf = (ref: string): PublicPathView | null => paths.find((path) => path.ref === ref)
    ?? digs.flatMap((dig) => dig.paths).find((path) => path.ref === ref) ?? null;
  for (const contribution of debate.contributions ?? []) {
    // The first contribution on a card's reference adds its path beside the debate's own, which can be dug as they can.
    const from = contribution.added_path === true && pathOf(contribution.position_ref) === null ? publicAddedFromOf(contribution.position_ref) : null;
    if (from !== null) {
      paths.push({ ref: contribution.position_ref, digRef: null, canDig: true, line: contribution.line, fate: contribution.fate, title: null, ownWords: [], summary: null,
        points: [], sources: [], additions: [], digs: [] });
    }
    // A dig's own rewrite opens a dig, under the dig it was made on; a row that only moves a higher path's text opens none.
    const path = digs.find((dig) => dig.ref === contribution.on_ref)?.paths.find((own) => own.ref === contribution.position_ref) ?? pathOf(contribution.position_ref);
    if (path === null) continue;
    // The texts this contribution's author edited, marked where the page draws them.
    const edits = authorEdits(contribution);
    if (contribution.own_rewrite === true || (contribution.dig_paths?.length ?? 0) > 0) {
      const ref = contribution.update_ref ?? null;
      const dig: PublicDigView = { ref, paths: (contribution.dig_paths ?? []).map((own, at) => digPathView(own, ref, contribution.basis,
        pathEditsOf(edits, `dig_paths/${String(at)}/`, false), contribution.one_company === true)),
        calls: contribution.calls ?? null };
      digs.push(dig);
      path.digs.push(dig);
    }
    path.line = contribution.line;
    path.fate = contribution.fate;
    path.summary = contribution.summary;
    // The newest text the path shows says whether a second AI could not check it; a later contribution's text says for itself.
    if (contribution.not_checked === true) path.notChecked = true;
    else delete path.notChecked;
    if (contribution.one_company === true) path.textOneCompany = true;
    else delete path.textOneCompany;
    // A dig's own rewrite that kept its result gives the path its newer word; a row that only climbed from below keeps the one it had.
    const result = contribution.own_rewrite === true ? digResultViewOf(contribution) : null;
    // The line and summary are this contribution's; what was settled and left open go with the result the path shows.
    const kept = { ...(result === null && path.edited?.settled === true ? { settled: true as const } : {}),
      ...(result === null && path.edited?.stillOpen === true ? { stillOpen: true as const } : {}) };
    const edited = { ...kept, ...(pathEditsOf(edits, "", result !== null) ?? {}) };
    if (Object.keys(edited).length > 0) path.edited = edited;
    else delete path.edited;
    if (result !== null) path.result = result;
    const whatChangedEdited = contribution.what_changed.flatMap((_, at) => (edits.has(`what_changed/${String(at)}`) ? [at] : []));
    path.additions.unshift({ contributor: contribution.contributor, on: contribution.contributed_on, whatChanged: contribution.what_changed, ...(from === null ? {} : { from,
      ...joinedCount(contribution) }),
      ...(whatChangedEdited.length === 0 ? {} : { whatChangedEdited }), ...(contribution.update_ref === undefined ? {} : { ref: contribution.update_ref }) });
  }
  return paths;
}

/**
 * How many cards a path was put together from: the read's own count, which stays once its author's account is gone, else the cards it names.
 * Neither said, or fewer than two: no count.
 */
export function joinedCount(from: Readonly<{ joined_count?: number | undefined; joined_cards?: readonly string[] | undefined }>): Readonly<{ cards?: number }> {
  const count = from.joined_count ?? from.joined_cards?.length ?? 0;
  return count < 2 ? {} : { cards: count };
}

/** The name a page shows: a contributor's or a report writer's pseudonym, or "a contributor" once it went. */
export function contributorName(name: string | null, catalog: MessageCatalog): string {
  return name ?? t(catalog, "v4.public.aContributor");
}

/** Every report version, newest first (the API serves them oldest first). */
export function reportsNewestFirst(reports: readonly PublicReportVersion[] | undefined): readonly PublicReportVersion[] {
  return [...(reports ?? [])].sort((a, b) => b.report_version - a.report_version);
}

/**
 * What a dig on this path sends: the question built as a dig's question is on the V4 map (digQuestion, from the path's line and the person's own views under
 * the debate's question), and its `public_parent`. Owner screen review (public-f11, public-d2): a quick look unless the person chose Thorough (`mode`, paid
 * plans only: the caller sends Free's quick look), and the path's own suggestions the person tapped (`chips`) first, then their own views. `target` is the
 * dig as the site's one Undo list keeps it. Null when it would not pass the contract's shape: nothing is sent then.
 */
export function publicDigAsk(input: Readonly<{
  publicRef: string; question: string; path: Pick<PublicPathView, "ref" | "digRef" | "line" | "fate" | "card" | "point">; views: readonly string[]; catalog: MessageCatalog;
  locale: string; mode?: DigMode; chips?: readonly DigSuggestion[];
  /** The public debate's language (`PublicDebate.language`, null when not known); absent: the page's locale stands in for it. */
  language?: string | null;
  /** Started from its brief: the brief's question is the dig's (lib/v4/askText.ts digQuestion). */
  brief?: DigBriefChoice;
  /** Started from the path's brief: with nothing picked, the whole path is dug (its place alone), as the owner's map digs a whole path. */
  whole?: boolean;
}>): Readonly<{ questionLine: string; parent: PublicDigParent; target: DigTarget; startPaths?: StartPaths }> | null {
  const sent = publicDigAskOf(input);
  // How wide, one path for each candidate: the brief's signed candidates go as the dig's paths (DIG_PICKS), each the AI's.
  return sent === null || input.brief?.paths === undefined ? sent : { ...sent, startPaths: input.brief.paths };
}

function publicDigAskOf(input: Parameters<typeof publicDigAsk>[0]): Readonly<{ questionLine: string; parent: PublicDigParent; target: DigTarget }> | null {
  const { path } = input;
  if (path.card !== undefined) return publicCardDigAsk({ ...input, card: { place: path.card.place, kind: path.card.kind, text: path.line } });
  if (path.point !== undefined) return publicPointDigAsk({ ...input, point: { place: path.point.place, path: path.point.path, text: path.line }, digRef: path.digRef });
  const standIn: V4Path = { id: path.ref, fate: path.fate, line: path.line, points: [], counts: emptyTrustCounts(), unchecked: 0, open: [] };
  const chosen = (input.chips ?? []).map((suggestion) => suggestionPick(path.ref, suggestion));
  const views = input.views.map((view) => view.trim()).filter((view) => view.length > 0).map((view, serial) => ownViewPick(path.ref, view, serial));
  const picks = [...chosen, ...views];
  const language = digLanguageOf(input.language, input.locale);
  if (picks.length === 0) {
    if (input.whole !== true) return null;
    // The whole path, named by its place alone: the server reads the path from the page.
    const whole: DigTarget = { kind: "path", path: standIn };
    const parsed = PublicDigParentSchema.safeParse({ public_ref: input.publicRef, ...(path.digRef === null ? {} : { dig_ref: path.digRef }), places: [`path:${path.ref}`],
      mode: input.mode ?? "quick" });
    return parsed.success ? { questionLine: digQuestion(whole, input.question, input.catalog, language, input.brief), parent: parsed.data, target: whole } : null;
  }
  const target: DigTarget = { kind: "picks", path: standIn, picks };
  const parent = publicParentOf(input.publicRef, path.digRef, target, input.mode ?? "quick");
  return parent === null ? null
    : { questionLine: digQuestion(target, input.question, input.catalog, language, input.brief), parent, target };
}

/** The four trust counts at nought, for a stand-in path that only names a place. */
function emptyTrustCounts(): TrustCounts {
  return Object.fromEntries(TRUST_WORDS.map((word) => [word, 0])) as TrustCounts;
}

/**
 * What a dig on one still-argued point under a path sends: the point's place alone (the server finds its path from the page), and the
 * person's own views at that same place, if any. Its question names the point by its kind, as a dig of an open question does on the map,
 * or is the brief's. Null when it would not pass the contract's shape.
 */
export function publicPointDigAsk(input: Readonly<{
  publicRef: string; question: string; point: Readonly<{ place: string; path: string; text: string }>; digRef: string | null; views: readonly string[];
  catalog: MessageCatalog; locale: string; mode?: DigMode; language?: string | null; brief?: DigBriefChoice;
}>): Readonly<{ questionLine: string; parent: PublicDigParent; target: DigTarget }> | null {
  const { point } = input;
  const views = input.views.map((view) => view.trim()).filter((view) => view.length > 0);
  // The dig's place in the site's one Undo list is the point's own (`picks:<place>`), as a card's is.
  const standIn: V4Path = { id: point.place, fate: null, line: "", points: [], counts: emptyTrustCounts(), unchecked: 0, open: [] };
  const question: V4OpenQuestion = { id: point.place, kind: "STILL_ARGUED", text: point.text, star: false, pathId: point.path };
  const target: DigTarget = { kind: "picks", path: standIn, picks: [openPick(question), ...views.map((view, serial) => ownViewPick(point.place, view, serial))] };
  const parsed = PublicDigParentSchema.safeParse({ public_ref: input.publicRef, ...(input.digRef === null ? {} : { dig_ref: input.digRef }), places: [point.place],
    mode: input.mode ?? "quick", ...(views.length === 0 ? {} : { picks: views.map((text) => ({ kind: "OWN_VIEW", suggestion_id: null, place: point.place, text })) }) });
  return parsed.success
    ? { questionLine: digQuestion(target, input.question, input.catalog, digLanguageOf(input.language, input.locale), input.brief), parent: parsed.data, target }
    : null;
}

/**
 * What a dig on a card under the main question sends (what would change the answer, an objection): the card's place alone, and the person's
 * own views at that same place, if any (a card needs none: the card itself is what is dug). The server reads the card's text from the page and
 * adds one path named after the card. Its question names the card by its kind, then the views, as a dig of open questions does on the map.
 * Null when it would not pass the contract's shape.
 */
export function publicCardDigAsk(input: Readonly<{
  publicRef: string; question: string; card: Readonly<{ place: string; kind: "WOULD_CHANGE" | "OBJECTION"; text: string }>; views: readonly string[];
  catalog: MessageCatalog; locale: string; mode?: DigMode;
  /** The public debate's language (`PublicDebate.language`, null when not known); absent: the page's locale stands in for it. */
  language?: string | null;
  /** Started from its brief: the brief's question is the dig's. */
  brief?: DigBriefChoice;
}>): Readonly<{ questionLine: string; parent: PublicDigParent; target: DigTarget }> | null {
  const { card } = input;
  const views = input.views.map((view) => view.trim()).filter((view) => view.length > 0);
  // The dig's place in the site's one Undo list is the card's own (`picks:<place>`); with no line of its own, the question names no path.
  const standIn: V4Path = { id: card.place, fate: null, line: "", points: [], counts: Object.fromEntries(TRUST_WORDS.map((word) => [word, 0])) as TrustCounts, unchecked: 0, open: [] };
  const question: V4OpenQuestion = { id: card.place, kind: card.kind, text: card.text, star: false, pathId: null };
  const target: DigTarget = { kind: "picks", path: standIn, picks: [openPick(question), ...views.map((view, serial) => ownViewPick(card.place, view, serial))] };
  const parsed = PublicDigParentSchema.safeParse({ public_ref: input.publicRef, places: [card.place], mode: input.mode ?? "quick",
    ...(views.length === 0 ? {} : { picks: views.map((text) => ({ kind: "OWN_VIEW", suggestion_id: null, place: card.place, text })) }) });
  return parsed.success
    ? { questionLine: digQuestion(target, input.question, input.catalog, digLanguageOf(input.language, input.locale), input.brief), parent: parsed.data, target }
    : null;
}

/** The order the site keeps linked cards in: what would change the answer, the objections by number, then the paths left out. The first names the path. */
export function byCardOrder(a: string, b: string): number {
  const rank = (place: string): number => (place === "w" ? -1 : place.startsWith("o:") ? Number(place.slice("o:".length)) : Number.POSITIVE_INFINITY);
  return rank(a) === rank(b) ? (a < b ? -1 : a > b ? 1 : 0) : rank(a) - rank(b);
}

/**
 * What a dig of several linked cards sends: every card's place, and each card as a pick in the page's own words, numbered in the cards'
 * order. The dig's one path (`path`) names them in the order its words were joined in (`members`, places): by that order the server knows
 * words the page joined from an AI's, which are never the person's. Null when it would not pass the contract's shape: nothing is sent then.
 */
export function publicLinkedDigAsk(input: Readonly<{
  publicRef: string; question: string; cards: readonly PublicPathView[]; path: Readonly<{ title: string; question: string; combine_ref?: string; members: readonly string[] }>;
  catalog: MessageCatalog; locale: string; mode: DigMode; language?: string | null;
}>): Readonly<{ questionLine: string; parent: PublicDigParent; target: DigTarget; startPaths: StartPaths }> | null {
  const cards = input.cards.flatMap(({ card, line }) => (card === undefined ? [] : [{ ...card, text: line }])).sort((a, b) => byCardOrder(a.place, b.place));
  const picks = cards.map((card) => openQuestionPickOf(card));
  const first = cards[0];
  if (first === undefined || cards.length < 2 || cards.length < input.cards.length || picks.includes(null)) return null;
  const standIn: V4Path = { id: first.place, fate: null, line: "", points: [], counts: emptyTrustCounts(), unchecked: 0, open: [] };
  const target: DigTarget = { kind: "picks", path: standIn,
    picks: cards.map((card) => openPick({ id: card.place, kind: card.kind, text: card.text, star: false, pathId: null })) };
  const parent = PublicDigParentSchema.safeParse({ public_ref: input.publicRef, places: cards.map((card) => card.place), mode: input.mode, picks });
  const members = input.path.members.map((place) => ({ pick_no: cards.findIndex((card) => card.place === place) + 1 }));
  const paths = StartPathsSchema.safeParse({ source: "DIG_PICKS", paths: [{ ...input.path, members }], width: 1, chosen_by: "PERSON" });
  return parent.success && paths.success
    ? { questionLine: digQuestion(target, input.question, input.catalog, digLanguageOf(input.language, input.locale)), parent: parent.data, target, startPaths: paths.data }
    : null;
}

/** A card's words as a sentence names it: without the full stop of their own. */
export const cardNamed = (line: string): string => line.trim().replace(/(?<![.])\.$/u, "");

const CARD_NAME_MAX = 72;
/** The same, cut at a word where it is long, for the bar and the notes at the foot of a phone, which have little room. */
export function cardNamedShort(line: string): string {
  const words = cardNamed(line).replace(/\s+/gu, " ");
  if (words.length <= CARD_NAME_MAX) return words;
  const at = words.lastIndexOf(" ", CARD_NAME_MAX - 1);
  return `${words.slice(0, at > CARD_NAME_MAX / 2 ? at : CARD_NAME_MAX - 1).replace(/[\s,;:.]+$/u, "")}…`;
}

/** Why a path of linked cards cannot be dug: which of them another dig took, how, and what to do about it. `card`: its words. */
export function linkedCardTakenWords(how: CardTaken, card: string, catalog: MessageCatalog): string {
  return t(catalog, how === "DUG" ? "v4.cards.linkedDug" : "v4.cards.linkedDigging", { card: cardNamed(card) });
}

/**
 * A refusal of a public page's dig in plain words: no level, no count, no code. Null: any other failure, which the ask's own handling says.
 * `reportWaits`: this debate's report waits for the reset too (publicReportWaitLine is not null, so a report already shows). A used-up
 * month's line then goes without "You can still write your report.", which would be untrue here (the start step's hand-over, 9 Nov; the
 * map does the same with limitLineWhileReportWaits). With no report shown the next press may be the debate's first report, which goes
 * ahead (owner Q20 B), so the line stays whole.
 */
export function publicDigRefusalWords(failure: unknown, catalog: MessageCatalog, room: AskRoom | null, locale: string,
  reportWaits = false): string | null {
  if (!(failure instanceof ContractHttpError)) return null;
  // The real reason, when the server names it; the general sentences below stand for a server from before the causes.
  const cause = publicDigRefusalCauseOf(failure);
  if (cause !== null) return t(catalog, publicDigCauseKey(cause));
  if (failure.status === 404) return t(catalog, "v4.public.refusal.notFound");
  if (failure.status === 400 && failure.serverCode === "PUBLIC_DIG_NEEDS_A_PATH") return t(catalog, "v4.public.refusal.needsAPath");
  if (failure.status === 400 && failure.serverCode === DIG_PICKS_ONE_PATH) return t(catalog, "v4.public.refusal.needsAPath");
  if (failure.status === 400 && failure.serverCode === DIG_FREE_PICKS_MAX) return t(catalog, "v4.public.refusal.freeMax");
  if (failure.status === 409 && failure.serverCode === DIG_TOO_DEEP) return t(catalog, "v4.public.refusal.tooDeep");
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DEBATE_REPORT_WRITING") return t(catalog, "v4.public.refusal.reportWriting");
  // One card under the main question adds one path: someone is digging it, or its path is on the page to be dug instead.
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DIG_CARD_DIGGING") return t(catalog, "v4.public.refusal.cardDigging");
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DIG_CARD_DUG") return t(catalog, "v4.public.refusal.cardDug");
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DEBATE_WAITS_FOR_RESET") {
    return reportWaits ? reportRefusedWords(catalog, room, locale) : usedUpWords(catalog, room, locale);
  }
  return null;
}

/**
 * A public debate's refusal of a dig the person started on their own map (a parent without `public_ref`), in plain words: the
 * server answered clearly, so the page must not say the outcome is unknown. Only what the server sends for a public debate is read
 * here: a named cause is only ever a public debate's, whatever its status; a 404 without one is left to the ask's own handling, since on a
 * private dig it means something else. Null: any other failure.
 */
export function ownMapPublicDigRefusalWords(failure: unknown, catalog: MessageCatalog, room: AskRoom | null, locale: string): string | null {
  if (!(failure instanceof ContractHttpError)) return null;
  const cause = publicDigRefusalCauseOf(failure);
  if (cause !== null) return t(catalog, publicDigCauseKey(cause));
  if (failure.status === 400 && failure.serverCode === "PUBLIC_DIG_NEEDS_A_PATH") return t(catalog, "v4.nest.publicQuestionNotYet");
  // The owner's map does not show the path a card's dig added: the public page does.
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DIG_CARD_DIGGING") return t(catalog, "v4.nest.publicCardDigging");
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DIG_CARD_DUG") return t(catalog, "v4.nest.publicCardDug");
  if (failure.status === 409 && failure.serverCode === "PUBLIC_DEBATE_WAITS_FOR_RESET") return usedUpWords(catalog, room, locale);
  return null;
}

/**
 * The site's plain line for a used-up limit, with its time when the room read knows it. public-f24 (owner's screen review,
 * 3 Nov): the same V4 line as every other V4 page, whichever server switch is in force (lib/v4/money.ts limitLine).
 */
export function usedUpWords(catalog: MessageCatalog, room: AskRoom | null, locale: string): string {
  const line = limitLine(room, locale);
  return line === null ? t(catalog, "v4.public.refusal.waitsForReset") : t(catalog, line.key, line.values);
}

/**
 * V4 start step, Task 56c (item public-f25; owner answer Q20 B): "Write a report" says when it can start, only once the debate already
 * shows a report version (then any further report waits for the reset, the owner's too) and new starts wait. With no report shown it
 * says nothing before a press: the press may be the owner's first report, which goes ahead, and the page does not know who owns it (a
 * refused press then names the time, usedUpWords). Null otherwise.
 */
export function publicReportWaitLine(room: AskRoom | null, debate: PublicDebate, locale: string): MoneyLine | null {
  return (debate.reports ?? []).length === 0 ? null : reportWaitLine({ room, isPublic: true, firstReportLeft: false, locale });
}

/**
 * Review of Task 56c: a report press refused until the reset names the time as today's line does (usedUpWords), but the month's line goes
 * without "You can still write your report.", which this very refusal makes untrue (lib/v4/money.ts limitLineWhileReportWaits, as on the map).
 */
function reportRefusedWords(catalog: MessageCatalog, room: AskRoom | null, locale: string): string {
  const line = limitLine(room, locale);
  if (line === null) return t(catalog, "v4.public.refusal.waitsForReset");
  const shown = limitLineWhileReportWaits(line, true);
  return t(catalog, shown.key, shown.values);
}

/**
 * `notThere`: the API found no such public debate, which it also answers when it only could not read it: the page's own read says which.
 */
export type PublicReportPress = Readonly<{ kind: "WRITING"; version: number }> | Readonly<{ kind: "REFUSED"; message: string; notThere?: true }>;

/** "Write a report": what the API said, in the page's words. */
export async function pressPublicReport(publicRef: string, input: Readonly<{ catalog: MessageCatalog; room: AskRoom | null; locale: string }>,
  client: Pick<ContractClient, "writePublicReport"> = contractClient): Promise<PublicReportPress> {
  const { catalog, room, locale } = input;
  const refused = (key: string): PublicReportPress => ({ kind: "REFUSED", message: t(catalog, key) });
  try {
    const answer = await throughSignIn(async () => client.writePublicReport(publicRef));
    if ("state" in answer) return { kind: "WRITING", version: answer.report_version };
    switch (answer.error) {
      case "PUBLIC_DEBATE_ONGOING": return refused("v4.public.report.ongoing");
      case "PUBLIC_DEBATE_NO_CARRIER": return refused("v4.public.report.noCarrier");
      case "PUBLIC_DEBATE_REPORT_WRITING": return refused("v4.public.refusal.reportWriting");
      case "PUBLIC_DEBATE_WAITS_FOR_RESET": return { kind: "REFUSED", message: reportRefusedWords(catalog, room, locale) };
      default: return refused("v4.public.report.failed");
    }
  } catch (failure) {
    const notThere = failure instanceof ContractHttpError && failure.status === 404 && failure.serverCode === "DEBATE_NOT_FOUND";
    return { kind: "REFUSED", message: t(catalog, "v4.public.report.failed"), ...(notThere ? { notThere: true as const } : {}) };
  }
}
