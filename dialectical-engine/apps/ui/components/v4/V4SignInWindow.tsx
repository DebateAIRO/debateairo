"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ContractClient } from "@debateai/contract";
import { holdCodesCard, oweCodesCard } from "@/lib/codesCardLater";
import { contractClient } from "@/lib/contractClient";
import { endSession, type EndSessionClient } from "@/lib/endSession";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInHrefHere } from "@/lib/signInWayBack";
import {
  answerSignInWindows, closeSignInWindow, goesByItself, openSignInWindow, signInHasEnded, SIGN_IN_WINDOW_NAME, whoIsSignedIn
} from "@/lib/signInWindow";
import { SecurityConfirmation, type SecurityConfirmationClient, type SecurityConfirmationProps } from "@/components/auth/SecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { onConversationReset, scheduleRecheck } from "@/components/support/sessionChange";
import { Note, Tile } from "@/components/ui/kit";

/*
 * A request whose sign-in ended: a dialog over the page asks the person to sign in, the site's own sign-in page opens in a small window
 * (lib/signInWindow.ts), and once the same account is signed in the dialog closes and the request goes on by itself. The page is never left,
 * so everything typed on it stays. With another account nothing is sent: the dialog says whose page this is, and offers to sign that account
 * out. The page goes on by what the server says, whether or not the small window has closed.
 */

/**
 * How the asking ended: signed in with the page's own account, and the request may go; signed in, but the person presses again (too long
 * after the press, or the page's account is not known); or the person closed the dialog.
 */
export type SignInAnswer = "GO_ON" | "PRESS_AGAIN" | "CLOSED";

export type SignInAgain = Readonly<{
  /**
   * Asks for the sign-in, for a press made at `pressedAtMs`. GO_ON at once, with no dialog, when the page's own account already is signed in
   * (another tab signed in). Never rejects. Asked twice at once, it is one dialog, with the first press's time.
   */
  ask: (pressedAtMs?: number) => Promise<SignInAnswer>;
  /**
   * Sends `request`; when its sign-in has ended, asks, and sends it once more after the sign-in, never a third time. Only for a request the
   * API refuses before its own work, and that holds nothing of the ended sign-in (a confirmation's grant belongs to its session).
   */
  run: <T>(request: () => Promise<T>) => Promise<T>;
  /** The dialog, for the caller to put anywhere in what it draws (null while nothing is asked). */
  dialog: ReactNode;
}>;

type SessionClient = EndSessionClient & Pick<ContractClient, "readSession">;

/**
 * `page`: what the page shows (a debate's id): the account signed in as it opens is the one it belongs to. `busy`: the request the person
 * pressed is still being made, so nothing else opens over it.
 */
