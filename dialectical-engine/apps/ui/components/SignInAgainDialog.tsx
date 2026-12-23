"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { clearStoredSupportConversation } from "@/components/support/conversation";
import { I, Note, Spinner, Tile } from "@/components/ui/kit";
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from "@/lib/consumerWebAuthn";
import { contractClient } from "@/lib/contractClient";
import { endSession } from "@/lib/endSession";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInWithPasskey, type PasskeySignInClient } from "@/lib/passkeySignIn";
import { closeSignInAgain, leaveToOtherAccount, lookWhoIsSignedIn, signInMadeHere, type SignInAgainStep, type SignInAgainView } from "@/lib/signInAgain";
import { signInHrefHere } from "@/lib/signInWayBack";

export type SignInAgainDialogClient = PasskeySignInClient & Pick<ContractClient, "logout">;

/** Loads this page again for whoever is signed in now, without the "Leave site?" that would speak of the other person's words. */
function loadAnew(): void {
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.reload();
}

const passkeysHere = (): boolean => typeof PublicKeyCredential !== "undefined";

/**
 * The dialog of lib/signInAgain.ts, over the page and at the end of its body (a card that moves would hold it inside itself). The passkey is
 * one press and the device's own check, right here; the browser's window never opens by itself. Beside it, and alone for an account with no
 * passkey or a browser that has none, is the sign-in page in a new tab: this page waits, and goes on when the sign-in is made there.
 *
 * With another account signed in nothing of the page is drawn. "Sign out" signs that account out and asks again; closing leaves the page to
 * it, loaded anew.
 */
export function SignInAgainDialog({ view, catalog, client = contractClient, browser: provided, canUsePasskeys = passkeysHere, load = loadAnew }: Readonly<{
  view: SignInAgainView; catalog: MessageCatalog; client?: SignInAgainDialogClient; browser?: ConsumerWebAuthnBrowser;
  canUsePasskeys?: () => boolean; load?: () => void;
}>) {
  const { step } = view;
  const titleId = useId();
  const textId = useId();
  const dialog = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const [browser] = useState(() => provided ?? createConsumerWebAuthnBrowser());
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<"PASSKEY" | "SIGN_OUT" | null>(null);
  const flight = useRef(false);
  const leaving = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      browser.cancel();
    };
  }, [browser]);

  const close = (): void => {
    if (leaving.current) return;
    if (step !== "OTHER_ACCOUNT") {
      closeSignInAgain();
      return;
    }
    leaving.current = true;
    leaveToOtherAccount();
    load();
  };
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: title, onClose: close, ...(view.returnFocus === undefined ? {} : { returnFocusRef: view.returnFocus }) });
  // The button pressed is replaced with the step it led to: focus starts again at the dialog's title.
  const before = useRef<SignInAgainStep>(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    setFailed(null);
    title.current?.focus();
  }, [step]);

  const signIn = async (): Promise<void> => {
    if (flight.current) return;
    flight.current = true;
    setChecking(true);
    setFailed(null);
    let sent = false;
    try {
      await signInWithPasskey({ client, browser, sent: () => { sent = true; }, made: signInMadeHere });
    } catch (failure) {
      if (sent && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) {
        // The answer was lost, not refused: the sign-in may have been made, for this account or another, and the server says which.
        clearStoredSupportConversation();
        lookWhoIsSignedIn();
      }
      if (live.current) setFailed("PASSKEY");
    } finally {
      flight.current = false;
      if (live.current) setChecking(false);
    }
  };
  /** Signs the other account out, and nothing else: the look its announcement brings then shows the ways to sign in. */
  const signOut = (): void => {
    setFailed(null);
    void endSession(client, { redirectTo: null }).catch(() => { if (live.current) setFailed("SIGN_OUT"); });
  };

  const withPasskey = step === "SIGNED_OUT" && view.mayHavePasskey && canUsePasskeys();
  return createPortal((
    <div className="scrim pd-scrim" data-sign-in-again-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}
        data-sign-in-again={step}>
        <div className="row g12 v4MakePublicHead">
          <Tile icon="user" kind="ask" />
          <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={titleId}>{t(catalog, "v4.signInAgain.title")}</h2>
        </div>
        <div id={textId}>
          {step === "SIGNED_OUT" ? <p className="sm t2">{t(catalog, "v4.signInAgain.text")} {t(catalog, `v4.signInAgain.after.${view.purpose}`)}</p>
            : step === "OTHER_ACCOUNT" ? <Note kind="ask" role="alert">{t(catalog, "v4.signInAgain.otherAccount")}</Note>
              : <Note kind="tell" role="status">{t(catalog, "v4.signInAgain.pressAgain")}</Note>}
        </div>
        {/* In the page before it says anything, so a screen reader hears it. */}
        <div role="alert" data-sign-in-again-failed="">
          {failed === null ? null : <Note kind="bad">{t(catalog, failed === "SIGN_OUT" ? "v4.signInAgain.signOutFailed" : "auth.passkey.cancelled")}</Note>}
        </div>
        {step === "SIGNED_OUT" ? (
          <div className="stack g12">
            {withPasskey ? (
              // Never switched off while the device checks, so it keeps the focus; a second press does nothing.
              <button type="button" className="btn wide" aria-disabled={checking || undefined} aria-busy={checking || undefined}
                onClick={() => { void signIn(); }} data-sign-in-again-passkey="">
                {checking ? <Spinner /> : <I.key />}<span>{t(catalog, checking ? "auth.login.checking" : "auth.passkey.signIn")}</span>
              </button>
            ) : null}
            <a className={withPasskey ? "link sm" : "btn wide"} href={signInHrefHere()} target="_blank" rel="noopener" data-sign-in-again-page="">
              {t(catalog, "v4.digCheck.signIn")}</a>
          </div>
        ) : null}
        <div className="row end g8">
          <button type="button" className={step === "PRESS_AGAIN" ? "btn" : "btn out"} onClick={close} data-sign-in-again-close="">
            {t(catalog, step === "SIGNED_OUT" ? "v4.makePublic.cancel" : "v4.dig.close")}</button>
          {step === "OTHER_ACCOUNT"
            ? <button type="button" className="btn" onClick={signOut} data-sign-in-again-sign-out="">{t(catalog, "v4.header.menu.signOut")}</button> : null}
        </div>
      </div>
    </div>
  ), document.body);
}
