"use client";

import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContractHttpError, type ContractClient, type OwnerPublicChanges, type PublicDebate } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { boundedRead, openPlacesOf, type DigPageChange } from "./digPageChange.js";
import type { DigTypedWords } from "./digUndo.js";
import { keptAs, rememberDrawing, type KeptAs } from "./keptPage.js";
import { publicStillOpenPlace } from "./publicMap.js";
import type { ReadOwnerChanges } from "./publicState.js";
import { keepPageOffset, keepReadingPlace } from "./readingPlace.js";
import { same } from "./same.js";
import { changedByOurTeam } from "./teamChange.js";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";
import { wordsLostTo } from "./wordsInBoxes.js";

/*
 * How an open page reads itself again and draws what came back, in place: one function for the public page (useReadPublicPageAgain) and one
 * for the owner's own map (useReadOwnMapAgain). Whatever says that the page is out of date calls these, never the router's refresh: that
 * replaces a page whose debate is gone, and the words typed on it go too. The read comes first; only then is anything drawn, and never
 * under an open dig box or dialog, a field with words or focus, or selected text: the new version is held until they are done, and the page
 * keeps what it shows.
 *
 * Two exceptions, whatever is open. A debate that was hidden or is no longer public leaves the screen the moment the page knows, and the
 * server's own refusal is enough to know. A public debate whose text our team changed is drawn at once: what it said before may not stay.
 * What a drawing takes away of the person's words is handed over, to be shown to copy.
 */

/**
 * DRAWN: on screen now, with the places ("open:<path>") of the open questions it shows. HELD: read, and drawn by itself once nobody is
 * writing, or at `showNow` (which draws the newest version held by then). SAME: read, and the page already shows it; nothing was drawn and
 * nothing waits. GONE: the debate went from the page (on the own map: what its public page had added). NOT_DRAWN: nothing was drawn and
 * nothing removed, so nothing may be said of what the page shows; `again: false` when another try cannot help (the session is over).
 */
export type PageRedraw =
  | Readonly<{ kind: "DRAWN" | "SAME"; openPlaces: readonly string[] }>
  | Readonly<{ kind: "HELD"; showNow: () => void }>
  | Readonly<{ kind: "GONE" }>
  | Readonly<{ kind: "NOT_DRAWN"; again?: false }>;

/**
 * `change`: why the page is out of date. A cause that says the debate is under review or not public removes it without a read; any other
 * reads first, and `{ cause: null }` is what the news that something changed passes. What the server then answers decides: its own word
 * that the debate is under review, or not there for this reader (goneByRead), removes it; any other failure (offline, too slow, a 5xx, a
 * 404 that is not the debate route's own) answers NOT_DRAWN and removes nothing. `own`: the box whose dig was refused; it does not hold the
 * new version, because its refusal is said beside that version and its words are kept by whoever sent them. Null: every open box and
 * written field holds it. A read that began before the newest one used, or before the debate was known to be gone, is dropped and answers
 * what the newer one answered. Never rejects.
 */
export type ReadPageAgain = (change: DigPageChange, own: Element | null) => Promise<PageRedraw>;

/**
 * The public page's ReadPageAgain, for what is drawn on it and hears of the debate by a read of its own (a report being written, a dig's
 * card, the owner's notes). Null where a page does not read itself again.
 */
export const ReadPageAgainContext = createContext<ReadPageAgain | null>(null);

export const NOT_DRAWN: PageRedraw = Object.freeze({ kind: "NOT_DRAWN" });
const GONE: PageRedraw = Object.freeze({ kind: "GONE" });

/**
 * For a page that reads itself again but cannot tell when that is on screen (a private copy's): it never says more than NOT_DRAWN, does not
 * hold for an open box, and is therefore no function for the news that something changed (that takes a ReadPageAgain that can answer).
 */
