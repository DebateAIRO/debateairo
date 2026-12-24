"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StartCombineRequest, StartCombineResponse, StartPaths } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { asServersKnowIt, digBoxId, digPicksKey, linkedBoxKey, saying } from "./beforeStartId.js";
import {
  cardPicksOf, rootCardPlace, rootCardsAfter, rootCardsDigs, rootLinkNumbers, digCardNumbers, digCardPicks, digCardPlan, digCardPlanAfter, digCardsSent, type CardNumbers, type DigCardRefusal, type DigPathToWrite, type RootCardsDig
} from "./digCardPlan.js";
import { digWordsLate, digWordsOf, dropDigKept, keepDigWords, newestDigKept, openDigKept, useDigKeptLate, useDigKeptVersion } from "./digKept.js";
import { digPathsMax } from "./digPathPlan.js";
import type { DigTypedWords } from "./digUndo.js";
import { typedInLink, typeOver, type TypedOver } from "./linkedCards.js";
import {
  pathPlanCanLink, pathPlanEmptyJoined, pathPlanMembersKey, pathPlanOwnWords, pathPlanReduce, pathPlanRows, pathPlanToWrite, type PathLinkAction, type PathPlan, type PlanPath
} from "./pathPlan.js";
import { draftsTogether, draftWithKept } from "./questionAddress.js";
import type { CardTaken } from "./severalDigs.js";
import { EMPTY_DRAFT, pathPicksOf, picksMax, type V4PlanTier } from "./suggestions.js";
import { writtenOverOf } from "./typedPart.js";
import type { DigTarget, ReadingLevel, V4DigDraft, V4DigPick, V4Map } from "./types.js";
import { sentByPress, START_PAGE_WAITS } from "./useStartPaths.js";
import { useWordsInBox } from "./wordsInBoxes.js";

/*
 * The dig's ticked list on the person's own map (digCardPlan.ts), beside the page's picks:
 *  - The list follows the picks, and a change of the list changes the picks, so the boxes on the map, the tray and the address say the
 *    same as the list. Each place of the map keeps its own list while the page is open.
 *  - An AI is asked for a joined path only by the person's press on "Write the joined path", or by the dig's own send for a linked path
 *    nobody wrote (once for each, after the Undo time, at most the start step's wait; without words the paths go in their own). Words an AI
 *    wrote are kept for these very cards, so the same ones are never asked for twice; a call already on its way is waited for.
 *  - What a dig sends is what the list shows at the press; `settled` adds the words that came since, once for each dig, so the same dig
 *    sent again (with one company) goes with the same words and no second call.
 *  - The picks and their list are kept in this tab (digKept.ts), so a reload brings back the ticks, the links and every joined word.
 */

type Written = Readonly<{ title: string; question: string; combineRef: string }>;
type Asked = Readonly<{ call: AbortController; answer: Promise<Written | null> }>;

/** One linked path the person left without a word: shown and focused. A new object asks for the focus again. */
export type DigCardsEmpty = NonNullable<ReturnType<typeof pathPlanEmptyJoined>>;

export type DigCardsInput = Readonly<{
  /** Each card of a dig is a path of its own here (a path debate, or a server that argues picks as paths) and may be linked. */
  enabled: boolean;
  /** The debate dug; null: none is served yet, or it cannot be dug from. */
  parentRunId: string | null;
  planTier: V4PlanTier;
  readingLevel: ReadingLevel;
  draft: V4DigDraft;
  draftRef: Readonly<{ current: V4DigDraft }>;
  commitDraft(draft: V4DigDraft): void;
  /** "Picks cleared · Undo" is offered: what was linked is kept as it was until the offer ends. */
  holding: boolean;
  /** The place whose cards are on screen (null: the main question; undefined: none). */
  shown: string | null | undefined;
  /** The cards of a place, in their order on screen. */
  cardsOf(group: string | null): readonly V4DigPick[];
  /**
   * The map the picks are of, once it is drawn and the address's own ticks are back: only then do the picks this tab kept over a reload
   * come back. Null or absent: not yet, or no dig from this map.
   */
  map?: V4Map | null;
  /** A public debate: its digs go public, so cards that are not linked go as picks alone, as they always did. */
  apart: boolean;
  /** On a public debate: the cards under its main question may be linked, at most this many together; each other one is a dig of its own. Null: no. */
  rootLink?: number | null;
  /** The server has answered that those cards may not be linked (any more), where null alone may also mean that it has not answered yet. */
  noRootLink?: boolean;
  /** Words the person typed for a link that this page draws no box for any more: they stand on the page, to be copied. */
  wordsLost?(words: readonly DigTypedWords[]): void;
  /** The cards under that question no dig can take now, by their places on the public page. */
  taken?: ReadonlyMap<string, CardTaken>;
}>;

