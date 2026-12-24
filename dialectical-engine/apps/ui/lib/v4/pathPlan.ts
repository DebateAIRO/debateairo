import {
  START_STEP_LIMITS,
  type StartAngle,
  type StartCard,
  type StartCombineMember,
  type StartMenu,
  type StartMenuPath,
  type StartMenuViewpoint,
  type StartPathChoice,
  type StartPathMember,
  type StartSuggestion
} from "@debateai/contract";
import { cutPathText as cutText, joinedPathWords } from "@debateai/kernel";

/*
 * V4 start step, Task 64 (spec 2026-11-03 §2 items 3, 5 and 6; row D section 5): the path plan, the list of paths the
 * person shapes on step 2 before Start, and what Start sends from it. A plan comes from the merged menu (the first How
 * wide paths in, the rest under "+ N more", most useful first) or from a dig's picks (one path per pick). Every change
 * goes through pathPlanReduce and answers a new plan, or the same object when nothing changes; each change except the
 * selection is one Undo step. Owner rules this file holds, so no page can break them:
 *  - choose-f22: a menu with fewer paths than How wide gives them all, "+ N more" stays empty and the asked width stays
 *    (the page counts the real paths);
 *  - choose-f8: widening adds the next ideas from "+ N more", each marked "Added when you widened"; narrowing folds those
 *    back first, then from the bottom, and never folds a path the person made or changed (when only theirs are over,
 *    nothing changes);
 *  - choose-d5: How wide alone is not a change, so "Just answer it" can hide after the first change and come back when
 *    every change is undone (pathPlanChanged);
 *  - Free: at most 3 paths, whatever How wide says.
 * Task 65 (spec §2 item 5): Combine (the picked paths and chips become one new path, in the place of the first, joined
 * until an AI writes one question for them), Split apart, a chip's ⋯ (into a path, its own path, Remove), Rewrite and
 * "Rewrite it for me / Keep my wording". The words rule whenever a path's viewpoints change: the person's words stay and
 * the page asks; one viewpoint left speaks in its own words (the person's, for their own point of view); two or more are
 * joined and written again; none, and the path goes. A change that adds paths to a full list folds the bottom path the
 * AI wrote and no one changed into "+ N more", or is refused (PATHS_FULL). The AI's combined words are no Undo step.
 * Task 66 (spec §2 items 3-5; choose-f4, chat-start-waits-for-paths): the person's own path, "+ Look into this" from
 * "+ N more", the "Another way to see it" cards and "Make this my question", the one-tap suggestions (at most two shown,
 * only those that still apply), late merges and the drawer's "Other directions" and "All, by area". A new path on a full
 * list is never a dead end: it is refused (PATHS_FULL; the page offers a path where it fits, a swap or a wider list), and
 * a swap sends the swapped path to the front of more. Ideas a late merge adds go only to the end of more, marked new:
 * they never replace a path or a suggestion on screen, and Undo never takes them away.
 * Keys: a menu path's is its path_ref, a menu viewpoint's its viewpoint id (a card's, its card id), a dig pick's k<pick
 * number>, the person's own words o<n>, a new path p<n> (nextKey counts on and is never put back by Undo). Path keys and
 * chip keys never meet, so one key names one thing. A path still being written whose viewpoints change, or that the
 * person rewrites, takes a new key, so the answer for its old viewpoints can never land on it. Pure functions: nothing
 * here fetches, stores or keeps anything.
 *
 * Ticking and linking (the list where a tick means "look into this" and every ticked path is its own unless linked):
 *  - an unticked path waits in `more`; `rows` holds the order on screen, so a path ticked again, or taken out of a link,
 *    comes back to its own place, and the paths are sent in that order;
 *  - a linked path remembers the very paths it was made of (`linked.from`), so taking it apart gives those back; linking a
 *    linked path again adds to the one list, never a link inside a link, because every path in it is taken out by itself;
 *  - linking asks no AI: the path holds its points' joined words (FALLBACK) until WRITE_JOINED, which only a press or Start
 *    sends. The AI's words stay in `linked.ai` with the paths they were written for; once those are not the linked paths any
 *    more they are out of date, and the path itself again holds the joined words, true for the paths it has;
 *  - the person's own words are the path's words (PERSON). Only their own press puts an AI's words in their place, and a
 *    writing that fails gives theirs back;
 *  - a plan another release wrote or changed reads here too (`adopted`): a path combined there shows its points as the paths
 *    it was made of.
 */

/**
 * The start step's limits the plan holds (START_STEP_LIMITS; a chosen path's title and question are the wire's). Task 92c (the
 * owner's answer "Four per path" A, 5 Nov): the person puts viewpoints together as freely as the AIs, so a path's viewpoints
 * meet only the one technical bound (every viewpoint one menu can hold); the person's own words and a dig's picks in it stay
 * at most 4, counted together as the contract counts them.
 */
export const PATH_PLAN_LIMITS = Object.freeze({
  viewpointsPerPathMax: START_STEP_LIMITS.pathMembersMax,
  ownWordsAndPicksPerPathMax: START_STEP_LIMITS.ownWordsAndPicksPerPathMax,
  pathsMax: START_STEP_LIMITS.pathsMax,
  freePathsMax: START_STEP_LIMITS.freePathsMax,
  ownTextMaxChars: START_STEP_LIMITS.ownTextMaxChars,
  titleMaxChars: START_STEP_LIMITS.pathTitleMaxChars,
  questionMaxChars: START_STEP_LIMITS.pathQuestionMaxChars
});

/** A dig pick's number: 1..16, as the contract's pick_no members allow. */
const PICK_NO_MAX = 16;
/** Suggestions shown at a time (spec §2 item 5: "At most two at a time"). */
const SUGGESTIONS_SHOWN_MAX = 2;

/** Where a viewpoint (a chip on a path) came from: the menu (or one of its cards), a dig's pick, or the person's own words. */
export type PlanViewpointSource = { kind: "MENU"; viewpointId: string } | { kind: "PICK"; pickNo: number } | { kind: "OWN" };
export type PlanViewpoint = Readonly<{ key: string; source: PlanViewpointSource; title: string | null; question: string; angleId: string | null }>;
export type PlanPath = Readonly<{
  key: string;
  title: string;
  question: string;
  viewpoints: readonly PlanViewpoint[];
  /** Who wrote the words: the menu's AI, the AI combine, the person, a combine still being written, or the joined fallback. */
  wording: "AI" | "COMBINED" | "PERSON" | "WRITING" | "FALLBACK";
  combineRef: string | null;
  menuPathRef: string | null;
  isNew: boolean;
  tag: "PUT_TOGETHER_BY_US" | "COMBINED_BY_YOU" | "ADDED_BY_YOU" | "ADDED_WHEN_WIDENED" | null;
  /** The person's words stay while the viewpoints changed: the page asks "Rewrite it for me / Keep my wording". */
  askReword: boolean;
  /** Paths linked into this one, and the words written for them; absent: a path of its own, or one another release combined. */
  linked?: PlanLinked;
}>;
/** Words written for linked paths; `paths`: the keys of the paths they were written for. */
export type PlanWordsFor = Readonly<{ title: string; question: string; paths: readonly string[] }>;
export type PlanLinked = Readonly<{
  /** The paths as they were before they were linked, in the order on screen. */
  from: readonly PlanPath[];
  /** The key of the one whose place on the list the linked path holds. */
  at: string;
  /** The last words an AI wrote, for "Back to the AI's words"; out of date when `paths` are not the linked paths any more. */
  ai: (PlanWordsFor & Readonly<{ combineRef: string }>) | null;
  /** The paths the person's own words (the path's, when PERSON) were written for. */
  ownFor?: readonly string[];
  /** The person's own words while an AI writes in their place at their press: a writing that fails gives them back. */
  own?: PlanWordsFor;
  /** The paths the last writing failed for. */
  failedFor?: readonly string[];
}>;
export type PathPlanQuestionSwap = Readonly<{ cardId: string; question: string; original: string }>;
/** One Undo step: what the plan was before the change. "WIDTH" when How wide made it, "CHANGE" for everything else. */
export type PathPlanSnapshot = Readonly<{
  paths: readonly PlanPath[];
  more: readonly PlanPath[];
  width: number;
  done: readonly string[];
  questionSwap: PathPlanQuestionSwap | null;
  kind: "WIDTH" | "CHANGE";
  /** The linked path whose words the person was typing: their next letters there are the same step. */
  typed?: string;
}>;
export type PathPlan = Readonly<{
  paths: readonly PlanPath[];
  more: readonly PlanPath[];
  /** Path keys and chip keys picked to combine (never an Undo step). */
  selected: readonly string[];
  /**
   * Design Document v2 (16b): the path "Combine with…" is picking for, so the next row pressed joins it. A ticked box sets
   * none: one box ticked is only a tick. It counts only while it is the one selected key (`isPicking`).
   */
  picking?: string;
  width: number;
  freePlan: boolean;
  undo: readonly PathPlanSnapshot[];
  cards: readonly StartCard[];
  suggestions: readonly StartSuggestion[];
  /** Suggestions applied or dismissed. */
  done: readonly string[];
  questionSwap: PathPlanQuestionSwap | null;
  /** Every menu path the plan has seen, so a later revision adds only its new ones. */
  seenPathRefs: readonly string[];
  nextKey: number;
  /**
   * The keys of the list's rows in their order on screen, ticked or not, linked or not; absent: the paths, then more. A key
   * whose path is gone stays, so Undo puts the path back in its place.
   */
  rows?: readonly string[];
}>;
/** MOVE_SELECTED stays in the model; no row sends it (Task 72). MOVE_CHIP's toPathKey is a path key, or "NEW". */
export type PathPlanAction =
  | { type: "SELECT" | "UNSELECT"; key: string; picking?: true }
  | { type: "CLEAR_SELECTION" }
  | { type: "COMBINE_SELECTED" }
  | { type: "COMBINE_WRITTEN"; key: string; title: string; question: string; combineRef: string }
  /** `quiet`: the writing was stopped (a page that came back), which is no failure to tell. */
  | { type: "COMBINE_FAILED"; key: string; quiet?: true }
  | { type: "SPLIT"; key: string }
  | { type: "MOVE"; key: string; to: number }
  | { type: "MOVE_CHIP"; chipKey: string; toPathKey: string }
  | { type: "MOVE_SELECTED"; toPathKey: string }
  | { type: "REMOVE"; key: string }
  | { type: "REWRITE"; key: string; title?: string; question: string }
  | { type: "KEEP_WORDING"; key: string }
  | { type: "REWORD"; key: string }
  | { type: "ADD_OWN"; text: string; intoPathKey: string | null; swapWithKey?: string }
  | { type: "ADD_FROM_MORE"; key: string; intoPathKey: string | null; swapWithKey?: string }
  /** With `max` (the most paths the person's plan allows) the card is a row of the ticked list, and nothing is moved to make room. */
  | { type: "USE_CARD"; cardId: string; intoPathKey: string | null; swapWithKey?: string; max?: number }
  | { type: "MAKE_MY_QUESTION"; cardId: string; originalQuestion: string; max?: number }
  | { type: "APPLY_SUGGESTION" | "DISMISS_SUGGESTION"; suggestionId: string }
  | { type: "SET_WIDTH"; width: number }
  | { type: "UNDO" }
  | PathLinkAction;
/**
 * The ticked list's changes. `key` names a row: a path's own key, or a linked path's; UNTICK and TAKE_OUT also take the key of
 * a path inside a linked one. `max`: the most paths the person's plan allows.
 */
export type PathLinkAction =
  | { type: "TICK"; key: string; max: number }
  | { type: "UNTICK"; key: string }
  | { type: "TICK_FIRST"; count: number }
  | { type: "UNTICK_ALL" }
  | { type: "LINK"; key: string; withKey: string }
  | { type: "TAKE_OUT"; key: string }
  | { type: "TAKE_APART"; key: string }
  /** `atStart`: Start asks for it, so it is no Undo step and never touches the person's own words. */
  | { type: "WRITE_JOINED"; key: string; atStart?: true }
  | { type: "JOINED_WORDS_KNOWN"; key: string; title: string; question: string; combineRef: string }
  | { type: "SET_JOINED_WORDS"; key: string; title: string; question: string }
  | { type: "BACK_TO_AI_WORDS" | "KEEP_JOINED_WORDS" | "WRITE_MYSELF"; key: string }
  | { type: "ADD_OWN_PATH"; text: string; max: number }
  | { type: "REMOVE_OWN_PATH"; key: string };
/** VIEWPOINTS_FULL: the one technical bound; OWN_WORDS_FULL: a fifth of the person's own words or a dig's picks in a path. */
export type PathPlanRefusal = "VIEWPOINTS_FULL" | "OWN_WORDS_FULL" | "PATHS_FULL" | "EMPTY" | "TOO_LONG" | "LAST_PATH";
/** The plan after an action; `folded`: path keys folded into "+ N more", bottom first; `added`: path keys widening added. */
export type PathPlanResult = Readonly<{ plan: PathPlan; refusal: PathPlanRefusal | null; folded: readonly string[]; added: readonly string[] }>;

/** A width How wide can hold: a whole number of paths from 1 to 7; anything else is TypeError("PATH_PLAN_WIDTH_INVALID"). */
function checkedWidth(width: number): number {
  if (!Number.isSafeInteger(width) || width < 1 || width > PATH_PLAN_LIMITS.pathsMax) throw new TypeError("PATH_PLAN_WIDTH_INVALID");
  return width;
}

