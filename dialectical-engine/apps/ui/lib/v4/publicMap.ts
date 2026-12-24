import { PUBLIC_STORY_NOT_CHECKED_BADGE, cutQuoteAtWordEdge, publicAddedPathPlaceOf, publicFellPositions, publicTrustCounts, type PublicDebate, type StoryFate } from "@debateai/contract";
import { buildPublicDebatePresentation } from "../publicDebatePresentation.js";
import type { MessageCatalog } from "../i18n/translate.js";
import { dugCardPlaces, stillOpenItems } from "./digResult.js";
import { restarMap, withoutDugCards, withStillOpen } from "./mapModel.js";
import { pathSettledOf } from "./pathSettled.js";
import { publicPathViews, type PublicPathView } from "./publicPage.js";
import { answerOneCompanyMap, answerUncheckedMap, countTrust, emptyCounts, mainAnswerOneCompany, oneCompanyMap, pointsOfNodes, pointWasChecked, publicCountsOf } from "./trust.js";
import type { V4Map, V4OpenQuestion, V4Path, V4Point } from "./types.js";

/*
 * Owner's screen review, 3 Nov 2026 (public-d1 A, public-f1, r2-1 A, r2-20 A): the public page is read the way the
 * person's own map is read. This builds the same V4Map from what a public debate already carries: the short story's
 * paths at their newest text (contributions included, lib/v4/publicPage.ts) and, when the tree was published, its
 * points. So the public page and its read-only map use the own map's pieces: one trust word and the four-shade bar per
 * path, the "How sure" sentence, the open questions and the one star. A point's word comes from the own map's builder
 * (lib/v4/trust.ts pointsOfNodes, on the contract's one rule trustOfPoint), so the two pages never word a point apart.
 * Nothing here reads a score, a model or a count of the engine; the scores only rank which point is the strongest on
 * each side (publicSidesOf) and never leave this file.
 * A debate published without its tree has no points: its paths then carry no word and no bar. Server need (public-d1):
 * each path's trust word and bar on every public debate. A path debate's snapshot carries each path's own trust word
 * (the start-step branch's Task 63, `branches`), read here in place of the tree; its bar still needs the tree.
 */

/**
 * The public snapshot carries no web part, so whether its debate ran on Free cannot be read here. "Sure" rests on the
 * server's own checked flag (`looked_up_checked`), which a Free debate never has (Free never searches), so the rule
 * gives a Free debate no "Sure" either way. The contract's public rule (publicTrustCounts) counts every public debate so too.
 */
const PUBLIC_RAN_ON_FREE = false;

/** The points a path rests on, in its order, each once. */
function pathPoints(nodeRefs: readonly string[], byId: ReadonlyMap<string, V4Point>): V4Point[] {
  const taken = new Set<string>();
  const points: V4Point[] = [];
  for (const ref of nodeRefs) {
    const point = byId.get(ref);
    if (point === undefined || taken.has(ref)) continue;
    taken.add(ref);
    points.push(point);
  }
  return points;
}

/** A still-argued point is an open question under its path (the own map's rule, mapModel.ts stillArgued). */
export function stillArguedUnder(points: readonly V4Point[], pathId: string | null): V4OpenQuestion[] {
  return points
    .filter((point) => point.trust === "STILL_ARGUED")
    .map((point) => ({ id: `p:${point.id}`, kind: "STILL_ARGUED" as const, text: point.text, star: false, pathId,
      ...(point.sameCompany === true ? { sameCompany: true as const } : {}) }));
}

/** What would change the answer: the story's checked line, else nothing (never the snapshot's reversal point, the judge's own note: mapModel.ts). */
function turningPointOf(debate: PublicDebate): string | null {
  const fromStory = debate.story_short?.change.text.trim() ?? "";
  return fromStory.length > 0 ? fromStory : null;
}

