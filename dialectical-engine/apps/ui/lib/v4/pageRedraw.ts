"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContractHttpError, type ContractClient, type OwnerPublicChanges, type PublicDebate } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { boundedRead, openPlacesOf, type DigPageChange } from "./digPageChange.js";
import { publicStillOpenPlace } from "./publicMap.js";

/*
 * How an open page reads itself again and draws what came back, in place: one function for the public page (useReadPublicPageAgain) and one
 * for the owner's own map (useReadOwnMapAgain). Whatever says that the page is out of date calls these, never the router's refresh: that
 * replaces a page whose debate is gone, and the words typed on it go too. The read comes first; only then is anything drawn, and never
 * under an open dig box or a field with words or focus: the new version is held until they are done, and the page keeps what it shows.
 */

/**
 * DRAWN: on screen now, with the places ("open:<path>") of the open questions it shows. HELD: read, and drawn by itself once nobody is
 * writing, or at `showNow`. GONE: the debate went from the page, and the note that says so stands in its place. NOT_DRAWN: it could not be
 * read (or it is not known when it is on screen), so nothing may be said of what the page shows.
 */
export type PageRedraw =
  | Readonly<{ kind: "DRAWN"; openPlaces: readonly string[] }>
  | Readonly<{ kind: "HELD"; showNow: () => void }>
  | Readonly<{ kind: "GONE" }>
  | Readonly<{ kind: "NOT_DRAWN" }>;

/**
 * `change`: why the page is out of date. `own`: the box whose dig was refused; it does not hold the new version, because its refusal is
 * said beside that version and its words are kept by whoever sent them. Null: every open box and written field holds it. Never rejects.
 */
export type ReadPageAgain = (change: PageOutOfDate, own: Element | null) => Promise<PageRedraw>;
/** A refusal's change, or the news that something changed (`news`): then a page the read no longer finds is gone, as a reload would say. */
export type PageOutOfDate = DigPageChange & Readonly<{ news?: true }>;

export const NOT_DRAWN: PageRedraw = Object.freeze({ kind: "NOT_DRAWN" });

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
function useHeldDraw(): (draw: () => PageRedraw, own: Element | null) => PageRedraw {
  const held = useRef<Readonly<{ stop: () => void }> | null>(null);
  const letGo = useCallback((): void => {
    held.current?.stop();
    held.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);
  return useCallback((draw, own) => {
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
}

/** What was read of a public debate since the server drew its page: the debate as it is now, or why it is gone. */
type ReadSince = Readonly<{ drawn: PublicDebate; debate: PublicDebate } | { drawn: PublicDebate; gone: "UNDER_REVIEW" | "NOT_PUBLIC" }>;

/**
 * The public page: what it shows of the debate the server drew (`drawn`), and the one function that reads it again. A read that fails
 * changes nothing on the page. The next page the server draws stands over what was read here.
 */
export function useReadPublicPageAgain(drawn: PublicDebate, client: Pick<ContractClient, "readPublicDebate"> = contractClient): Readonly<{
  debate: PublicDebate; gone: "UNDER_REVIEW" | "NOT_PUBLIC" | null; readAgain: ReadPageAgain;
}> {
  const [readSince, setReadSince] = useState<ReadSince | null>(null);
  const since = readSince !== null && readSince.drawn === drawn ? readSince : null;
  const drawnRef = useRef(drawn);
  useEffect(() => { drawnRef.current = drawn; });
  const drawOrHold = useHeldDraw();
  const readAgain = useCallback<ReadPageAgain>(async (change, own) => {
    const at = drawnRef.current;
    let next: ReadSince;
    try {
      next = { drawn: at, debate: await boundedRead(client.readPublicDebate(at.public_ref)) };
    } catch (failure) {
      // Hidden for a review, as the read itself says; no longer public, when the read finds nothing and the refusal or the news says why it was read.
      const held = failure instanceof ContractHttpError && failure.serverCode === "DEBATE_UNDER_REVIEW";
      const left = failure instanceof ContractHttpError && failure.status === 404 && (change.cause === "PUBLIC_DIG_NOT_PUBLIC" || change.news === true);
      if (!held && !left) return NOT_DRAWN;
      next = { drawn: at, gone: held ? "UNDER_REVIEW" : "NOT_PUBLIC" };
    }
    return drawOrHold(() => {
      // On screen before this answers: what a refusal says is said on the page it speaks of.
      flushSync(() => setReadSince(next));
      if (!("debate" in next)) return { kind: "GONE" };
      const shown = next.debate;
      // Only the open questions the map finds a place for are drawn (publicMap.ts).
      return { kind: "DRAWN", openPlaces: openPlacesOf(shown.open_now?.filter((item) => item.kind === "STILL_OPEN" && publicStillOpenPlace(shown, item) !== null)) };
    }, own);
  }, [client, drawOrHold]);
  return { debate: since !== null && "debate" in since ? since.debate : drawn, gone: since !== null && "gone" in since ? since.gone : null, readAgain };
}

/**
 * The owner's own map of their public debate: the one function that reads again what the map shows of that debate. `draw` puts what its page
 * changed on the map; `readDigs` reads the digs and their cards again; `readStage` whether the debate is public, asked only when the change
 * says it is not, or is hidden. The last two draw what they read as their own timed reads do. A read that fails keeps what is shown.
 */
export function useReadOwnMapAgain(page: Readonly<{
  runId: string | null; draw: (runId: string, changes: OwnerPublicChanges) => void; readDigs: () => Promise<unknown>;
  readStage: (runId: string) => Promise<unknown>;
}>, client: Pick<ContractClient, "readOwnerPublicChanges"> = contractClient): ReadPageAgain {
  const latest = useRef(page);
  useEffect(() => { latest.current = page; });
  const drawOrHold = useHeldDraw();
  return useCallback<ReadPageAgain>(async (change, own) => {
    const run = latest.current.runId;
    if (run === null) return NOT_DRAWN;
    const asksStage = change.cause === "PUBLIC_DIG_NOT_PUBLIC" || change.cause === "PUBLIC_DIG_UNDER_REVIEW";
    const [changes] = await Promise.all([
      boundedRead(client.readOwnerPublicChanges(run)).catch(() => null),
      boundedRead(latest.current.readDigs()).catch(() => undefined),
      asksStage ? boundedRead(latest.current.readStage(run)).catch(() => undefined) : undefined
    ]);
    if (changes === null) return NOT_DRAWN;
    return drawOrHold(() => {
      flushSync(() => latest.current.draw(run, changes));
      // Of the page's open questions this map draws only those under the paths the page added (mapModel.ts buildV4Map).
      const added = new Set(changes.added_paths.map((path) => path.position_ref));
      return { kind: "DRAWN", openPlaces: openPlacesOf(changes.open_now?.filter((item) => item.kind === "STILL_OPEN" && added.has(item.under))) };
    }, own);
  }, [client, drawOrHold]);
}
