"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StartCombineRequest, StartCombineResponse } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { asServersKnowIt, digBoxId, linkedBoxKey, saying } from "./beforeStartId.js";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";
import { useDigUndo, rootCardsOf, type DigTypedWords } from "./digUndo.js";
import {
  cardDigsOfPlan, linkedCardsAfter, linkedCardsPlan, linkedCombineRequest, linkedOwnWords, linkedToWrite, takenInLink, typedInLink, typeOver, type CardDig, type TypedOver
} from "./linkedCards.js";
import {
  pathPlanCanLink, pathPlanEmptyJoined, pathPlanMembersKey, pathPlanReduce, pathPlanToWrite, type PathLinkAction, type PathPlan, type PathPlanRefusal, type PlanPath
} from "./pathPlan.js";
import { publicDigParentKey } from "./publicDig.js";
import type { PublicPathView } from "./publicPage.js";
import type { CardTaken } from "./severalDigs.js";
import type { WrittenOver } from "./typedPart.js";
import { sentByPress, START_PAGE_WAITS } from "./useStartPaths.js";
import { useWordsInBox } from "./wordsInBoxes.js";

/*
 * The ticked list of the cards under the main question of a public debate (linkedCards.ts), for as long as the page is open: it stays while
 * another place is read in the panel. Memory only, but for the while the tab is away for a sign-in (lib/signInTrip.ts).
 *  - An AI is asked for a joined path only by the person's press on "Write the joined path", or by the dig's own send for linked cards nobody
 *    wrote: once, after the Undo time, at most the start step's wait; without words the cards go in their own. Words an AI wrote are kept for
 *    these very cards, so the same ones are never asked for twice, and a call on its way is waited for, also once the page is left.
 *  - The list is one person's: once somebody else is on the page, or they signed out, nothing of it is left, and what they typed was handed
 *    over to be copied (usePageSession.ts).
 *  - A card whose dig started is unticked; a dig that did not start leaves the list and its words as they were.
 */

type Written = Readonly<{ title: string; question: string; combineRef: string }>;
type Asked = Readonly<{ call: AbortController; answer: Promise<Written | null> }>;
/** The list as it goes along while the tab is away for a sign-in (lib/signInTrip.ts). */
type ListAside = Readonly<{ plan: PathPlan; typed: readonly (readonly [string, WrittenOver])[]; written: readonly (readonly [string, Written])[] }>;

/** The words the one path of a linked dig is sent with; `members`: its cards, in the order the page joined their own words in. */
export type JoinedPathSent = Readonly<{ title: string; question: string; combine_ref?: string; members: readonly string[] }>;
/** A linked dig, as the page's presses take it. */
export type LinkedDig = Readonly<{
  /** Its cards in the site's order: the first names the path it adds. */
  cards: readonly PublicPathView[];
  /** What the person typed for it. */
  ownWords: readonly string[];
  /** The same as the page keeps it to be copied, with the part that is theirs where the rest is the page's. */
  typed: readonly DigTypedWords[];
  /** At the send, once: its path's words, an AI's where nobody wrote them. */
  words: () => Promise<JoinedPathSent>;
  /** Start no longer takes the words the AI wrote: they are asked for anew at the next press. */
  forget: () => void;
}>;
export type SeveralDig = Readonly<{ card: PublicPathView; linked?: undefined } | { card: PublicPathView; linked: LinkedDig }>;

export type LinkedCards = Readonly<{
  plan: PathPlan;
  /** The cards no dig can take now, by place. */
  taken: ReadonlyMap<string, CardTaken>;
  /** The linked paths an AI's words are here for, or on their way (pathPlanMembersKey). */
  asked: ReadonlySet<string>;
  /** How many linked paths the send would ask an AI for. */
  toWrite: number;
  /** A linked path that holds a card another dig took: it cannot be dug until that card is taken out. */
  stopped: ReturnType<typeof takenInLink>;
  dispatch(action: PathLinkAction | Readonly<{ type: "UNDO" }>): PathPlanRefusal | "CARDS_FULL" | null;
  canLink(key: string, withKey: string): boolean;
  linking: string | null;
  setLinking(key: string | null): void;
  empty: ReturnType<typeof pathPlanEmptyJoined>;
  /** The digs of a press, in the list's order; null: a joined path has no words yet, and its box is now shown and focused. */
  digs(): readonly SeveralDig[] | null;
}>;

