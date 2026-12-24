import type { StartPathChoice, StartPaths } from "@debateai/contract";
import { digOverlaps, digPathsMax, pickPath, pickViewpoint } from "./digPathPlan.js";
import {
  pathPlanMembersKey, pathPlanReduce, pathPlanReworded, pathPlanRows, pathPlanToWrite, type PathPlan, type PathPlanRefusal, type PlanPath, type PlanViewpoint
} from "./pathPlan.js";
import { byCardOrder } from "./publicPage.js";
import { openAsPick, ownViewPick, pickPointsOf } from "./suggestions.js";
import type { DigTarget, V4DigPick } from "./types.js";

/*
 * The cards of one place of a map as the ticked list of paths (pathPlan.ts), for a dig: every card is a row, a ticked one is a path of
 * its own, and the person may link some into one path. Plain words:
 *  - The page's picks say which cards are ticked and in what words; the list follows them, whoever changed them (the list itself, a box
 *    on the map, the tray's Clear), and keeps everything else: what is linked, the joined words, the Undo steps.
 *  - A row is known by its card's key. An unticked card keeps a wording the person gave it, and a view of their own keeps its row until
 *    they remove it.
 *  - The server knows a card of a dig by its number among the cards sent, and an AI's joined words are signed for those numbers
 *    (digCardNumbers): linked cards keep the numbers their words were asked with, and the cards are sent in that order.
 * Pure functions: nothing here fetches, stores or keeps anything.
 */

/** Stands in for a card's number on the list: the real one is given when an AI is asked, or the dig is sent. */
const ANY_NUMBER = 1;

/** The picks that are cards of the list: an open question the server has no pick for travels as a place of the dig instead. */
export function cardPicksOf(picks: readonly V4DigPick[]): readonly V4DigPick[] {
  return picks.filter((pick) => pick.kind !== "OPEN" || openAsPick(pick.question) !== null);
}

const cardPath = (pick: V4DigPick): PlanPath => pickPath(pick.key, pickViewpoint(pick, ANY_NUMBER), pick);
const isOwnView = (path: PlanPath): boolean => path.tag === "ADDED_BY_YOU";
/** The cards a path of the list holds, each as it was before it was linked. */
const cardsIn = (path: PlanPath): readonly PlanPath[] => path.linked?.from ?? [path];
const sameList = <T>(one: readonly T[], other: readonly T[]): boolean => one.length === other.length && one.every((item, at) => item === other[at]);
const sameWords = (one: PlanPath, other: PlanPath): boolean => one.question === other.question && one.wording === other.wording && one.tag === other.tag
  && one.viewpoints[0]?.question === other.viewpoints[0]?.question;

/** The cards that rest on one point of the map, as the list's "Overlaps with …". */
function overlapsOf(cards: readonly V4DigPick[], was: PathPlan["suggestions"]): PathPlan["suggestions"] {
  const pairs = digOverlaps(cards, pickPointsOf, new Set());
  if (pairs.length === was.length && pairs.every((pair, at) => {
    const one = was[at]!;
    return one.kind === "COMBINE" && one.path_refs[0] === pair.a && one.path_refs[1] === pair.b;
  })) return was;
  return pairs.map((pair, at) => ({ suggestion_id: `o${at + 1}`, kind: "COMBINE", path_refs: [pair.a, pair.b], reason: "" }));
}

/**
 * The list of these cards with the page's picks ticked, from the list as it was (null: none yet). The same object when nothing changed.
 * What the picks changed from outside the list is one Undo step.
 */
