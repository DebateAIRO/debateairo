"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContractHttpError, type ContractClient, type OwnerPublicChanges, type PublicDebate } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { boundedRead, openPlacesOf, type DigPageChange } from "./digPageChange.js";
import type { DigTypedWords } from "./digUndo.js";
import { publicStillOpenPlace } from "./publicMap.js";
import { wordsLostTo } from "./wordsInBoxes.js";

/*
 * How an open page reads itself again and draws what came back, in place: one function for the public page (useReadPublicPageAgain) and one
 * for the owner's own map (useReadOwnMapAgain). Whatever says that the page is out of date calls these, never the router's refresh: that
 * replaces a page whose debate is gone, and the words typed on it go too. The read comes first; only then is anything drawn, and never
 * under an open dig box or a field with words or focus: the new version is held until they are done, and the page keeps what it shows.
 *
 * A debate that was hidden or is no longer public is the exception: it leaves the screen the moment the page knows, whatever is open, and
 * the server's own refusal is enough to know. What a drawing takes away of the person's words is handed over, to be shown to copy.
 */

/**
 * DRAWN: on screen now, with the places ("open:<path>") of the open questions it shows. HELD: read, and drawn by itself once nobody is
 * writing, or at `showNow`. GONE: the debate went from the page (on the own map: what its public page had added). NOT_DRAWN: nothing was
 * drawn and nothing removed, so nothing may be said of what the page shows.
 */
export type PageRedraw =
  | Readonly<{ kind: "DRAWN"; openPlaces: readonly string[] }>
  | Readonly<{ kind: "HELD"; showNow: () => void }>
  | Readonly<{ kind: "GONE" }>
  | Readonly<{ kind: "NOT_DRAWN" }>;

/**
 * `change`: why the page is out of date. A cause that says the debate is under review or not public removes it without a read; any other
 * (`cause: null` for the news that something changed) reads first. One failed read, a 404 too, answers NOT_DRAWN: the public read also says
 * 404 while it is busy, so by itself it is no proof; only the read's own "under review" is. `own`: the box whose dig was refused; it does
 * not hold the new version, because its refusal is said beside that version and its words are kept by whoever sent them. Null: every open
 * box and written field holds it. A read that began before the newest one drawn, or before the debate was known to be gone, is dropped and
 * answers what the newer one answered. Never rejects.
 */
export type ReadPageAgain = (change: DigPageChange, own: Element | null) => Promise<PageRedraw>;

export const NOT_DRAWN: PageRedraw = Object.freeze({ kind: "NOT_DRAWN" });
const GONE: PageRedraw = Object.freeze({ kind: "GONE" });

/** Why a debate is gone from the page. */
export type DebateGone = "UNDER_REVIEW" | "NOT_PUBLIC";

/** What a refusal's own cause says of the debate: gone, or null when it says nothing of it. */
function goneBy(change: DigPageChange): DebateGone | null {
  return change.cause === "PUBLIC_DIG_UNDER_REVIEW" ? "UNDER_REVIEW" : change.cause === "PUBLIC_DIG_NOT_PUBLIC" ? "NOT_PUBLIC" : null;
}

const BOXES = "[data-public-dig], [data-dig-brief]";
const FIELDS = "textarea, input:not([type]), input[type=text], input[type=search], input[type=email]";

/** Whether the person has a dig box open, or a field with words or focus, anywhere outside `own`. */
export function writingOutside(own: Element | null): boolean {
  const outside = (element: Element): boolean => own === null || !own.contains(element) && !element.contains(own);
  if ([...document.querySelectorAll(BOXES)].some(outside)) return true;
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)].some((field) => outside(field) && !field.readOnly && !field.disabled
    && (field.value.trim() !== "" || field === document.activeElement));
}

/** Draws at once, or holds the drawing until nobody is writing. A newer version takes the place of the one held. */
function useHeldDraw(): Readonly<{ drawOrHold: (draw: () => PageRedraw, own: Element | null) => PageRedraw; letGo: () => void }> {
  const held = useRef<Readonly<{ stop: () => void }> | null>(null);
  const letGo = useCallback((): void => {
    held.current?.stop();
    held.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);
  const drawOrHold = useCallback((draw: () => PageRedraw, own: Element | null): PageRedraw => {
    letGo();
    if (!writingOutside(own)) return draw();
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The refused box counts from here on: it has said its reason already, and its words would go with the page it stands on.
    const look = (): void => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        if (held.current === entry && !writingOutside(null)) showNow();
      }, 0);
    };
    const closed = new MutationObserver(look);
    const entry = { stop: (): void => {
      if (timer !== null) clearTimeout(timer);
      closed.disconnect();
      document.removeEventListener("input", look);
      document.removeEventListener("focusout", look);
    } };
    const showNow = (): void => {
      if (held.current !== entry) return;
      letGo();
      draw();
    };
    held.current = entry;
    closed.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("input", look);
    document.addEventListener("focusout", look);
    return { kind: "HELD", showNow };
  }, [letGo]);
  return { drawOrHold, letGo };
}

