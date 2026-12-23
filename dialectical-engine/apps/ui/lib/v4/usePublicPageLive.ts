"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PublicDebate } from "@debateai/contract";
import { COMES_BACK_BY_ITSELF } from "./afterReview.js";
import type { KeptAs } from "./keptPage.js";
import { useLiveReading } from "./liveReading.js";
import type { DebateGone, ReadPageAgain } from "./pageRedraw.js";
import { useLiveChanges } from "./useLiveChanges.js";

/**
 * A page that was on the screen before shows nothing of the debate until it has been read again: READING, or FAILED when that read did not
 * come through (it is tried again by itself, and at `tryAgain`). Null: what the page shows may be seen.
 */
export type FirstRead = "READING" | "FAILED" | null;

/**
 * The public page follows the changes other people make: the tab's line says that something changed, and the page's own function reads it
 * again and draws it, or holds it while someone is writing. Nothing here draws. A debate that is no longer
 * public is not listened to; one under review is, where the page brings it back by itself.
 *
 * `token`: what the server's read of the page answered with (null: an API that sends none). `lookAtSession`: called before each read, so
 * that nothing new is drawn beside what belongs to somebody who has signed out meanwhile.
 *
 * `readAgain` is the page's function for everything else that asks for a read (a refused press), so that it and the news know of each other.
 * `showNow` is null unless a new version is waiting behind something being written. `first`: whether the page may be seen yet. It is asked
 * of a page the router kept (`page.kept`), and of one the browser itself put away and took out again.
 */
export function usePublicPageLive(page: Readonly<{ debate: PublicDebate; gone: DebateGone | null; kept: KeptAs; readAgain: ReadPageAgain }>, token: string | null,
  lookAtSession: () => void): Readonly<{ readAgain: ReadPageAgain; showNow: (() => void) | null; first: FirstRead; tryAgain: () => void }> {
  const { debate, gone, kept, readAgain: readPage } = page;
  const [first, setFirst] = useState<FirstRead>(kept === "SHOWN_BEFORE" ? "READING" : null);
  /** Counts the times the browser put the page away: a read from before that says nothing of now. */
  const putAway = useRef(0);
  const read = useCallback<ReadPageAgain>(async (change, own) => {
    const begun = putAway.current;
    const answer = await readPage(change, own);
    if (begun === putAway.current) setFirst((now) => (now !== null && answer.kind === "NOT_DRAWN" ? "FAILED" : null));
    return answer;
  }, [readPage]);
  const { again, noted, showNow } = useLiveReading(() => {
    lookAtSession();
    return read({ cause: null }, null);
  }, gone ?? debate);
  useEffect(() => {
    if (kept !== "NEW") again();
    // Hidden as it is put away, not only as it is taken out: the browser may show it before it runs anything here.
    const conceal = (event: PageTransitionEvent): boolean => {
      if (!event.persisted) return false;
      putAway.current += 1;
      flushSync(() => setFirst("READING"));
      return true;
    };
    const back = (event: PageTransitionEvent): void => { if (conceal(event)) again(); };
    window.addEventListener("pagehide", conceal);
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", back);
    };
  }, [kept, again]);
  useLiveChanges(gone === null || (COMES_BACK_BY_ITSELF && gone === "UNDER_REVIEW") ? { publicRef: debate.public_ref, token } : null, again);
  const readAgain = useCallback<ReadPageAgain>((change, own) => noted(() => read(change, own)), [noted, read]);
  return { readAgain, showNow, first: gone === null ? first : null, tryAgain: again };
}