export type ReadPageUnseen = (change: DigPageChange, own: Element | null) => Promise<Readonly<{ kind: "NOT_DRAWN"; again: false }>>;
export const NEVER_DRAWN = Object.freeze({ kind: "NOT_DRAWN", again: false } as const);

/**
 * What a failed read says of the debate, by the code in the server's own answer: gone, or null when it says nothing of it. The status alone is
 * no word of the server: a proxy or a route that is not there answers 404 too, without the code.
 */
export function goneByRead(failure: unknown, notThere: readonly string[]): DebateGone | null {
  if (!(failure instanceof ContractHttpError)) return null;
  if (failure.serverCode === "DEBATE_UNDER_REVIEW") return "UNDER_REVIEW";
  return failure.status === 404 && failure.serverCode !== null && notThere.includes(failure.serverCode) ? "NOT_PUBLIC" : null;
}
/** The codes with which each page's own read says "not there for you" (apps/api/src/index.ts); the map's also when the debate is deleted. */
const PUBLIC_READ_GONE = ["DEBATE_NOT_FOUND"] as const;
export const OWN_MAP_READ_GONE = ["DEBATE_NOT_FOUND", "RUN_NOT_FOUND"] as const;

/**
 * For a page that reads its public debate (GET /v1/public/debates/{id}) beside its ReadPageAgain: the change to hand to that function when
 * the read's failure says that the debate is hidden or not there, so that it leaves the screen the same way; null when it says neither.
 */
export function goneChangeOf(failure: unknown): DigPageChange | null {
  const why = goneByRead(failure, PUBLIC_READ_GONE);
  return why === null ? null : { cause: why === "UNDER_REVIEW" ? "PUBLIC_DIG_UNDER_REVIEW" : "PUBLIC_DIG_NOT_PUBLIC" };
}

/** What a failed read answers when the debate is not said to be gone. */
export function notDrawn(failure: unknown): PageRedraw {
  return failure instanceof ContractHttpError && (failure.status === 401 || failure.serverCode === "COOKIE_SESSION_REQUIRED") ? NEVER_DRAWN : NOT_DRAWN;
}

/** Why a debate is gone from the page. */
export type DebateGone = "UNDER_REVIEW" | "NOT_PUBLIC";

/** What a refusal's own cause says of the debate: gone, or null when it says nothing of it. */
function goneBy(change: DigPageChange): DebateGone | null {
  return change.cause === "PUBLIC_DIG_UNDER_REVIEW" ? "UNDER_REVIEW" : change.cause === "PUBLIC_DIG_NOT_PUBLIC" ? "NOT_PUBLIC" : null;
}

/** What a person has open to dig: a dig box, its brief, or a list with cards ticked in it. */
const BOXES = "[data-public-dig], [data-dig-brief], [data-several-ticked]";
/** A dialog is something begun; the map of an own debate, which a phone opens as one, is only read. */
const DIALOGS = '[aria-modal="true"]:not(.m4DebSheet)';
export const FIELDS = "textarea, input:not([type]), input[type=text], input[type=search], input[type=email]";

/** What holds the selected text, or null when none is selected. */
function selectedIn(): Element | null {
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed || selection.toString().trim() === "") return null;
  const { anchorNode } = selection;
  return anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement ?? null;
}

/** Whether the person has a dig box or a dialog open, a field with words or focus, or text selected, anywhere outside `own`. */
export function writingOutside(own: Element | null): boolean {
  const outside = (element: Element): boolean => own === null || !own.contains(element) && !element.contains(own);
  if ([...document.querySelectorAll(`${BOXES}, ${DIALOGS}`)].some(outside)) return true;
  const selected = selectedIn();
  if (selected !== null && outside(selected)) return true;
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)].some((field) => outside(field) && !field.readOnly && !field.disabled
    && (field.value.trim() !== "" || field === document.activeElement));
}

/** Whether a dialog is open; it belongs to the debate as it was when it opened. */
export const dialogOpen = (): boolean => document.querySelector(DIALOGS) !== null;