/** Free's width is at most 3 whatever it is asked for. */
function cappedWidth(width: number, freePlan: boolean): number {
  return freePlan ? Math.min(width, PATH_PLAN_LIMITS.freePathsMax) : width;
}

function menuViewpoint(viewpoint: StartMenuViewpoint): PlanViewpoint {
  return {
    key: viewpoint.viewpoint_id, source: { kind: "MENU", viewpointId: viewpoint.viewpoint_id }, title: viewpoint.title,
    question: viewpoint.question, angleId: viewpoint.angle_id
  };
}

function menuPath(path: StartMenuPath, viewpoints: ReadonlyMap<string, StartMenuViewpoint>): PlanPath {
  return {
    key: path.path_ref,
    title: path.title,
    question: path.question,
    viewpoints: path.viewpoint_ids.map((id) => {
      const viewpoint = viewpoints.get(id);
      if (viewpoint === undefined) throw new TypeError("PATH_PLAN_MENU_INVALID");
      return menuViewpoint(viewpoint);
    }),
    wording: "AI",
    combineRef: null,
    menuPathRef: path.path_ref,
    isNew: path.is_new,
    tag: path.put_together ? "PUT_TOGETHER_BY_US" : null,
    askReword: false
  };
}

/** The plan of a merged menu: its first `width` paths in (Free: at most 3), the rest under "+ N more" in the menu's order. */
export function pathPlanFromMenu(menu: StartMenu, width: number, freePlan: boolean): PathPlan {
  const asked = cappedWidth(checkedWidth(width), freePlan);
  const viewpoints = new Map(menu.viewpoints.map((viewpoint) => [viewpoint.viewpoint_id, viewpoint] as const));
  const all = menu.paths.map((path) => menuPath(path, viewpoints));
  return {
    paths: all.slice(0, asked),
    more: all.slice(asked),
    selected: [],
    width: asked,
    freePlan,
    undo: [],
    cards: menu.cards,
    suggestions: menu.suggestions,
    done: [],
    questionSwap: null,
    seenPathRefs: menu.paths.map((path) => path.path_ref),
    nextKey: 1
  };
}

/**
 * Intent first (Task 8 review): a plan written again with the person's own paths, and how many of them came over as nothing because
 * every own word in them was already carried (a true duplicate: the same words are sent once). Room never leaves one out.
 */
export type PathPlanCarried = Readonly<{
  plan: PathPlan;
  leftOut: number;
  /** What was left out is one of exactly two paths of the person's own words, on their own, that said the same: the other is kept. Absent: not so. */
  ownTwice?: true;
}>;

/**
 * Intent first (plan 2026-12-21, Task 8 review, rounds 1 to 3; the controller's ruling "what the person typed is kept, but never by
 * breaking the plan's own rules"): the plan of a menu written again (`fresh`) with what the person typed on the old plan carried
 * over, as paths of their own:
 *  - a path of their own words, or one whose words they rewrote, comes as one path with those words (its own words are its
 *    viewpoints; a rewritten path of the AI's viewpoints becomes its rewritten question as their words, those viewpoints belonging
 *    to the old menu); their own words typed into a path of the AI's come as one path of their own (one in its own words; more,
 *    joined);
 *  - paths of their own that they linked stay linked, with everything the link had: an AI's words written for them (asked for and
 *    counted already), the person's changes, words on their way, or none yet, which Start then asks for;
 *  - a link with a path of the old menu in it goes with that menu, and so do an AI's words for it, also those the person kept
 *    without changing a letter: they are not words the person wrote. Their words for it come as said above; with none, each path of
 *    their own in it comes as the path it was;
 *  - each own text once, as Start sends it (`own_text`; the server takes the same own words once in a Start): a path whose own
 *    words were all carried already comes as nothing (counted in `leftOut`); one with some left keeps those;
 *  - in the person's order and where they were, as the plan's own rules keep them: those on the list stay on it while How wide
 *    holds them (the rest go to the front of "+ N more", as a path swapped off the list does), those in "+ N more" stay there; no
 *    count bounds "+ N more" (it is never sent at Start), so room never leaves one out;
 *  - the new menu's paths fill what is left of the list; one asking the words of a carried path on the list goes to "+ N more"
 *    beside the others (the person's own path stays chosen; a menu path off the list is never sent).
 * What names the old menu's paths (picks, combines, links, the selection, suggestions applied, Undo) cannot carry and goes. A path of
 * their own as it was keeps its key; any other takes a new one from the plan's own counter, so no two paths ever meet on one.
 */
export function pathPlanWithOwnFrom(fresh: PathPlan, old: PathPlan): PathPlanCarried {
  const keys = keyCounter(Math.max(fresh.nextKey, old.nextKey));
  const same = (words: string): string => words.trim();
  /** Own texts already carried, as Start sends them. */
  const sent = new Set<string>();
  let leftOut = 0;
  const ownOf = (question: string): PlanViewpoint => ({ key: keys.own(), source: { kind: "OWN" }, title: null, question, angleId: null });
  const linkedOwn = (path: PlanPath): boolean => path.linked !== undefined && path.linked.from.every(isOwnOnly);
  // These first: the same own text also alone elsewhere is the one left out, never the link an AI's words were written for.
  const wholeLinks = new Set([...old.paths, ...old.more].map(adopted).filter(linkedOwn).filter((path) => {
    const texts = path.viewpoints.map((viewpoint) => same(viewpoint.question));
    if (texts.some((text) => sent.has(text))) return false;
    for (const text of texts) sent.add(text);
    return true;
  }).map((path) => path.key));
  const carried = (listed: PlanPath): readonly PlanPath[] => {
    const seen = adopted(listed);
    if (wholeLinks.has(seen.key)) return [seen];
    // Linked paths whose words an AI is writing over the person's own: theirs are what they typed.
    const theirs = seen.wording === "WRITING" ? seen.linked?.own : undefined;
    const path: PlanPath = theirs === undefined ? seen : { ...seen, title: theirs.title, question: theirs.question, wording: "PERSON" };
    const typed = path.viewpoints.filter((viewpoint) => viewpoint.source.kind === "OWN");
    const byAi = seen.linked?.ai ?? null;
    const rewritten = path.wording === "PERSON" && (byAi === null || !sameText(byAi, path));
    if (typed.length === 0 && !rewritten) return [];
    if (!rewritten && listed.linked !== undefined && seen.linked !== undefined) {
      const theirPaths = seen.linked.from.filter((one) => isOwnOnly(one) && one.viewpoints.every((viewpoint) => !sent.has(same(viewpoint.question))));
      for (const viewpoint of theirPaths.flatMap((one) => one.viewpoints)) sent.add(same(viewpoint.question));
      if (theirPaths.length === 0) leftOut += 1;
      return theirPaths;
    }
    const left = typed.filter((viewpoint) => !sent.has(same(viewpoint.question))).map((viewpoint) => ({ ...viewpoint, key: keys.own() }));
    let made: PlanPath | null = null;
    if (rewritten) {
      const own = left.length > 0 ? left : sent.has(same(path.question)) || same(path.question).length === 0 ? [] : [ownOf(path.question)];
      if (own.length > 0) made = { ...madePath(keys.next()), title: path.title, question: path.question, viewpoints: own, wording: "PERSON", tag: "ADDED_BY_YOU" };
    } else if (left.length === 1) {
      made = inOwnWords(madePath(keys.next()), left[0]!);
    } else if (left.length > 1) {
      const words = joinedPathWords(left.map((viewpoint) => ({ title: viewpointTitle(viewpoint), question: viewpoint.question })));
      made = { ...madePath(keys.next()), ...words, viewpoints: left, wording: "PERSON", tag: "ADDED_BY_YOU" };
    }
    if (made === null) {
      leftOut += 1;
      return [];
    }
    for (const viewpoint of made.viewpoints) sent.add(same(viewpoint.question));
    return [made];
  };
  const fromList = old.paths.flatMap(carried);
  const fromMore = old.more.flatMap(carried);
  const alone = [...old.paths, ...old.more].map(adopted)
    .filter((path) => path.linked === undefined && isOwnOnly(path) && path.viewpoints.length === 1 && same(path.question) === same(path.viewpoints[0]!.question))
    .map((path) => same(path.question));
  const ownTwice = leftOut === 1 && alone.length - new Set(alone).size === 1 ? { ownTwice: true as const } : {};
  if (fromList.length === 0 && fromMore.length === 0) return { plan: fresh, leftOut, ...ownTwice };
  const onList = fromList.slice(0, fresh.width);
  const asked = new Set(onList.flatMap((path) => [path, ...(path.linked?.from ?? [])]).map((path) => same(path.question)));
  const menuFirst = fresh.paths.filter((path) => !asked.has(same(path.question)));
  const menuAsked = fresh.paths.filter((path) => asked.has(same(path.question)));
  const room = Math.max(0, fresh.width - onList.length);
  const plan: PathPlan = {
    ...fresh, paths: [...onList, ...menuFirst.slice(0, room)],
    more: [...fromList.slice(fresh.width), ...fromMore, ...[...menuFirst.slice(room), ...menuAsked].map(intoMore), ...fresh.more],
    nextKey: keys.value
  };
  return { plan, leftOut, ...ownTwice };
}

/**
 * The angle kinds whose paths speak to what the person will do with the answer, most practical first: what to actually do
 * (PRACTICAL), then what the person is worried about or trying to decide (ASKER_WORRY).
 */
export const PATH_PLAN_FOR_THE_PERSON_KINDS: readonly StartAngle["kind"][] = Object.freeze(["PRACTICAL", "ASKER_WORRY"]);

/**
 * The plan the AIs choose when the person said what the answer is for: the menu's first `width` paths (pathPlanFromMenu), except
 * that when none of them looks from a PRACTICAL or ASKER_WORRY angle and a path in "+ N more" does, the first such path (a
 * PRACTICAL one before an ASKER_WORRY one) takes the place of the last path in; the path it replaces goes back to "+ N more", which
 * stays in the menu's order. A menu with no such path, or a plan that already runs one, is pathPlanFromMenu's plan unchanged. Used
 * only when the AIs choose: a plan the person shapes is never changed by it.
 */
export function pathPlanFromMenuForPurpose(menu: StartMenu, width: number, freePlan: boolean): PathPlan {
  const plan = pathPlanFromMenu(menu, width, freePlan);
  const kindOf = new Map(menu.angles.map((angle) => [angle.angle_id, angle.kind] as const));
  const looksFrom = (path: PlanPath, kind: StartAngle["kind"]): boolean =>
    path.viewpoints.some((viewpoint) => viewpoint.angleId !== null && kindOf.get(viewpoint.angleId) === kind);
  const forThePerson = (path: PlanPath): boolean => PATH_PLAN_FOR_THE_PERSON_KINDS.some((kind) => looksFrom(path, kind));
  if (plan.paths.length === 0 || plan.paths.some(forThePerson)) return plan;
  for (const kind of PATH_PLAN_FOR_THE_PERSON_KINDS) {
    const chosen = plan.more.find((path) => looksFrom(path, kind));
    if (chosen === undefined) continue;
    const paths = [...plan.paths.slice(0, -1), chosen];
    const inPlan = new Set(paths.map((path) => path.key));
    return { ...plan, paths, more: [...plan.paths, ...plan.more].filter((path) => !inPlan.has(path.key)) };
  }
  return plan;
}

/**
 * A late merge's menu (a later revision): its paths the plan has not seen go to the end of more, marked new, never onto
 * the list; its suggestions the plan does not hold are added after the others. Every Undo step's more gets the same new
 * paths, so undoing a change never takes a late idea away. The same object when nothing is new.
 */
export function pathPlanWithRevision(plan: PathPlan, menu: StartMenu): PathPlan {
  const seen = new Set(plan.seenPathRefs);
  const viewpoints = new Map(menu.viewpoints.map((viewpoint) => [viewpoint.viewpoint_id, viewpoint] as const));
  const fresh = menu.paths.filter((path) => !seen.has(path.path_ref)).map((path): PlanPath => ({ ...menuPath(path, viewpoints), isNew: true }));
  const held = new Set(plan.suggestions.map((suggestion) => suggestion.suggestion_id));
  const suggestions = menu.suggestions.filter((suggestion) => !held.has(suggestion.suggestion_id));
  if (fresh.length === 0 && suggestions.length === 0) return plan;
  const withFresh = (more: readonly PlanPath[]): readonly PlanPath[] => fresh.length === 0 ? more : [...more, ...fresh];
  return {
    ...plan,
    more: withFresh(plan.more),
    suggestions: suggestions.length === 0 ? plan.suggestions : [...plan.suggestions, ...suggestions],
    seenPathRefs: fresh.length === 0 ? plan.seenPathRefs : [...plan.seenPathRefs, ...fresh.map((path) => path.key)],
    undo: fresh.length === 0 ? plan.undo : plan.undo.map((step) => ({ ...step, more: withFresh(step.more) }))
  };
}

/**
 * The plan of a dig's picks: one path per pick, in pick order, with nothing under "+ N more". Its width is the most paths
 * a dig may send (Free 3, else 7). The person's own pick keeps their words, marked added by them. Picks the plan cannot
 * hold (more than that width, a repeated or out-of-range number) are TypeError("PATH_PLAN_PICKS_INVALID").
 */