/** The questions under the question itself: the objections still standing, then what would change the answer (the own map's order and ids). */
function rootOpenOf(debate: PublicDebate, turn: string | null): V4OpenQuestion[] {
  const open: V4OpenQuestion[] = [];
  debate.answer.residual_objections.forEach((objection, index) => {
    const text = objection.trim();
    if (text.length > 0) open.push({ id: `o:${index}`, kind: "OBJECTION", text, star: false, pathId: null });
  });
  if (turn !== null) open.push({ id: "w", kind: "WOULD_CHANGE", text: turn, star: false, pathId: null });
  return open;
}

/**
 * What a dig found under a path, drawn under that path on the public map: one of the dig's own paths. `id` is its name on the map (the
 * selection `sub:<id>`), `parentId` the map path it hangs under, `view` its page view (its line, its points, its sources, the digs on it),
 * `digRef` the dig it came from (the reference a later dig under it names).
 */
export type PublicSub = Readonly<{ id: string; parentId: string; view: PublicPathView; digRef: string | null }>;

export type PublicMap = Readonly<{
  map: V4Map;
  /** Each map path's page view (its newest text, who added to it, its digs), by the map path's id. */
  views: ReadonlyMap<string, PublicPathView>;
  /** What the digs found under each map path, by the map path's id, in the order the digs were made. */
  subs: ReadonlyMap<string, readonly PublicSub[]>;
  /** The same, by each one's own id. */
  subById: ReadonlyMap<string, PublicSub>;
}>;

/** A dig path's name on the map: its dig and its own reference (no colon, so it reads as one part of a selection). */
export function publicSubId(digRef: string | null, ref: string): string {
  return `${digRef ?? "page"}~${ref}`;
}

/** The dig paths under each path, top level only: a dig on one of them shows in its own panel, under it. */
function subsOf(views: ReadonlyMap<string, PublicPathView>): Readonly<{ subs: Map<string, PublicSub[]>; subById: Map<string, PublicSub> }> {
  const subs = new Map<string, PublicSub[]>();
  const subById = new Map<string, PublicSub>();
  for (const [parentId, view] of views) {
    const list: PublicSub[] = [];
    for (const dig of view.digs) {
      for (const own of dig.paths) {
        const id = publicSubId(dig.ref, own.ref);
        if (subById.has(id)) continue;
        const sub: PublicSub = { id, parentId, view: own, digRef: dig.ref };
        subById.set(id, sub);
        list.push(sub);
      }
    }
    if (list.length > 0) subs.set(parentId, list);
  }
  return { subs, subById };
}

/**
 * The public debate as a V4Map. Paths are the short story's, at their newest text; their ids are the story positions
 * (a repeated one gets "#2", as on the own map). Exactly one star (journey-f12: "★ A good place to start"), chosen by the
 * own map's rule among the questions a public page can dig into: a dig on a public page needs a path, so the questions
 * that hang under the question itself are shown, never starred.
 */