/** Draws at once, or holds the drawing until nobody is writing (`busy`). A newer version takes the place of the one held. `busy`: one function, always the same. */
export function useHeldDraw(busy: (own: Element | null) => boolean = writingOutside): Readonly<{ drawOrHold: (draw: () => PageRedraw, own: Element | null) => PageRedraw; letGo: () => void }> {
  const held = useRef<Readonly<{ stop: () => void; showNow: () => void }> | null>(null);
  const letGo = useCallback((): void => {
    held.current?.stop();
    held.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);
  const drawOrHold = useCallback((draw: () => PageRedraw, own: Element | null): PageRedraw => {
    letGo();
    if (!busy(own)) return draw();
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The refused box counts from here on: it has said its reason already, and its words would go with the page it stands on.
    const look = (): void => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        if (held.current === entry && !busy(null)) entry.showNow();
      }, 0);
    };
    const closed = new MutationObserver(look);
    const entry = { stop: (): void => {
      if (timer !== null) clearTimeout(timer);
      closed.disconnect();
      document.removeEventListener("input", look);
      document.removeEventListener("focusout", look);
      document.removeEventListener("selectionchange", look);
    }, showNow: (): void => {
      letGo();
      draw();
    } };
    held.current = entry;
    closed.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("input", look);
    document.addEventListener("focusout", look);
    document.addEventListener("selectionchange", look);
    return { kind: "HELD", showNow: () => held.current?.showNow() };
  }, [busy, letGo]);
  return { drawOrHold, letGo };
}

/** The order of a page's reads: each takes a number when it begins, and the newest one that was used stands with its answer. */
export function useReadOrder(): Readonly<{ begin: () => number; newer: (at: number) => PageRedraw | null; stand: (at: number, answer: PageRedraw) => PageRedraw }> {
  const order = useRef<{ begun: number; stands: number; answer: PageRedraw }>({ begun: 0, stands: 0, answer: NOT_DRAWN });
  return useMemo(() => ({
    begin: () => (order.current.begun += 1),
    /** The answer of a newer read already used, or null: the read `at` is the newest. */
    newer: (at) => (order.current.stands > at ? order.current.answer : null),
    stand: (at, answer) => {
      order.current = { ...order.current, stands: at, answer };
      return answer;
    }
  }), []);
}

/** What was read of a public debate since the server drew its page (`drawn`). */
type ReadSince = Readonly<{ drawn: PublicDebate; debate: PublicDebate }>;

/**
 * The public page: what it shows of the debate the server drew (`drawn`), and the one function that reads it again. The next page the
 * server draws stands over what was read here, but never brings back a debate that is gone: only a newer read of this function does.
 * `wordsLost` takes what the person had typed in the boxes a drawing took away. Once the debate is gone, nothing read of it here is kept.
 * Null: nothing is typed on this page, so a new version is drawn at once, whatever is open or selected.
 * `kept`: whether `drawn` was on the screen before, as the page began (keptPage.ts); one whose debate is known to be gone starts as gone.
 */
