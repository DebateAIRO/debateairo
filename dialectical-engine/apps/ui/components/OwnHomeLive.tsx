"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ContractHttpError } from "@debateai/contract";
import { contractClient, holdsNoSession, validateSession } from "@/lib/contractClient";
import { boundedRead } from "@/lib/v4/digPageChange";
import { HOME_INDEX_ROWS, homeIndexMark } from "@/lib/v4/homeList";
import { useLiveReading, type LiveRedraw } from "@/lib/v4/liveReading";
import { drawnBefore, rememberDrawn, usePutAway } from "@/lib/v4/pageKept";
import { NEVER_DRAWN, NOT_DRAWN, writingOutside } from "@/lib/v4/pageRedraw";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { useLiveChanges } from "@/lib/v4/useLiveChanges";
import { usePageSession } from "@/lib/v4/usePageSession";

/*
 * The signed-in person's home page, open for hours. The server draws it; what is typed in its question box is the browser's and stays
 * through every new drawing (the router's refresh keeps it). Two parts, both only told what changed:
 *  - OwnHomeSession, around the page: signed out in another tab, the page becomes what a visitor sees, unless something is being written:
 *    then only the person's own list goes, and their words stay. For somebody else the page is drawn afresh, the box too.
 *  - OwnHomeList, around "Your debates": a change made elsewhere draws the list again.
 */

const readSession = (): Promise<unknown> => validateSession();
/** Whether the page is still the signed-in person's. */
const StillTheirs = createContext(true);

export function OwnHomeSession({ children }: Readonly<{ children: ReactNode }>) {
  const { refresh } = useRouter();
  const [redrawing, startRedraw] = useTransition();
  const [out, setOut] = useState(false);
  /** Somebody else signed in: nothing of the last person's page is shown while the next one's is on its way. */
  const [left, setLeft] = useState(false);
  const redraw = useCallback((): void => startRedraw(() => refresh()), [refresh]);
  const { session: { signedIn } } = usePageSession(readSession, true, {
    signedOut: () => {
      setOut(true);
      if (!writingOutside(null)) redraw();
    },
    otherPerson: () => {
      setLeft(true);
      redraw();
    }
  });
  const wasRedrawing = useRef(false);
  useEffect(() => {
    if (wasRedrawing.current && !redrawing) setLeft(false);
    wasRedrawing.current = redrawing;
  }, [redrawing]);
  useEffect(() => {
    // Signed in once more on the page they had left: their list is drawn as it is now.
    if (signedIn !== true || !out) return;
    setOut(false);
    redraw();
  }, [signedIn, out, redraw]);
  return <StillTheirs.Provider value={!out}>{left ? null : children}</StillTheirs.Provider>;
}

/**
 * "Your debates" as the server drew it. `mark`: what the list it was drawn from said (lib/v4/homeList.ts), null when the list also shows
 * what that read does not say. At every sign of a change the browser reads the same list first: the page is drawn again only when it says
 * something else, and a server that cannot answer just now leaves the list as it is, to be tried again. `signedOutText` takes the list's
 * place once the person has signed out. A list that was on the screen before (kept by the router, or by the browser with the whole page)
 * is not shown until that read is in: `loadingText` stands there.
 */
export function OwnHomeList({ list, signedOutText, loadingText, children }: Readonly<{
  /** Another object each time the server draws the page. */
  list: Readonly<{ mark: string | null }>;
  signedOutText: string; loadingText: string; children: ReactNode;
}>) {
  const { mark } = list;
  const { refresh } = useRouter();
  const theirs = useContext(StillTheirs);
  const [redrawing, startRedraw] = useTransition();
  const drawn = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (redrawing) return;
    drawn.current?.();
    drawn.current = null;
  }, [redrawing]);
  useEffect(() => () => drawn.current?.(), []);
  const [readAt, setReadAt] = useState(0);
  const { away, times } = usePutAway();
  /** The drawing, and the time the page was taken out, for which the list may be seen. */
  const [seen, setSeen] = useState<Readonly<{ times: number }> | null>(() => (drawnBefore(list) ? null : { times: 0 }));
  useBrowserLayoutEffect(() => rememberDrawn(list), [list]);
  const mayBeSeen = !away && seen?.times === times;
  const readNews = async (): Promise<LiveRedraw> => {
    if (holdsNoSession()) return NEVER_DRAWN;
    const sentAt = Date.now();
    try {
      const index = await boundedRead(contractClient.readAnswerIndex(HOME_INDEX_ROWS, 0));
      if (holdsNoSession()) return NEVER_DRAWN;
      setReadAt(sentAt);
      if (mark !== null && homeIndexMark(index) === mark) {
        setSeen({ times });
        return { kind: "SAME" };
      }
    } catch (failure) {
      return failure instanceof ContractHttpError && failure.status === 401 ? NEVER_DRAWN : NOT_DRAWN;
    }
    await new Promise<void>((done) => {
      drawn.current?.();
      drawn.current = done;
      startRedraw(() => refresh());
    });
    setSeen({ times });
    return { kind: "DRAWN" };
  };
  const { again } = useLiveReading(readNews, null);
  // When the server read the list is not known here, so the first look compares it.
  useLiveChanges(theirs ? { list: true, readAt } : null, again);
  useEffect(() => {
    if (theirs && !away && !mayBeSeen) again();
  }, [theirs, away, mayBeSeen, again]);
  if (!theirs) return <p className="t2">{signedOutText}</p>;
  return mayBeSeen ? <>{children}</> : <p className="t2" role="status">{loadingText}</p>;
}

/** Words that count the person's own list: gone with it. */
export function OwnHomeCount({ children }: Readonly<{ children: ReactNode }>) {
  return useContext(StillTheirs) ? <>{children}</> : null;
}