export function pathPlanFromPicks(
  picks: readonly Readonly<{ pickNo: number; title: string | null; question: string; own: boolean }>[],
  freePlan: boolean
): PathPlan {
  const width = freePlan ? PATH_PLAN_LIMITS.freePathsMax : PATH_PLAN_LIMITS.pathsMax;
  const numbers = picks.map((pick) => pick.pickNo);
  if (picks.length > width || new Set(numbers).size !== numbers.length
    || numbers.some((no) => !Number.isSafeInteger(no) || no < 1 || no > PICK_NO_MAX)) {
    throw new TypeError("PATH_PLAN_PICKS_INVALID");
  }
  const paths = picks.map((pick, index): PlanPath => ({
    key: `p${index + 1}`,
    title: pick.title ?? cutText(pick.question, PATH_PLAN_LIMITS.titleMaxChars),
    question: pick.question,
    viewpoints: [{ key: `k${pick.pickNo}`, source: { kind: "PICK", pickNo: pick.pickNo }, title: pick.title, question: pick.question, angleId: null }],
    wording: pick.own ? "PERSON" : "AI",
    combineRef: null,
    menuPathRef: null,
    isNew: false,
    tag: pick.own ? "ADDED_BY_YOU" : null,
    askReword: false
  }));
  return {
    paths, more: [], selected: [], width, freePlan, undo: [], cards: [], suggestions: [], done: [], questionSwap: null, seenPathRefs: [],
    nextKey: picks.length + 1
  };
}

/** A path the person made or changed: their words, their own viewpoint, or a path they combined or added. Never folded. */
export function isPersonPath(path: PlanPath): boolean {
  return path.wording === "PERSON" || path.tag === "ADDED_BY_YOU" || path.tag === "COMBINED_BY_YOU"
    || path.viewpoints.some((viewpoint) => viewpoint.source.kind === "OWN");
}

/** Whether the person changed the list: an Undo step of kind CHANGE is on the stack (How wide alone is not a change). */
export function pathPlanChanged(plan: PathPlan): boolean {
  return plan.undo.some((step) => step.kind === "CHANGE");
}

function memberOf(viewpoint: PlanViewpoint): StartPathMember {
  switch (viewpoint.source.kind) {
    case "MENU": return { viewpoint_id: viewpoint.source.viewpointId };
    case "PICK": return { pick_no: viewpoint.source.pickNo };
    case "OWN": return { own_text: viewpoint.question };
  }
}

/** What Start sends: each path's words as the list shows them, and its members, in the order on screen, with its combine reference when it has one. */
export function pathPlanToStartPaths(plan: PathPlan): readonly StartPathChoice[] {
  const paths = plan.paths.map(adopted);
  return (isTexts(plan.rows) ? inOrder(paths, rowOrder(plan)) : paths).map((path) => {
    const choice: StartPathChoice = { title: path.title, question: path.question, members: path.viewpoints.map(memberOf) };
    return path.combineRef === null ? choice : { ...choice, combine_ref: path.combineRef };
  });
}

/**
 * A path's viewpoints as the combine call reads them, and as the server reads the same members at Start (Task 33): the
 * combine reference binds their hash. A dig's pick goes without its title: the server knows a pick by its text alone.
 */
export function pathPlanCombineMembers(path: PlanPath): readonly StartCombineMember[] {
  return path.viewpoints.map((viewpoint) => ({
    viewpoint_id: viewpoint.source.kind === "MENU" ? viewpoint.source.viewpointId : null,
    pick_no: viewpoint.source.kind === "PICK" ? viewpoint.source.pickNo : null,
    title: viewpoint.source.kind === "PICK" ? null : viewpoint.title,
    question: viewpoint.question
  }));
}

const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/**
 * One key for a set of combine members whatever their order: sorted as the API's startMembersHash sorts them (viewpoint id,
 * pick number, question) and written as its canonical JSON (keys sorted, no spaces), so the page's cache of written
 * combines and the server's signed combine reference agree on what "the same members" means.
 */
export function combineMembersKey(members: readonly StartCombineMember[]): string {
  const sorted = [...members].sort((a, b) => compareText(a.viewpoint_id ?? "", b.viewpoint_id ?? "")
    || (a.pick_no ?? 0) - (b.pick_no ?? 0) || compareText(a.question, b.question));
  return JSON.stringify(sorted.map((member) => ({
    pick_no: member.pick_no, question: member.question, title: member.title, viewpoint_id: member.viewpoint_id
  })));
}

/**
 * `text` when it fits in `max` UTF-16 code units; else whole code points (never half an emoji) and "…", at most `max` in
 * all. The kernel's cutPathText (Task 33b), the cut of the one join, so the page and the server cut alike.
 */
export { cutText };

const unchanged = (plan: PathPlan): PathPlanResult => ({ plan, refusal: null, folded: [], added: [] });
const refused = (plan: PathPlan, refusal: PathPlanRefusal): PathPlanResult => ({ plan, refusal, folded: [], added: [] });

/**
 * Why one path cannot hold these viewpoints (Task 92c, the owner's answer A): more than the one technical bound
 * (VIEWPOINTS_FULL), or more than four of the person's own words and a dig's picks, counted together (OWN_WORDS_FULL); null
 * when it can.
 */
function pathFullRefusal(viewpoints: readonly PlanViewpoint[]): PathPlanRefusal | null {
  if (viewpoints.length > PATH_PLAN_LIMITS.viewpointsPerPathMax) return "VIEWPOINTS_FULL";
  const ownWordsAndPicks = viewpoints.filter((viewpoint) => viewpoint.source.kind !== "MENU").length;
  return ownWordsAndPicks > PATH_PLAN_LIMITS.ownWordsAndPicksPerPathMax ? "OWN_WORDS_FULL" : null;
}

/** The plan with `next` applied and the plan as it was pushed as one Undo step. */
function stepped(plan: PathPlan, kind: PathPlanSnapshot["kind"], next: Partial<PathPlan>): PathPlan {
  const snapshot: PathPlanSnapshot = { paths: plan.paths, more: plan.more, width: plan.width, done: plan.done, questionSwap: plan.questionSwap, kind };
  return { ...plan, ...next, undo: [...plan.undo, snapshot] };
}

/** The selected keys still on the list (a path key, or a chip key of a path on it). */
function selectedIn(selected: readonly string[], paths: readonly PlanPath[]): readonly string[] {
  const onList = new Set(paths.flatMap((path) => [path.key, ...path.viewpoints.map((viewpoint) => viewpoint.key)]));
  return selected.every((key) => onList.has(key)) ? selected : selected.filter((key) => onList.has(key));
}

const isChip = (paths: readonly PlanPath[], key: string): boolean =>
  paths.some((path) => path.viewpoints.some((viewpoint) => viewpoint.key === key));

/** A path going into "+ N more": "Added when you widened" no longer says anything there (a path put together by us is that again). */
function intoMore(path: PlanPath): PlanPath {
  if (path.tag !== "ADDED_WHEN_WIDENED") return path;
  return { ...path, tag: path.wording === "AI" && path.viewpoints.length > 1 ? "PUT_TOGETHER_BY_US" : null };
}

/** A path widening brings in is marked "Added when you widened"; one the person made or changed keeps its own mark. */
function widened(path: PlanPath): PlanPath {
  return isPersonPath(path) ? path : { ...path, tag: "ADDED_WHEN_WIDENED" };
}

/** "Combine with…" is picking: its path is the one selected key, so the next row pressed is combined with it. */
export function isPicking(plan: PathPlan): boolean {
  return plan.selected.length === 1 && plan.picking !== undefined && plan.picking === plan.selected[0];
}

function select(plan: PathPlan, key: string, picking: boolean): PathPlanResult {
  const onList = plan.paths.some((path) => path.key === key) || isChip(plan.paths, key);
  if (!onList) return unchanged(plan);
  if (plan.selected.includes(key)) return picking && plan.picking !== key ? unchanged({ ...plan, picking: key }) : unchanged(plan);
  const selected = [...plan.selected, key];
  return unchanged(picking ? { ...plan, selected, picking: key } : { ...plan, selected });
}

function unselect(plan: PathPlan, key: string): PathPlanResult {
  if (!plan.selected.includes(key)) return unchanged(plan);
  return unchanged({ ...plan, selected: plan.selected.filter((one) => one !== key) });
}

/** Remove a path: the last one stays (LAST_PATH); one made only of the person's own words goes, any other to the front of more. */
function remove(plan: PathPlan, key: string): PathPlanResult {
  const index = plan.paths.findIndex((path) => path.key === key);
  if (index < 0) return isChip(plan.paths, key) ? removeChip(plan, key) : unchanged(plan);
  if (plan.paths.length === 1) return refused(plan, "LAST_PATH");
  const path = plan.paths[index]!;
  const paths = plan.paths.filter((_, at) => at !== index);
  const ownOnly = path.viewpoints.every((viewpoint) => viewpoint.source.kind === "OWN");
  return unchanged(stepped(plan, "CHANGE", {
    paths, more: ownOnly ? plan.more : [intoMore(path), ...plan.more], selected: selectedIn(plan.selected, paths)
  }));
}

/** Move a path to place `to` on the list (0 = the top; past the end = the bottom). */
function move(plan: PathPlan, key: string, to: number): PathPlanResult {
  const from = plan.paths.findIndex((path) => path.key === key);
  if (from < 0 || !Number.isSafeInteger(to)) return unchanged(plan);
  const place = Math.min(Math.max(to, 0), plan.paths.length - 1);
  if (place === from) return unchanged(plan);
  const paths = plan.paths.filter((_, at) => at !== from);
  paths.splice(place, 0, plan.paths[from]!);
  return unchanged(stepped(plan, "CHANGE", { paths }));
}

/**
 * How wide. Widening moves paths from the front of more to the end of the list until the list is that wide or more is
 * empty. Narrowing folds paths the person did not make or change into the front of more (in list order): first those
 * widening added, wherever they now are (spec §2 item 5: "Narrowing folds those back first"), then the others, each
 * from the bottom; when that cannot bring the list down to the width, nothing changes (PATHS_FULL).
 */
function setWidth(plan: PathPlan, width: number): PathPlanResult {
  const target = cappedWidth(checkedWidth(width), plan.freePlan);
  if (target === plan.width) return unchanged(plan);
  if (target > plan.width) {
    const coming = plan.more.slice(0, Math.max(0, target - plan.paths.length)).map(widened);
    const next = stepped(plan, "WIDTH", { width: target, paths: [...plan.paths, ...coming], more: plan.more.slice(coming.length) });
    return { plan: next, refusal: null, folded: [], added: coming.map((path) => path.key) };
  }
  const over = plan.paths.length - target;
  const bottomFirst = plan.paths.map((_, at) => plan.paths.length - 1 - at).filter((at) => !isPersonPath(plan.paths[at]!));
  const isWidened = (at: number): boolean => plan.paths[at]!.tag === "ADDED_WHEN_WIDENED";
  const folding = [...bottomFirst.filter(isWidened), ...bottomFirst.filter((at) => !isWidened(at))].slice(0, Math.max(0, over));
  if (folding.length < over) return refused(plan, "PATHS_FULL");
  const paths = plan.paths.filter((_, at) => !folding.includes(at));
  const leaving = plan.paths.filter((_, at) => folding.includes(at)).map(intoMore);
  const next = stepped(plan, "WIDTH", { width: target, paths, more: [...leaving, ...plan.more], selected: selectedIn(plan.selected, paths) });
  return { plan: next, refusal: null, folded: folding.map((at) => plan.paths[at]!.key), added: [] };
}

/** Undo the last step: the list, more, How wide, the suggestions done and the question swap as they were; nextKey goes on. */
function undo(plan: PathPlan): PathPlanResult {
  const last = plan.undo.at(-1);
  if (last === undefined) return unchanged(plan);
  return unchanged({
    ...plan, paths: last.paths, more: last.more, width: last.width, done: last.done, questionSwap: last.questionSwap,
    undo: plan.undo.slice(0, -1), selected: selectedIn(plan.selected, last.paths)
  });
}

/** New keys counted on from the plan's nextKey: a path's p<n>, the person's own words' o<n>. */
type KeyCounter = { next(): string; own(): string; readonly value: number };
function keyCounter(start: number): KeyCounter {
  let value = start;
  return { next: () => `p${value++}`, own: () => `o${value++}`, get value() { return value; } };
}

/** A viewpoint's title, or the start of its question when it has none (the person's own words, a pick without one). */
const viewpointTitle = (viewpoint: PlanViewpoint): string => viewpoint.title ?? cutText(viewpoint.question, PATH_PLAN_LIMITS.titleMaxChars);

/** A path this plan makes (a combine, a split, a chip on its own): no menu path behind it, words still to be set. */
function madePath(key: string): PlanPath {
  return { key, title: "", question: "", viewpoints: [], wording: "AI", combineRef: null, menuPathRef: null, isNew: false, tag: null, askReword: false };
}

/** One viewpoint in its own words: the AI's for a menu point or a pick, untagged; the person's own words stay theirs. */
function inOwnWords(path: PlanPath, viewpoint: PlanViewpoint): PlanPath {
  const own = viewpoint.source.kind === "OWN";
  return {
    ...path, viewpoints: [viewpoint], title: viewpointTitle(viewpoint), question: cutText(viewpoint.question, PATH_PLAN_LIMITS.questionMaxChars),
    wording: own ? "PERSON" : "AI", tag: own ? "ADDED_BY_YOU" : null, combineRef: null, askReword: false
  };
}

