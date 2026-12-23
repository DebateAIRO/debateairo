"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StartPaths } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import {
  cardPicksOf, digCardNumbers, digCardPicks, digCardPlan, digCardPlanAfter, digCardsSent, numbersHold, type CardNumbers, type DigCardRefusal, type DigPathToWrite
} from "./digCardPlan.js";
import { digPicksKey, digWordsLate, digWordsOf, dropDigKept, keepDigWords, openDigKept, useDigKeptLate, useDigKeptVersion } from "./digKept.js";
import { digPathsMax } from "./digPathPlan.js";
import {
  pathPlanCanLink, pathPlanEmptyJoined, pathPlanMembersKey, pathPlanOwnWords, pathPlanReduce, pathPlanToWrite, type PathLinkAction, type PathPlan, type PlanPath
} from "./pathPlan.js";
import { draftsTogether, draftWithKept } from "./questionAddress.js";
import { EMPTY_DRAFT, pathPicksOf, picksMax, type V4PlanTier } from "./suggestions.js";
import type { DigTarget, ReadingLevel, V4DigDraft, V4DigPick, V4Map } from "./types.js";
import { START_PAGE_WAITS } from "./useStartPaths.js";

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
  newPickRefusal: "PATHS_FULL" | null;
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
  /** At the send: the paths with the AI's words for those nobody wrote. */
  settled(paths: StartPaths): StartPaths | Promise<StartPaths>;
  /** The dig of this target started: its cards are no longer ticked, linked or, for the person's own views, listed. */
  started(target: DigTarget): void;
  /** The person's own words on the list, for the crisis check at the press. */
  ownWords(): readonly string[];
}>;

const NONE_ASKED: ReadonlySet<string> = new Set();
/** A kept list as this page knows lists; null: none, or one of another shape. */
function keptList(value: unknown): PathPlan | null {
  const plan = value as Partial<PathPlan> | null | undefined;
  const lists = [plan?.paths, plan?.more, plan?.undo, plan?.suggestions, plan?.rows];
  return typeof plan?.nextKey === "number" && lists.every(Array.isArray) ? plan as PathPlan : null;
}
const pairsOf = <T,>(value: unknown): readonly (readonly [string, T])[] => (Array.isArray(value) ? value as readonly (readonly [string, T])[] : []);
const placeKey = (group: string | null): string => group ?? "";

