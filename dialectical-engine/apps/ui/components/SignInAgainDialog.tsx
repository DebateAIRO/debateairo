"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ContractClient } from "@debateai/contract";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { DialogHead, SignInAgainWays, type SignInAgainWaysClient } from "@/components/SignInAgainWays";
import { Note } from "@/components/ui/kit";
import type { ConsumerWebAuthnBrowser } from "@/lib/consumerWebAuthn";
import { contractClient } from "@/lib/contractClient";
import { endSession } from "@/lib/endSession";
import { loadPageForAnotherPerson } from "@/lib/loadPageAnew";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { DEFAULT_RETURN_PATH } from "@/lib/returnPath";
import { closeSignInAgain, leaveToOtherAccount, type SignInAgainStep, type SignInAgainView } from "@/lib/signInAgain";

export type SignInAgainDialogClient = SignInAgainWaysClient & Pick<ContractClient, "logout">;

const goTo = (address: string): void => window.location.assign(address);
const passkeysHere = (): boolean => typeof PublicKeyCredential !== "undefined";

/**
 * While the dialog is up, the page under it is inert: no key, press, autofill or password manager reaches a field of it. It is set after the
 * dialog has noted where the focus was (a control in an inert part loses it), and taken off before the focus goes back there.
 */
function useInertPage(scrim: RefObject<HTMLElement | null>): void {
  const made = useRef<HTMLElement[]>([]);
  useEffect(() => {
    for (const part of Array.from(document.body.children)) {
      if (part === scrim.current || !(part instanceof HTMLElement) || part.hasAttribute("inert") || part.tagName === "SCRIPT") continue;
      part.setAttribute("inert", "");
      made.current.push(part);
    }
  }, [scrim]);
  useLayoutEffect(() => () => {
    for (const part of made.current) part.removeAttribute("inert");
    made.current = [];
  }, []);
}

/**
 * The dialog of lib/signInAgain.ts, over the page and at the end of its body (a card that moves would hold it inside itself). The person
 * signs in right here (SignInAgainWays.tsx); the browser's passkey window never opens by itself.
 *
 * With another account signed in nothing of the page is drawn. "Sign out" signs that account out and asks again; closing leaves the page to
 * it, loaded anew. On a sign-in page, where that account came back instead of the one whose page was left, "Sign out" leads to the sign-in and
 * closing to that account's own first page.
 */
export function SignInAgainDialog({ view, catalog, client = contractClient, browser, canUsePasskeys = passkeysHere, load = loadPageForAnotherPerson, botCheckSiteKey = "", leave = goTo }: Readonly<{
  view: SignInAgainView; catalog: MessageCatalog; client?: SignInAgainDialogClient; browser?: ConsumerWebAuthnBrowser;
  canUsePasskeys?: () => boolean; load?: () => unknown; botCheckSiteKey?: string; leave?: (address: string) => void;
}>) {
  const { step } = view;
  const titleId = useId();
  const textId = useId();
  const scrim = useRef<HTMLDivElement | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const start = useRef<HTMLElement | null>(null);
  const [first] = useState<RefObject<HTMLElement | null>>(() => ({ get current() { return start.current ?? title.current; } }));
  const [notSignedOut, setNotSignedOut] = useState(false);
  const leaving = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const close = (): void => {
    if (leaving.current) return;
    if (step !== "OTHER_ACCOUNT") {
      // The text box that has the focus is let go of first: the page would otherwise hold on to it, and to the password in it, after it is gone.
      title.current?.focus();
      closeSignInAgain();
      return;
    }
    leaving.current = true;
    if (view.onSignInPage === true) {
      leave(DEFAULT_RETURN_PATH);
      return;
    }
    leaveToOtherAccount();
    load();
  };
  // With another account signed in, leaving loses what is typed on the page: only "Close" does it, never a key pressed by habit.
  const onEscape = step === "OTHER_ACCOUNT" ? (): void => undefined : close;
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: first, onClose: onEscape, ...(view.returnFocus === undefined ? {} : { returnFocusRef: view.returnFocus }) });
  useInertPage(scrim);
  // The button pressed is replaced with the step it led to: focus starts again at that step's first place.
  const before = useRef<SignInAgainStep>(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    setNotSignedOut(false);
    first.current?.focus();
  }, [step]);

  /** Signs the other account out, and nothing else: the look its announcement brings then shows the ways to sign in. */
  const signOut = (): void => {
    setNotSignedOut(false);
    const over = endSession(client, { redirectTo: null });
    void (view.onSignInPage === true ? over.then(() => leave("/login")) : over).catch(() => { if (live.current) setNotSignedOut(true); });
  };

  return createPortal((
    <div ref={scrim} className="scrim pd-scrim" data-sign-in-again-scrim="">
      <div ref={dialog} tabIndex={-1} className="dlg stack g16" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}
        data-sign-in-again={step}>
        {step === "SIGNED_OUT" ? (
          <SignInAgainWays view={view} catalog={catalog} client={client} {...(browser === undefined ? {} : { browser })} passkeysHere={canUsePasskeys()}
            botCheckSiteKey={botCheckSiteKey} leave={leave} titleId={titleId} textId={textId} title={title} start={start} onClose={close} />
        ) : (
          <>
            <DialogHead icon="user" kind="ask" id={titleId} title={title}>{t(catalog, "v4.signInAgain.title")}</DialogHead>
            <div id={textId}>
              {step === "OTHER_ACCOUNT" ? <Note kind="ask" role="alert">{t(catalog, "v4.signInAgain.otherAccount")}</Note>
                : <Note kind="tell" role="status">{t(catalog, "v4.signInAgain.pressAgain")}</Note>}
            </div>
            {/* In the page before it says anything, so a screen reader hears it. */}
            <div role="alert" data-sign-in-again-failed="">
              {notSignedOut ? <Note kind="bad">{t(catalog, "v4.signInAgain.signOutFailed")}</Note> : null}
            </div>
            <div className="row end g8">
              <button type="button" className={step === "PRESS_AGAIN" ? "btn" : "btn out"} onClick={close} data-sign-in-again-close="">{t(catalog, "v4.dig.close")}</button>
              {step === "OTHER_ACCOUNT"
                ? <button type="button" className="btn" onClick={signOut} data-sign-in-again-sign-out="">{t(catalog, "v4.header.menu.signOut")}</button> : null}
            </div>
          </>
        )}
      </div>
    </div>
  ), document.body);
}