export function useSignInAgain({ page, busy, catalog, returnFocusRef, sessionClient = contractClient }: Readonly<{
  page: string; busy: boolean; catalog: MessageCatalog; returnFocusRef?: RefObject<HTMLElement | null>; sessionClient?: SessionClient;
}>): SignInAgain {
  const [shown, setShown] = useState<"SIGNED_OUT" | "OTHER_ACCOUNT" | null>(null);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const waiting = useRef<Readonly<{ promise: Promise<SignInAnswer>; pressedAtMs: number; answer: (how: SignInAnswer) => void }> | null>(null);
  const small = useRef<Window | null>(null);
  /** "Sign in" was pressed in this dialog, so a small window may be this page's. */
  const pressed = useRef(false);
  /** The small window closed itself signed in, before the sign-in page could show the recovery-codes card. */
  const cardCut = useRef(false);

  const pageAccount = useRef<string | null>(null);
  useEffect(() => {
    let here = true;
    pageAccount.current = null;
    void Promise.resolve().then(() => sessionClient.readSession())
      .then((session) => { if (here) pageAccount.current = session.asker_id; }, () => undefined);
    return () => { here = false; };
  }, [page, sessionClient]);
  const lookNow = useCallback(() => whoIsSignedIn(() => sessionClient.readSession(), pageAccount.current), [sessionClient]);

  const forgetWindow = useCallback((): void => {
    closeSignInWindow(small.current);
    small.current = null;
    pressed.current = false;
    cardCut.current = false;
  }, []);
  const finish = useCallback((how: SignInAnswer): void => {
    const asked = waiting.current;
    if (asked === null) return;
    waiting.current = null;
    if (how !== "CLOSED" && cardCut.current) oweCodesCard();
    forgetWindow();
    setShown(null);
    setSignOutFailed(false);
    asked.answer(how);
  }, [forgetWindow]);
  useEffect(() => () => finish("CLOSED"), [finish]);
  /** The page's own account is signed in (or somebody is, on a page whose account is not known): the dialog has nothing left to ask. */
  const signedIn = useCallback((who: "SAME" | "SOMEBODY"): void => {
    finish(who === "SAME" && waiting.current !== null && goesByItself(waiting.current.pressedAtMs) ? "GO_ON" : "PRESS_AGAIN");
  }, [finish]);

  const ask = useCallback((pressedAtMs: number = Date.now()): Promise<SignInAnswer> => {
    if (waiting.current !== null) return waiting.current.promise;
    let answer: (how: SignInAnswer) => void = () => undefined;
    const promise = new Promise<SignInAnswer>((resolve) => { answer = resolve; });
    waiting.current = { promise, pressedAtMs, answer };
    void lookNow().then((who) => {
      if (waiting.current?.promise !== promise) return;
      if (who === "SAME" || who === "SOMEBODY") signedIn(who);
      else setShown(who === "OTHER" ? "OTHER_ACCOUNT" : "SIGNED_OUT");
    });
    return promise;
  }, [lookNow, signedIn]);

  const run = useCallback(async <T,>(request: () => Promise<T>): Promise<T> => {
    const pressedAtMs = Date.now();
    try {
      return await request();
    } catch (failure) {
      if (!signInHasEnded(failure) || await ask(pressedAtMs) !== "GO_ON") throw failure;
      return request();
    }
  }, [ask]);

  // While the dialog is up: who is signed in is asked again when a sign-in or sign-out is announced (any tab of the site) and when the
  // person comes back to this page; an answer that could not be had is asked for again by itself.
  const open = shown !== null;
  useEffect(() => {
    if (!open) return undefined;
    let over = false;
    let tries = 0;
    let stopRecheck: () => void = () => undefined;
    const look = (): void => {
      stopRecheck();
      void lookNow().then((who) => {
        if (over) return;
        // A sign-in window that went to Google stays open, and says to go back to this page only if this page goes on.
        if (who === "SAME" || who === "SOMEBODY" || who === "OTHER") windows.decided(who === "SAME");
        if (who === "SAME" || who === "SOMEBODY") signedIn(who);
        else if (who === "OTHER") {
          forgetWindow();
          setShown("OTHER_ACCOUNT");
        } else if (who === "NOBODY") {
          setSignOutFailed(false);
          setShown("SIGNED_OUT");
        } else {
          stopRecheck();
          stopRecheck = scheduleRecheck(look, tries);
          tries += 1;
        }
      });
    };
    const onVisible = (): void => { if (document.visibilityState === "visible") look(); };
    const windows = answerSignInWindows(() => pressed.current, () => { if (pressed.current) cardCut.current = true; });
    const stopHearing = onConversationReset((reason) => { if (reason === "session-change") look(); });
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      over = true;
      stopRecheck();
      windows.stop();
      stopHearing();
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [open, lookNow, signedIn, forgetWindow]);

  // The recovery-codes card that a closed window owes waits until the dialog is gone and the request has finished.
  const holdsCard = open || busy;
  useEffect(() => (holdsCard ? holdCodesCard() : undefined), [holdsCard]);

  /** The press: the small window opens in it. A browser that refuses the window follows the link instead, into a new tab. */
  const signIn = (event: MouseEvent<HTMLAnchorElement>): void => {
    pressed.current = true;
    const opened = openSignInWindow();
    if (opened === null) return;
    event.preventDefault();
    small.current = opened;
    opened.focus();
  };
  /** Signs the other account out, and nothing else: the look its announcement brings then shows the ordinary sign-in dialog. */
  const signOut = (): void => {
    setSignOutFailed(false);
    void endSession(sessionClient, { redirectTo: null }).catch(() => { setSignOutFailed(true); });
  };

  return {
    ask, run,
    dialog: shown === null ? null
      : <SignInDialog other={shown === "OTHER_ACCOUNT"} signOutFailed={signOutFailed} catalog={catalog} returnFocusRef={returnFocusRef}
        onSignIn={signIn} onSignOut={signOut} onClose={() => finish("CLOSED")} />
  };
}

function SignInDialog({ other, signOutFailed, catalog, returnFocusRef, onSignIn, onSignOut, onClose }: Readonly<{
  other: boolean; signOutFailed: boolean; catalog: MessageCatalog; returnFocusRef?: RefObject<HTMLElement | null> | undefined;
  onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void; onSignOut: () => void; onClose: () => void;
}>) {
  const titleId = useId();
  const textId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: title, onClose, returnFocusRef });
  // The button pressed is replaced with the step it led to: focus starts again at the dialog's title.
  const step = useRef(other);
  useEffect(() => {
    if (step.current === other) return;
    step.current = other;
    title.current?.focus();
  }, [other]);
  // Drawn at the end of the page's body, over everything: a card that moves (the dig's form is in one) would hold the dialog inside itself.
  return createPortal((
    <div className="scrim pd-scrim" data-sign-in-window-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}
        data-sign-in-window={other ? "OTHER_ACCOUNT" : "SIGNED_OUT"}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon="user" kind="ask" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{t(catalog, "v4.signInWindow.title")}</h2>
        </div>
        <div id={textId}>
          {other ? <Note kind="ask" role="alert">{t(catalog, "v4.signInWindow.otherAccount")}</Note>
            : <p className="sm t2">{t(catalog, "v4.signInWindow.text")}</p>}
        </div>
        {signOutFailed ? <div data-sign-in-window-sign-out-failed=""><Note kind="bad" role="alert">{t(catalog, "v4.signInWindow.signOutFailed")}</Note></div> : null}
        <div className="row end g8">
          <button type="button" className="btn out" onClick={onClose} data-sign-in-window-close="">{t(catalog, "v4.makePublic.cancel")}</button>
          {other
            ? <button type="button" className="btn" onClick={onSignOut} data-sign-in-window-sign-out="">{t(catalog, "v4.header.menu.signOut")}</button>
            : <a className="btn" href={signInHrefHere()} target={SIGN_IN_WINDOW_NAME} onClick={onSignIn} data-sign-in-window-open="">
              {t(catalog, "v4.debate.signIn")}</a>}
        </div>
      </div>
    </div>
  ), document.body);
}