/** The order of a page's reads: each takes a number when it begins, and the newest one that was used stands with its answer. */
function useReadOrder(): Readonly<{ begin: () => number; newer: (at: number) => PageRedraw | null; stand: (at: number, answer: PageRedraw) => PageRedraw }> {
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
 * `wordsLost` takes what the person had typed in the boxes a drawing took away.
 */
export function useReadPublicPageAgain(drawn: PublicDebate, wordsLost: (words: readonly DigTypedWords[]) => void,
  client: Pick<ContractClient, "readPublicDebate"> = contractClient): Readonly<{ debate: PublicDebate; gone: DebateGone | null; readAgain: ReadPageAgain }> {
  const [readSince, setReadSince] = useState<ReadSince | null>(null);
  const [goneNow, setGoneNow] = useState<Readonly<{ publicRef: string; why: DebateGone }> | null>(null);
  const latest = useRef({ drawn, wordsLost });
  useEffect(() => { latest.current = { drawn, wordsLost }; });
  const { drawOrHold, letGo } = useHeldDraw();
  const order = useReadOrder();
  const readAgain = useCallback<ReadPageAgain>(async (change, own) => {
    // On screen before this answers: what a refusal says is said on the page it speaks of.
    const show = (draw: () => void): void => latest.current.wordsLost(wordsLostTo(() => flushSync(draw)));
    const at = latest.current.drawn;
    const remove = (why: DebateGone): PageRedraw => {
      // Known now, so every read begun until now is older.
      const answer = order.stand(order.begin(), GONE);
      letGo();
      show(() => setGoneNow({ publicRef: at.public_ref, why }));
      return answer;
    };
    const refused = goneBy(change);
    if (refused !== null) return remove(refused);
    const turn = order.begin();
    let debate: PublicDebate;
    try {
      debate = await boundedRead(client.readPublicDebate(at.public_ref));
    } catch (failure) {
      if (failure instanceof ContractHttpError && failure.serverCode === "DEBATE_UNDER_REVIEW") return remove("UNDER_REVIEW");
      return order.newer(turn) ?? NOT_DRAWN;
    }
    const newer = order.newer(turn);
    if (newer !== null) return newer;
    return order.stand(turn, drawOrHold(() => {
      show(() => {
        setGoneNow(null);
        setReadSince({ drawn: at, debate });
      });
      // Only the open questions the map finds a place for are drawn (publicMap.ts).
      return { kind: "DRAWN", openPlaces: openPlacesOf(debate.open_now?.filter((item) => item.kind === "STILL_OPEN" && publicStillOpenPlace(debate, item) !== null)) };
    }, own));
  }, [client, drawOrHold, letGo, order]);
  return { debate: readSince !== null && readSince.drawn === drawn ? readSince.debate : drawn,
    gone: goneNow !== null && goneNow.publicRef === drawn.public_ref ? goneNow.why : null, readAgain };
}

/**
 * The owner's own map of their public debate: the one function that reads again what the map shows of that debate. `draw` puts what its page
 * changed on the map; `drawGone` takes all of that off again (the debate itself is the owner's and stays); `readDigs` reads the digs and
 * their cards again; `readStage` whether the debate is public, asked only when the change says it is not, or is hidden. The last two draw
 * what they read as their own timed reads do. A read that fails keeps what is shown. `wordsLost`: as on the public page.
 */
export function useReadOwnMapAgain(page: Readonly<{
  runId: string | null; draw: (runId: string, changes: OwnerPublicChanges) => void; drawGone: (runId: string) => void;
  wordsLost: (words: readonly DigTypedWords[]) => void; readDigs: () => Promise<unknown>; readStage: (runId: string) => Promise<unknown>;
}>, client: Pick<ContractClient, "readOwnerPublicChanges"> = contractClient): ReadPageAgain {
  const latest = useRef(page);
  useEffect(() => { latest.current = page; });
  const { drawOrHold, letGo } = useHeldDraw();
  const order = useReadOrder();
  return useCallback<ReadPageAgain>(async (change, own) => {
    const run = latest.current.runId;
    if (run === null) return NOT_DRAWN;
    const show = (draw: () => void): void => latest.current.wordsLost(wordsLostTo(() => flushSync(draw)));
    const readDigs = (): Promise<unknown> => boundedRead(latest.current.readDigs()).catch(() => undefined);
    if (goneBy(change) !== null) {
      // Known now, so every read begun until now is older.
      const answer = order.stand(order.begin(), GONE);
      letGo();
      show(() => latest.current.drawGone(run));
      await Promise.all([readDigs(), boundedRead(latest.current.readStage(run)).catch(() => undefined)]);
      return answer;
    }
    const turn = order.begin();
    const [changes] = await Promise.all([boundedRead(client.readOwnerPublicChanges(run)).catch(() => null), readDigs()]);
    const newer = order.newer(turn);
    if (newer !== null) return newer;
    if (changes === null) return NOT_DRAWN;
    return order.stand(turn, drawOrHold(() => {
      show(() => latest.current.draw(run, changes));
      // Of the page's open questions this map draws only those under the paths the page added (mapModel.ts buildV4Map).
      const added = new Set(changes.added_paths.map((path) => path.position_ref));
      return { kind: "DRAWN", openPlaces: openPlacesOf(changes.open_now?.filter((item) => item.kind === "STILL_OPEN" && added.has(item.under))) };
    }, own));
  }, [client, drawOrHold, letGo, order]);
}
