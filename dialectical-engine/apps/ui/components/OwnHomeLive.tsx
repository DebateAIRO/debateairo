"use client";

import { useRouter } from "next/navigation";
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { ContractHttpError } from "@debateai/contract";
import { LibraryOutline } from "@/components/LibraryLists";
import { contractClient, heldSessionCookie, holdsNoSession, validateSession } from "@/lib/contractClient";
import { boundedRead } from "@/lib/v4/digPageChange";
import { HOME_INDEX_ROWS, homeIndexMark, homeSessionMark, type HomeDrawing } from "@/lib/v4/homeList";
import { useLiveReading, type LiveRedraw } from "@/lib/v4/liveReading";
import { drawnBefore, rememberDrawn, usePutAway } from "@/lib/v4/pageKept";
import { NEVER_DRAWN, NOT_DRAWN, writingOutside } from "@/lib/v4/pageRedraw";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { useLiveChanges } from "@/lib/v4/useLiveChanges";
import { usePageSession } from "@/lib/v4/usePageSession";
import { useWaitNudge } from "@/lib/useWaitNudge";

/*
 * The signed-in person's home page, open for hours. The server draws it; what is typed in its question box is the browser's and stays
 * through every new drawing (the router's refresh keeps it). Two parts, both only told what changed:
 *  - OwnHomeSession, around the page: signed out in another tab, the page becomes what a visitor sees, unless something is being written:
 *    then only the person's own list goes, and their words stay. For somebody else the page is drawn afresh, the box too.
 *  - OwnHomeList, around "Your debates": a change made elsewhere draws the list again.
 *
 * Which drawing is on the screen is known by the name the server gave it, never by a redraw having ended: that one may bring nothing, or
 * what the router kept. So a list is seen when its drawing is new to this tab, or once a read has said the same as that very drawing.
 */

const readSession = (): Promise<unknown> => validateSession();

type OwnHome = Readonly<{
  /**
   * THEIRS: the list may stand here. LATER: it may once it has been read again. WAIT: not now, and reading it would not help: the page is
   * put away, it is not known whose session it is, or a new drawing has been asked for. OUT: they have signed out.
   */
  list: "THEIRS" | "LATER" | "WAIT" | "OUT";
  /** The drawing on the page, and how often the browser took the page out again: what `readSays` is told of. */
  shown: Seen;
  /** The list as it is now says what this drawing says. */
  readSays: (same: Seen) => void;
}>;
type Seen = Readonly<{ name: string; times: number }>;
/** Without the page's own word nothing of the list is seen: so it is for a moment while the parts' script arrives. */
const OwnHomeContext = createContext<OwnHome>({ list: "LATER", shown: { name: "", times: 0 }, readSays: () => undefined });

/** NEW: never on this tab's screen. KEPT: it was. ANOTHERS: drawn for another session than the one this browser holds. */
type Sight = "NEW" | "KEPT" | "ANOTHERS";
function sightOf(drawing: HomeDrawing): Sight {
  const held = homeSessionMark(heldSessionCookie());
  if (held !== null && drawing.session !== null && held !== drawing.session) return "ANOTHERS";
  return drawnBefore(drawing.name) ? "KEPT" : "NEW";
}

/** A page that has to be drawn anew is asked for at once, and again after this long when it did not come, then after twice as long each time, */
export const DRAW_AGAIN_MS = 5_000;
/** up to this. */
export const DRAW_AGAIN_LONGEST_MS = 60_000;

/** A new drawing the list asked for that is not in after this long is asked for again later. */
export const DRAWN_WITHIN_MS = 10_000;

const LOOK_AGAIN_MS = 100;
/**
 * While a new drawing is on its way. Right after Back it happens that the server's page is in and React does not notice, so it is drawn only
 * with the next change of anything on the page, seconds later. A change of nothing, a few times a second, makes it look.
 */