/** The confirmation's requests that only begin or read something: sent once more after the sign-in. */
const BEGINNINGS = ["authMethods", "beginPasskeyStepUp", "beginSocialStepUp", "sendEmailConfirmCode"] as const;
/** The ones that carry a proof made for the sign-in that ended (a used code, another session's challenge): the confirmation starts afresh. */
const PROOFS = ["stepUp", "completePasskeyStepUp", "completeEmailConfirmCode"] as const;

type AnyRequest = (...input: unknown[]) => Promise<unknown>;

/**
 * The security check of an action on a page that is never left: a sign-in that ended during it opens the sign-in window, and the check goes
 * on after it. `ranOut`: the confirmation given before was over its five minutes, said above the check. Closing the window is `onCancel`.
 */
export function SignedInSecurityConfirmation({ signIn, ranOut = false, v4Catalog, client = contractClient, onCancel, ...check }:
  Omit<SecurityConfirmationProps, "onError" | "onCancel"> & Readonly<{
    signIn: SignInAgain; ranOut?: boolean; v4Catalog: MessageCatalog; onCancel: () => void;
  }>) {
  const [round, setRound] = useState(0);
  const now = useRef({ ask: signIn.ask, onCancel });
  now.current = { ask: signIn.ask, onCancel };
  const asking = useMemo<SecurityConfirmationClient>(() => {
    const held = client as Readonly<Record<string, AnyRequest | undefined>>;
    const wrapped: Record<string, AnyRequest> = {};
    if (held.readAccountEmail !== undefined) wrapped.readAccountEmail = held.readAccountEmail;
    for (const name of [...BEGINNINGS, ...PROOFS]) {
      const request = held[name];
      if (request === undefined) continue;
      wrapped[name] = async (...input) => {
        const pressedAtMs = Date.now();
        try {
          return await request(...input);
        } catch (failure) {
          if (!signInHasEnded(failure)) throw failure;
          if (await now.current.ask(pressedAtMs) !== "GO_ON") {
            now.current.onCancel();
            throw failure;
          }
          if ((BEGINNINGS as readonly string[]).includes(name)) return request(...input);
          setRound((count) => count + 1);
          throw failure;
        }
      };
    }
    return wrapped as SecurityConfirmationClient;
  }, [client]);
  return (
    <>
      {ranOut ? <div data-confirmation-ran-out=""><Note kind="ask" role="status">{t(v4Catalog, "v4.signInWindow.confirmationRanOut")}</Note></div> : null}
      <SecurityConfirmation key={round} {...check} client={asking} onCancel={onCancel} />
    </>
  );
}
