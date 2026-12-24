"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { UNSEEN_AFTER_ATTRIBUTE } from "@/components/DocumentTitle";
import { V4Header } from "@/components/v4/V4Header";
import { V4LoadingPage, V4SignInAgain } from "@/components/v4/V4LoadingOutline";
import { V4WordsKept } from "@/components/v4/V4WordsKept";
import { validateSession } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInHrefHere } from "@/lib/signInWayBack";
import { stopDigsAtSignOut } from "@/lib/v4/digUndo";
import { usePutAway } from "@/lib/v4/pageKept";
import { usePageSession } from "@/lib/v4/usePageSession";
import { useWordsKept } from "@/lib/v4/wordsInBoxes";

/** Read when it is called, as the page's gate does. */
const readSession = (): Promise<unknown> => validateSession();

/**
 * Around a person's own debate, for as long as its page is open. Signed out in another tab, the debate leaves the screen at once and nothing
 * more is read of it; the page says to sign in again, and what they had typed stays there to copy. The same person signed in again finds the
 * debate as it is now, with those words. For somebody else the page is loaded anew and shows none of it. While it is not known whose the
 * session is, and while the browser has put the page away, the debate is out of sight and keeps everything.
 */
export function V4OwnDebateSession({ catalog, children }: Readonly<{
  /** The `v4` catalogue. */
  catalog: MessageCatalog;
  /** `afresh`: what the page's server read is out of date. `wordsKept`: what was typed and lost its place, through a sign-out too. */
  children: (page: Readonly<{ afresh: boolean; wordsKept: ReturnType<typeof useWordsKept> }>) => ReactNode;
}>) {
  const [over, setOver] = useState(false);
  const wordsKept = useWordsKept();
  const { away } = usePutAway();
  // This tab's own sign-out leaves the page by itself.
  const leaving = useRef(false);
  useEffect(() => {
    const ended = (event: Event): void => {
      if (event instanceof CustomEvent && (event.detail as { ended?: unknown } | null)?.ended === true) leaving.current = true;
    };
    window.addEventListener("debateai:staff-session-ended", ended);
    return () => window.removeEventListener("debateai:staff-session-ended", ended);
  }, []);
  const { session } = usePageSession(readSession, true, {
    wordsLost: wordsKept.keep,
    signedOut: () => {
      stopDigsAtSignOut({ one: t(catalog, "v4.undo.cancelled"), several: t(catalog, "v4.makePublic.cancelled") });
      setOver(true);
    },
    otherPerson: wordsKept.forget
  });
  useEffect(() => {
    if (session.signedIn !== true) return;
    leaving.current = false;
    setOver(false);
  }, [session]);
  // Words kept as their box goes stand at the top of what is left: a person scrolled further down is taken to them.
  const { words } = wordsKept;
  useEffect(() => {
    if (words.length === 0) return;
    const drawnBy = setTimeout(() => document.querySelector("[data-words-kept]")?.scrollIntoView?.({ block: "nearest" }), 0);
    return () => clearTimeout(drawnBy);
  }, [words]);
  // The gate has let the person in, so a session that could not be read as the page opened is no sign-out.
  if (session.signedIn !== true && (over || session.turn > 0)) {
    if (session.signedIn === null) return <V4LoadingPage catalog={catalog} />;
    if (leaving.current) return null;
    return (
      <div className="mp-stage m4DebPage">
        <div className="m4DebBehind"><header className="mp-head"><div className="mp-headEnd"><V4Header catalog={catalog}>{null}</V4Header></div></header></div>
        <div className="mp-one mp-mid m4DebCentre" id="page-content" tabIndex={-1}>
          <V4SignInAgain questionLine={null} signInHref={signInHrefHere()} catalog={catalog} />
          <V4WordsKept typed={wordsKept.words} onClose={wordsKept.forget} catalog={catalog} />
        </div>
      </div>
    );
  }
  const unseen = session.doubt || away;
  return (
    <>
      {unseen ? <V4LoadingPage catalog={catalog} /> : null}
      {/* Everything after it is out of sight (12-map.css) and out of the tab's title; a box around the page would come between the page and its layout's root. */}
      {unseen ? <span hidden {...{ [UNSEEN_AFTER_ATTRIBUTE]: "" }} /> : null}
      <Fragment key={session.turn}>{children({ afresh: session.turn > 0, wordsKept })}</Fragment>
    </>
  );
}