/**
 * Two or more viewpoints put together: an AI writes one question; until then their titles joined and their questions
 * numbered, by the one join the server also makes from the signed menu (Task 33b), so it stores them as the AIs' words.
 */
function joined(path: PlanPath, viewpoints: readonly PlanViewpoint[]): PlanPath {
  return {
    ...path, viewpoints,
    ...joinedPathWords(viewpoints.map((viewpoint) => ({ title: viewpointTitle(viewpoint), question: viewpoint.question }))),
    wording: "WRITING", tag: "COMBINED_BY_YOU", combineRef: null, askReword: false
  };
}

/**
 * The words rule when a path's viewpoints change: the person's words stay and the page asks "Rewrite it for me / Keep my
 * wording"; one viewpoint left speaks in its own words; two or more are joined to be written again; none, and the path
 * goes (null). A path still being written takes a new key, so the answer for its old viewpoints cannot land on it.
 */
function regrouped(path: PlanPath, viewpoints: readonly PlanViewpoint[], keys: KeyCounter): PlanPath | null {
  if (viewpoints.length === 0) return null;
  const kept = path.wording === "WRITING" ? { ...path, key: keys.next() } : path;
  if (path.wording === "PERSON") return { ...kept, viewpoints, combineRef: null, askReword: true };
  return viewpoints.length === 1 ? inOwnWords(kept, viewpoints[0]!) : joined(kept, viewpoints);
}

/** What the picked keys take from the list, other than from `intoKey`'s path: whole picked paths, and picked chips of other paths. */
type Taken = Readonly<{
  viewpoints: readonly PlanViewpoint[];
  /** The viewpoints each path the selection takes from keeps, by path key. */
  left: ReadonlyMap<string, readonly PlanViewpoint[]>;
  /** How many things are put together: a whole path counts once, a chip once. */
  parts: number;
  /** The place on the list of the first path the selection takes from. */
  firstAt: number;
}>;
function taken(plan: PathPlan, intoKey: string | null): Taken {
  const picked = new Set(plan.selected);
  const viewpoints: PlanViewpoint[] = [];
  const left = new Map<string, readonly PlanViewpoint[]>();
  let parts = 0;
  let firstAt = -1;
  plan.paths.forEach((path, at) => {
    if (path.key === intoKey) return;
    const whole = picked.has(path.key);
    const chips = whole ? path.viewpoints : path.viewpoints.filter((viewpoint) => picked.has(viewpoint.key));
    if (chips.length === 0) return;
    if (firstAt < 0) firstAt = at;
    parts += whole ? 1 : chips.length;
    viewpoints.push(...chips);
    left.set(path.key, path.viewpoints.filter((viewpoint) => !chips.includes(viewpoint)));
  });
  return { viewpoints, left, parts, firstAt };
}

/** The list with each path in `left` keeping only those viewpoints (by the words rule; a path left empty goes). */
function withLeft(paths: readonly PlanPath[], left: ReadonlyMap<string, readonly PlanViewpoint[]>, keys: KeyCounter): PlanPath[] {
  return paths.flatMap((path) => {
    const rest = left.get(path.key);
    if (rest === undefined) return [path];
    const next = regrouped(path, rest, keys);
    return next === null ? [] : [next];
  });
}

/**
 * Room for a change that added paths: while the list is wider than How wide, fold from the bottom the first path the AI
 * wrote that is untagged or put together by us, other than those this change made or changed (`touched`), into the
 * front of more (in list order). null when no such path is left (PATHS_FULL).
 */
function foldedToWidth(
  paths: readonly PlanPath[], more: readonly PlanPath[], width: number, touched: ReadonlySet<string>
): Readonly<{ paths: readonly PlanPath[]; more: readonly PlanPath[]; folded: readonly string[] }> | null {
  const folding: number[] = [];
  for (let at = paths.length - 1; at >= 0 && paths.length - folding.length > width; at -= 1) {
    const path = paths[at]!;
    if (path.wording === "AI" && (path.tag === null || path.tag === "PUT_TOGETHER_BY_US") && !touched.has(path.key)) folding.push(at);
  }
  if (paths.length - folding.length > width) return null;
  return {
    paths: paths.filter((_, at) => !folding.includes(at)),
    more: [...paths.filter((_, at) => folding.includes(at)).map(intoMore), ...more],
    folded: folding.map((at) => paths[at]!.key)
  };
}

/**
 * A change that may add paths, as one Undo step, after folding to How wide; PATHS_FULL and the same plan when it cannot.
 * `also`: what else the change sets (Make this my question's swap).
 */
function grown(plan: PathPlan, paths: readonly PlanPath[], touched: ReadonlySet<string>, nextKey: number, also: Partial<PathPlan> = {}): PathPlanResult {
  const room = foldedToWidth(paths, plan.more, plan.width, touched);
  if (room === null) return refused(plan, "PATHS_FULL");
  const next = stepped(plan, "CHANGE", { ...also, paths: room.paths, more: room.more, nextKey, selected: selectedIn(plan.selected, room.paths) });
  return { plan: next, refusal: null, folded: room.folded, added: [] };
}

/**
 * Combine what is picked (two or more parts: paths, or chips of other paths) into one new path in the place of the first
 * path it takes from, joined until an AI writes it. Any number of viewpoints, as the AIs may (Task 92c, the owner's answer
 * A): past the technical bound → VIEWPOINTS_FULL; more than four of the person's own words and picks → OWN_WORDS_FULL;
 * fewer than two parts, nothing. The selection is cleared.
 */
function combineSelected(plan: PathPlan): PathPlanResult {
  const pick = taken(plan, null);
  if (pick.parts < 2) return unchanged(plan);
  const full = pathFullRefusal(pick.viewpoints);
  if (full !== null) return refused(plan, full);
  const keys = keyCounter(plan.nextKey);
  const made = joined(madePath(keys.next()), pick.viewpoints);
  const above = withLeft(plan.paths.slice(0, pick.firstAt), pick.left, keys);
  const paths = [...above, made, ...withLeft(plan.paths.slice(pick.firstAt), pick.left, keys)];
  return unchanged(stepped(plan, "CHANGE", { paths, selected: [], nextKey: keys.value }));
}

/** How many paths combining what is picked would free (0 when it cannot be combined), for "Combining frees 1 path". */
export function pathPlanCombineFrees(plan: PathPlan): number {
  const result = combineSelected(plan);
  return result.plan === plan ? 0 : plan.paths.length - result.plan.paths.length;
}

/**
 * The AI's answer for a path still being written (on the list or in more): its words (COMBINED) or the joined words kept
 * (FALLBACK). Not an Undo step: Undo steps that hold the same path get the same answer, so undoing another change never
 * undoes it. Any other key (a path written, undone or regrouped since) changes nothing.
 */
function combineAnswered(plan: PathPlan, key: string, answered: (path: PlanPath) => PlanPath): PathPlanResult {
  const writing = (path: PlanPath): boolean => path.key === key && path.wording === "WRITING";
  if (!plan.paths.some(writing) && !plan.more.some(writing)) return unchanged(plan);
  const answer = (paths: readonly PlanPath[]): readonly PlanPath[] => paths.some(writing) ? paths.map((path) => writing(path) ? answered(path) : path) : paths;
  return unchanged({
    ...plan, paths: answer(plan.paths), more: answer(plan.more),
    undo: plan.undo.map((step) => step.paths.some(writing) || step.more.some(writing) ? { ...step, paths: answer(step.paths), more: answer(step.more) } : step)
  });
}

/** Split apart: each viewpoint of a path becomes its own path, in its own words, in the path's place (folding to How wide). */
function split(plan: PathPlan, key: string): PathPlanResult {
  const at = plan.paths.findIndex((path) => path.key === key);
  if (at < 0 || plan.paths[at]!.viewpoints.length < 2) return unchanged(plan);
  const keys = keyCounter(plan.nextKey);
  const pieces = plan.paths[at]!.viewpoints.map((viewpoint) => inOwnWords(madePath(keys.next()), viewpoint));
  const paths = [...plan.paths.slice(0, at), ...pieces, ...plan.paths.slice(at + 1)];
  return grown(plan, paths, new Set(pieces.map((piece) => piece.key)), keys.value);
}

/** The path on the list holding a chip, with its place. */
function chipHolder(plan: PathPlan, chipKey: string): Readonly<{ at: number; path: PlanPath; chip: PlanViewpoint }> | null {
  for (let at = 0; at < plan.paths.length; at += 1) {
    const path = plan.paths[at]!;
    const chip = path.viewpoints.find((viewpoint) => viewpoint.key === chipKey);
    if (chip !== undefined) return { at, path, chip };
  }
  return null;
}

/**
 * `viewpoints` taken from their paths (as `left` says) into the end of the path `intoKey`, by the words rule. `keys` goes
 * on from keys the caller already took (an own viewpoint's o<n>); `more` is more after the change (an idea taken from it).
 * The path then holds any number of viewpoints up to the technical bound (VIEWPOINTS_FULL) and at most four of the person's
 * own words and picks (OWN_WORDS_FULL; Task 92c).
 */
function movedInto(
  plan: PathPlan, intoKey: string, viewpoints: readonly PlanViewpoint[], left: ReadonlyMap<string, readonly PlanViewpoint[]>,
  keys: KeyCounter = keyCounter(plan.nextKey), more: readonly PlanPath[] = plan.more
): PathPlanResult {
  const into = plan.paths.find((path) => path.key === intoKey)!;
  const full = pathFullRefusal([...into.viewpoints, ...viewpoints]);
  if (full !== null) return refused(plan, full);
  const paths = withLeft(plan.paths, new Map<string, readonly PlanViewpoint[]>([...left, [intoKey, [...into.viewpoints, ...viewpoints]]]), keys);
  return unchanged(stepped(plan, "CHANGE", { paths, more, nextKey: keys.value, selected: selectedIn(plan.selected, paths) }));
}

/** A chip's ⋯: into another path on the list ("Move to path N"), or "NEW", its own path right under its path (folding to How wide). */
function moveChip(plan: PathPlan, chipKey: string, toPathKey: string): PathPlanResult {
  const from = chipHolder(plan, chipKey);
  if (from === null) return unchanged(plan);
  const rest = from.path.viewpoints.filter((viewpoint) => viewpoint !== from.chip);
  if (toPathKey === "NEW") {
    if (rest.length === 0) return unchanged(plan);
    const keys = keyCounter(plan.nextKey);
    const made = inOwnWords(madePath(keys.next()), from.chip);
    const source = regrouped(from.path, rest, keys)!;
    const paths = [...plan.paths.slice(0, from.at), source, made, ...plan.paths.slice(from.at + 1)];
    return grown(plan, paths, new Set([made.key, source.key]), keys.value);
  }
  if (toPathKey === from.path.key || !plan.paths.some((path) => path.key === toPathKey)) return unchanged(plan);
  return movedInto(plan, toPathKey, [from.chip], new Map([[from.path.key, rest]]));
}

/** Move what is picked (paths and chips of other paths) into one path on the list. The model keeps it; no row sends it (Task 72). */
function moveSelected(plan: PathPlan, toPathKey: string): PathPlanResult {
  if (!plan.paths.some((path) => path.key === toPathKey)) return unchanged(plan);
  const pick = taken(plan, toPathKey);
  if (pick.parts === 0) return unchanged(plan);
  const result = movedInto(plan, toPathKey, pick.viewpoints, pick.left);
  return result.refusal === null ? { ...result, plan: { ...result.plan, selected: [] } } : result;
}

/**
 * Remove a chip: its path keeps the rest (by the words rule), and the chip goes to the front of more as its own path; the
 * person's own words are dropped instead. A path's only chip is the path itself (Remove of the path).
 */
function removeChip(plan: PathPlan, chipKey: string): PathPlanResult {
  const from = chipHolder(plan, chipKey)!;
  if (from.path.viewpoints.length === 1) return remove(plan, from.path.key);
  const keys = keyCounter(plan.nextKey);
  const paths = withLeft(plan.paths, new Map([[from.path.key, from.path.viewpoints.filter((viewpoint) => viewpoint !== from.chip)]]), keys);
  const more = from.chip.source.kind === "OWN" ? plan.more : [inOwnWords(madePath(keys.next()), from.chip), ...plan.more];
  return unchanged(stepped(plan, "CHANGE", { paths, more, nextKey: keys.value, selected: selectedIn(plan.selected, paths) }));
}

/**
 * Rewrite: the person's own words for a path on the list, trimmed (empty → EMPTY, over the wire's lengths → TOO_LONG).
 * A path still being written takes a new key, so its combine answer, which may still come, can never land on it later
 * (after a chip moves in and "Rewrite it for me" makes it written again with other viewpoints).
 */