export type DigCards = Readonly<{
  /** The list of the place the picks are on, else of the one on screen; null: today's dig. */
  plan: PathPlan | null;
  group: string | null;
  /** The cards of that place as the map offers them. */
  cards: readonly V4DigPick[];
  /** The most paths a dig looks into. */
  max: number;
  /** How many paths the dig looks into; undefined: no card that makes a path is ticked. */
  pathCount: number | undefined;
  /** How many more cards a dig takes, linked or not. */
  room: number;
  /** More paths are ticked than a dig looks into (linked ones taken apart): how many too many; 0: none. */
  over: number;
  /** Why one more card cannot be ticked: the most paths are there (PATHS_FULL), or, with no list to link them on, the most cards (CARDS_FULL). */
  newPickRefusal: "PATHS_FULL" | "CARDS_FULL" | null;
  /** The linked paths an AI's words are here for, or on their way (pathPlanMembersKey). */
  asked: ReadonlySet<string>;
  /** The linked paths the dig's send would ask an AI for: said before the press, as it counts. */
  toWrite: number;
  dispatch(action: PathLinkAction | Readonly<{ type: "UNDO" }>): DigCardRefusal | null;
  /** Whether these two rows may be linked: the plan's own rule, and room for a card not ticked yet. */
  canLink(key: string, withKey: string): boolean;
  linking: string | null;
  setLinking(key: string | null): void;
  empty: DigCardsEmpty | null;
  /** The first joined path without words, now shown and focused; null: every one has its words, and the dig may go. */
  stopAtEmpty(): DigCardsEmpty | null;
  /** The dig of these picks as it is sent: its picks in the order their numbers name, and its paths; null: today's dig. */
  sent(target: DigTarget): Readonly<{ target: DigTarget; paths: StartPaths | undefined; writes: boolean }> | null;
  /** The list is the one under a public debate's main question: its digs, one for each path of it, or the one of a link named by its own cards; null: another list, or other picks. `press`: they are started. */
  rootDigs(target: DigTarget, press?: true): readonly RootCardsDig[] | null;
  /** Why no dig can take this card of that list now; null: one can. */
  takenAs(key: string): CardTaken | null;
  /** A link of that list that holds such a card, which stops the press: the card's words. */
  stopped: Readonly<{ card: string; how: CardTaken }> | null;
  /** A link's words that Start no longer takes: the next press has them written again. */
  forget(target: DigTarget): void;
  /** What the person had typed at the press for the one path of a dig of linked cards. */
  typedFor(paths: StartPaths): readonly DigTypedWords[];
  /** At the send: the paths with the AI's words for those nobody wrote. */
  settled(paths: StartPaths): StartPaths | Promise<StartPaths>;
  /** Whether an AI is still to be asked for words of these paths at the send, which only this page can do. */
  waitsForWords(paths: StartPaths): boolean;
  /** The dig of this target started: its cards are no longer ticked, linked or, for the person's own views, listed. */
  started(target: DigTarget): void;
  /** The person's own words on the list, for the crisis check at the press. */
  ownWords(): readonly string[];
}>;

const NONE_ASKED: ReadonlySet<string> = new Set();
const NONE_TAKEN: ReadonlyMap<string, CardTaken> = new Map();
const NO_LIMIT = Number.MAX_SAFE_INTEGER;
/** A kept list as this page knows lists; null: none, or one of another shape. */
function keptList(value: unknown): PathPlan | null {
  const plan = value as Partial<PathPlan> | null | undefined;
  const lists = [plan?.paths, plan?.more, plan?.undo, plan?.suggestions, plan?.rows];
  return typeof plan?.nextKey === "number" && lists.every(Array.isArray) ? plan as PathPlan : null;
}
const pairsOf = <T,>(value: unknown): readonly (readonly [string, T])[] => (Array.isArray(value) ? value as readonly (readonly [string, T])[] : []);
const placeKey = (group: string | null): string => group ?? "";
/** The linked path of the list made of these very cards. */
function linkIn(plan: PathPlan, target: DigTarget): PlanPath | undefined {
  const keys = new Set(target.kind === "picks" ? target.picks.map((pick) => pick.key) : []);
  return plan.paths.find((path) => path.linked !== undefined && path.viewpoints.length === keys.size && path.viewpoints.every((viewpoint) => keys.has(viewpoint.key)));
}

