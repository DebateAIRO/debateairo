import { useCallback, useEffect, useRef, useState } from "react";
import { digKeptLeaves, digWordsLate, digWordsOf, keepDigWords, openDigKept, PRIVATE_PLACES, useDigKeptLate, useDigKeptVersion } from "./digKept.js";
import { digTargetKey, readDigUndo, rootCardsOf } from "./digUndo.js";
import { isPointDigTarget } from "./suggestions.js";
import type { DigTarget, V4DigDraft } from "./types.js";

/*
 * THE BOX "KEEP THIS DIG PRIVATE" ON THE AUTHOR'S MAP OF THEIR PUBLIC DEBATE, AND WHAT IT IS FOR. A box the site emptied by itself while
 * the cards beside it stayed ticked would send the person's next press to a public page, so the two are never apart:
 *  - The choice for the ticked cards is a part of them (V4DigDraft `keepPrivate`): whatever puts them away or brings them back (a reload,
 *    a sign-in, Undo, a refused dig, "Clear") does the same with the choice. An address holds no words of the choice, so while it is made the
 *    address names no ticks either (questionAddress.ts).
 *  - Any other dig (a path, a point with its angles) has its choice here, by its place, kept in this tab with the rest of the dig boxes: it
 *    has an owner and goes at a sign-out (digKept.ts).
 * Only the person changes a choice, and a dig that really started takes its own along.
 */

const keysOf = (draft: V4DigDraft): ReadonlySet<string> => new Set(draft.picks.map((pick) => pick.key));
const same = (keys: readonly string[], ticked: ReadonlySet<string>): boolean => keys.length > 0 && keys.length === ticked.size && keys.every((key) => ticked.has(key));

/**
 * The dig is the one of the ticked cards, so its box is theirs. `cardsApart`: the cards under this map's main question are a dig each, and one
 * of them ticked alone is that very dig, also as its own panel names it.
 */
export function digsTheDraft(target: DigTarget, draft: V4DigDraft, cardsApart: boolean): boolean {
  const its = target.kind === "picks" && !isPointDigTarget(target) ? target.picks.map((pick) => pick.key) : cardsApart && draft.group === null ? rootCardsOf(target) : [];
  return same(its, keysOf(draft));
}

/** The place of a dig of anything else: a point is one place, whichever of its angles are ticked. */
export function privatePlaceOf(target: DigTarget): string {
  if (target.kind !== "picks") return digTargetKey(target);
  const [first] = target.picks;
  if (isPointDigTarget(target) && first?.kind === "OPEN") return `open:${first.question.id}`;
  return target.picks.length === 1 ? digTargetKey(target) : `${digTargetKey(target)}|${target.picks.map((pick) => pick.key).sort().join(",")}`;
}

/**
 * The cards after a change, with the choice made for the ones before it. Under the main question it stays while any card is ticked. On a path
 * it is for exactly the cards it was made beside, so the person's next card there asks again, but never while their dig kept private is on
 * its way (`waits`): no box is shown then, and Undo gives those cards back.
 */
export function withPrivateChoice(before: V4DigDraft, next: V4DigDraft, waits: boolean): V4DigDraft {
  if (before.keepPrivate !== true || next.keepPrivate === true || next.picks.length === 0 || next.group !== before.group) return next;
  return next.group === null || waits || same(next.picks.map((pick) => pick.key), keysOf(before)) ? { ...next, keepPrivate: true } : next;
}

/** A dig of this debate that is kept private waits out its Undo time or is being sent, and its target is such a one. */
export function privateDigWaits(runId: string | null, such: (target: DigTarget) => boolean): boolean {
  return readDigUndo().some((entry) => entry.parentRunId === runId && entry.dig.keepPrivate === true
    && (entry.phase === "COUNTING" || entry.phase === "SENDING") && such(entry.dig.target));
}

const privateKey = (runId: string): string => `${PRIVATE_PLACES}${runId}`;
const placesIn = (words: Readonly<Record<string, unknown>> | null): readonly string[] =>
  (Array.isArray(words?.places) ? words.places.filter((one): one is string => typeof one === "string") : []);

function keepPlaces(runId: string, places: readonly string[]): void {
  openDigKept(privateKey(runId));
  keepDigWords(privateKey(runId), { places: [...places] });
}

/** A choice was made on this debate in this tab: an older step of the tab's history may still name the ticks as they were before it. */
export function privateChoiceMade(runId: string): boolean {
  return digWordsOf(privateKey(runId)) !== null;
}

/** That dig started, on a page that may be gone by now: its place asks again. */
export function dropPrivatePlace(runId: string, target: DigTarget): void {
  const kept = placesIn(digWordsOf(privateKey(runId)));
  if (kept.includes(privatePlaceOf(target))) keepPlaces(runId, kept.filter((place) => place !== privatePlaceOf(target)));
}

export type PrivatePlaces = Readonly<{
  places: ReadonlySet<string>;
  now: Readonly<{ current: ReadonlySet<string> }>;
  set(place: string, on: boolean): void;
  /** The choice for the ticked cards was made: this tab holds it from now on. */
  made(): void;
}>;

const NONE: ReadonlySet<string> = new Set();

/** The places of this debate whose dig the person keeps private. */
export function usePrivatePlaces(runId: string | null): PrivatePlaces {
  const [held, setHeld] = useState<Readonly<{ runId: string | null; places: ReadonlySet<string> }>>({ runId, places: NONE });
  const places = held.runId === runId ? held.places : NONE;
  const now = useRef(places);
  now.current = places;
  const version = useDigKeptVersion();
  const late = useDigKeptLate();
  // What the tab kept joins what was chosen on this page meanwhile.
  useEffect(() => {
    if (runId === null || version === null) return;
    const all = new Set([...now.current, ...placesIn(digWordsOf(privateKey(runId))), ...placesIn(digWordsLate(privateKey(runId)))]);
    if (all.size === 0) return;
    keepPlaces(runId, [...all]);
    if (all.size > now.current.size) setHeld({ runId, places: all });
  }, [runId, version, late]);
  const set = useCallback((place: string, on: boolean): void => {
    if (runId === null || now.current.has(place) === on) return;
    const next = new Set(now.current);
    if (on) next.add(place);
    else next.delete(place);
    now.current = next;
    setHeld({ runId, places: next });
    keepPlaces(runId, [...next]);
    digKeptLeaves();
  }, [runId]);
  const made = useCallback((): void => {
    if (runId !== null) keepPlaces(runId, [...now.current]);
  }, [runId]);
  return { places, now, set, made };
}
