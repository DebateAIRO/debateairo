"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LegalAcceptGate } from "@/components/billing/LegalAcceptGate";
import { ageConfirmationHref, ageConfirmationRequired } from "@/lib/ageConfirmation";
import { ContractHttpError } from "@debateai/contract";
import { contractClient, validateSession } from "@/lib/contractClient";
import { focusIsLost } from "@/lib/focusGuard";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { SessionDoubt } from "@/lib/v4/sessionDoubt";
import { onTabForgotten, screenStays } from "@/lib/v4/tabKept";
import { usePageSession } from "@/lib/v4/usePageSession";

/*
 * The ask page's session (owner picks ask-d1 D and ask-f16, 3 Nov 2026). The first frame is the real page — header,
 * title, box — for everyone: no "Checking session…" screen, and a signed-out visitor is not sent away. The page learns
 * the session beside it:
 *  - CHECKING until the session read answers; IN once it did and the one-time age check is not owed (owed: off to that
 *    check with the way back, exactly as AuthGate does); OUT when there is no session (or it could not be read);
 *  - beside OUT the page is told whether the API itself said there is no session (its 401). A session read that merely
 *    failed (the API restarting, the network) is OUT too, but the person may well be signed in, so the page keeps
 *    reading what a signed-in page reads;
 *  - the page stays open for hours, so it follows the session: signed out in another tab, it is OUT (the person's lists leave the
 *    screen, what they typed stays in its box), and IN once more when they sign in again; for somebody else it is loaded anew;
 *  - for a signed-in person who owes the Terms or Privacy acceptance (paid plans L4), the page hides — kept, so nothing
 *    typed is lost — while the accept screen shows, and comes back once accepted. A failed status read lets the page
 *    through (ruling Q-10, as LegalAcceptGate does).
 * What Next does for a signed-out person (the sign-in panel) belongs to the step that starts the debate.
 */

export type V4Session = "CHECKING" | "IN" | "OUT";

/** Renders nothing; tells the page the accept screen has cleared (LegalAcceptGate renders its children once it has). */
function AcceptCleared({ onCleared }: Readonly<{ onCleared: () => void }>) {
  useEffect(() => { onCleared(); }, [onCleared]);
  return null;
}

export function V4AskGate({ catalog, locale, children }: Readonly<{
  /** newDebate.* (the accept screen's own words, as AuthGate passes them). */
  catalog: MessageCatalog;
  locale: string;
  /** `refused`: the session read was answered "no session" by the API (only ever true with OUT). */
  children: (session: V4Session, refused: boolean) => ReactNode;
}>) {
  const [refused, setRefused] = useState(false);
  const [legal, setLegal] = useState<"UNKNOWN" | "CLEAR" | "OWED">("UNKNOWN");
  const page = useRef<HTMLDivElement>(null);
  // Keyboard audit 2026-11-12 (V4A-14): what had focus in the page as it hid. Once accepted, the accept screen and its
  // pressed button are gone: focus goes back there, or to the page's question box, not to the page as a whole.
  const keptFocus = useRef<HTMLElement | null>(null);
  const owed = useRef(false);
  // Somebody else signed in: nothing the last person typed or chose stays on the page, or in the tab's history (lib/loadPageAnew.ts).
  const [left, setLeft] = useState(false);
  // The person signed out on this page, or the browser brought the page back to nobody: it starts afresh, so that nobody after them finds
  // their question in it. After a sign-out in another tab what stands in the box stays, for them to go on with.
  const [visitor, setVisitor] = useState(0);
  useEffect(() => onTabForgotten((gone) => {
    if (gone.next !== null || screenStays(gone)) return;
    setLegal("UNKNOWN");
    setVisitor((now) => now + 1);
  }), []);

  const readSession = useCallback(async (): Promise<unknown> => {
    let answer: unknown;
    try {
      answer = await validateSession();
    } catch (error) {
      setRefused(error instanceof ContractHttpError && error.status === 401);
      throw error;
    }
    if (await ageConfirmationRequired()) {
      window.location.replace(ageConfirmationHref(`${window.location.pathname}${window.location.search}`));
      return new Promise<never>(() => undefined);
    }
    return answer;
  }, []);
  const { session: { signedIn, doubt } } = usePageSession(readSession, true, { signedOut: () => setRefused(true), otherPerson: () => setLeft(true) });
  const session: V4Session = signedIn === null ? "CHECKING" : signedIn ? "IN" : "OUT";

  useEffect(() => {
    if (session !== "IN") return;
    let active = true;
    void Promise.resolve().then(() => contractClient.getLegalStatus(locale)).then(
      (status) => {
        if (!active) return;
        const owes = status.must_accept.length > 0;
        if (owes) {
          const held = document.activeElement;
          // The content's start (the skip link's landing, or a press on blank space) is the page as a whole: nothing kept.
          keptFocus.current = held instanceof HTMLElement && held.id !== "page-content" && page.current?.contains(held) === true ? held : null;
        }
        setLegal(owes ? "OWED" : "CLEAR");
      },
      () => { if (active) setLegal("CLEAR"); }
    );
    return () => { active = false; };
  }, [session, locale]);

  useEffect(() => {
    if (legal === "OWED") owed.current = true;
    if (legal !== "CLEAR" || !owed.current) return;
    owed.current = false;
    if (!focusIsLost()) return;
    const kept = keptFocus.current;
    keptFocus.current = null;
    (kept?.isConnected === true ? kept : page.current?.querySelector<HTMLElement>("textarea"))?.focus();
  }, [legal]);

  return (
    <>
      <div ref={page} className="ak-gate a4AskGate" hidden={legal === "OWED"}>{left ? null : (
        <SessionDoubt.Provider value={doubt}><Fragment key={visitor}>{children(session, refused)}</Fragment></SessionDoubt.Provider>
      )}</div>
      {legal === "OWED" ? (
        <LegalAcceptGate catalog={catalog}>
          <AcceptCleared onCleared={() => setLegal("CLEAR")} />
        </LegalAcceptGate>
      ) : null}
    </>
  );
}