function useNoticed(onItsWay: boolean): void {
  const [, look] = useState(0);
  useEffect(() => {
    if (!onItsWay) return undefined;
    const timer = setInterval(() => look((times) => times + 1), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [onItsWay]);
}

/** Asks for a new drawing for as long as one is needed. */
function useDrawnAnew(needed: boolean, name: string, redraw: () => void): void {
  // Counted over the drawings: a server that keeps drawing what is not wanted is asked ever more rarely.
  const asked = useRef(0);
  useEffect(() => {
    if (!needed) {
      asked.current = 0;
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const plan = (): void => {
      timer = setTimeout(ask, Math.min(DRAW_AGAIN_LONGEST_MS, DRAW_AGAIN_MS * 2 ** (asked.current - 1)));
    };
    const ask = (): void => {
      if (document.visibilityState !== "hidden") redraw();
      asked.current += 1;
      plan();
    };
    if (asked.current === 0) ask();
    else plan();
    return () => clearTimeout(timer);
  }, [needed, name, redraw]);
}

export function OwnHomeSession({ drawing, loadingText, children }: Readonly<{ drawing: HomeDrawing; loadingText: string; children: ReactNode }>) {
  const { name, confirmed } = drawing;
  const { refresh } = useRouter();
  const redraw = useCallback((): void => startTransition(() => refresh()), [refresh]);
  const { away, times } = usePutAway();
  const [now, setNow] = useState(() => ({ name, sight: sightOf(drawing) }));
  /** The drawing, and the time the page was taken out, for which the list may be seen. */
  const [seen, setSeen] = useState<Seen | null>(() => (now.sight === "NEW" ? { name, times } : null));
  /** Drawn for somebody else than who is signed in now: nothing of it is shown while the next one's drawing is on its way. */
  const [left, setLeft] = useState(now.sight === "ANOTHERS");
  /** Somebody else signed in while it was open: the page is being loaded anew, and no drawing is asked for or shown meanwhile. */
  const [gone, setGone] = useState(false);
  const [out, setOut] = useState(false);
  const { session: { signedIn, doubt } } = usePageSession(readSession, true, {
    signedOut: () => {
      setOut(true);
      if (confirmed && !writingOutside(null)) redraw();
    },
    otherPerson: () => setGone(true)
  });
  if (now.name !== name) {
    const sight = sightOf(drawing);
    setNow({ name, sight });
    // A drawing asked for before they signed out can still come in after it.
    if (signedIn !== false) setOut(false);
    if (sight === "NEW") setSeen({ name, times });
    if (sight !== "ANOTHERS") setLeft(false);
  }
  useBrowserLayoutEffect(() => rememberDrawn(name), [name]);
  // Signed in once more on the page they had left, or on one that said the session could not be confirmed: it is drawn as it is now.
  const needed = !gone && (left || now.sight === "ANOTHERS" || (signedIn === true && (out || !confirmed)));
  useDrawnAnew(needed, name, redraw);
  useNoticed(needed);
  const list = out && signedIn !== true ? "OUT" : away || doubt || gone || needed ? "WAIT" : seen?.name === name && seen.times === times ? "THEIRS" : "LATER";
  const own = useMemo<OwnHome>(() => ({ list, shown: { name, times }, readSays: setSeen }), [list, name, times]);
  return (
    <OwnHomeContext.Provider value={own}>
      {left || gone ? <div className="main"><p className="t2" role="status">{loadingText}</p></div> : children}
    </OwnHomeContext.Provider>
  );
}

/**
 * "Your debates" as the server drew it. `mark`: what the list it was drawn from said (lib/v4/homeList.ts), null when the list also shows
 * what that read does not say. At every sign of a change the browser reads the same list first: the page is drawn again only when it says
 * something else, and a server that cannot answer just now leaves the list as it is, to be tried again. `signedOutText` takes the list's
 * place once the person has signed out. A list that was on the screen before (kept by the router, or by the browser with the whole page)
 * is not shown until that read is in: the cards' outline stands there, the one the tabs draw after a press, and `loadingText` is what
 * a screen reader hears. A single line of words there let the page's foot come up under it and be pushed away again by the cards.
 * `rows`: how many cards the list holds, so that the outline keeps their room and promises no more of them (LibraryOutline).
 */
export function OwnHomeList({ mark, signedOutText, loadingText, rows, children }: Readonly<{
  mark: string | null; signedOutText: string; loadingText: string; rows?: number | undefined; children: ReactNode;
}>) {
  const { refresh } = useRouter();
  const { list, shown, readSays } = useContext(OwnHomeContext);
  const [redrawing, startRedraw] = useTransition();
  useWaitNudge(redrawing);
  const newest = useRef(shown.name);
  useBrowserLayoutEffect(() => { newest.current = shown.name; });
  const drawn = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (redrawing) return;
    drawn.current?.();
    drawn.current = null;
  }, [redrawing]);
  useEffect(() => () => drawn.current?.(), []);
  useNoticed(redrawing);
  const [readAt, setReadAt] = useState(0);
  const readNews = async (): Promise<LiveRedraw> => {
    if (holdsNoSession()) return NEVER_DRAWN;
    const sentAt = Date.now();
    const session = heldSessionCookie();
    try {
      const index = await boundedRead(contractClient.readAnswerIndex(HOME_INDEX_ROWS, 0));
      if (holdsNoSession()) return NEVER_DRAWN;
      // Another session came meanwhile: what was read may be somebody else's list.
      if (heldSessionCookie() !== session) return NOT_DRAWN;
      setReadAt(sentAt);
      if (mark !== null && homeIndexMark(index) === mark) {
        readSays(shown);
        return { kind: "SAME" };
      }
    } catch (failure) {
      return failure instanceof ContractHttpError && failure.status === 401 ? NEVER_DRAWN : NOT_DRAWN;
    }
    await new Promise<void>((done) => {
      drawn.current?.();
      drawn.current = done;
      startRedraw(() => refresh());
      setTimeout(done, DRAWN_WITHIN_MS);
    });
    return newest.current === shown.name ? NOT_DRAWN : { kind: "DRAWN" };
  };
  const { again } = useLiveReading(readNews, null);
  // When the server read the list is not known here, so the first look compares it.
  useLiveChanges(list === "OUT" ? null : { list: true, readAt }, again);
  const { name, times } = shown;
  useEffect(() => {
    if (list === "LATER") again();
  }, [list, name, times, again]);
  if (list === "OUT") return <p className="t2">{signedOutText}</p>;
  return list === "THEIRS" ? <>{children}</> : <LibraryOutline loadingLabel={loadingText} rows={rows} />;
}

/** Words that count the person's own list: seen with it, and never without it. */
export function OwnHomeCount({ children }: Readonly<{ children: ReactNode }>) {
  return useContext(OwnHomeContext).list === "THEIRS" ? <>{children}</> : null;
}
