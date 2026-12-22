"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { contractClient } from "@/lib/contractClient";
import { endSession, type EndSessionClient } from "@/lib/endSession";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInHrefHere } from "@/lib/signInWayBack";
import {
  answerSignInWindows, closeSignInWindow, openEmptySignInWindow, openSignInWindow, sendToSignIn, signInHasEnded, SIGN_IN_WINDOW_NAME, whoIsSignedIn
} from "@/lib/signInWindow";
import { SecurityConfirmation, type SecurityConfirmationClient, type SecurityConfirmationProps } from "@/components/auth/SecurityConfirmation";
import { useHideOutside } from "@/components/dialogSurface";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { onConversationReset, scheduleRecheck } from "@/components/support/sessionChange";
import { Note, Tile } from "@/components/ui/kit";

/*
 * A request whose sign-in ended: a dialog over the page asks the person to sign in, the site's own sign-in page opens in a small window
 * (lib/signInWindow.ts), and once the same account is signed in the dialog closes and the request goes on by itself. The page is never left,
 * so everything typed on it stays. With another account nothing is sent, and the dialog says whose page this is.
 */

export type SignInAgain = Readonly<{
  /**
   * Asks for the sign-in, and answers true once the server says the page's own account is signed in here (at once, with no dialog, when it
   * already is: another tab signed in), or false when the person closed the dialog. Never rejects. Asked twice at once, it is one dialog.
   */
  ask: () => Promise<boolean>;
  /**
   * Sends `request`; when its sign-in has ended, asks, and sends it once more after the sign-in, never a third time. Only for a request the
   * API refuses before its own work, and that holds nothing of the ended sign-in (a confirmation's grant belongs to its session).
   */
  run: <T>(request: () => Promise<T>) => Promise<T>;
  /** The dialog, for the caller to put anywhere in what it draws (null while nothing is asked). */
  dialog: ReactNode;
}>;

/**
 * `ownRead`: a read the server answers only to the account this page belongs to, and 404 to every other: it decides whether the account that
 * signed in is the page's.
 */
export function useSignInAgain({ ownRead, catalog, returnFocusRef, sessionClient = contractClient }: Readonly<{
  ownRead: () => Promise<unknown>; catalog: MessageCatalog; returnFocusRef?: RefObject<HTMLElement | null>; sessionClient?: EndSessionClient;
}>): SignInAgain {
  const [shown, setShown] = useState<"SIGNED_OUT" | "OTHER_ACCOUNT" | null>(null);
  const waiting = useRef<Readonly<{ promise: Promise<boolean>; answer: (same: boolean) => void }> | null>(null);
  const small = useRef<Window | null>(null);
  const read = useRef(ownRead);
  read.current = ownRead;

  const finish = useCallback((same: boolean): void => {
    const asked = waiting.current;
    if (asked === null) return;
    waiting.current = null;
    closeSignInWindow(small.current);
    small.current = null;
    setShown(null);
    asked.answer(same);
  }, []);
  useEffect(() => () => finish(false), [finish]);

  const ask = useCallback((): Promise<boolean> => {
    if (waiting.current !== null) return waiting.current.promise;
    let answer: (same: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((resolve) => { answer = resolve; });
    waiting.current = { promise, answer };
    void whoIsSignedIn(() => read.current()).then((who) => {
      if (waiting.current?.promise !== promise) return;
      if (who === "SAME") finish(true);
      else setShown(who === "OTHER" ? "OTHER_ACCOUNT" : "SIGNED_OUT");
    });
    return promise;
  }, [finish]);

  const run = useCallback(async <T,>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (failure) {
      if (!signInHasEnded(failure) || !(await ask())) throw failure;
      return request();
    }
  }, [ask]);

  // While the dialog is up: who is signed in is asked again when a sign-in is announced (any tab of the site) and when the person comes
  // back to this page; an answer that could not be had is asked for again by itself.
  const open = shown !== null;
  useEffect(() => {
    if (!open) return undefined;
    let over = false;
    let tries = 0;
    let stopRecheck: () => void = () => undefined;
    const look = (): void => {
      stopRecheck();
      void whoIsSignedIn(() => read.current()).then((who) => {
        if (over) return;
        if (who === "SAME") finish(true);
        else if (who === "OTHER") {
          closeSignInWindow(small.current);
          setShown("OTHER_ACCOUNT");
        } else if (who === "UNKNOWN") {
          stopRecheck();
          stopRecheck = scheduleRecheck(look, tries);
          tries += 1;
        }
      });
    };
    const onVisible = (): void => { if (document.visibilityState === "visible") look(); };
    const stopAnswering = answerSignInWindows();
    const stopHearing = onConversationReset((reason) => { if (reason === "session-change") look(); });
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      over = true;
      stopRecheck();
      stopAnswering();
      stopHearing();
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [open, finish]);

  /** The press: the small window opens in it. A browser that refuses the window follows the link instead, into a new tab. */
  const signIn = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (shown === "OTHER_ACCOUNT") {
      // The sign-in page sends a signed-in person on, so the other account is signed out here first; signing in replaces it either way.
      event.preventDefault();
      const opened = openEmptySignInWindow();
      small.current = opened;
      void endSession(sessionClient, { redirectTo: null }).then(() => {
        // With no window (the browser refused it), the next press is the plain link's.
        setShown((now) => (now === null ? null : "SIGNED_OUT"));
        if (opened !== null) sendToSignIn(opened);
      }, () => closeSignInWindow(opened));
      return;
    }
    const opened = openSignInWindow();
    if (opened === null) return;
    event.preventDefault();
    small.current = opened;
    opened.focus();
  };

  return {
    ask, run,
    dialog: shown === null ? null
      : <SignInDialog other={shown === "OTHER_ACCOUNT"} catalog={catalog} returnFocusRef={returnFocusRef} onSignIn={signIn} onClose={() => finish(false)} />
  };
}

function SignInDialog({ other, catalog, returnFocusRef, onSignIn, onClose }: Readonly<{
  other: boolean; catalog: MessageCatalog; returnFocusRef?: RefObject<HTMLElement | null> | undefined;
  onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void; onClose: () => void;
}>) {
  const titleId = useId();
  const textId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: title, onClose, returnFocusRef });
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
        <div className="row end g8">
          <button type="button" className="btn out" onClick={onClose} data-sign-in-window-close="">{t(catalog, "v4.makePublic.cancel")}</button>
          <a className="btn" href={signInHrefHere()} target={SIGN_IN_WINDOW_NAME} rel="opener" onClick={onSignIn} data-sign-in-window-open="">
            {t(catalog, "v4.debate.signIn")}</a>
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
        try {
          return await request(...input);
        } catch (failure) {
          if (!signInHasEnded(failure)) throw failure;
          if (!(await now.current.ask())) {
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