const NONE_ASKED: ReadonlySet<string> = new Set();

export function useLinkedCards(input: Readonly<{
  /** The page's read offers linking, to a reader who may dig here. */
  enabled: boolean;
  publicRef: string;
  /** Another number once the person on the page is not the one before. */
  turn: number;
  readingLevel: StartCombineRequest["reading_level"];
  freePlan: boolean;
  /** The most cards one dig takes on the person's plan. */
  max: number;
  cards: readonly PublicPathView[];
  taken: ReadonlyMap<string, CardTaken>;
  /** An AI could not be asked for the joined words because the debate or a card changed: the page reads itself again and says so. */
  onRefused: (failure: unknown, path: PlanPath) => void;
}>): LinkedCards | null {
  const { enabled, publicRef, turn, freePlan, cards, taken, max } = input;
  const [kept, setKept] = useState<PathPlan | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [empty, setEmpty] = useState<LinkedCards["empty"]>(null);
  const plan = useMemo(() => linkedCardsPlan(kept, cards, taken, freePlan), [kept, cards, taken, freePlan]);
  const planRef = useRef(plan);
  planRef.current = plan;
  const live = useRef(input);
  live.current = input;
  const written = useRef(new Map<string, Written>());
  const asking = useRef(new Map<string, Asked>());
  const [asked, setAsked] = useState<ReadonlySet<string>>(NONE_ASKED);
  const mounted = useRef(true);
  /** Words a dig already pressed waits for: leaving the page does not stop them. */
  const awaited = useRef(new Set<string>());
  useEffect(() => {
    const [now, waited] = [asking.current, awaited.current];
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const [members, one] of now) if (!waited.has(members)) one.call.abort();
    };
  }, []);

  /** What of each text of a joined path's boxes the person typed: the boxes start from the cards' words, or an AI's. */
  const typedOver = useRef<TypedOver>(new Map());
  const typedWords = useCallback((path: PlanPath) => typedInLink(typedOver.current, path), []);

  // Before the page is painted: none of the last person's ticks, links or words is shown to the next.
  useBrowserLayoutEffect(() => {
    if (turn === 0) return;
    for (const [members, one] of asking.current) if (!awaited.current.has(members)) one.call.abort();
    asking.current.clear();
    written.current.clear();
    typedOver.current.clear();
    planRef.current = linkedCardsPlan(null, live.current.cards, live.current.taken, live.current.freePlan);
    setKept(null);
    setLinking(null);
    setEmpty(null);
    setAsked(NONE_ASKED);
  }, [turn]);

  const settle = useCallback((next: PathPlan): void => {
    if (next === planRef.current) return;
    planRef.current = next;
    setKept(next);
  }, []);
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

  /** One call for one linked path; one already on its way for the same cards is that one. Never rejects. */
  const ask = useCallback((path: PlanPath, forDig = false): Promise<Written | null> => {
    const members = pathPlanMembersKey(path);
    const known = written.current.get(members);
    if (known !== undefined) return Promise.resolve(known);
    const onItsWay = asking.current.get(members);
    if (onItsWay !== undefined) return onItsWay.answer;
    const call = new AbortController();
    const askedIn = live.current.turn;
    const arm = (): ReturnType<typeof setTimeout> => setTimeout(() => call.abort(), START_PAGE_WAITS.combineMs);
    let wait = arm();
    const stopped = new Promise<null>((resolve) => { call.signal.addEventListener("abort", () => resolve(null), { once: true }); });
    const request = linkedCombineRequest(live.current.publicRef, path, live.current.readingLevel);
    // What this call takes is tied to the dig of these very cards, which says the same id.
    const box = digBoxId(linkedBoxKey(live.current.publicRef, path.viewpoints.map((viewpoint) => viewpoint.key)));
    const shapes: readonly StartCombineRequest[] = [{ ...request, context: saying(request.context as Extract<StartCombineRequest["context"], { kind: "PUBLIC_DIG" }>, box) }, request];
    // A sign-in that has ended is asked for over the page, and the same call then goes once more.
    const answered = sentByPress(() => asServersKnowIt<StartCombineRequest, StartCombineResponse>(shapes, (shape) => contractClient.startPathCombine(shape, call.signal)), { stop: () => clearTimeout(wait), again: () => { wait = arm(); } },
      forDig ? "DIG" : undefined).then((one): Written | null => (one.source === "AI" ? { title: one.title, question: one.question, combineRef: one.combine_ref } : null))
      .catch((failure: unknown) => {
        // At a dig's own send the dig is refused for the same reason, and says it.
        if (mounted.current && !forDig && !call.signal.aborted && askedIn === live.current.turn) live.current.onRefused(failure, path);
        return null;
      });
    const answer = Promise.race([answered, stopped]).then((words) => {
      clearTimeout(wait);
      // The list it was asked for went with its person.
      if (askedIn !== live.current.turn) return words;
      asking.current.delete(members);
      if (words !== null) written.current.set(members, words);
      saysAsked();
      if (mounted.current) settle(landed(planRef.current, words === null ? members : null));
      return words;
    });
    asking.current.set(members, { call, answer });
    saysAsked();
    return answer;
  }, [landed, saysAsked, settle]);

  const holdsTaken = (now: PathPlan, key: string): boolean => {
    const row = [...now.paths, ...now.more].find((path) => path.key === key);
    return row === undefined || (row.linked?.from ?? [row]).some((one) => live.current.taken.has(one.key));
  };
  const dispatch = useCallback((action: PathLinkAction | Readonly<{ type: "UNDO" }>): ReturnType<LinkedCards["dispatch"]> => {
    const now = planRef.current;
    setEmpty(null);
    if (action.type === "LINK") {
      const both = [...now.paths, ...now.more].filter((path) => path.key === action.key || path.key === action.withKey);
      if (both.reduce((sum, path) => sum + path.viewpoints.length, 0) > live.current.max) return "CARDS_FULL";
    }
    const result = pathPlanReduce(now, action);
    if (result.plan === now) return result.refusal;
    let next = result.plan;
    if (action.type === "SET_JOINED_WORDS") typeOver(typedOver.current, action.key, now, next);
    // Words an AI has already written for the very cards just linked are theirs again. Undo gives back what was there.
    if (action.type !== "UNDO") {
      const had = new Set(pathPlanToWrite(now).map(pathPlanMembersKey));
      for (const path of pathPlanToWrite(next)) {
        const words = had.has(pathPlanMembersKey(path)) ? undefined : written.current.get(pathPlanMembersKey(path));
        if (words !== undefined) next = pathPlanReduce(next, { type: "JOINED_WORDS_KNOWN", key: path.key, ...words }).plan;
      }
    }
    if (action.type === "WRITE_JOINED") {
      const path = next.paths.find((one) => one.key === action.key && one.wording === "WRITING");
      if (path !== undefined && !written.current.has(pathPlanMembersKey(path))) void ask(path);
    }
    settle(landed(next));
    return result.refusal;
  }, [ask, landed, settle]);

  // Each dig unticks its cards once: the person may tick the same ones again later. One another dig took stops only what it was dug in: a
  // card alone is unticked, linked cards stay as they are, for the person to take that card out.
  const entries = useDigUndo();
  const counted = useRef(new Set<number>());
  // Before the page is painted: the list never says that a card of the reader's own started dig was taken.
  useBrowserLayoutEffect(() => {
    const parent = publicDigParentKey(publicRef, null);
    let next = planRef.current;
    for (const entry of entries) {
      if (entry.parentRunId !== parent || counted.current.has(entry.id)) continue;
      const places = rootCardsOf(entry.dig.target).map((key) => key.replace(/^open:/u, ""));
      const over = entry.result?.kind === "STARTED" || (entry.result?.kind === "REFUSED" && entry.result.cardTaken !== undefined && places.length === 1);
      if (!over) continue;
      counted.current.add(entry.id);
      next = linkedCardsAfter(next, places);
    }
    settle(next);
  }, [entries, publicRef, settle]);

  // Away for a sign-in, the tab takes the list along as it stands, with which words are whose; a path an AI was writing is one nobody wrote.
  useSignInTrip(`linked:${publicRef}`, {
    carry: () => (!enabled || planRef.current.paths.length === 0 ? null
      : { for: null, data: { plan: planRef.current, typed: [...typedOver.current], written: [...written.current] } satisfies ListAside }),
    ready: enabled && cards.length > 0,
    putBack: (data) => {
      const aside = data as ListAside;
      for (const [text, over] of aside.typed) typedOver.current.set(text, over);
      for (const [members, words] of aside.written) written.current.set(members, words);
      saysAsked();
      settle(landed(linkedCardsPlan(aside.plan, live.current.cards, live.current.taken, live.current.freePlan)));
    }
  });

  // The list itself, not only what is drawn of it, follows the page; one that was emptied meanwhile stays empty.
  useEffect(() => { if (kept !== null && plan !== kept) setKept((now) => (now === kept ? plan : now)); }, [plan, kept]);

  const digs = useCallback((): readonly SeveralDig[] | null => {
    const now = planRef.current;
    const found = pathPlanEmptyJoined(now);
    setEmpty(found);
    if (found !== null) return null;
    return (cardDigsOfPlan(now, live.current.cards) ?? []).map(({ cards: its, joined }: CardDig): SeveralDig => {
      const card = its[0]!;
      if (joined === null) return { card };
      const shown: JoinedPathSent = { title: joined.title, question: joined.question, members: joined.viewpoints.map((viewpoint) => viewpoint.key),
        ...(joined.combineRef === null ? {} : { combine_ref: joined.combineRef }) };
      const members = pathPlanMembersKey(joined);
      const writes = linkedToWrite(now, joined);
      if (writes) awaited.current.add(members);
      let sent: Promise<JoinedPathSent> | null = null;
      const words = async (): Promise<JoinedPathSent> => {
        if (!writes) return shown;
        const asked = ask(joined, true);
        // The list, still on screen, says an AI is writing them.
        const waiting = pathPlanToWrite(planRef.current).find((path) => pathPlanMembersKey(path) === members);
        if (mounted.current && waiting !== undefined) settle(landed(pathPlanReduce(planRef.current, { type: "WRITE_JOINED", key: waiting.key, atStart: true }).plan));
        const answer = await asked;
        if (answer !== null) return { title: answer.title, question: answer.question, combine_ref: answer.combineRef, members: shown.members };
        // The person's words an AI was writing in place of are theirs again when none came.
        const own = joined.wording === "WRITING" ? joined.linked?.own : undefined;
        return own === undefined ? shown : { ...shown, title: own.title, question: own.question };
      };
      return { card, linked: {
        cards: its, ownWords: linkedOwnWords(joined), typed: typedWords(joined), words: () => (sent ??= words()),
        forget: () => {
          written.current.delete(members);
          saysAsked();
          const path = planRef.current.paths.find((one) => one.linked !== undefined && one.wording === "COMBINED" && pathPlanMembersKey(one) === members);
          if (path === undefined || !mounted.current) return;
          // Without an AI's words the path is its cards' own again (pathPlan.ts reads the wording, never the words left behind).
          const paths = planRef.current.paths.map((one) => (one === path ? { ...one, linked: { ...one.linked!, ai: null }, wording: "FALLBACK" as const, combineRef: null } : one));
          settle({ ...planRef.current, paths, undo: [] });
        }
      } };
    });
  }, [ask, landed, saysAsked, settle, typedWords]);

  // The person's joined words are theirs to copy if the page goes from under them.
  useWordsInBox(useMemo(() => (enabled ? plan.paths : []).flatMap(typedWords), [enabled, plan, typedWords]));

  if (!enabled) return null;
  return {
    plan, taken, asked, dispatch, linking, setLinking, empty, digs, stopped: takenInLink(plan, taken),
    toWrite: pathPlanToWrite(plan).filter((path) => !asked.has(pathPlanMembersKey(path))).length,
    canLink: (key, withKey) => pathPlanCanLink(plan, key, withKey) && !holdsTaken(plan, key) && !holdsTaken(plan, withKey)
  };
}