export function useReadPublicPageAgain(drawn: PublicDebate, wordsLost: ((words: readonly DigTypedWords[]) => void) | null,
  client: Pick<ContractClient, "readPublicDebate"> = contractClient): Readonly<{ debate: PublicDebate; gone: DebateGone | null; kept: KeptAs; readAgain: ReadPageAgain }> {
  const [kept] = useState(() => keptAs(drawn));
  const [readSince, setReadSince] = useState<ReadSince | null>(null);
  const [goneNow, setGoneNow] = useState<Readonly<{ publicRef: string; why: DebateGone }> | null>(
    () => (kept === "NEW" || kept === "SHOWN_BEFORE" ? null : { publicRef: drawn.public_ref, why: kept }));
  const debate = readSince !== null && readSince.drawn === drawn ? readSince.debate : drawn;
  const gone = goneNow !== null && goneNow.publicRef === drawn.public_ref ? goneNow.why : null;
  useBrowserLayoutEffect(() => rememberDrawing(drawn, gone), [drawn, gone]);
  const latest = useRef({ drawn, shown: gone === null ? debate : null, wordsLost });
  useEffect(() => { latest.current = { drawn, shown: gone === null ? debate : null, wordsLost }; });
  const { drawOrHold, letGo } = useHeldDraw();
  const order = useReadOrder();
  const readAgain = useCallback<ReadPageAgain>(async (change, own) => {
    // On screen before this answers: what a refusal says is said on the page it speaks of.
    const show = (draw: () => void): void => {
      const lost = wordsLostTo(() => flushSync(draw));
      if (lost.length > 0) flushSync(() => latest.current.wordsLost?.(lost));
    };
    const at = latest.current.drawn;
    const remove = (why: DebateGone): PageRedraw => {
      // Known now, so every read begun until now is older.
      const answer = order.stand(order.begin(), GONE);
      letGo();
      show(() => {
        setGoneNow({ publicRef: at.public_ref, why });
        setReadSince(null);
      });
      return answer;
    };
    const refused = goneBy(change);
    if (refused !== null) return remove(refused);
    const turn = order.begin();
    let next: PublicDebate;
    try {
      next = await boundedRead(client.readPublicDebate(at.public_ref));
    } catch (failure) {
      const newer = order.newer(turn);
      if (newer !== null) return newer;
      const why = goneByRead(failure, PUBLIC_READ_GONE);
      return why === null ? notDrawn(failure) : remove(why);
    }
    const newer = order.newer(turn);
    if (newer !== null) return newer;
    // Only the open questions the map finds a place for are drawn (publicMap.ts).
    const openPlaces = openPlacesOf(next.open_now?.filter((item) => item.kind === "STILL_OPEN" && publicStillOpenPlace(next, item) !== null));
    const { shown } = latest.current;
    if (shown !== null && changedByOurTeam(shown, next)) {
      letGo();
      // As for everybody who had the page open during the review: the debate goes, with every box, note and unsent dig that could repeat its
      // old words, and comes back as it is now. Both in one go, so nothing in between is seen.
      keepPageOffset(() => {
        show(() => {
          setGoneNow({ publicRef: at.public_ref, why: "UNDER_REVIEW" });
          setReadSince(null);
        });
        show(() => {
          setGoneNow(null);
          setReadSince({ drawn: at, debate: next });
        });
      });
      return order.stand(turn, { kind: "DRAWN", openPlaces });
    }
    // An upvote alone is no new version for someone who is writing: its count waits for the next read.
    if (shown !== null && same({ ...shown, vote_count: null }, { ...next, vote_count: null }) && (same(shown.vote_count, next.vote_count) || writingOutside(own))) {
      letGo();
      return order.stand(turn, { kind: "SAME", openPlaces });
    }
    const draw = (): PageRedraw => {
      keepReadingPlace(() => show(() => {
        setGoneNow(null);
        setReadSince({ drawn: at, debate: next });
      }));
      return { kind: "DRAWN", openPlaces };
    };
    // A debate that comes back takes the place of a note: nothing on the page is being written in, and no line there would say that it waits.
    if (shown === null || latest.current.wordsLost === null) {
      letGo();
      return order.stand(turn, draw());
    }
    return order.stand(turn, drawOrHold(draw, own));
  }, [client, drawOrHold, letGo, order]);
  return { debate, gone, kept, readAgain };
}

/**
 * The owner's own map of their public debate: the one function that reads again what the map shows of that debate (`readAgain`), and the
 * same for the map's own timed read (`readTimed`, for useOwnerPublicChanges), so that both hold, compare and keep one order. `shown`: what
 * the map shows of the page's changes now, or null. `draw` puts what its page changed on the map; `drawGone` takes all of that off again
 * (the debate itself is the owner's and stays); `readDigs` reads the digs and their cards again; `readStage` whether the debate is public,
 * asked only when the change or the read says it is not, or is hidden. The last two draw what they read as their own timed reads do. A read
 * that fails without the server saying so keeps what is shown. `wordsLost`: as on the public page.
 */