function rewrite(plan: PathPlan, key: string, title: string | undefined, question: string): PathPlanResult {
  const at = plan.paths.findIndex((path) => path.key === key);
  if (at < 0) return unchanged(plan);
  const path = plan.paths[at]!;
  const words = { title: title === undefined ? path.title : title.trim(), question: question.trim() };
  if (words.title === "" || words.question === "") return refused(plan, "EMPTY");
  if (words.title.length > PATH_PLAN_LIMITS.titleMaxChars || words.question.length > PATH_PLAN_LIMITS.questionMaxChars) return refused(plan, "TOO_LONG");
  if (words.title === path.title && words.question === path.question) return unchanged(plan);
  const keys = keyCounter(plan.nextKey);
  const rewritten: PlanPath = {
    ...path, ...words, key: path.wording === "WRITING" ? keys.next() : path.key, wording: "PERSON", combineRef: null, askReword: false
  };
  const paths = plan.paths.map((one, place) => place === at ? rewritten : one);
  return unchanged(stepped(plan, "CHANGE", { paths, nextKey: keys.value, selected: selectedIn(plan.selected, paths) }));
}

/** The answer to "Rewrite it for me / Keep my wording" on a path that asks: keep the words, or write them again (words rule). */
function reword(plan: PathPlan, key: string, keep: boolean): PathPlanResult {
  const at = plan.paths.findIndex((path) => path.key === key && path.askReword);
  if (at < 0) return unchanged(plan);
  const path = plan.paths[at]!;
  const next = keep ? { ...path, askReword: false } : path.viewpoints.length === 1 ? inOwnWords(path, path.viewpoints[0]!) : joined(path, path.viewpoints);
  return unchanged(stepped(plan, "CHANGE", { paths: plan.paths.map((one, place) => place === at ? next : one) }));
}

/** Why the person's own words cannot be sent (already trimmed): none, or over 1000 UTF-16 code units. */
function ownWordsRefusal(words: string): PathPlanRefusal | null {
  if (words === "") return "EMPTY";
  return words.length > PATH_PLAN_LIMITS.ownTextMaxChars ? "TOO_LONG" : null;
}

const ownViewpoint = (key: string, words: string): PlanViewpoint => ({ key, source: { kind: "OWN" }, title: null, question: words, angleId: null });
const onList = (plan: PathPlan, key: string): boolean => plan.paths.some((path) => path.key === key);

/**
 * A new path onto the list, as one Undo step: in the place of `swapWithKey` (a path on the list, which goes to the front of
 * more), else at the end while the list is narrower than How wide, else PATHS_FULL. `more` is more without the new path.
 */
function withNewPath(plan: PathPlan, path: PlanPath, swapWithKey: string | undefined, more: readonly PlanPath[], nextKey: number): PathPlanResult {
  if (swapWithKey === undefined) {
    if (plan.paths.length >= plan.width) return refused(plan, "PATHS_FULL");
    return unchanged(stepped(plan, "CHANGE", { paths: [...plan.paths, path], more, nextKey }));
  }
  const at = plan.paths.findIndex((one) => one.key === swapWithKey);
  if (at < 0) return unchanged(plan);
  const paths = plan.paths.map((one, place) => place === at ? path : one);
  return unchanged(stepped(plan, "CHANGE", { paths, more: [intoMore(plan.paths[at]!), ...more], nextKey, selected: selectedIn(plan.selected, paths) }));
}

/**
 * "+ Add your own path…": the person's words, trimmed (EMPTY; TOO_LONG over 1000 code units), kept as written: into a
 * path on the list (no extra path; a swap asked with it is not needed; a fifth of their own words there → OWN_WORDS_FULL,
 * Task 92c), or as their own path, added by them.
 */
function addOwn(plan: PathPlan, text: string, intoPathKey: string | null, swapWithKey: string | undefined): PathPlanResult {
  const words = text.trim();
  const refusal = ownWordsRefusal(words);
  if (refusal !== null) return refused(plan, refusal);
  const keys = keyCounter(plan.nextKey);
  const own = ownViewpoint(keys.own(), words);
  if (intoPathKey !== null) return onList(plan, intoPathKey) ? movedInto(plan, intoPathKey, [own], new Map(), keys) : unchanged(plan);
  return withNewPath(plan, inOwnWords(madePath(keys.next()), own), swapWithKey, plan.more, keys.value);
}

/** "+ Look into this" on an idea in more: its viewpoints into a path on the list (no extra path), or the idea as its own path. */
function addFromMore(plan: PathPlan, key: string, intoPathKey: string | null, swapWithKey: string | undefined): PathPlanResult {
  const idea = plan.more.find((path) => path.key === key);
  if (idea === undefined) return unchanged(plan);
  const more = plan.more.filter((path) => path !== idea);
  if (intoPathKey !== null) {
    return onList(plan, intoPathKey) ? movedInto(plan, intoPathKey, idea.viewpoints, new Map(), keyCounter(plan.nextKey), more) : unchanged(plan);
  }
  return withNewPath(plan, idea, swapWithKey, more, plan.nextKey);
}

/** A card's own viewpoint: its key is the card id. */
const cardViewpoint = (card: StartCard): PlanViewpoint => ({
  key: card.card_id, source: { kind: "MENU", viewpointId: card.card_id }, title: card.new_path.title, question: card.new_path.question, angleId: null
});

/**
 * "Another way to see it": the card's own path (its viewpoint is the card id) into a path on the list, or as a path. A card
 * is used once: one already on the list changes nothing, and one whose path waits in more comes back from there.
 */
function useCard(plan: PathPlan, cardId: string, intoPathKey: string | null, swapWithKey: string | undefined): PathPlanResult {
  const card = plan.cards.find((one) => one.card_id === cardId);
  if (card === undefined || isChip(plan.paths, cardId)) return unchanged(plan);
  const waiting = plan.more.find((path) => path.viewpoints.some((viewpoint) => viewpoint.key === cardId));
  if (waiting !== undefined) return addFromMore(plan, waiting.key, intoPathKey, swapWithKey);
  const chip = cardViewpoint(card);
  const keys = keyCounter(plan.nextKey);
  if (intoPathKey !== null) return onList(plan, intoPathKey) ? movedInto(plan, intoPathKey, [chip], new Map(), keys) : unchanged(plan);
  return withNewPath(plan, inOwnWords(madePath(keys.next()), chip), swapWithKey, plan.more, keys.value);
}

/**
 * "Make this my question": the card's question takes the place of the person's words, and their words are kept as their
 * own path at the top (folding to How wide by the fold rule; PATHS_FULL when only their paths could make room). A card
 * without a question, or the card already swapped, changes nothing. A second card's question takes the first one's
 * place and keeps the words the person first asked, which are already kept as a path.
 */
function makeMyQuestion(plan: PathPlan, cardId: string, originalQuestion: string, max: number | undefined): PathPlanResult {
  const card = plan.cards.find((one) => one.card_id === cardId);
  if (card === undefined || card.as_question === null || plan.questionSwap?.cardId === cardId) return unchanged(plan);
  if (plan.questionSwap !== null) return unchanged(stepped(plan, "CHANGE", { questionSwap: { ...plan.questionSwap, cardId, question: card.as_question } }));
  const words = originalQuestion.trim();
  const refusal = ownWordsRefusal(words);
  if (refusal !== null) return refused(plan, refusal);
  const keys = keyCounter(plan.nextKey);
  const own = ownViewpoint(keys.own(), words);
  const kept = inOwnWords(madePath(keys.next()), own);
  const questionSwap: PathPlanQuestionSwap = { cardId, question: card.as_question, original: originalQuestion };
  if (max !== undefined) return firstRowIs(plan, kept, questionSwap, max, keys.value);
  return grown(plan, [kept, ...plan.paths], new Set([kept.key]), keys.value, { questionSwap });
}

/**
 * A suggestion applied (whether it is done is the caller's): Combine needs both paths on the list; "fits path N" needs the
 * idea on the list or in more and the path on the list, and moves the idea's viewpoints into it. The same plan when it
 * does not apply, or the refusal (VIEWPOINTS_FULL or OWN_WORDS_FULL).
 */
function applied(plan: PathPlan, suggestion: StartSuggestion): PathPlanResult {
  if (suggestion.kind === "COMBINE") {
    if (!suggestion.path_refs.every((key) => onList(plan, key))) return unchanged(plan);
    const picking: PathPlan = { ...plan, selected: [...suggestion.path_refs] };
    const result = combineSelected(picking);
    if (result.plan === picking) return result.refusal === null ? unchanged(plan) : refused(plan, result.refusal);
    return { ...result, plan: { ...result.plan, selected: selectedIn(plan.selected, result.plan.paths) } };
  }
  if (!onList(plan, suggestion.into_path_ref)) return unchanged(plan);
  const listed = plan.paths.find((path) => path.key === suggestion.path_ref);
  if (listed !== undefined) return movedInto(plan, suggestion.into_path_ref, listed.viewpoints, new Map([[listed.key, []]]));
  const idea = plan.more.find((path) => path.key === suggestion.path_ref);
  if (idea === undefined) return unchanged(plan);
  return movedInto(plan, suggestion.into_path_ref, idea.viewpoints, new Map(), keyCounter(plan.nextKey), plan.more.filter((path) => path !== idea));
}

/** [Combine] or [Add to path N]: the suggestion applied as one Undo step, and done. */
function applySuggestion(plan: PathPlan, suggestionId: string): PathPlanResult {
  const suggestion = plan.suggestions.find((one) => one.suggestion_id === suggestionId);
  if (suggestion === undefined || plan.done.includes(suggestionId)) return unchanged(plan);
  const result = applied(plan, suggestion);
  return result.plan === plan ? result : { ...result, plan: { ...result.plan, done: [...plan.done, suggestionId] } };
}

/**
 * [Keep apart] or [Not now]: the suggestion is done. It changes no path, so it is no Undo step; every Undo step holds it
 * done too, so undoing a change never brings it back.
 */
function dismissSuggestion(plan: PathPlan, suggestionId: string): PathPlanResult {
  if (!plan.suggestions.some((one) => one.suggestion_id === suggestionId) || plan.done.includes(suggestionId)) return unchanged(plan);
  return unchanged({
    ...plan, done: [...plan.done, suggestionId],
    undo: plan.undo.map((step) => step.done.includes(suggestionId) ? step : { ...step, done: [...step.done, suggestionId] })
  });
}

/** The suggestions to show: at most two, in the menu's order, not done, and only those that would still change the list. */
export function pathPlanSuggestions(plan: PathPlan): readonly StartSuggestion[] {
  const shown: StartSuggestion[] = [];
  for (const suggestion of plan.suggestions) {
    if (shown.length === SUGGESTIONS_SHOWN_MAX) break;
    if (!plan.done.includes(suggestion.suggestion_id) && applied(plan, suggestion).plan !== plan) shown.push(suggestion);
  }
  return shown;
}

const sameKeys = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((key) => b.includes(key));
const keysOf = (paths: readonly PlanPath[]): readonly string[] => paths.map((path) => path.key);
/** What makes two points the same one, whatever path holds them: the menu's viewpoint, the pick, or the person's words. */
function pointKey(point: PlanViewpoint): string {
  switch (point.source.kind) {
    case "MENU": return `v:${point.source.viewpointId}`;
    case "PICK": return `p:${point.key}`;
    case "OWN": return `o:${point.question.trim()}`;
  }
}

/**
 * What a path brings into a link: its viewpoints; or, when the person rewrote it, their question as their own words, so the AI
 * that joins the paths reads what the person wrote and not what they replaced.
 */
function pointsOf(path: PlanPath): readonly PlanViewpoint[] {
  const only = path.viewpoints.length === 1 ? path.viewpoints[0]! : null;
  if (path.wording !== "PERSON" || (only !== null && path.question === cutText(only.question, PATH_PLAN_LIMITS.questionMaxChars))) return path.viewpoints;
  return [ownViewpoint(`w-${path.key}`, path.question)];
}

/** Points, each once: the server refuses a point sent twice. */
function eachOnce(points: readonly PlanViewpoint[]): readonly PlanViewpoint[] {
  const held = new Set<string>();
  return points.filter((point) => {
    const key = pointKey(point);
    return held.has(key) ? false : held.add(key) !== undefined;
  });
}
const linkedPoints = (from: readonly PlanPath[]): readonly PlanViewpoint[] => eachOnce(from.flatMap(pointsOf));
/** Two of these paths ask the very same: there is nothing to join in them, and an AI needs two different points to write from. */
const holdTwins = (from: readonly PlanPath[]): boolean => {
  const keys = from.map((path) => eachOnce(pointsOf(path)).map(pointKey));
  return keys.some((one, at) => keys.slice(at + 1).some((other) => sameKeys(one, other)));
};

type LinkedWords = Readonly<{ own: PlanWordsFor | null; ai: PlanLinked["ai"] }>;
const NO_WORDS: LinkedWords = Object.freeze({ own: null, ai: null });

const sameText = (one: Readonly<{ title: string; question: string }>, other: Readonly<{ title: string; question: string }>): boolean =>
  one.title === other.title && one.question === other.question;

/**
 * `path` as these linked paths under these words: the person's, else the AI's while they were written for exactly these paths,
 * else the points' joined words. `at`: the path whose place it holds (the first one's, when that one is not here any more).
 */
function linkedPath(path: PlanPath, from: readonly PlanPath[], at: string, words: LinkedWords, failed = false, points = linkedPoints(from)): PlanPath {
  const paths = keysOf(from);
  const { own, ai } = words;
  const linked: PlanLinked = {
    from, at: paths.includes(at) ? at : paths[0]!, ai, ...(own === null ? {} : { ownFor: own.paths }), ...(failed ? { failedFor: paths } : {})
  };
  const made: PlanPath = { ...joined(path, points), menuPathRef: null, isNew: false, wording: "FALLBACK", linked };
  if (own !== null) return { ...made, title: own.title, question: own.question, wording: "PERSON", askReword: !sameKeys(own.paths, paths) };
  return ai !== null && sameKeys(ai.paths, paths)
    ? { ...made, title: ai.title, question: ai.question, wording: "COMBINED", combineRef: ai.combineRef } : made;
}