export function useDigCards(input: DigCardsInput): DigCards {
  const { enabled, planTier, draft, draftRef, commitDraft, holding, shown, cardsOf, apart } = input;
  const freePlan = planTier === "free";
  const max = digPathsMax(freePlan);
  /** Each place's list as the person last had it. */
  const [lists, setLists] = useState<ReadonlyMap<string, PathPlan>>(() => new Map());
  const [linkingKey, setLinking] = useState<string | null>(null);
  const [empty, setEmpty] = useState<DigCardsEmpty | null>(null);
  const group = draft.picks.length > 0 ? draft.group : shown ?? null;
  // Under the main question of a public debate each card is a dig of its own.
  const listed = enabled && input.parentRunId !== null && (draft.picks.length > 0 || shown !== undefined) && !(apart && group === null);
  const cards = useMemo(() => (listed ? cardPicksOf(cardsOf(group)) : []), [listed, cardsOf, group]);
  const kept = lists.get(placeKey(group)) ?? null;
  const plan = useMemo(() => (listed ? digCardPlan(kept, cards, draft.picks, freePlan) : null), [listed, kept, cards, draft.picks, freePlan]);
  const planRef = useRef(plan);
  planRef.current = plan;
  const live = useRef({ group, cards, parentRunId: input.parentRunId, readingLevel: input.readingLevel, planTier, max });
  live.current = { group, cards, parentRunId: input.parentRunId, readingLevel: input.readingLevel, planTier, max };

  /** The AIs' joined words, and the numbers the cards were asked with, by the linked cards (pathPlanMembersKey). */
  const written = useRef(new Map<string, Written>());
  const given = useRef(new Map<string, CardNumbers>());
  const asking = useRef(new Map<string, Asked>());
  const [asked, setAsked] = useState<ReadonlySet<string>>(NONE_ASKED);
  const mounted = useRef(true);
  /** Words a dig already pressed waits for: leaving the page does not stop them. */
  const awaited = useRef(new Set<string>());
  const toWriteOf = useRef(new WeakMap<StartPaths, Readonly<{ parentRunId: string; paths: readonly DigPathToWrite[] }>>());
  const settledOf = useRef(new WeakMap<StartPaths, Promise<StartPaths>>());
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

  // The picks and their list, kept in this tab: they come back once after a reload, and are kept as they change from then on.
  const keptVersion = useDigKeptVersion();
  const keptKey = input.parentRunId === null ? null : digPicksKey(input.parentRunId);
  const map = input.map ?? null;
  const cameBack = useRef<string | null>(null);
  const keepNow = useRef((): void => undefined);
  keepNow.current = () => {
    if (keptKey === null || cameBack.current !== keptKey) return;
    if (draftRef.current.picks.length === 0) {
      if (!holding) dropDigKept(keptKey);
      return;
    }
    const list = planRef.current;
    openDigKept(keptKey);
    keepDigWords(keptKey, {
      draft: draftRef.current, list: list === null ? null : { ...list, undo: [] }, written: [...written.current],
      given: [...given.current].map(([members, numbers]) => [members, [...numbers]])
    });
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
    if (keptVersion === null || map === null || keptKey === null || (cameBack.current === keptKey && lateSeen.current === late)) return;
    cameBack.current = keptKey;
    lateSeen.current = late;
    const before = digWordsLate(keptKey);
    const held = before ?? digWordsOf(keptKey);
    if (held === null) return;
    const now = draftRef.current;
    const back = before !== null && now.picks.length > 0 ? draftsTogether(now, draftWithKept(map, before.draft, EMPTY_DRAFT), live.current.planTier)
      : draftWithKept(map, held.draft, now);
    if (back === null) return;
    // Words an AI wrote come back with the numbers they are signed for, so the same cards are never asked for twice.
    for (const [members, words] of pairsOf<Written>(held.written)) if (!written.current.has(members)) written.current.set(members, words);
    for (const [members, numbers] of pairsOf<readonly (readonly [string, number])[]>(held.given)) if (!given.current.has(members)) given.current.set(members, new Map(numbers));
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
  }, [keptVersion, late, map, keptKey, draftRef, commitDraft, landed, saysAsked]);
  useEffect(() => {
    keepNow.current();
  }, [draft, plan, asked, holding, keptVersion]);

  /** One call for one linked path, by its cards' numbers; one already on its way for the same cards is that one. */
  const ask = useCallback((path: PlanPath, members: string, numbers: CardNumbers, parentRunId: string): Promise<Written | null> => {
    const onItsWay = asking.current.get(members);
    if (onItsWay !== undefined) return onItsWay.answer;
    given.current.set(members, new Map(path.viewpoints.map((viewpoint) => [viewpoint.key, numbers.get(viewpoint.key)!] as const)));
    const call = new AbortController();
    const wait = setTimeout(() => call.abort(), START_PAGE_WAITS.combineMs);
    const stopped = new Promise<null>((resolve) => { call.signal.addEventListener("abort", () => resolve(null), { once: true }); });
    const answered = contractClient.startPathCombine({
      context: { kind: "DIG", parent_run_id: parentRunId }, reading_level: live.current.readingLevel,
      members: path.viewpoints.map((viewpoint) => ({ viewpoint_id: null, pick_no: numbers.get(viewpoint.key)!, title: null, question: viewpoint.question }))
    }, call.signal).then((one): Written | null => one.source === "AI" ? { title: one.title, question: one.question, combineRef: one.combine_ref } : null)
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

  const roomOf = useCallback((now: PathPlan): number => picksMax(live.current.planTier)
    - Math.max(draftRef.current.picks.length, now.paths.reduce((all, path) => all + path.viewpoints.length, 0)), [draftRef]);
  /** How many cards a link of these two rows would add to those ticked. */
  const cardsToTick = (now: PathPlan, keys: readonly string[]): number =>
    now.more.filter((path) => keys.includes(path.key)).reduce((all, path) => all + path.viewpoints.length, 0);

  const dispatch = useCallback((action: PathLinkAction | Readonly<{ type: "UNDO" }>): DigCardRefusal | null => {
    const now = planRef.current;
    if (now === null) return null;
    setEmpty(null);
    const ticks = action.type === "TICK" ? cardsToTick(now, [action.key]) : action.type === "LINK" ? cardsToTick(now, [action.key, action.withKey]) : 0;
    if (ticks > 0 && ticks > roomOf(now)) return "CARDS_FULL";
    const result = pathPlanReduce(now, action);
    if (result.plan === now) return result.refusal;
    let next = result.plan;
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
        void ask(path, members, digCardNumbers(next, given.current, members), parentRunId);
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
    return now !== null && pathPlanCanLink(now, key, withKey) && cardsToTick(now, [key, withKey]) <= Math.max(0, roomOf(now));
  }, [roomOf]);

  const stopAtEmpty = useCallback((): DigCardsEmpty | null => {
    const found = planRef.current === null ? null : pathPlanEmptyJoined(planRef.current);
    setEmpty(found);
    return found;
  }, []);

  const sent = useCallback((target: DigTarget): ReturnType<DigCards["sent"]> => {
    const now = planRef.current;
    if (now === null || target.kind !== "picks" || target.ofPoint === true || now.paths.length === 0 || pathPicksOf(target.picks).length === 0) return null;
    const drafted = new Set(draftRef.current.picks.map((pick) => pick.key));
    if (target.picks.length !== drafted.size || !target.picks.every((pick) => drafted.has(pick.key))) return null;
    const goes = digCardsSent(now, target.picks, given.current);
    const ordered: DigTarget = { ...target, picks: goes.picks };
    if (apart && !goes.linked) return { target: ordered, paths: undefined, writes: false };
    const parentRunId = live.current.parentRunId;
    if (goes.toWrite.length > 0 && parentRunId !== null) {
      toWriteOf.current.set(goes.paths, { parentRunId, paths: goes.toWrite });
      for (const one of goes.toWrite) awaited.current.add(one.members);
    }
    return { target: ordered, paths: goes.paths, writes: goes.toWrite.length > 0 };
  }, [apart, draftRef]);

  const settled = useCallback((paths: StartPaths): StartPaths | Promise<StartPaths> => {
    const due = toWriteOf.current.get(paths);
    if (due === undefined) return paths;
    const { parentRunId, paths: toWrite } = due;
    const before = settledOf.current.get(paths);
    if (before !== undefined) return before;
    const words = toWrite.map((one) => written.current.get(one.members) ?? ask(one.path, one.members, one.numbers, parentRunId));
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
        const named = { ...path, title: answer.title, question: answer.question };
        return numbersHold(one.path, one.numbers, given.current.get(one.members)) ? { ...named, combine_ref: answer.combineRef } : named;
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
      return list === undefined ? now : new Map([...now, [place, digCardPlanAfter(list, keys)]]);
    });
  }, []);

  // What was being linked is left with its place.
  useEffect(() => setLinking(null), [group, shown]);
  // So is a box waiting for words: coming back does not take the focus to it again.
  useEffect(() => () => { if (shown === group) setEmpty(null); }, [group, shown]);

  const ownWords = useCallback((): readonly string[] => (planRef.current === null ? [] : pathPlanOwnWords(planRef.current)), []);
  const count = plan?.paths.length ?? 0;
  const makesPaths = pathPicksOf(draft.picks).length > 0;
  const toWrite = useMemo(() => (plan === null ? 0 : pathPlanToWrite(plan).filter((path) => !asked.has(pathPlanMembersKey(path))).length), [plan, asked]);
  return {
    plan, group, cards, max, asked, toWrite, dispatch, canLink, linking: plan === null ? null : linkingKey, setLinking, empty, stopAtEmpty, sent, settled, started, ownWords,
    pathCount: count === 0 || !makesPaths ? undefined : count, room: plan === null ? 0 : Math.max(0, roomOf(plan)), over: Math.max(0, count - max),
    newPickRefusal: count >= max ? "PATHS_FULL" : null
  };
}