export function digCardPlan(was: PathPlan | null, cards: readonly V4DigPick[], picks: readonly V4DigPick[], freePlan: boolean): PathPlan {
  const ticked = new Map(cardPicksOf(picks).map((pick) => [pick.key, pick] as const));
  const card = new Map(cards.map((pick) => [pick.key, pick] as const));
  const listed = new Map((was === null ? [] : [...was.paths, ...was.more]).flatMap(cardsIn).map((path) => [path.key, path] as const));
  const others = [...new Set([...(was?.rows ?? []), ...listed.keys(), ...ticked.keys()])].filter((key) => {
    const path = listed.get(key);
    return !card.has(key) && (ticked.has(key) || (path !== undefined && isOwnView(path)));
  });
  const order = [...card.keys(), ...others];
  const rowOf = (key: string): PlanPath => {
    const pick = ticked.get(key);
    const before = listed.get(key);
    const offered = card.get(key);
    if (pick === undefined && before !== undefined && (offered === undefined || before.wording === "PERSON")) return before;
    const made = cardPath((pick ?? offered)!);
    return before !== undefined && sameWords(before, made) ? before : made;
  };
  const suggestions = overlapsOf([...card.keys(), ...others].flatMap((key) => ticked.get(key) ?? card.get(key) ?? []), was?.suggestions ?? []);
  if (was === null) {
    const rows = order.map(rowOf);
    return {
      paths: rows.filter((path) => ticked.has(path.key)), more: rows.filter((path) => !ticked.has(path.key)), selected: [], width: digPathsMax(freePlan),
      freePlan, undo: [], cards: [], suggestions, done: [], questionSwap: null, seenPathRefs: [], nextKey: 1, rows: order
    };
  }
  const reworded = new Map(order.flatMap((key) => {
    const [before, now] = [listed.get(key), rowOf(key)];
    return before === undefined || before === now ? [] : [[key, now] as const];
  }));
  const fresh = order.filter((key) => !listed.has(key)).map(rowOf);
  let plan = pathPlanReworded(was, reworded);
  if (fresh.length > 0) plan = { ...plan, more: [...plan.more, ...fresh] };
  if (plan.rows === undefined || !sameList(plan.rows, order)) plan = { ...plan, rows: order };
  if (plan.suggestions !== suggestions) plan = { ...plan, suggestions };
  if (plan.freePlan !== freePlan) plan = { ...plan, freePlan };
  const on = new Set(plan.paths.flatMap(cardsIn).map((path) => path.key));
  const steps = plan.undo.length;
  for (const key of on) if (!ticked.has(key)) plan = pathPlanReduce(plan, { type: "UNTICK", key }).plan;
  for (const key of order) if (ticked.has(key) && !on.has(key)) plan = pathPlanReduce(plan, { type: "TICK", key, max: Number.MAX_SAFE_INTEGER }).plan;
  if (plan.undo.length > steps + 1) plan = { ...plan, undo: plan.undo.slice(0, steps + 1) };
  const known = new Set(order);
  const more = plan.more.filter((path) => cardsIn(path).every((one) => known.has(one.key)));
  return more.length === plan.more.length ? plan : { ...plan, more };
}

/**
 * The page's picks after a change of the list: the ticked cards, those picked before in their order, then the new ones as the list has
 * them, each in its row's words; picks that are no card stay. A card the map no longer has (an Undo brought it back) is left out.
 */
export function digCardPicks(plan: PathPlan, cards: readonly V4DigPick[], before: readonly V4DigPick[], group: string | null): readonly V4DigPick[] {
  const card = new Map([...cards, ...before].map((pick) => [pick.key, pick] as const));
  const ticked = new Map(pathPlanRows(plan).filter((row) => row.n !== null)
    .flatMap((row) => row.kind === "LINKED" ? row.from : [row.path]).map((path) => [path.key, path.viewpoints[0]!] as const));
  const pickOf = (key: string, viewpoint: PlanViewpoint): readonly V4DigPick[] => {
    const known = card.get(key);
    if (known === undefined) return group !== null && key.startsWith("own:") ? [{ ...ownViewPick(group, viewpoint.question, 0), key }] : [];
    if (known.kind !== "SUGGESTION" || known.text.trim() === viewpoint.question) return [known];
    return [Object.freeze({ ...known, text: viewpoint.question })];
  };
  const cardKeys = new Set(cardPicksOf(before).map((pick) => pick.key));
  const kept = before.flatMap((pick) => {
    const viewpoint = ticked.get(pick.key);
    return !cardKeys.has(pick.key) ? [pick] : viewpoint === undefined ? [] : pickOf(pick.key, viewpoint);
  });
  return [...kept, ...[...ticked].filter(([key]) => !cardKeys.has(key)).flatMap(([key, viewpoint]) => pickOf(key, viewpoint))];
}