/** The words of a linked path: the person's (also while an AI writes in their place) and the AI's. */
function linkedWords(path: PlanPath): LinkedWords {
  if (path.linked === undefined) return NO_WORDS;
  const own = path.wording === "PERSON" ? { title: path.title, question: path.question, paths: path.linked.ownFor ?? [] }
    : path.wording === "COMBINED" ? null : path.linked.own ?? null;
  return { own, ai: path.linked.ai };
}

const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every(isText);
const isWordsFor = (value: Partial<PlanWordsFor> | null | undefined): boolean =>
  value !== null && value !== undefined && isText(value.title) && isText(value.question) && isTexts(value.paths);

/** The `linked` member a kept plan carries, where it has its shape: a kept plan's insides are never checked elsewhere. */
function heldLink(path: PlanPath): PlanLinked | null {
  const held = path.linked;
  if (held === undefined || held === null || !Array.isArray(held.from) || !isText(held.at)) return null;
  if (!held.from.every((one) => isText(one?.key) && isText(one.title) && isText(one.question) && Array.isArray(one.viewpoints))) return null;
  return {
    from: held.from, at: held.at, ai: isWordsFor(held.ai) && isText(held.ai?.combineRef) ? held.ai : null,
    ...(isTexts(held.ownFor) ? { ownFor: held.ownFor } : {}), ...(isWordsFor(held.own) ? { own: held.own! } : {}),
    ...(isTexts(held.failedFor) ? { failedFor: held.failedFor } : {})
  };
}

/**
 * The paths a path was made of: those it remembers while they still are its points. A path combined by a release that knew no
 * linking, or whose points such a release changed, gives each point it does not remember a path for as a path of its own. Null:
 * not a linked path (one viewpoint, or one the menu's AIs put together).
 */
function originalsOf(path: PlanPath, held: PlanLinked | null): readonly PlanPath[] | null {
  const each = eachOnce(path.viewpoints);
  const points = each.map(pointKey);
  if (held !== null && held.from.length > 1 && sameKeys(linkedPoints(held.from).map(pointKey), points)) return held.from;
  if (points.length < 2 || (path.tag !== "COMBINED_BY_YOU" && path.menuPathRef !== null && !path.askReword)) return null;
  const whole = (held?.from ?? []).filter((one) => pointsOf(one).every((point) => points.includes(pointKey(point))));
  const covered = new Set(linkedPoints(whole).map(pointKey));
  const alone = each.filter((point) => !covered.has(pointKey(point))).map((point) => inOwnWords(madePath(`s-${point.key}`), point));
  const from = [...whole, ...alone];
  return from.length < 2 ? null : from;
}

/**
 * A path as this file's linked paths are, whatever release wrote it: with the paths it was made of and what their words were
 * written for, or with no `linked` at all. The wording of the path itself is believed over what `linked` says, because an older
 * release changes the one and carries the other along unread; but the person's words held in `linked` while an AI wrote in their
 * place are theirs again once it stopped. This alone decides the words a path has now: the list, the count of those still to be
 * written, the person's own words and what Start sends all read a path through it, so what is sent is what is shown.
 */
function adopted(path: PlanPath): PlanPath {
  const held = heldLink(path);
  const from = originalsOf(path, held);
  if (from === null) {
    if (path.linked === undefined) return path;
    const { linked: _linked, ...alone } = path;
    return alone;
  }
  const paths = keysOf(from);
  const at = held?.at ?? paths[0]!;
  const ai = path.wording === "COMBINED" && path.combineRef !== null
    ? { title: path.title, question: path.question, combineRef: path.combineRef, paths } : held?.ai ?? null;
  if (path.wording === "WRITING") return { ...path, linked: { from, at, ai, ...(held?.own === undefined ? {} : { own: held.own }) } };
  const own = path.wording === "PERSON"
    ? { title: path.title, question: path.question, paths: !path.askReword ? paths : held?.ownFor !== undefined && !sameKeys(held.ownFor, paths) ? held.ownFor : [] }
    : path.wording === "COMBINED" ? null : held?.own ?? null;
  const failed = held?.failedFor !== undefined && sameKeys(held.failedFor, paths);
  return linkedPath(path, from, at, { own, ai }, failed, eachOnce(path.viewpoints));
}

/** The keys of the rows in their order on screen: the plan's own, with each path it does not name yet beside its linked ones, or last. */
function rowOrder(plan: PathPlan): readonly string[] {
  const order: string[] = isTexts(plan.rows) ? [...plan.rows] : [];
  const put = (key: string, after: string | undefined): void => {
    if (order.includes(key)) return;
    const at = after === undefined ? -1 : order.indexOf(after);
    if (at < 0) order.push(key);
    else order.splice(at + 1, 0, key);
  };
  const known = (path: PlanPath): string | undefined => path.linked?.from.find((one) => order.includes(one.key))?.key;
  for (const path of plan.paths.map(adopted)) {
    if (path.linked === undefined) put(path.key, undefined);
    let before = known(path);
    for (const one of path.linked?.from ?? []) {
      put(one.key, before);
      before = one.key;
    }
  }
  for (const path of plan.more) put(path.key, known(adopted(path)));
  return order;
}

/** The row a path stands at: its own, or for a linked path the one whose place it holds. */
const standsAt = (path: PlanPath, order: readonly string[]): number =>
  order.indexOf(path.linked === undefined || order.includes(path.key) ? path.key : path.linked.at);
const inOrder = (paths: readonly PlanPath[], order: readonly string[]): readonly PlanPath[] =>
  [...paths].sort((a, b) => standsAt(a, order) - standsAt(b, order));

/** How wide's offered widths, for a plan whose room is not asked. */
const WIDTHS = Object.freeze([3, 5, 7]);
/** The width Start sends for so many ticked paths: the smallest one offered that holds them, else the widest. */
export function pathPlanWidthFor(count: number, offered: readonly number[] = WIDTHS): number {
  const widths = [...offered].sort((a, b) => a - b);
  return widths.find((width) => width >= count) ?? widths.at(-1) ?? PATH_PLAN_LIMITS.pathsMax;
}

/**
 * The ticked list after a change, as one Undo step: the paths and more in the order on screen, and a width that holds them (so
 * a release that goes by the width starts the same paths). A kept plan holds at most `storedPathsMax` ticked paths and is not
 * kept at all with more, so past that, those `loose` (just taken out of a link) wait unticked in their places, the last first.
 */
function relisted(plan: PathPlan, paths: readonly PlanPath[], more: readonly PlanPath[], also: Partial<PathPlan> = {}, loose: readonly string[] = []): PathPlanResult {
  const order = rowOrder({ ...plan, rows: rowOrder(plan), paths, more });
  const listed = inOrder(paths, order);
  const over = Math.max(0, listed.length - START_STEP_LIMITS.storedPathsMax);
  const waiting = over === 0 ? [] : listed.filter((path) => loose.includes(path.key)).slice(-over);
  const ticked = listed.filter((path) => !waiting.includes(path));
  return unchanged(stepped(plan, "CHANGE", {
    ...also, paths: ticked, more: inOrder([...more, ...waiting], order), rows: order,
    width: cappedWidth(pathPlanWidthFor(ticked.length), plan.freePlan), selected: selectedIn(plan.selected, ticked)
  }));
}

/** Tick a path waiting in more: it is looked into. PATHS_FULL when the person's plan allows no more. */
function tick(plan: PathPlan, key: string, max: number): PathPlanResult {
  const path = plan.more.find((one) => one.key === key);
  if (path === undefined) return unchanged(plan);
  if (plan.paths.length >= max) return refused(plan, "PATHS_FULL");
  return relisted(plan, [...plan.paths, path], plan.more.filter((one) => one !== path));
}

/** The linked path on the list that holds the path `key`, as `adopted` gives it. */
function linkHolding(plan: PathPlan, key: string): Readonly<{ path: PlanPath; link: PlanLinked; one: PlanPath }> | null {
  for (const listed of plan.paths) {
    const path = adopted(listed);
    const one = path.linked?.from.find((part) => part.key === key);
    if (path.linked !== undefined && one !== undefined) return { path, link: path.linked, one };
  }
  return null;
}

/**
 * The words these paths had when they were last linked, from the Undo steps: linking the same paths again shows them again, the
 * person's changes included, with nothing asked.
 */
function wordsBefore(plan: PathPlan, paths: readonly string[]): LinkedWords | null {
  for (const step of [...plan.undo].reverse()) {
    for (const path of step.paths.map(adopted)) {
      if (path.linked === undefined || !sameKeys(keysOf(path.linked.from), paths)) continue;
      const words = linkedWords(path);
      if (words.own !== null || (words.ai !== null && sameKeys(words.ai.paths, paths))) return words;
    }
  }
  return null;
}

/**
 * A linked path now made of `from`: one path left is that path as it was; more take the words rule of `linkedPath`, with the
 * words these same paths had before when the person has none of their own here. A path still being written takes a new key, so
 * the answer for the paths it had cannot land on it.
 */
function relinked(plan: PathPlan, path: PlanPath, from: readonly PlanPath[], at: string, words: LinkedWords, keys: KeyCounter): PlanPath {
  if (from.length === 1) return from[0]!;
  const paths = keysOf(from);
  const kept = path.wording === "WRITING" ? { ...path, key: keys.next() } : path;
  const inDate = words.own !== null || (words.ai !== null && sameKeys(words.ai.paths, paths));
  return linkedPath(kept, from, at, inDate ? words : wordsBefore(plan, paths) ?? words);
}

/** One path taken out of the linked path that holds it: the list with what is left of the link in its place. */
function withoutOne(plan: PathPlan, held: NonNullable<ReturnType<typeof linkHolding>>, keys: KeyCounter): readonly PlanPath[] {
  const left = relinked(plan, held.path, held.link.from.filter((one) => one !== held.one), held.link.at, linkedWords(held.path), keys);
  return plan.paths.map((path) => path.key === held.path.key ? left : path);
}

/**
 * Untick: a path (also one inside a linked path, which keeps the others) waits in more and keeps its row; a linked path named
 * by its own key is taken apart, all of it unticked.
 */
function untick(plan: PathPlan, key: string): PathPlanResult {
  const held = linkHolding(plan, key);
  if (held !== null) {
    const keys = keyCounter(plan.nextKey);
    const paths = withoutOne(plan, held, keys);
    return relisted(plan, paths, [...plan.more, intoMore(held.one)], { nextKey: keys.value });
  }
  const path = plan.paths.find((one) => one.key === key);
  if (path === undefined) return unchanged(plan);
  const leaving = (adopted(path).linked?.from ?? [path]).map(intoMore);
  return relisted(plan, plan.paths.filter((one) => one !== path), [...plan.more, ...leaving]);
}

/** Tick the first `count` rows and no others: a linked path whose paths are all among them stays; any other is taken apart. */
function tickFirst(plan: PathPlan, count: number): PathPlanResult {
  if (!Number.isSafeInteger(count) || count < 1 || count > PATH_PLAN_LIMITS.pathsMax) return unchanged(plan);
  const rows = new Map([...plan.paths.map(adopted), ...plan.more].flatMap((path) => plan.more.includes(path) ? [path] : path.linked?.from ?? [path])
    .map((path) => [path.key, path] as const));
  const first = new Set(rowOrder(plan).filter((key) => rows.has(key)).slice(0, count));
  const whole = plan.paths.filter((path) => adopted(path).linked?.from.every((one) => first.has(one.key)) === true);
  const inWhole = new Set(whole.flatMap((path) => keysOf(adopted(path).linked!.from)));
  const alone = [...rows.values()].filter((path) => !inWhole.has(path.key));
  const paths = [...whole, ...alone.filter((path) => first.has(path.key))];
  if (sameKeys(keysOf(paths), keysOf(plan.paths))) return unchanged(plan);
  return relisted(plan, paths, alone.filter((path) => !first.has(path.key)).map(intoMore));
}

/** Untick every path; linked ones are taken apart. */
function untickAll(plan: PathPlan): PathPlanResult {
  if (plan.paths.length === 0) return unchanged(plan);
  return relisted(plan, [], [...plan.more, ...plan.paths.flatMap((path) => adopted(path).linked?.from ?? [path]).map(intoMore)]);
}

/** Texts one under the other or side by side, each once, the blank ones left out. */
const together = (texts: readonly string[], between: string): string => [...new Set(texts.filter((text) => text.trim() !== ""))].join(between);

/**
 * The words of two links put into one, the second row's first: the person's go before an AI's, and when both hold the person's
 * they are both there, titles side by side and questions one under the other (a title there is no room for goes above its
 * question), so linking never hides what the person wrote. Null: together they are longer than a path's words may be.
 */