export function publicMapOf(debate: PublicDebate): PublicMap {
  const story = debate.story_short;
  const pageViews = publicPathViews(debate);
  // The positions whose path fell, as the contract's public rule reads them (the public list's row counts its mix with the same set).
  const fell = publicFellPositions(debate);
  const byId = debate.answer.tree_included === true
    ? pointsOfNodes(debate.answer.nodes ?? [], { free: PUBLIC_RAN_ON_FREE, fell, ...(debate.one_company === true ? { oneCompany: true } : {}) })
    : new Map<string, V4Point>();
  // Where the answer is the thing the person asked for, each path says what it decides and what it settled for it. One the team corrected is
  // its plain lines alone: what the paths settled belongs to the thing as it was written.
  const asksForAThing = debate.end_game !== undefined && !("corrected" in debate.end_game);
  const seen = new Map<string, number>();
  const views = new Map<string, PublicPathView>();
  const paths: V4Path[] = (story?.paths ?? []).map((storyPath, at) => {
    const count = (seen.get(storyPath.position_ref) ?? 0) + 1;
    seen.set(storyPath.position_ref, count);
    const id = count === 1 ? storyPath.position_ref : `${storyPath.position_ref}#${String(count)}`;
    // publicPathViews gives one view per story path, in the story's order.
    const view = pageViews[at];
    if (view !== undefined) views.set(id, view);
    const points = pathPoints(storyPath.node_refs, byId);
    const fate = view?.fate ?? storyPath.fate;
    // Once a contribution rewrote the path, its line is the new one while the snapshot's word (the branch's, or the position point's) still
    // speaks of the old line. A contribution carries only its fate, and only "fell" has a trust word of its own, so the card then shows
    // "Didn't hold" or no word, never the word from before.
    const rewritten = (view?.additions.length ?? 0) > 0;
    // What the newest dig that rewrote it gave back: its word stands in place of a fate word, never of "Didn't hold" (the trust word says
    // what became of the path, the result word what the dig did; a path that fell shows both).
    const result = view?.result;
    const branch = debate.branches?.paths.find((one) => one.path_id === storyPath.position_ref);
    const snapshotTrust = rewritten ? null
      : branch?.outcome?.trust ?? byId.get(storyPath.position_ref)?.trust ?? null;
    return {
      id,
      fate,
      line: view?.line ?? storyPath.line,
      points,
      ...countTrust(points),
      open: stillArguedUnder(points, id),
      positionRef: storyPath.position_ref,
      // r2-20 A: a path's one word is its position's, or on a path debate its path's own (Task 63, no published tree needed); a path that fell
      // (also after a contribution) did not hold.
      trust: fate === "FELL" ? "DIDNT_HOLD" : snapshotTrust,
      // Task 63: a path debate's path is named by its title, the person's own never marked as AI text.
      ...(view?.title === null || view?.title === undefined ? {} : { title: { text: view.title, theirs: view.ownWords.includes(view.title) } }),
      ...(asksForAThing && branch !== undefined ? { decides: {
        question: branch.question, theirs: branch.author === "PERSON_EDITED" || branch.author === "PERSON_OWN_VIEW",
        ...pathSettledOf(branch.settled_items, branch.settled, rewritten)
      } } : {}),
      ...(result === undefined ? {} : { result })
    };
  });
  const allPoints = [...byId.values()];
  if (paths.length === 0 && allPoints.length > 0) {
    // The own map's rule for an answer with no story paths (mapModel.ts buildV4Map): one path that holds every point, named by the first answer text.
    // It stands for no position, so it carries no trust word and no page view (nothing on a public page can dig it).
    const first = debate.answer.summary_segments.find((segment) => segment.text.trim().length > 0)?.text ?? debate.question;
    paths.push({ id: "all", fate: null, line: first, points: allPoints, ...countTrust(allPoints), open: stillArguedUnder(allPoints, "all") });
  }
  // The paths digs added from cards under the main question or from open points of the answer, after the story's (publicPathViews lists them last):
  // no published points, so no bar;
  // only a path that fell has a word of its own ("Didn't hold"), as on any rewritten path.
  // Each says which card or open point it was dug from, when and by whom, and the page's summary of it, as the owner's map of a public debate draws it.
  for (const view of pageViews.slice(story?.paths.length ?? 0)) {
    views.set(view.ref, view);
    const place = publicAddedPathPlaceOf(view.ref);
    const adding = view.additions.find((addition) => addition.from !== undefined);
    paths.push({ id: view.ref, fate: view.fate, line: view.line, points: [], counts: emptyCounts(), unchecked: 0, open: [], positionRef: view.ref,
      trust: view.fate === "FELL" ? "DIDNT_HOLD" : null,
      ...(place === null || adding === undefined ? {} : { added: { place, on: adding.on, by: adding.contributor, summary: view.summary ?? "",
        ...(adding.ref === undefined ? {} : { ref: adding.ref }), ...(adding.from === undefined ? {} : { from: adding.from }) } }),
      ...(view.result === undefined ? {} : { result: view.result }) });
  }
  // The debate's mix, by the contract's one public rule: the public list's row shows exactly this one (owner, 30 Nov 2026).
  const served = publicTrustCounts(debate);
  const mix = served === null ? { counts: emptyCounts(), unchecked: 0 } : publicCountsOf(served);
  const turn = turningPointOf(debate);
  // The own map's DATA-6: a still-argued point no path cites still counts as open, under the question itself.
  const covered = new Set(paths.flatMap((path) => path.open.map((question) => question.id)));
  // A card under the main question that a dig already took is gone from the map: the path it added stands in its place, as on the owner's
  // map (V4Path.added; the read's `dug_cards`, one rule for both).
  const dug = new Set([...paths.flatMap((path) => (path.added === undefined ? [] : [path.added.place])), ...dugCardPlaces(debate.dug_cards)]);
  const root = [...withoutDugCards({ open: rootOpenOf(debate, turn), more: undefined }, dug).open,
    ...stillArguedUnder(allPoints, null).filter((question) => !covered.has(question.id))];
  // What the digs left open, under the page's own paths they name (a point under a dig's own path is that path's: its panel says it).
  const placed = withStillOpen(paths, stillOpenItems(debate.open_now).filter((item) => publicStillOpenPlace(debate, item)?.kind === "path"), debate.open_now);
  const composed = debate.answer.summary_segments.map((segment) => segment.text.trim()).filter((text) => text.length > 0).join("\n\n");
  const unstarred: V4Map = {
    runId: debate.public_ref,
    answerId: debate.public_ref,
    answerVersion: 1,
    question: debate.question,
    headline: story?.headline ?? null,
    summary: story?.summary ?? null,
    confidence: story?.confidence ?? null,
    why: [],
    // "Read the whole answer": the composed answer under the story's short one, when it says more than the short one already does.
    sections: story === undefined || composed.length === 0 || composed === (story.summary ?? "").trim() ? []
      : [{ title: "", paragraphs: composed.split("\n\n") }],
    paths: placed,
    points: allPoints,
    open: root,
    ...mix,
    wouldChange: turn,
    wouldChangeAlt: null,
    objections: debate.answer.residual_objections.map((objection) => objection.trim()).filter((objection) => objection.length > 0),
    storyState: story === undefined ? "UNAVAILABLE" : "READY",
    fallbackText: story === undefined && composed.length > 0 ? composed : null,
    reservation: story?.double_checked === false,
    // A story nobody could check: the snapshot marks it among its answer's badges, beside `double_checked: false`.
    ...(story?.double_checked === false && debate.answer.badges.includes(PUBLIC_STORY_NOT_CHECKED_BADGE) ? { notChecked: true as const } : {}),
    webNote: null,
    digLevel: null,
    changedSince: null,
    dig: null,
    // A path debate's own trust word for its answer (the weakest-path rule), as the owner's map reads it; null on any other debate.
    mainTrust: debate.branches?.main_trust ?? null,
    ...(debate.open_now === undefined ? {} : { openNow: debate.open_now })
  };
  // The star stays on a point under a path, as before cards under the question itself could be dug: they are left out of its choice.
  const map = restarMap(unstarred, new Set(root.map((question) => question.id)));
  // A one-company debate (the public read's `one_company`): no sure word on its answer or a path, as on its owner's map. A page of several
  // companies whose main answer as it stands one company's AIs rewrote (its `main_answer_update`'s): that answer capped, and it says so.
  const capped = debate.one_company === true ? oneCompanyMap(map)
    : mainAnswerOneCompany(debate.main_answer_update) ? answerOneCompanyMap(map) : map;
  // An answer no AI could check, also where the page may not serve its end game: nothing says how sure it is.
  const shown = debate.answer_unchecked === true || debate.end_game?.unchecked === true ? answerUncheckedMap(capped) : capped;
  return { map: shown, views, ...subsOf(views) };
}

