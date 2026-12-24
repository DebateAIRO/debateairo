"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ToLogIn } from "@/components/ToLogIn";
import { validateSession } from "@/lib/contractClient";
import { Spinner } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { usePutAway } from "@/lib/v4/pageKept";
import { usePageSession } from "@/lib/v4/usePageSession";

/** Read when it is called, as the page's gate does. */
const readSession = (): Promise<unknown> => validateSession();

/**
 * Inside a signed-in page's gate, for as long as the page is open: the gate asks once who is there, and this follows. When the person signs
 * out in another tab, all of the page leaves the screen at once and the page goes where the gate sends somebody who is not signed in, with
 * the way back; when somebody else signs in, all of it leaves the screen and the page is loaded anew for them; and it starts afresh when the
 * browser takes it out again after it was put away. While it takes the server long to say whose a new session is, the page says that it is
 * looking. For a page on which nothing is typed: what is typed would go.
 */
export function V4OwnPageSession({ catalog, children }: Readonly<{
  /** newDebate.*, as the gate reads it. */
  catalog: MessageCatalog; children: ReactNode;
}>) {
  const [over, setOver] = useState(false);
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
  // A session that merely could not be read as the page opened is no sign-out: the gate has let the person in.
  const { session } = usePageSession(readSession, true, { signedOut: () => setOver(true) });
  useEffect(() => {
    if (session.signedIn === true) {
      leaving.current = false;
      setOver(false);
    }
  }, [session]);
  // Their parts are off the page before anything else is told (`turn`), so nothing of it is mounted, or read, once more.
  if (session.signedIn !== true && (over || session.turn > 0)) {
    return session.signedIn === null || leaving.current ? null : <ToLogIn catalog={catalog} />;
  }
  if (session.doubt) {
    return <div className="main slim"><p className="t2 row g8" role="status"><Spinner /><span>{t(catalog, "newDebate.checkingSession")}</span></p></div>;
  }
  // Taken off while the page is away, every part starts from its own first read when it is back.
  return away ? null : <>{children}</>;
}