function wordsOfBoth(second: LinkedWords, first: LinkedWords): LinkedWords | null {
  if (second.own === null || first.own === null) return second.own !== null || (first.own === null && first.ai === null) ? second : first;
  const [its, others] = [second.own, first.own];
  const side = together([its.title, others.title], " + ");
  const fits = side.length <= PATH_PLAN_LIMITS.titleMaxChars;
  const own = {
    title: fits ? side : its.title, question: together([its.question, ...(fits ? [] : [others.title]), others.question], "\n"),
    paths: [...new Set([...its.paths, ...others.paths])]
  };
  return own.question.length > PATH_PLAN_LIMITS.questionMaxChars ? null : { own, ai: second.ai ?? first.ai };
}

/** The row a key names, on the list or waiting, as `adopted` gives it. */
const rowNamed = (plan: PathPlan, key: string): PlanPath | undefined => [...plan.paths, ...plan.more].map(adopted).find((path) => path.key === key);

/** Whether these two rows can be linked: two rows, one of them ticked, that do not ask the very same. */
export function pathPlanCanLink(plan: PathPlan, key: string, withKey: string): boolean {
  const [first, second] = [rowNamed(plan, key), rowNamed(plan, withKey)];
  return first !== undefined && second !== undefined && key !== withKey && (onList(plan, key) || onList(plan, withKey))
    && !holdTwins([first, second].flatMap((path) => path.linked?.from ?? [path]));
}

/**
 * Link two rows into one path, asking nothing: every path of both, in the order on screen, ticked (a waiting one is ticked by
 * it; one of the two must be on the list, so linking never adds a path). It stands where the row pressed second stands, or
 * where a linked path of the two already does. The words of both links: wordsOfBoth. Two paths that ask the very same are not
 * linked. More of the person's own words and picks than a path holds is refused, and so are words of theirs too long together.
 */
function link(plan: PathPlan, key: string, withKey: string): PathPlanResult {
  const [first, second] = [rowNamed(plan, key), rowNamed(plan, withKey)];
  if (first === undefined || second === undefined || !pathPlanCanLink(plan, key, withKey)) return unchanged(plan);
  const order = rowOrder(plan);
  const from = inOrder([first, second].flatMap((path) => path.linked?.from ?? [path]), order);
  const full = pathFullRefusal(linkedPoints(from));
  if (full !== null) return refused(plan, full);
  const words = wordsOfBoth(linkedWords(second), linkedWords(first));
  if (words === null) return refused(plan, "TOO_LONG");
  const keys = keyCounter(plan.nextKey);
  const base = second.linked !== undefined ? second : first.linked !== undefined ? first : madePath(keys.next());
  const made = relinked(plan, base, from, base.linked?.at ?? second.key, words, keys);
  const rest = (path: PlanPath): boolean => path.key !== key && path.key !== withKey;
  return relisted(plan, [...plan.paths.filter(rest), made], plan.more.filter(rest), { nextKey: keys.value });
}

/** Take out: a path inside a linked one is its own ticked path again, as it was, in its place; two linked paths are taken apart. */
function takeOut(plan: PathPlan, key: string): PathPlanResult {
  const held = linkHolding(plan, key);
  if (held === null) return unchanged(plan);
  const keys = keyCounter(plan.nextKey);
  const paths = withoutOne(plan, held, keys);
  return relisted(plan, [...paths, held.one], plan.more, { nextKey: keys.value }, [held.one.key]);
}

/** Take apart: the very paths that were linked, each ticked and in its own place again. */
function takeApart(plan: PathPlan, key: string): PathPlanResult {
  const path = plan.paths.find((one) => one.key === key);
  const from = path === undefined ? undefined : adopted(path).linked?.from;
  if (from === undefined) return unchanged(plan);
  return relisted(plan, [...plan.paths.filter((one) => one !== path), ...from], plan.more, {}, keysOf(from));
}

/** The plan with the linked path `key` changed by `next` (null: no change), as one Undo step; `typed`: letters of one typing are one step. */
function withLinked(plan: PathPlan, key: string, next: (path: PlanPath, link: PlanLinked) => PlanPath | null, typed = false): PathPlanResult {
  const at = plan.paths.findIndex((path) => path.key === key);
  const path = at < 0 ? undefined : adopted(plan.paths[at]!);
  const changed = path?.linked === undefined ? null : next(path, path.linked);
  if (changed === null) return unchanged(plan);
  const paths = plan.paths.map((one, place) => place === at ? changed : one);
  if (typed && plan.undo.at(-1)?.typed === key) return unchanged({ ...plan, paths });
  const after = stepped(plan, "CHANGE", { paths, rows: rowOrder(plan) });
  return unchanged(!typed ? after : { ...after, undo: after.undo.map((step, place) => place === after.undo.length - 1 ? { ...step, typed: key } : step) });
}

/**
 * "Write the joined path", "Try again", "Write it again": an AI is asked for one path from the linked ones, and until it answers
 * the path holds their joined words. The person's own words are given up only for their own press, only once they are out of
 * date, and are held meanwhile; Start never asks for a path in the person's words.
 */
function writeJoined(plan: PathPlan, key: string, atStart: boolean): PathPlanResult {
  const result = withLinked(plan, key, (path, held) => {
    if (path.wording !== "FALLBACK" && (path.wording !== "PERSON" || !path.askReword || atStart)) return null;
    const { own, ai } = linkedWords(path);
    return { ...joined(path, path.viewpoints), linked: { from: held.from, at: held.at, ai, ...(own === null ? {} : { own }) } };
  });
  return !atStart || result.plan === plan ? result : unchanged({ ...result.plan, undo: plan.undo });
}

/** An AI's words landed on a linked path being written for the paths it has now; null for a path that is not linked. */
function linkedWritten(path: PlanPath, words: Readonly<{ title: string; question: string; combineRef: string }>): PlanPath | null {
  const held = path.linked === undefined ? undefined : adopted(path).linked;
  if (held === undefined) return null;
  const ai = { title: words.title, question: words.question, combineRef: words.combineRef, paths: keysOf(held.from) };
  return linkedPath(path, held.from, held.at, { own: null, ai });
}

/** No words came for a linked path being written: the person's own are back, or its joined words stay; null for a path that is not linked. */
function linkedNotWritten(path: PlanPath, quiet: boolean): PlanPath | null {
  const held = path.linked === undefined ? undefined : adopted(path).linked;
  if (held === undefined) return null;
  return linkedPath(path, held.from, held.at, { own: held.own ?? null, ai: held.ai }, !quiet);
}

/** An AI's words the page already has for exactly these paths, on a linked path with none: nothing is asked, and it is no Undo step. */
function joinedWordsKnown(plan: PathPlan, words: Readonly<{ key: string; title: string; question: string; combineRef: string }>): PathPlanResult {
  const result = withLinked(plan, words.key, (path) => path.wording === "FALLBACK" ? linkedWritten(path, words) : null);
  return result.plan === plan ? result : unchanged({ ...result.plan, undo: plan.undo });
}

/** The words a linked path shows: the person's, else the AI's (also out of date); null while there are none. */
function shownWords(path: PlanPath): PlanWordsFor | null {
  const { own, ai } = linkedWords(path);
  return path.wording === "WRITING" ? null : own ?? ai;
}

/**
 * The person types in the joined path's boxes: from the first letter the words are theirs, written for the paths the words they
 * changed were written for. An empty box is kept as typed (Start asks for words: pathPlanEmptyJoined); the AI's very words typed
 * back are the AI's again, still kept if the person had kept them.
 */
function setJoinedWords(plan: PathPlan, key: string, title: string, question: string): PathPlanResult {
  const words = { title: title.replace(/\s*[\r\n]+\s*/gu, " "), question };
  if (words.title.length > PATH_PLAN_LIMITS.titleMaxChars || words.question.length > PATH_PLAN_LIMITS.questionMaxChars) return refused(plan, "TOO_LONG");
  return withLinked(plan, key, (path, held) => {
    const shown = shownWords(path);
    if (shown === null || (shown.title === words.title && shown.question === words.question)) return null;
    const theAis = held.ai !== null && sameText(held.ai, words) && sameKeys(held.ai.paths, shown.paths);
    return linkedPath(path, held.from, held.at, { own: theAis ? null : { ...words, paths: shown.paths }, ai: held.ai });
  }, true);
}

/** "Back to the AI's words": the person's go, at their own press. */
function backToAiWords(plan: PathPlan, key: string): PathPlanResult {
  return withLinked(plan, key, (path, held) => path.wording !== "PERSON" || held.ai === null ? null
    : linkedPath(path, held.from, held.at, { own: null, ai: held.ai }));
}

/** "Keep these words": the words shown, though out of date, stay as the person's, now for the paths linked. */
function keepJoinedWords(plan: PathPlan, key: string): PathPlanResult {
  return withLinked(plan, key, (path, held) => {
    const shown = shownWords(path);
    const paths = keysOf(held.from);
    if (shown === null || sameKeys(shown.paths, paths)) return null;
    return linkedPath(path, held.from, held.at, { own: { title: shown.title, question: shown.question, paths }, ai: held.ai });
  });
}

/** "Write it myself": the person's words, starting from the linked paths' own. */
function writeMyself(plan: PathPlan, key: string): PathPlanResult {
  return withLinked(plan, key, (path, held) => path.wording !== "FALLBACK" ? null
    : linkedPath(path, held.from, held.at, { own: { title: path.title, question: path.question, paths: keysOf(held.from) }, ai: held.ai }));
}

/** Whether a path on the ticked list, linked or not, already has these words as its title or its question, whatever the letters' case and the spaces. */
export function pathPlanHasWords(plan: PathPlan, words: string): boolean {
  const plain = (text: string): string => text.trim().replace(/\s+/gu, " ").toLowerCase();
  return [...plan.paths, ...plan.more].flatMap((path) => adopted(path).linked?.from ?? [path])
    .some((path) => [path.title, path.question].some((text) => plain(text) === plain(words)));
}

/**
 * The person's own path as the last row, ticked when their plan has room; without room it is still added, unticked, and the
 * answer is both the new plan and PATHS_FULL, so the page says why it is not ticked. Words a path already has add nothing.
 */
function addOwnPath(plan: PathPlan, text: string, max: number): PathPlanResult {
  const words = text.trim();
  const refusal = ownWordsRefusal(words);
  if (refusal !== null) return refused(plan, refusal);
  if (pathPlanHasWords(plan, words)) return unchanged(plan);
  const keys = keyCounter(plan.nextKey);
  const own = ownViewpoint(keys.own(), words);
  const path = inOwnWords(madePath(keys.next()), own);
  const room = plan.paths.length < max;
  const also = { nextKey: keys.value };
  return room ? relisted(plan, [...plan.paths, path], plan.more, also) : { ...relisted(plan, plan.paths, [...plan.more, path], also), refusal: "PATHS_FULL" };
}

/**
 * "Another way to see it" on the ticked list: the card's own path as the last row, ticked when the person's plan has room; without
 * room it is still added, unticked, and the answer is both the new plan and PATHS_FULL. A card whose row waits unticked is ticked.
 */
function tickCard(plan: PathPlan, cardId: string, max: number): PathPlanResult {
  const card = plan.cards.find((one) => one.card_id === cardId);
  if (card === undefined || isChip(plan.paths, cardId)) return unchanged(plan);
  const waiting = plan.more.find((path) => path.viewpoints.some((viewpoint) => viewpoint.key === cardId));
  if (waiting !== undefined) return tick(plan, waiting.key, max);
  const keys = keyCounter(plan.nextKey);
  const path = inOwnWords(madePath(keys.next()), cardViewpoint(card));
  const also = { nextKey: keys.value };
  return plan.paths.length < max ? relisted(plan, [...plan.paths, path], plan.more, also)
    : { ...relisted(plan, plan.paths, [...plan.more, path], also), refusal: "PATHS_FULL" };
}

/** "Make this my question" on the ticked list: the words asked first are the first row, ticked; PATHS_FULL without room for them. */
function firstRowIs(plan: PathPlan, kept: PlanPath, swap: PathPlanQuestionSwap, max: number, nextKey: number): PathPlanResult {
  if (plan.paths.length >= max) return refused(plan, "PATHS_FULL");
  return relisted({ ...plan, rows: [kept.key, ...rowOrder(plan)] }, [kept, ...plan.paths], plan.more, { nextKey, questionSwap: swap });
}

/** Only the person's own words: a path they added, or a dig's view of their own. */
const isOwnOnly = (path: PlanPath): boolean => path.viewpoints.length > 0 && path.viewpoints.every((viewpoint) => viewpoint.source.kind === "OWN"
  || (viewpoint.source.kind === "PICK" && path.tag === "ADDED_BY_YOU"));

/** Remove a path the person added (never one of the AIs'): its row goes. */
function removeOwnPath(plan: PathPlan, key: string): PathPlanResult {
  const path = [...plan.paths, ...plan.more].find((one) => one.key === key);
  if (path === undefined || !isOwnOnly(path) || adopted(path).linked !== undefined) return unchanged(plan);
  return relisted(plan, plan.paths.filter((one) => one !== path), plan.more.filter((one) => one !== path));
}

/**
 * The plan with other words for some of its paths (`now`, by path key), as when the person changes a card's wording elsewhere on the
 * page. A linked path's own words, and an AI's, were written for the words before: the person's stay, said to be out of date, and an
 * AI's are written again. The Undo steps get the same words, so going back never brings back a wording the person has changed since.
 */