export function useReadOwnMapAgain(page: Readonly<{
  runId: string | null; shown: OwnerPublicChanges | null; draw: (runId: string, changes: OwnerPublicChanges, timed: boolean) => void; drawGone: (runId: string) => void;
  wordsLost: (words: readonly DigTypedWords[]) => void; readDigs: () => Promise<unknown>; readStage: (runId: string) => Promise<unknown>;
}>, client: Pick<ContractClient, "readOwnerPublicChanges"> = contractClient): Readonly<{ readAgain: ReadPageAgain; readTimed: ReadOwnerChanges }> {
  const latest = useRef(page);
  useEffect(() => { latest.current = page; });
  const { drawOrHold, letGo } = useHeldDraw();
  const order = useReadOrder();
  const show = useCallback((draw: () => void): void => latest.current.wordsLost(wordsLostTo(() => flushSync(draw))), []);
  const remove = useCallback((run: string): PageRedraw => {
    // Known now, so every read begun until now is older.
    const answer = order.stand(order.begin(), GONE);
    letGo();
    show(() => latest.current.drawGone(run));
    return answer;
  }, [letGo, order, show]);
  /** Reads what the page changed and draws it, holds it or finds it the same. `wanted`: whether the answer still has a map to go to. */
  const take = useCallback(async (run: string, read: () => Promise<OwnerPublicChanges>, own: Element | null, timed: boolean, wanted: () => boolean): Promise<PageRedraw> => {
    const turn = order.begin();
    let next: OwnerPublicChanges;
    try {
      next = await read();
    } catch (failure) {
      if (!wanted() || latest.current.runId !== run) return NOT_DRAWN;
      const newer = order.newer(turn);
      if (newer !== null) return newer;
      if (goneByRead(failure, OWN_MAP_READ_GONE) === null) return notDrawn(failure);
      const answer = remove(run);
      await boundedRead(latest.current.readStage(run)).catch(() => undefined);
      return answer;
    }
    if (!wanted() || latest.current.runId !== run) return NOT_DRAWN;
    const newer = order.newer(turn);
    if (newer !== null) return newer;
    // Of the page's open questions this map draws only those under the paths the page added (mapModel.ts buildV4Map).
    const added = new Set(next.added_paths.map((path) => path.position_ref));
    const openPlaces = openPlacesOf(next.open_now?.filter((item) => item.kind === "STILL_OPEN" && added.has(item.under)));
    if (latest.current.shown !== null && same(latest.current.shown, next)) {
      letGo();
      return order.stand(turn, { kind: "SAME", openPlaces });
    }
    return order.stand(turn, drawOrHold(() => {
      show(() => latest.current.draw(run, next, timed));
      return { kind: "DRAWN", openPlaces };
    }, own));
  }, [drawOrHold, letGo, order, remove, show]);
  const readAgain = useCallback<ReadPageAgain>(async (change, own) => {
    const run = latest.current.runId;
    if (run === null) return NOT_DRAWN;
    const readDigs = (): Promise<unknown> => boundedRead(latest.current.readDigs()).catch(() => undefined);
    if (goneBy(change) !== null) {
      const answer = remove(run);
      await Promise.all([readDigs(), boundedRead(latest.current.readStage(run)).catch(() => undefined)]);
      return answer;
    }
    const digs = readDigs();
    const read = async (): Promise<OwnerPublicChanges> => {
      const [changes] = await Promise.all([boundedRead(client.readOwnerPublicChanges(run)), digs]);
      return changes;
    };
    return take(run, read, own, false, () => true);
  }, [client, remove, take]);
  const readTimed = useCallback<ReadOwnerChanges>((run, read, wanted) => { void take(run, read, null, true, wanted); }, [take]);
  return { readAgain, readTimed };
}
