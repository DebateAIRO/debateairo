import { openQuestionPickOf, publicAddedPathPlaceOf, type PublicDebate, type StartCombineRequest } from "@debateai/contract";
import { cutPathText, START_STEP_LIMITS } from "@debateai/kernel";
import {
  pathPlanReduce, pathPlanReworded, pathPlanRows, pathPlanToWrite, type PathPlan, type PathPlanRow, type PlanPath
} from "./pathPlan.js";
import { byCardOrder, cardNamed, type PublicPathView } from "./publicPage.js";
import type { CardTaken } from "./severalDigs.js";

/*
 * The cards under the main question of a public debate as the ticked list a new question has (pathPlan.ts): every ticked card is a dig of
 * its own, and linked cards are one dig that adds one path. Each row's key is its card's place on the page ("w", "o:<n>"). Pure functions.
 *  - A card somebody is digging, or whose path is on the page, cannot be ticked. Alone it is unticked; in a link it stays, with the words
 *    the person may have written there, until they take it out.
 *  - Cards are numbered by the site's own order of them, never by the order on screen, so the same cards are always asked for alike.
 */

/** One path of the list as it is dug: its cards in the site's order, and, linked, the words it goes with now. */
export type CardDig = Readonly<{ key: string; cards: readonly PublicPathView[]; joined: PlanPath | null }>;

/** A card as a row, in the very words its pick is sent in; null: a card no dig can name. */
function rowOf(card: PublicPathView): PlanPath | null {
  const pick = openQuestionPickOf({ place: card.ref, text: card.line });
  return pick === null ? null : {
    key: card.ref, title: cutPathText(cardNamed(pick.text), START_STEP_LIMITS.pathTitleMaxChars), question: pick.text,
    viewpoints: [{ key: card.ref, source: { kind: "PICK", pickNo: 1 }, title: null, question: pick.text, angleId: null }],
    wording: "AI", combineRef: null, menuPathRef: null, isNew: false, tag: null, askReword: false
  };
}

/**
 * The cards no dig can take now, as the page's read has them: being dug, or dug, with their path on the page. `own`: the places of the
 * reader's own digs of this visit, which the read may not know yet.
 */
export function takenCards(debate: PublicDebate, own: readonly string[]): ReadonlyMap<string, CardTaken> {
  const dug = [...(debate.dug_cards ?? []).map((card) => card.place), ...(debate.contributions ?? []).flatMap((one) => {
    // A path added before its dig's cards were listed names its one card itself.
    const place = one.added_path === true ? publicAddedPathPlaceOf(one.position_ref) : null;
    return [...(place === null ? [] : [place]), ...(one.joined_cards ?? [])];
  })];
  return new Map<string, CardTaken>([...[...own, ...(debate.held_cards ?? [])].map((place) => [place, "DIGGING"] as const), ...dug.map((place) => [place, "DUG"] as const)]);
}

const cardsIn = (path: PlanPath): readonly PlanPath[] => path.linked?.from ?? [path];
/** The places of a row's cards. */
export const placesOfRow = (row: PathPlanRow): readonly string[] => (row.kind === "LINKED" ? row.from.map((path) => path.key) : [row.key]);
const sameList = <T>(one: readonly T[], other: readonly T[]): boolean => one.length === other.length && one.every((item, at) => item === other[at]);

/**
 * The list of these cards, from the list as it was (null: none yet); the same object when nothing changed. `taken`: the cards that cannot be
 * dug now. A card that went from the page leaves the list, except from a link when its path is why it went.
 */