export function pathPlanReworded(plan: PathPlan, now: ReadonlyMap<string, PlanPath>): PathPlan {
  if (now.size === 0) return plan;
  const keys = keyCounter(plan.nextKey);
  const before = <Words extends PlanWordsFor>(words: Words): Words => ({ ...words, paths: words.paths.map((key) => now.has(key) ? `${key}~` : key) });
  const reworded = (listed: PlanPath): PlanPath => {
    const path = adopted(listed);
    if (path.linked === undefined) return now.get(path.key) ?? listed;
    if (!path.linked.from.some((one) => now.has(one.key))) return listed;
    const { own, ai } = linkedWords(path);
    const kept = path.wording === "WRITING" ? { ...path, key: keys.next() } : path;
    return linkedPath(kept, path.linked.from.map((one) => now.get(one.key) ?? one), path.linked.at,
      { own: own === null ? null : before(own), ai: ai === null ? null : before(ai) });
  };
  const undo = plan.undo.map((step) => ({ ...step, paths: step.paths.map(reworded), more: step.more.map(reworded) }));
  return { ...plan, paths: plan.paths.map(reworded), more: plan.more.map(reworded), undo, nextKey: keys.value };
}

/** What changed since the shown words were written: one path linked, one taken out, or anything else. */
export type JoinedPathChange = Readonly<{ kind: "LINKED" | "TAKEN_OUT"; title: string } | { kind: "OTHER" }>;
/** Where a linked path's words stand. `failed`: the last writing in place of the person's words failed, and theirs are back. */
export type JoinedPathWords = Readonly<
  | { state: "NONE" | "WRITING" | "FAILED" }
  | { state: "WRITTEN"; by: "AI" | "PERSON"; title: string; question: string; changed: JoinedPathChange | null; hasAiWords: boolean; asAiWrote: boolean; failed: boolean }
>;
/** One row of the ticked list. `n`: the path's number among the ticked ones; `from`: the paths a linked path was made of. */
export type PathPlanRow =
  | Readonly<{ kind: "PATH"; key: string; path: PlanPath; n: number | null; own: boolean }>
  | Readonly<{ kind: "LINKED"; key: string; path: PlanPath; n: number; from: readonly PlanPath[]; words: JoinedPathWords }>;

function changedSince(plan: PathPlan, from: readonly PlanPath[], paths: readonly string[]): JoinedPathChange | null {
  if (sameKeys(keysOf(from), paths)) return null;
  const linkedAfter = from.filter((path) => !paths.includes(path.key));
  const takenOut = paths.filter((key) => !from.some((path) => path.key === key));
  if (linkedAfter.length === 1 && takenOut.length === 0) return { kind: "LINKED", title: linkedAfter[0]!.title };
  const gone = takenOut.length !== 1 || linkedAfter.length > 0 ? undefined
    : [...plan.paths.map(adopted).flatMap((path) => path.linked?.from ?? [path]), ...plan.more].find((path) => path.key === takenOut[0]);
  return gone === undefined ? { kind: "OTHER" } : { kind: "TAKEN_OUT", title: gone.title };
}

function wordsOfLinked(plan: PathPlan, path: PlanPath, held: PlanLinked): JoinedPathWords {
  if (path.wording === "WRITING") return { state: "WRITING" };
  const failed = held.failedFor !== undefined;
  const shown = shownWords(path);
  if (path.wording === "FALLBACK" && (failed || shown === null)) return { state: failed ? "FAILED" : "NONE" };
  return {
    state: "WRITTEN", by: path.wording === "PERSON" ? "PERSON" : "AI", title: shown!.title, question: shown!.question,
    changed: changedSince(plan, held.from, shown!.paths), hasAiWords: held.ai !== null,
    asAiWrote: held.ai !== null && sameText(held.ai, shown!), failed
  };
}

/** The rows of the ticked list in their order on screen, the ticked ones numbered as they are sent. */
export function pathPlanRows(plan: PathPlan): readonly PathPlanRow[] {
  const order = rowOrder(plan);
  const ticked = new Set(plan.paths.map((path) => path.key));
  let n = 0;
  // A path combined by an older release and taken off the list there waits as one row, under the words it has.
  return inOrder([...plan.paths, ...plan.more].map(adopted), order).map((path): PathPlanRow => {
    const on = ticked.has(path.key);
    if (on) n += 1;
    return on && path.linked !== undefined
      ? { kind: "LINKED", key: path.key, path, n, from: path.linked.from, words: wordsOfLinked(plan, path, path.linked) }
      : { kind: "PATH", key: path.key, path, n: on ? n : null, own: isOwnOnly(path) };
  });
}

/** The linked paths Start asks an AI to write: never written, failed, or in the AI's words for other paths. Never the person's words. */
export function pathPlanToWrite(plan: PathPlan): readonly PlanPath[] {
  return plan.paths.map(adopted).filter((path) => path.linked !== undefined && path.wording === "FALLBACK");
}

/** What an AI is asked with, and its words are known by, for a linked path. */
export const pathPlanMembersKey = (path: PlanPath): string => combineMembersKey(pathPlanCombineMembers(path));

/** Whether such a key names only the person's own words: nothing of a menu, so what was written for them outlasts it. */
export function isOwnMembersKey(membersKey: string): boolean {
  const members = JSON.parse(membersKey) as readonly Pick<StartCombineMember, "viewpoint_id" | "pick_no">[];
  return members.length > 0 && members.every((member) => member.viewpoint_id === null && member.pick_no === null);
}

/**
 * Of those, the ones asking for would count: not the ones whose words are here already, or on their way (`asked`, by
 * pathPlanMembersKey), as after an Undo of the asking.
 */
export function pathPlanToAsk(plan: PathPlan, asked: ReadonlySet<string>): readonly PlanPath[] {
  return pathPlanToWrite(plan).filter((path) => !asked.has(pathPlanMembersKey(path)));
}

/** The first joined path the person left without a title or a question: Start waits for words there. */
export function pathPlanEmptyJoined(plan: PathPlan): Readonly<{ key: string; field: "TITLE" | "QUESTION" }> | null {
  for (const path of plan.paths.map(adopted)) {
    if (path.wording !== "PERSON" || path.linked === undefined) continue;
    if (path.title.trim() === "") return { key: path.key, field: "TITLE" };
    if (path.question.trim() === "") return { key: path.key, field: "QUESTION" };
  }
  return null;
}

/** For each path the menu's AIs said overlaps with another, the other one's key; none for two already linked together. */
export function pathPlanOverlaps(plan: PathPlan): ReadonlyMap<string, string> {
  const overlaps = new Map<string, string>();
  const rows = pathPlanRows(plan);
  const holding = (key: string): string | undefined => rows.find((row) => row.kind === "LINKED" ? row.from.some((path) => path.key === key) : row.key === key)?.key;
  for (const suggestion of plan.suggestions) {
    if (suggestion.kind !== "COMBINE") continue;
    const [a, b] = suggestion.path_refs;
    const [inA, inB] = [holding(a), holding(b)];
    if (inA === undefined || inB === undefined || inA === inB) continue;
    if (!overlaps.has(a)) overlaps.set(a, b);
    if (!overlaps.has(b)) overlaps.set(b, a);
  }
  return overlaps;
}

/** A path's area: the angle of its first viewpoint that has one (none for the person's own words, a card or a pick). */
const areaOf = (path: PlanPath): string | null => path.viewpoints.find((viewpoint) => viewpoint.angleId !== null)?.angleId ?? null;

/** "Other directions": for each of the menu's angles no viewpoint on the list touches, the most useful idea in more of that area. */
export function pathPlanDirections(plan: PathPlan, angles: readonly StartAngle[]): readonly Readonly<{ angle: StartAngle; path: PlanPath }>[] {
  const touched = new Set(plan.paths.flatMap((path) => path.viewpoints.flatMap((viewpoint) => viewpoint.angleId === null ? [] : [viewpoint.angleId])));
  return angles.flatMap((angle) => {
    if (touched.has(angle.angle_id)) return [];
    const path = plan.more.find((idea) => areaOf(idea) === angle.angle_id);
    return path === undefined ? [] : [{ angle, path }];
  });
}

/**
 * "All, by area": every idea in more, grouped by the menu's angles in their order (empty areas left out), then, with angle
 * null ("Added by you"), those with no area of these angles, so nothing in more is left out.
 */
export function pathPlanByArea(plan: PathPlan, angles: readonly StartAngle[]): readonly Readonly<{ angle: StartAngle | null; paths: readonly PlanPath[] }>[] {
  const known = new Set(angles.map((angle) => angle.angle_id));
  const groups = angles.flatMap((angle) => {
    const paths = plan.more.filter((idea) => areaOf(idea) === angle.angle_id);
    return paths.length === 0 ? [] : [{ angle, paths }];
  });
  const rest = plan.more.filter((idea) => {
    const area = areaOf(idea);
    return area === null || !known.has(area);
  });
  return rest.length === 0 ? groups : [...groups, { angle: null, paths: rest }];
}

/**
 * The words the person wrote on the list, once each, in list order: a path in their wording gives its title and question,
 * and every path its own-words viewpoints (as the server reads a path the person wrote at Start, Task 33). Words held aside while
 * an AI writes in their place are among them: a writing that fails gives them back.
 */
export function pathPlanOwnWords(plan: PathPlan): readonly string[] {
  const words = plan.paths.map(adopted).flatMap((path) => [
    ...(path.wording === "PERSON" ? [path.title, path.question] : []),
    ...(path.wording === "WRITING" && path.linked?.own !== undefined ? [path.linked.own.title, path.linked.own.question] : []),
    ...path.viewpoints.flatMap((viewpoint) => viewpoint.source.kind === "OWN" ? [viewpoint.question] : [])
  ]);
  return [...new Set(words)];
}

/**
 * Every change to the plan: the selection, Combine and its answers, Split apart, the chips' ⋯, Remove, Move, Rewrite and
 * its question, the person's own path, "+ Look into this" from more, the cards and "Make this my question", the
 * suggestions, How wide, Undo, and the ticked list's (PathLinkAction). An action it does not know is
 * TypeError("PATH_PLAN_ACTION_INVALID").
 */
export function pathPlanReduce(plan: PathPlan, action: PathPlanAction): PathPlanResult {
  switch (action.type) {
    case "SELECT": return select(plan, action.key, action.picking === true);
    case "UNSELECT": return unselect(plan, action.key);
    case "CLEAR_SELECTION": return plan.selected.length === 0 ? unchanged(plan) : unchanged({ ...plan, selected: [] });
    case "COMBINE_SELECTED": return combineSelected(plan);
    case "COMBINE_WRITTEN":
      return combineAnswered(plan, action.key, (path) => linkedWritten(path, action) ?? ({
        ...path, title: action.title, question: action.question, wording: "COMBINED", combineRef: action.combineRef
      }));
    case "COMBINE_FAILED":
      return combineAnswered(plan, action.key, (path) => linkedNotWritten(path, action.quiet === true) ?? ({ ...path, wording: "FALLBACK", combineRef: null }));
    case "SPLIT": return split(plan, action.key);
    case "MOVE_CHIP": return moveChip(plan, action.chipKey, action.toPathKey);
    case "MOVE_SELECTED": return moveSelected(plan, action.toPathKey);
    case "REMOVE": return remove(plan, action.key);
    case "MOVE": return move(plan, action.key, action.to);
    case "REWRITE": return rewrite(plan, action.key, action.title, action.question);
    case "KEEP_WORDING": return reword(plan, action.key, true);
    case "REWORD": return reword(plan, action.key, false);
    case "ADD_OWN": return addOwn(plan, action.text, action.intoPathKey, action.swapWithKey);
    case "ADD_FROM_MORE": return addFromMore(plan, action.key, action.intoPathKey, action.swapWithKey);
    case "USE_CARD": return action.max === undefined ? useCard(plan, action.cardId, action.intoPathKey, action.swapWithKey) : tickCard(plan, action.cardId, action.max);
    case "MAKE_MY_QUESTION": return makeMyQuestion(plan, action.cardId, action.originalQuestion, action.max);
    case "APPLY_SUGGESTION": return applySuggestion(plan, action.suggestionId);
    case "DISMISS_SUGGESTION": return dismissSuggestion(plan, action.suggestionId);
    case "SET_WIDTH": return setWidth(plan, action.width);
    case "UNDO": return undo(plan);
    case "TICK": return tick(plan, action.key, action.max);
    case "UNTICK": return untick(plan, action.key);
    case "TICK_FIRST": return tickFirst(plan, action.count);
    case "UNTICK_ALL": return untickAll(plan);
    case "LINK": return link(plan, action.key, action.withKey);
    case "TAKE_OUT": return takeOut(plan, action.key);
    case "TAKE_APART": return takeApart(plan, action.key);
    case "WRITE_JOINED": return writeJoined(plan, action.key, action.atStart === true);
    case "JOINED_WORDS_KNOWN": return joinedWordsKnown(plan, action);
    case "SET_JOINED_WORDS": return setJoinedWords(plan, action.key, action.title, action.question);
    case "BACK_TO_AI_WORDS": return backToAiWords(plan, action.key);
    case "KEEP_JOINED_WORDS": return keepJoinedWords(plan, action.key);
    case "WRITE_MYSELF": return writeMyself(plan, action.key);
    case "ADD_OWN_PATH": return addOwnPath(plan, action.text, action.max);
    case "REMOVE_OWN_PATH": return removeOwnPath(plan, action.key);
    default: throw new TypeError("PATH_PLAN_ACTION_INVALID");
  }
}