/**
 * Where a narrower point of the page's `open_now` belongs. The item names only a path reference, and a dig's own paths can carry the same
 * references as the debate's (a path debate's "b1"…), so it is read from the contribution that left it (the dig's own rewrite with that
 * reference and that point): under one of the page's own paths (`ref`), or under a dig's own path (`id`, its `sub:` selection). Null when
 * no contribution, or more than one place, says it: the read does not tell where it hangs.
 */
export type PublicStillOpenPlace = Readonly<{ kind: "path"; ref: string }> | Readonly<{ kind: "sub"; id: string }>;
export function publicStillOpenPlace(debate: Pick<PublicDebate, "contributions">, item: Readonly<{ under: string; text: string }>): PublicStillOpenPlace | null {
  const from = (debate.contributions ?? []).filter((contribution) => contribution.own_rewrite === true && contribution.position_ref === item.under
    && contribution.still_open?.text === item.text);
  const on = new Set(from.map((contribution) => contribution.on_ref ?? null));
  if (on.size !== 1) return null;
  const digRef = [...on][0]!;
  return digRef === null ? { kind: "path", ref: item.under } : { kind: "sub", id: publicSubId(digRef, item.under) };
}

/** How long a pointer to a point may be, in characters, cut mark included. */
export const POINT_POINTER_MAX_CHARS = 160;