/** The list once the dig of these cards started: nothing is ticked or linked, and the cards sent are as the map offers them, a view sent gone. */
export function digCardPlanAfter(plan: PathPlan, sent: ReadonlySet<string>): PathPlan {
  const cards = [...plan.paths, ...plan.more].flatMap(cardsIn).filter((path) => !sent.has(path.key));
  return { ...plan, paths: [], more: cards, undo: [], selected: [] };
}

/** Each card's number among the cards sent, by its key. */
export type CardNumbers = ReadonlyMap<string, number>;
const cardKeysOf = (path: PlanPath): readonly string[] => path.viewpoints.map((viewpoint) => viewpoint.key);

/**
 * The number of every ticked card, 1 to how many there are. Linked cards whose words were asked with numbers (`given`, by
 * pathPlanMembersKey) keep them while each still is one of these and free: first those whose words are shown, then those being written.
 * `first`: the linked path an AI is about to be asked for takes the lowest free ones, so it keeps them longest. The others fill the rest.
 */
export function digCardNumbers(plan: PathPlan, given: ReadonlyMap<string, CardNumbers>, first: string | null = null): CardNumbers {
  const paths = pathPlanRows(plan).filter((row) => row.n !== null).map((row) => row.path);
  const count = paths.reduce((all, path) => all + path.viewpoints.length, 0);
  const numbers = new Map<string, number>();
  const taken = new Set<number>();
  const put = (key: string, no: number): void => {
    numbers.set(key, no);
    taken.add(no);
  };
  const rank = (path: PlanPath): number => path.wording === "COMBINED" ? 0 : path.wording === "WRITING" ? 1 : 2;
  for (const path of [...paths].sort((one, other) => rank(one) - rank(other))) {
    const its = path.linked === undefined ? undefined : given.get(pathPlanMembersKey(path));
    if (its === undefined || !cardKeysOf(path).every((key) => its.has(key) && its.get(key)! <= count && !taken.has(its.get(key)!))) continue;
    for (const key of cardKeysOf(path)) put(key, its.get(key)!);
  }
  let next = 1;
  const fill = (path: PlanPath): void => {
    for (const key of cardKeysOf(path)) {
      if (numbers.has(key)) continue;
      while (taken.has(next)) next += 1;
      put(key, next);
    }
  };
  for (const path of paths) if (path.linked !== undefined && pathPlanMembersKey(path) === first) fill(path);
  for (const path of paths) fill(path);
  return numbers;
}

/** Whether these cards' numbers are the ones their joined words were asked with: only then does the words' reference stand. */
export function numbersHold(path: Readonly<{ viewpoints: readonly PlanViewpoint[] }>, now: CardNumbers, asked: CardNumbers | undefined): boolean {
  return asked !== undefined && path.viewpoints.every((viewpoint) => now.get(viewpoint.key) === asked.get(viewpoint.key));
}

/**
 * A linked path no words were written for yet: at the send, an AI is asked for them once. `at`: its place among the paths sent; `own`: the
 * person's words an AI was already writing in place of, theirs again when none come.
 */
export type DigPathToWrite = Readonly<{ at: number; members: string; path: PlanPath; numbers: CardNumbers; own: Readonly<{ title: string; question: string }> | null }>;
export type DigCardsSent = Readonly<{
  /** The dig's picks in the order their numbers name them; those that are no card after them. */
  picks: readonly V4DigPick[];
  paths: StartPaths;
  linked: boolean;
  toWrite: readonly DigPathToWrite[];
}>;