/**
 * The dig of these picks started: they are no picks of its place any more, also in what this tab keeps for a page that is gone by now. What
 * else is picked there stays, with its links and words, for a dig of its own.
 */
export function dropDigPicks(parentRunId: string, target: DigTarget, apart: boolean): void {
  if (target.kind !== "picks") return;
  const place = target.path?.id ?? null;
  const key = digPicksKey(parentRunId, place);
  const words = digWordsOf(key);
  const held = words?.draft as Partial<V4DigDraft> | null | undefined;
  const picks = Array.isArray(held?.picks) ? held.picks : [];
  const sent = new Set(target.picks.map((pick) => pick.key));
  const left = picks.filter((pick) => !sent.has(pick.key));
  // Also when none of them is picked there now: the box's own id went with this dig, and the next one has its own.
  dropDigKept(key);
  if (words === null || left.length === 0) return;
  const list = keptList(words.list);
  openDigKept(key);
  keepDigWords(key, { ...words, draft: { ...held, picks: left },
    list: list === null ? null : { ...(apart && place === null ? rootCardsAfter(list, sent) : digCardPlanAfter(list, sent)), undo: [] } });
}

export function useDigCards(input: DigCardsInput): DigCards {
  const { enabled, planTier, draft, draftRef, commitDraft, holding, shown, cardsOf, apart } = input;
  const freePlan = planTier === "free";
  const rootLink = input.rootLink ?? null;
  const taken = input.taken ?? NONE_TAKEN;
  /** Each place's list as the person last had it. */
  const [lists, setLists] = useState<ReadonlyMap<string, PathPlan>>(() => new Map());
  const [linkingKey, setLinking] = useState<string | null>(null);
  const [empty, setEmpty] = useState<DigCardsEmpty | null>(null);
  const group = draft.picks.length > 0 ? draft.group : shown ?? null;
  // Under the main question of a public debate each path of the list is a dig of its own; it is a list only while cards may be linked there.
  const root = apart && group === null;
  const max = root ? NO_LIMIT : digPathsMax(freePlan);
  const listed = (root ? rootLink !== null : enabled) && input.parentRunId !== null && (draft.picks.length > 0 || shown !== undefined);
  const cards = useMemo(() => (listed ? cardPicksOf(cardsOf(group)) : []), [listed, cardsOf, group]);
  const kept = lists.get(placeKey(group)) ?? null;
  const plan = useMemo(() => (listed ? digCardPlan(kept, cards, draft.picks, freePlan) : null), [listed, kept, cards, draft.picks, freePlan]);
  const planRef = useRef(plan);
  planRef.current = plan;
  const now = { group, cards, parentRunId: input.parentRunId, readingLevel: input.readingLevel, planTier, root, apart, rootLink: rootLink ?? 0 };
  const live = useRef(now);
  live.current = now;

  /** The AIs' joined words, and the numbers the cards were asked with, by the linked cards (pathPlanMembersKey). */
  const written = useRef(new Map<string, Written>());
  const given = useRef(new Map<string, CardNumbers>());
  const asking = useRef(new Map<string, Asked>());
  const [asked, setAsked] = useState<ReadonlySet<string>>(NONE_ASKED);
  const mounted = useRef(true);
  /** Words a dig already pressed waits for: leaving the page does not stop them. */
  const awaited = useRef(new Set<string>());
  const toWriteOf = useRef(new WeakMap<StartPaths, Readonly<{ parentRunId: string; place: string | null; paths: readonly DigPathToWrite[] }>>());
  const settledOf = useRef(new WeakMap<StartPaths, Promise<StartPaths>>());
  const typedOver = useRef<TypedOver>(new Map());
  // The joined words the person typed, on every place's list, are theirs to copy if the map goes from under them: a debate deleted elsewhere
  // leaves this page mounted with nothing of the debate drawn, and its lists then hold no words the person can see.
  useWordsInBox(() => input.parentRunId === null ? [] : [...new Map([...lists, ...(plan === null ? [] : [[placeKey(group), plan] as const])]).values()]
    .flatMap((list) => list.paths).flatMap((path) => typedInLink(typedOver.current, path)));
  // Links kept from when the main question's cards could be linked have no list to stand in once they cannot: their typed words are handed over, once.
  const handedOver = useRef(new Set<string>());
  const { noRootLink, wordsLost } = input;
  const rootList = apart ? lists.get(placeKey(null)) : undefined;
  useEffect(() => {
    if (noRootLink !== true || wordsLost === undefined || rootList === undefined) return;
    const lost = rootList.paths.flatMap((path) => typedInLink(typedOver.current, path)).filter((words) => words.text.trim() !== "" && !handedOver.current.has(words.text));
    for (const words of lost) handedOver.current.add(words.text);
    if (lost.length > 0) wordsLost(lost);
  }, [noRootLink, wordsLost, rootList]);
  const typedOf = useRef(new WeakMap<StartPaths, readonly DigTypedWords[]>());
  useEffect(() => {
    const [now, waited] = [asking.current, awaited.current];
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const [members, one] of now) if (!waited.has(members)) one.call.abort();
    };
  }, []);

  const settle = useCallback((next: PathPlan): void => {
    if (next === planRef.current) return;
    planRef.current = next;
    const place = placeKey(live.current.group);
    setLists((now) => new Map([...now, [place, next]]));
  }, []);

  // What the picks changed from outside the list is the list's own from now on, unless Undo may still bring the picks back as they were.
  useEffect(() => {
    if (plan === null || holding || plan === kept) return;
    setLists((now) => new Map([...now, [placeKey(group), plan]]));
  }, [plan, holding, kept, group]);

  // The picks and their list, kept in this tab: they come back once after a reload, and are kept as they change from then on. The box they are
  // kept as is the one the calls of their place are made for (beforeStartId.ts), so what was asked for before a reload is still that dig's.
  const keptVersion = useDigKeptVersion();
  const { parentRunId: keptOf } = input;
  const map = input.map ?? null;
  const cameBack = useRef<string | null>(null);
  const keptAs = useRef<string | null>(null);
  const keepNow = useRef((): void => undefined);
  keepNow.current = () => {
    if (keptOf === null || cameBack.current !== keptOf) return;
    const { group: place, picks } = draftRef.current;
    const key = picks.length === 0 ? null : digPicksKey(keptOf, place);
    const asks = { written: [...written.current], given: [...given.current].map(([members, numbers]) => [members, [...numbers]]) };
    if (!mounted.current) {
      // Words a pressed dig waited for came once the page was gone: only they are new, whatever is picked there now.
      if (key !== null) keepDigWords(key, asks);
      return;
    }
    if (keptAs.current !== null && keptAs.current !== key && (key !== null || !holding)) {
      dropDigKept(keptAs.current);
      keptAs.current = null;
    }
    if (key === null) return;
    keptAs.current = key;
    const list = planRef.current ?? lists.get(placeKey(place)) ?? null;
    openDigKept(key);
    keepDigWords(key, { ...asks, draft: draftRef.current, list: list === null ? null : { ...list, undo: [] }, typed: [...typedOver.current] });
  };

  const saysAsked = useCallback((): void => {
    if (mounted.current) setAsked(new Set([...written.current.keys(), ...asking.current.keys()]));
  }, []);

  /** The paths being written whose words are here take them; one no AI is asked for any more is not being written. */
  const landed = useCallback((now: PathPlan, failed: string | null = null): PathPlan => now.paths.filter((path) => path.wording === "WRITING").reduce((held, path) => {
    const members = pathPlanMembersKey(path);
    const words = written.current.get(members);
    if (words !== undefined) return pathPlanReduce(held, { type: "COMBINE_WRITTEN", key: path.key, ...words }).plan;
    if (asking.current.has(members)) return held;
    return pathPlanReduce(held, { type: "COMBINE_FAILED", key: path.key, ...(members === failed ? {} : { quiet: true as const }) }).plan;
  }, now), []);

  // They may also come late, once the person has picked again: picks of the same place are then put together, and what was linked since stays.
  const late = useDigKeptLate();
  const lateSeen = useRef(late);
  useEffect(() => {
    if (keptVersion === null || map === null || keptOf === null || (cameBack.current === keptOf && lateSeen.current === late)) return;
    // Another debate's picks are its own, and stay kept.
    if (cameBack.current !== keptOf) keptAs.current = null;
    cameBack.current = keptOf;
    lateSeen.current = late;
    const now = draftRef.current;
    const places = now.picks.length > 0 ? [now.group] : [null, ...map.paths.map((path) => path.id)];
    const key = newestDigKept(places.map((place) => digPicksKey(keptOf, place)));
    if (key === null) return;
    const before = digWordsLate(key);
    const held = before ?? digWordsOf(key);
    if (held === null) return;
    // Other picks may stand there already: the person's own, made since, or the ones an address still names. The kept ones join them.
    const back = (before === null || now.picks.length === 0 ? draftWithKept(map, held.draft, now) : null)
      ?? (now.picks.length === 0 ? null : draftsTogether(now, draftWithKept(map, held.draft, EMPTY_DRAFT), live.current.planTier));
    if (back === null) return;
    // Words an AI wrote come back with the numbers they are signed for, so the same cards are never asked for twice; and which of the words of
    // a joined path the person typed, so theirs are never marked as an AI's, nor an AI's as theirs.
    for (const [members, words] of pairsOf<Written>(held.written)) if (!written.current.has(members)) written.current.set(members, words);
    for (const [members, numbers] of pairsOf<readonly (readonly [string, number])[]>(held.given)) if (!given.current.has(members)) given.current.set(members, new Map(numbers));
    for (const [text, value] of pairsOf<unknown>(held.typed)) {
      const over = writtenOverOf(value);
      if (over !== null && !typedOver.current.has(text)) typedOver.current.set(text, over);
    }
    const list = keptList(held.list);
    if (list !== null) {
      setLists((lists) => {
        const place = placeKey(back.group);
        const since = lists.get(place);
        return before !== null && since?.paths.some((path) => path.linked !== undefined) === true ? lists : new Map([...lists, [place, landed(list)]]);
      });
    }
    commitDraft(back);
    saysAsked();
  }, [keptVersion, late, map, keptOf, draftRef, commitDraft, landed, saysAsked]);
  useEffect(() => {
    keepNow.current();
  }, [draft, plan, asked, holding, keptVersion]);

  /** One call for one linked path, by its cards' numbers; one already on its way for the same cards is that one. */
  const ask = useCallback((path: PlanPath, members: string, numbers: CardNumbers, parentRunId: string, place: string | null, forDig = false): Promise<Written | null> => {
    const onItsWay = asking.current.get(members);
    if (onItsWay !== undefined) return onItsWay.answer;
    given.current.set(members, new Map(path.viewpoints.map((viewpoint) => [viewpoint.key, numbers.get(viewpoint.key)!] as const)));
    const call = new AbortController();
    const arm = (): ReturnType<typeof setTimeout> => setTimeout(() => call.abort(), START_PAGE_WAITS.combineMs);
    let wait = arm();
    const stopped = new Promise<null>((resolve) => { call.signal.addEventListener("abort", () => resolve(null), { once: true }); });
    const askedFor = { kind: "DIG" as const, parent_run_id: parentRunId };
    const request = {
      reading_level: live.current.readingLevel,
      members: path.viewpoints.map((viewpoint) => ({ viewpoint_id: null, pick_no: numbers.get(viewpoint.key)!, title: null, question: viewpoint.question }))
    };
    // The dig of this place, or of these linked cards, says the same id when it starts, so the server knows the call was made for it.
    const box = live.current.apart && place === null ? linkedBoxKey(parentRunId, path.viewpoints.map((viewpoint) => viewpoint.key)) : digPicksKey(parentRunId, place);
    const boxId = digBoxId(box);
    // Linked cards of a public debate have a box of their own: kept, so that after a reload their dig still says the call was made for it.
    if (live.current.apart && place === null && mounted.current) openDigKept(box);
    const shapes: readonly StartCombineRequest[] = [{ context: saying(askedFor, boxId), ...request }, { context: askedFor, ...request }];
    // A sign-in that has ended is asked for over the page, and the same call then goes once more.
    const answered = sentByPress(() => asServersKnowIt<StartCombineRequest, StartCombineResponse>(shapes, (shape) => contractClient.startPathCombine(shape, call.signal)), { stop: () => clearTimeout(wait), again: () => { wait = arm(); } },
      forDig ? "DIG" : undefined).then((one): Written | null => one.source === "AI" ? { title: one.title, question: one.question, combineRef: one.combine_ref } : null)
      // No answer, or one that cannot be read: no words, never a dig that is not sent.
      .catch(() => null);
    const answer = Promise.race([answered, stopped]).then((words) => {
      clearTimeout(wait);
      asking.current.delete(members);
      if (words !== null) {
        written.current.set(members, words);
        // Paid for: kept before anything else may end this page.
        keepNow.current();
      }
      saysAsked();
      const now = planRef.current;
      if (mounted.current && now !== null) settle(landed(now, words === null ? members : null));
      return words;
    });
    asking.current.set(members, { call, answer });
    saysAsked();
    return answer;
  }, [landed, saysAsked, settle]);

  const roomOf = useCallback((now: PathPlan): number => live.current.root ? NO_LIMIT : picksMax(live.current.planTier)
    - Math.max(draftRef.current.picks.length, now.paths.reduce((all, path) => all + path.viewpoints.length, 0)), [draftRef]);
  /** The cards of these rows. */
  const cardsOfRows = (now: PathPlan, keys: readonly string[]): readonly string[] =>
    [...now.paths, ...now.more].filter((path) => keys.includes(path.key)).flatMap((path) => path.viewpoints.map((viewpoint) => viewpoint.key));
  /** How many cards a link of these two rows would add to those ticked. */
  const cardsToTick = (now: PathPlan, keys: readonly string[]): number =>
    now.more.filter((path) => keys.includes(path.key)).reduce((all, path) => all + path.viewpoints.length, 0);

  const dispatch = useCallback((action: PathLinkAction | Readonly<{ type: "UNDO" }>): DigCardRefusal | null => {
    const now = planRef.current;
    if (now === null) return null;
    setEmpty(null);
    const ticks = action.type === "TICK" ? cardsToTick(now, [action.key]) : action.type === "LINK" ? cardsToTick(now, [action.key, action.withKey]) : 0;
    if (ticks > 0 && ticks > roomOf(now)) return "CARDS_FULL";
    // A link is one dig there, so it holds what one dig takes.
    if (action.type === "LINK" && live.current.root && cardsOfRows(now, [action.key, action.withKey]).length > live.current.rootLink) return "CARDS_FULL";
    const result = pathPlanReduce(now, action);
    if (result.plan === now) return result.refusal;
    let next = result.plan;
    if (action.type === "SET_JOINED_WORDS") typeOver(typedOver.current, action.key, now, next);
    // Words an AI has already written for the very cards just linked are theirs again. Undo gives back what was there.
    if (action.type !== "UNDO") {
      const had = new Set(pathPlanToWrite(now).map(pathPlanMembersKey));
      for (const path of pathPlanToWrite(next)) {
        const members = pathPlanMembersKey(path);
        const words = had.has(members) ? undefined : written.current.get(members);
        if (words !== undefined) next = pathPlanReduce(next, { type: "JOINED_WORDS_KNOWN", key: path.key, ...words }).plan;
      }
    }
    if (action.type === "WRITE_JOINED") {
      const parentRunId = live.current.parentRunId;
      for (const path of next.paths) {
        const members = pathPlanMembersKey(path);
        if (path.wording !== "WRITING" || path.key !== action.key || parentRunId === null || written.current.has(members)) continue;
        void ask(path, members, live.current.root ? rootLinkNumbers(path, live.current.cards) : digCardNumbers(next, given.current, members), parentRunId, live.current.group);
      }
    }
    next = landed(next);
    const before = draftRef.current;
    const { cards: offered, group: place } = live.current;
    const picks = digCardPicks(next, offered, before.picks, place);
    if (picks.length !== before.picks.length || picks.some((pick, at) => pick !== before.picks[at])) {
      commitDraft(picks.length === 0 ? EMPTY_DRAFT : { group: place, picks });
    }
    settle(digCardPlan(next, offered, picks, live.current.planTier === "free"));
    return result.refusal;
  }, [ask, commitDraft, draftRef, landed, roomOf, settle]);

  const canLink = useCallback((key: string, withKey: string): boolean => {
    const now = planRef.current;
    return now !== null && pathPlanCanLink(now, key, withKey) && cardsToTick(now, [key, withKey]) <= Math.max(0, roomOf(now))
      && !cardsOfRows(now, [key, withKey]).some((card) => takenAsRef.current(card) !== null);
  }, [roomOf]);

  const stopAtEmpty = useCallback((): DigCardsEmpty | null => {
    const found = planRef.current === null ? null : pathPlanEmptyJoined(planRef.current);
    setEmpty(found);
    return found;
  }, []);

  const sent = useCallback((target: DigTarget): ReturnType<DigCards["sent"]> => {
    const now = planRef.current;
    if (now === null || live.current.root || target.kind !== "picks" || target.ofPoint === true || now.paths.length === 0 || pathPicksOf(target.picks).length === 0) return null;
    const drafted = new Set(draftRef.current.picks.map((pick) => pick.key));
    if (target.picks.length !== drafted.size || !target.picks.every((pick) => drafted.has(pick.key))) return null;
    const goes = digCardsSent(now, target.picks, given.current);
    const ordered: DigTarget = { ...target, picks: goes.picks };
    if (apart && !goes.linked) return { target: ordered, paths: undefined, writes: false };
    const parentRunId = live.current.parentRunId;
    if (goes.toWrite.length > 0 && parentRunId !== null) {
      toWriteOf.current.set(goes.paths, { parentRunId, place: target.path?.id ?? null, paths: goes.toWrite });
      for (const one of goes.toWrite) awaited.current.add(one.members);
    }
    return { target: ordered, paths: goes.paths, writes: goes.toWrite.length > 0 };
  }, [apart, draftRef]);

  const rootDigs = useCallback((target: DigTarget, press?: true): readonly RootCardsDig[] | null => {
    const now = planRef.current;
    if (now === null || !live.current.root || target.kind !== "picks" || target.path !== null) return null;
    const same = (picks: readonly V4DigPick[]): boolean => {
      const keys = new Set(picks.map((pick) => pick.key));
      return target.picks.length === keys.size && target.picks.every((pick) => keys.has(pick.key));
    };
    const all = rootCardsDigs(now, draftRef.current.picks);
    // One link of the list, named by its own cards, is the one dig it is, never a dig for each of them.
    const link = all?.find((dig) => dig.paths !== undefined && dig.target.kind === "picks" && same(dig.target.picks));
    const digs = same(draftRef.current.picks) ? all : link === undefined ? null : [link];
    if (digs === null) return null;
    const parentRunId = live.current.parentRunId;
    for (const { target: its, paths, toWrite } of digs) {
      const path = paths === undefined ? undefined : linkIn(now, its);
      if (paths !== undefined && path !== undefined) typedOf.current.set(paths, typedInLink(typedOver.current, path));
      if (paths === undefined || toWrite === undefined || parentRunId === null) continue;
      toWriteOf.current.set(paths, { parentRunId, place: null, paths: [toWrite] });
      if (press === true) awaited.current.add(toWrite.members);
    }
    return digs;
  }, [draftRef]);

  const forget = useCallback((target: DigTarget): void => {
    const now = planRef.current;
    const path = now === null ? undefined : linkIn(now, target);
    if (now === null || path === undefined) return;
    written.current.delete(pathPlanMembersKey(path));
    saysAsked();
    if (!mounted.current || path.wording !== "COMBINED") return;
    // Without an AI's words the path is its cards' own again (pathPlan.ts reads the wording, never the words left behind).
    settle({ ...now, undo: [], paths: now.paths.map((one) => (one === path ? { ...one, linked: { ...one.linked!, ai: null }, wording: "FALLBACK" as const, combineRef: null } : one)) });
  }, [saysAsked, settle]);

  const typedFor = useCallback((paths: StartPaths): readonly DigTypedWords[] => typedOf.current.get(paths) ?? [], []);

  const waitsForWords = useCallback((paths: StartPaths): boolean => toWriteOf.current.has(paths), []);
  const settled = useCallback((paths: StartPaths): StartPaths | Promise<StartPaths> => {
    const due = toWriteOf.current.get(paths);
    if (due === undefined) return paths;
    const { parentRunId, place, paths: toWrite } = due;
    const before = settledOf.current.get(paths);
    if (before !== undefined) return before;
    const words = toWrite.map((one) => written.current.get(one.members) ?? ask(one.path, one.members, one.numbers, parentRunId, place, true));
    // The list, still on screen, says an AI is writing them.
    const now = planRef.current;
    if (mounted.current && now !== null) {
      const waited = new Set(toWrite.map((one) => one.members));
      settle(landed(pathPlanToWrite(now).filter((path) => waited.has(pathPlanMembersKey(path)))
        .reduce((held, path) => pathPlanReduce(held, { type: "WRITE_JOINED", key: path.key, atStart: true }).plan, now)));
    }
    const all = Promise.all(words).then((answers): StartPaths => ({
      ...paths, paths: paths.paths.map((path, at) => {
        const place = toWrite.findIndex((one) => one.at === at);
        const one = toWrite[place];
        if (one === undefined) return path;
        const answer = answers[place] ?? null;
        if (answer === null) return one.own === null ? path : { ...path, title: one.own.title, question: one.own.question };
        return { ...path, title: answer.title, question: answer.question, combine_ref: answer.combineRef };
      })
    }));
    settledOf.current.set(paths, all);
    return all;
  }, [ask, landed, settle]);

  const started = useCallback((target: DigTarget): void => {
    if (target.kind !== "picks") return;
    const keys = new Set(target.picks.map((pick) => pick.key));
    const place = placeKey(target.path?.id ?? null);
    setLists((now) => {
      const list = now.get(place);
      if (list === undefined) return now;
      return new Map([...now, [place, live.current.apart && place === "" ? rootCardsAfter(list, keys) : digCardPlanAfter(list, keys)]]);
    });
  }, []);

  const placeOfCard = useMemo(() => new Map([...cards, ...draft.picks].flatMap((pick) => ((at) => (at === null ? [] : [[pick.key, at] as const]))(rootCardPlace(pick)))),
    [cards, draft.picks]);
  const takenAs = (key: string): CardTaken | null => {
    const at = root ? placeOfCard.get(key) : undefined;
    return at === undefined ? null : taken.get(at) ?? null;
  };
  const takenAsRef = useRef(takenAs);
  takenAsRef.current = takenAs;
  // A card another dig took is no longer ticked alone; in a link it stays, with the words written there, until the person takes it out.
  const lost = plan === null ? [] : plan.paths.filter((path) => path.linked === undefined && takenAs(path.key) !== null).map((path) => path.key);
  const lostKeys = lost.join("\n");
  useEffect(() => {
    if (lostKeys !== "") for (const key of lostKeys.split("\n")) dispatch({ type: "UNTICK", key });
  }, [lostKeys, dispatch]);
  const stopped = ((): DigCards["stopped"] => {
    for (const row of plan === null ? [] : pathPlanRows(plan)) {
      const card = row.kind === "LINKED" ? row.from.find((path) => takenAs(path.key) !== null) : undefined;
      if (card !== undefined) return { card: card.question, how: takenAs(card.key)! };
    }
    return null;
  })();

  // What was being linked is left with its place.
  useEffect(() => setLinking(null), [group, shown]);
  // So is a box waiting for words: coming back does not take the focus to it again.
  useEffect(() => () => { if (shown === group) setEmpty(null); }, [group, shown]);

  const ownWords = useCallback((): readonly string[] => (planRef.current === null ? [] : pathPlanOwnWords(planRef.current)), []);
  const count = plan?.paths.length ?? 0;
  const makesPaths = pathPicksOf(draft.picks).length > 0;
  const toWrite = useMemo(() => (plan === null ? 0 : pathPlanToWrite(plan).filter((path) => !asked.has(pathPlanMembersKey(path))).length), [plan, asked]);
  return {
    plan, group, cards, max, asked, toWrite, dispatch, canLink, linking: plan === null ? null : linkingKey, setLinking, empty, stopAtEmpty, sent, settled, waitsForWords, started, ownWords,
    rootDigs, takenAs, stopped, forget, typedFor,
    pathCount: count === 0 || !makesPaths ? undefined : count, room: plan === null ? 0 : Math.max(0, roomOf(plan)), over: Math.max(0, count - max),
    newPickRefusal: count >= max ? "PATHS_FULL" : !enabled && !(apart && draft.group === null) && draft.picks.length >= max ? "CARDS_FULL" : null
  };
}