/**
 * A short pointer to a point whose whole text the page already shows elsewhere: its first sentence, cut at a word edge when that
 * sentence is still long. "Where to dig from here" lists a still-argued point this way, since "What we found" holds it whole.
 */
export function pointPointer(text: string): string {
  const clean = text.replace(/\s+/gu, " ").trim();
  const first = /^.+?[.!?…。！？](?=\s|$)/u.exec(clean)?.[0] ?? clean;
  return cutQuoteAtWordEdge(first, POINT_POINTER_MAX_CHARS);
}

/** True when the published tree gave this page any checked point, by whichever company: only then is there something to say of how sure it is. */
export function publicHasWords(map: V4Map): boolean {
  return map.points.some(pointWasChecked);
}

/** One side's strongest published point: its sentence, and its node (a publication review's "Read" opens it). */
export type PublicSide = Readonly<{ line: string; nodeId: string }>;

/**
 * public-d1 A: "For" and "Against" in one sentence each: the strongest published point on each side, as the AIs wrote
 * it. No score, no model code, no count reaches the page; a side with no published point is left out (null).
 */
export function publicSidesOf(debate: PublicDebate, catalog: MessageCatalog): Readonly<{ forSide: PublicSide | null; againstSide: PublicSide | null }> {
  if (debate.answer.tree_included !== true) return { forSide: null, againstSide: null };
  const presentation = buildPublicDebatePresentation(debate, catalog);
  const side = (argument: Readonly<{ claim: string; nodeId: string }> | null): PublicSide | null => {
    const text = argument?.claim.replace(/\s+/gu, " ").trim() ?? "";
    return argument === null || text.length === 0 ? null : { line: text, nodeId: argument.nodeId };
  };
  return { forSide: side(presentation.strongestPro), againstSide: side(presentation.strongestCon) };
}

/**
 * What a path's "How sure" says on the public page, by one rule wherever it shows (the closed card, the opened card):
 *  - "word": the path's own trust word (its branch's or its position's, or "Didn't hold" for a path that fell); the count over its
 *    points never speaks for it then, since a majority of agreed points can read "Mostly sure" over a path that is still argued;
 *  - "fate": a path a contribution rewrote has no word that speaks of its new line, and its points are the old line's: what the
 *    dig came to, in the story's fate words ("Partly held"), and no bar sentence;
 *  - "counts": a path with neither, whose published points are checked: the sentence over its points, as before;
 *  - null: nothing to say (also of a path a dig rewrote when one company wrote the debate or that dig, and the word would be that it settled
 *    or held up).
 */
export type PathSure =
  | Readonly<{ kind: "word"; word: NonNullable<V4Path["trust"]> }>
  /** What the newest dig that rewrote or added the path gave back: its result word, in place of the fate word. */
  | Readonly<{ kind: "result"; result: NonNullable<V4Path["result"]> }>
  | Readonly<{ kind: "fate"; fate: StoryFate }>
  | Readonly<{ kind: "counts" }>
  | null;

export function pathSureOf(path: V4Path, view: PublicPathView | undefined): PathSure {
  const word = path.trust ?? null;
  if (word !== null) return { kind: "word", word };
  const oneCompany = path.oneCompany === true;
  if (path.result !== undefined) return { kind: "result", result: path.result };
  if (view !== undefined && view.additions.length > 0) return (oneCompany || view.textOneCompany === true) && view.fate === "HELD_UP" ? null : { kind: "fate", fate: view.fate };
  return path.points.some(pointWasChecked) ? { kind: "counts" } : null;
}