export function linkedCardsPlan(was: PathPlan | null, cards: readonly PublicPathView[], taken: ReadonlyMap<string, CardTaken>, freePlan: boolean): PathPlan {
  const offered = new Map(cards.flatMap((card) => {
    const row = rowOf(card);
    return row === null ? [] : [[card.ref, row] as const];
  }));
  if (was === null) {
    const more = [...offered.values()];
    return { paths: [], more, selected: [], width: START_STEP_LIMITS.pathsMax, freePlan, undo: [], cards: [], suggestions: [], done: [], questionSwap: null,
      seenPathRefs: [], nextKey: 1, rows: more.map((path) => path.key) };
  }
  const listed = new Map([...was.paths, ...was.more].flatMap(cardsIn).map((path) => [path.key, path] as const));
  let plan = pathPlanReworded(was, new Map([...offered].filter(([key, row]) => listed.has(key) && listed.get(key)!.question !== row.question)));
  const undo = plan.undo;
  // Out of a link goes only a card the page no longer has and no dig took: there is nothing to say of it.
  for (const path of plan.paths) {
    for (const one of path.linked?.from ?? []) {
      if (!offered.has(one.key) && !taken.has(one.key)) plan = pathPlanReduce(plan, { type: "UNTICK", key: one.key }).plan;
    }
  }
  const alone = (path: PlanPath): boolean => path.linked === undefined;
  const free = (path: PlanPath): boolean => offered.has(path.key) && !taken.has(path.key);
  const paths = plan.paths.filter((path) => !alone(path) || free(path));
  const inLinks = new Set(paths.filter((path) => !alone(path)).flatMap(cardsIn).map((path) => path.key));
  const onPaths = new Set([...paths.map((path) => path.key), ...inLinks]);
  const more = [...offered.values()].filter((row) => !onPaths.has(row.key));
  const rows = [...new Set([...offered.keys(), ...(plan.rows ?? []).filter((key) => inLinks.has(key))])];
  const same = plan === was && sameList(paths, was.paths) && sameList(more.map((path) => path.key), was.more.map((path) => path.key))
    && sameList(rows, was.rows ?? []) && was.freePlan === freePlan;
  return same ? was : { ...plan, paths, more, rows, freePlan, undo };
}

/** The list once these cards' own dig started, or another dig took the one card dug: no longer ticked, and no Undo brings them back. */
export function linkedCardsAfter(plan: PathPlan, places: readonly string[]): PathPlan {
  const after = places.reduce((held, key) => pathPlanReduce(held, { type: "UNTICK", key }).plan, plan);
  return after === plan ? plan : { ...after, undo: [] };
}

/** The first card of a linked path that another dig took, with the link's key; null: none. */
export function takenInLink(plan: PathPlan, taken: ReadonlyMap<string, CardTaken>): Readonly<{ key: string; card: string; how: CardTaken }> | null {
  for (const row of pathPlanRows(plan)) {
    if (row.kind !== "LINKED") continue;
    const card = row.from.find((path) => taken.has(path.key));
    if (card !== undefined) return { key: row.key, card: card.question, how: taken.get(card.key)! };
  }
  return null;
}

/** What one press of the list digs, in its order: a dig for each path. Null when a ticked card is not on the page. */
export function cardDigsOfPlan(plan: PathPlan, cards: readonly PublicPathView[]): readonly CardDig[] | null {
  const byPlace = new Map(cards.map((card) => [card.ref, card] as const));
  const rows = pathPlanRows(plan).filter((row) => row.n !== null);
  if (rows.some((row) => placesOfRow(row).some((place) => !byPlace.has(place)))) return null;
  return rows.map((row) => ({
    key: row.key, joined: row.kind === "LINKED" ? row.path : null, cards: [...placesOfRow(row)].sort(byCardOrder).map((place) => byPlace.get(place)!)
  }));
}

/** Whether the words of this linked path are still an AI's to write: at the send, one is asked for them. */
export function linkedToWrite(plan: PathPlan, path: PlanPath): boolean {
  return path.wording === "WRITING" || pathPlanToWrite(plan).some((one) => one.key === path.key);
}

/** The words of its person in a linked path, also those held aside while an AI writes in their place. */
export function linkedOwnWords(path: PlanPath): readonly string[] {
  const own = path.wording === "PERSON" ? path : path.wording === "WRITING" ? path.linked?.own : undefined;
  return own === undefined ? [] : [own.title, own.question].filter((words) => words.trim() !== "");
}

/** What an AI is asked for the joined words of these linked cards. */
export function linkedCombineRequest(publicRef: string, path: PlanPath, readingLevel: StartCombineRequest["reading_level"]): StartCombineRequest {
  const cards = [...path.viewpoints].sort((a, b) => byCardOrder(a.key, b.key));
  return {
    context: { kind: "PUBLIC_DIG", public_ref: publicRef, places: cards.map((card) => card.key) }, reading_level: readingLevel,
    members: cards.map((card, at) => ({ viewpoint_id: null, pick_no: at + 1, title: null, question: card.question }))
  };
}