/** What a dig of the ticked cards sends: one path for each row, in the words the list shows, and its cards by number. */
export function digCardsSent(plan: PathPlan, picks: readonly V4DigPick[], given: ReadonlyMap<string, CardNumbers>): DigCardsSent {
  const numbers = digCardNumbers(plan, given);
  const rows = pathPlanRows(plan).filter((row) => row.n !== null);
  const write = new Set(pathPlanToWrite(plan).map((path) => path.key));
  const paths = rows.map(({ path }): StartPathChoice => {
    const choice: StartPathChoice = { title: path.title, question: path.question, members: path.viewpoints.map((viewpoint) => ({ pick_no: numbers.get(viewpoint.key)! })) };
    return path.combineRef === null || !numbersHold(path, numbers, given.get(pathPlanMembersKey(path))) ? choice : { ...choice, combine_ref: path.combineRef };
  });
  return {
    picks: [...picks].sort((one, other) => (numbers.get(one.key) ?? Number.MAX_SAFE_INTEGER) - (numbers.get(other.key) ?? Number.MAX_SAFE_INTEGER)),
    paths: { source: "DIG_PICKS", paths, width: paths.length, chosen_by: "PERSON" },
    linked: rows.some((row) => row.kind === "LINKED"),
    toWrite: rows.flatMap((row, at) => row.kind === "LINKED" && (write.has(row.key) || row.path.wording === "WRITING")
      ? [{ at, members: pathPlanMembersKey(row.path), path: row.path, numbers, own: row.path.linked?.own ?? null }] : [])
  };
}

/** The place of a card under the main question, as the public page names it; null: no such card. */
export function rootCardPlace(pick: V4DigPick): string | null {
  return pick.kind === "MORE" ? pick.more.id : pick.kind === "OPEN" && pick.question.pathId === null ? pick.question.id : null;
}

/** The numbers of linked cards of a public debate's main question: 1 to how many there are, in the site's own order of them. */
export function rootLinkNumbers(path: PlanPath, cards: readonly V4DigPick[]): CardNumbers {
  const place = new Map(cards.flatMap((pick) => ((at) => (at === null ? [] : [[pick.key, at] as const]))(rootCardPlace(pick))));
  const keys = [...cardKeysOf(path)].sort((a, b) => byCardOrder(place.get(a) ?? a, place.get(b) ?? b));
  return new Map(keys.map((key, at) => [key, at + 1] as const));
}

/** One dig of the ticked cards under the main question of a public debate. `paths`: a link's one path; absent on a card dug alone. */
export type RootCardsDig = Readonly<{ target: DigTarget; paths?: StartPaths; toWrite?: DigPathToWrite }>;

/**
 * The digs one press of that list makes, in its order: one for each card, and one for each link, which adds one path made from all its cards.
 * Null when a ticked card is not among the picks.
 */
export function rootCardsDigs(plan: PathPlan, picks: readonly V4DigPick[]): readonly RootCardsDig[] | null {
  const byKey = new Map(picks.map((pick) => [pick.key, pick] as const));
  const write = new Set(pathPlanToWrite(plan).map((path) => path.key));
  const rows = pathPlanRows(plan).filter((row) => row.n !== null);
  const digs = rows.map((row): RootCardsDig | null => {
    if (row.kind !== "LINKED") {
      const pick = byKey.get(row.key);
      return pick === undefined ? null : { target: { kind: "picks", path: null, picks: [pick] } };
    }
    const { path } = row;
    const numbers = rootLinkNumbers(path, picks);
    const its = [...numbers.keys()].flatMap((key) => byKey.get(key) ?? []);
    if (its.length < numbers.size) return null;
    const choice: StartPathChoice = { title: path.title, question: path.question, members: path.viewpoints.map((viewpoint) => ({ pick_no: numbers.get(viewpoint.key)! })),
      ...(path.combineRef === null ? {} : { combine_ref: path.combineRef }) };
    return {
      target: { kind: "picks", path: null, picks: its }, paths: { source: "DIG_PICKS", paths: [choice], width: 1, chosen_by: "PERSON" },
      ...(write.has(row.key) || path.wording === "WRITING" ? { toWrite: { at: 0, members: pathPlanMembersKey(path), path, numbers, own: path.linked?.own ?? null } } : {})
    };
  });
  return digs.includes(null) ? null : digs.flatMap((dig) => dig ?? []);
}

/** That list once the dig of these cards started: they are ticked no more, and the rest of the press keeps its links and words. */
export function rootCardsAfter(plan: PathPlan, sent: ReadonlySet<string>): PathPlan {
  const after = [...sent].reduce((held, key) => pathPlanReduce(held, { type: "UNTICK", key }).plan, plan);
  return after === plan ? plan : { ...after, undo: [] };
}

/** Why a card cannot join: the plan's most paths, or the most cards one dig takes, linked or not. */
export type DigCardRefusal = PathPlanRefusal | "CARDS_FULL";
