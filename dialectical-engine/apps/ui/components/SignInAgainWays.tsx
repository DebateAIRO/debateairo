"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ContractHttpError, type AuthenticationResponse, type ContractClient } from "@debateai/contract";
import { CodeForm, EmailCodeChoice, EmailedCode, OtherCodes, PasskeyChoice, PasswordForm, SignInEnded } from "@/components/auth/SignInStepParts";
import {
  signInRefusalText, usePasskeyStep, usePasswordStep, useSecondStep, useSignInRun, type PasskeyStepClient, type SecondStepClient, type SignInRefusal
} from "@/components/auth/signInSteps";
import { clearStoredSupportConversation } from "@/components/support/conversation";
import { announceSessionChange } from "@/components/support/sessionChange";
import { I, Note, Spinner, Tile, type IconName, type TileKind } from "@/components/ui/kit";
import type { ConsumerWebAuthnBrowser } from "@/lib/consumerWebAuthn";
import { heldSessionCookie } from "@/lib/contractClient";
import { shortEmail } from "@/lib/emailShape";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { endLateSignIn, hearSignIns, keepLateSignIn, type LateSignIn } from "@/lib/lateSignIn";
import { sessionNamed } from "@/lib/pageAccount";
import { dialogOfNow, leaveToSignIn, lookWhoIsSignedIn, sayStillSignedIn, signInMadeHere, type SignInAgainView } from "@/lib/signInAgain";
import { signInHrefHere } from "@/lib/signInWayBack";
import { documentNonce } from "@/lib/turnstile";

export type SignInAgainWaysClient = Pick<ContractClient, "beginLogin"> & Partial<Pick<ContractClient, "beginSocialLogin">> & PasskeyStepClient & SecondStepClient;

/** How long the dialog says it is checking after a sign-in was made; a browser that did not keep it is asked again. */
const CHECKS_FOR_MS = 10_000;

/** The page, the other tabs and the top bar, which heard a sign-out made in the dialog, ask anew who is signed in. */
function tellOfSignIn(): void {
  announceSessionChange();
  window.dispatchEvent(new Event("debateai:session-changed"));
}

/** A sign-in was made and stays: the help chat of before goes, and everybody hears of it. */
function tellItStays(): void {
  clearStoredSupportConversation();
  tellOfSignIn();
}

/** What a cancelled sign-in's own step is told: no sign-in, as for one the site refused. */
const cancelled = (): ContractHttpError => new ContractHttpError("SESSION_REQUIRED", 401, "The dialog was closed", "SESSION_REQUIRED");

/**
 * One request whose answer can be the sign-in itself, with the site told of it as the answer arrives. One that arrives after the person closed
 * the dialog is ended again instead (lib/lateSignIn.ts). `ticked`: whether this one also asks to remember the device.
 */
function told<Input extends unknown[], Answer extends object>(ask: (...input: Input) => Promise<Answer>, ticked: (input: Input) => boolean = () => false): (...input: Input) => Promise<Answer> {
  return async (...input) => {
    const dialog = dialogOfNow();
    const before = heldSessionCookie();
    const others = hearSignIns();
    const endIt = (late: LateSignIn): Promise<void> => endLateSignIn(late, () => {
      tellItStays();
      return sayStillSignedIn(dialog.returnFocus);
    });
    try {
      const answer = await ask(...input).catch(async (failure: unknown) => {
        if (failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500) throw failure;
        // A browser that holds a session took the sign-in, whatever became of its answer: the page and the other tabs are told, dialog or not, and
        // the help chat goes. One that holds none signed nobody in, so the person's own chat stays, as on the sign-in page.
        const held = heldSessionCookie();
        if (held === null) lookWhoIsSignedIn();
        else if (!dialog.closed()) tellItStays();
        // Another than before, and nobody was heard to sign in: it is this one's.
        else if (held !== before && !others.heard(held)) await endIt({ code: held, session: null, remembered: ticked(input) });
        throw failure;
      });
      if (!("status" in answer) || answer.status !== "authenticated") return answer;
      const { csrf_token: code, session } = answer as unknown as AuthenticationResponse;
      if (!dialog.closed()) {
        // It names the account, so nobody can close the dialog over a page that is not theirs before the server is asked. Only while the browser
        // still holds this very sign-in: somebody may have signed in in another tab since.
        if (heldSessionCookie() === code) sessionNamed(code, session.asker_id);
        signInMadeHere();
        tellItStays();
        return answer;
      }
      const late: LateSignIn = { code, session, remembered: ticked(input) };
      // Somebody heard while the browser held this very sign-in is this one, not a sign-in the person made elsewhere.
      if (heldSessionCookie() === code && !others.heard(code) && await others.account() === session.asker_id) {
        await keepLateSignIn(late);
        tellItStays();
      } else await endIt(late);
      throw cancelled();
    } finally {
      others.stop();
    }
  };
}

/**
 * The same requests, with the site told of a sign-in as its answer arrives. An answer that was lost, not refused, may be a sign-in as well, and
 * the server says whether it is.
 *
 * Each is named, never copied over with `...client`: the site's own client (lib/contractClient.ts) is a stand-in without members to copy.
 */
function tellingTheSite(client: SignInAgainWaysClient): SignInAgainWaysClient {
  const { beginPasskeyLogin, completePasskeyLogin, sendEmailSignInCode, completeEmailSignInCode } = client;
  return {
    beginLogin: told((...input: Parameters<ContractClient["beginLogin"]>) => client.beginLogin(...input)),
    completeLogin: told((...input: Parameters<ContractClient["completeLogin"]>) => client.completeLogin(...input), ([, , remember]) => remember === true),
    ...(beginPasskeyLogin === undefined ? {} : { beginPasskeyLogin }),
    ...(completePasskeyLogin === undefined ? {} : { completePasskeyLogin: told(completePasskeyLogin) }),
    ...(sendEmailSignInCode === undefined ? {} : { sendEmailSignInCode }),
    ...(completeEmailSignInCode === undefined ? {} : { completeEmailSignInCode: told(completeEmailSignInCode, ([, , remember]) => remember === true) })
  };
}

/** The sign-in page's sentence for a refusal, but for the two it puts down to a wrong password, which here are said as what they are. */
function refusalText(catalog: MessageCatalog, refusal: SignInRefusal): string {
  return refusal === "password-tries" ? t(catalog, "auth.login.tooManyAttempts")
    : refusal === "sign-in-failed" ? t(catalog, "auth.lockout.failed")
      : signInRefusalText(catalog, refusal);
}

export function DialogHead({ icon, kind, id, title, children }: Readonly<{
  icon: IconName; kind: TileKind; id: string; title: RefObject<HTMLHeadingElement | null>; children: string;
}>) {
  return (
    <div className="row g12 v4MakePublicHead">
      <Tile icon={icon} kind={kind} />
      <h2 ref={title} tabIndex={-1} className="h-sec grow v4MakePublicTitle" id={id}>{children}</h2>
    </div>
  );
}

/**
 * The ways to sign in again inside the dialog, put together from the sign-in page's own steps (components/auth/signInSteps.ts), so each asks
 * the site what it asks there, and is refused and locked out the same: the passkey first where the account has one, the password, then the
 * second step. The account is the page's, so its address is shown shortened and not asked for; without a known address the form has its email box.
 *
 * Everything typed lives in this part alone. It leaves the page with the dialog and with every other step of it, and the password is emptied
 * on the way back to the passkey too.
 *
 * An account without a password or a passkey signs in with Google: the same tab goes there and comes back to this page as it was
 * (lib/signInTrip.ts). Where the page could not be put back, or Google cannot be reached, the sign-in page opens in a new tab and this page
 * waits for it.
 */
export function SignInAgainWays({ view, catalog, client: given, browser, passkeysHere, botCheckSiteKey, titleId, textId, title, start, leave, onClose }: Readonly<{
  view: SignInAgainView; catalog: MessageCatalog; client: SignInAgainWaysClient; browser?: ConsumerWebAuthnBrowser; passkeysHere: boolean; botCheckSiteKey: string;
  titleId: string; textId: string; title: RefObject<HTMLHeadingElement | null>;
  /** Where the dialog puts the focus as it opens: the first field where there is one, else its title. */
  start: RefObject<HTMLElement | null>; leave: (address: string) => void; onClose: () => void;
}>) {
  const { locale } = useChromeI18n();
  const client = useMemo(() => tellingTheSite(given), [given]);
  const turnstile = useMemo(() => (botCheckSiteKey === "" ? undefined : { siteKey: botCheckSiteKey, nonce: documentNonce() }), [botCheckSiteKey]);
  const run = useSignInRun({ client, ...(browser === undefined ? {} : { browser }) });
  // Signed in: the server is being asked who it is, and the dialog closes, or says what is next, on its answer.
  const [made, setMade] = useState(false);
  useEffect(() => {
    if (!made) return undefined;
    const timer = setTimeout(() => setMade(false), CHECKS_FOR_MS);
    return () => clearTimeout(timer);
  }, [made]);
  const finish = (): void => {
    run.end();
    second.clear();
    password.clearPassword();
    setMade(true);
  };
  const password = usePasswordStep(run, { client, catalog, locale, ...(turnstile === undefined ? {} : { turnstile }), finish, secondStep: (answer) => second.begin(answer) });
  const address = shortEmail(password.email);
  const second = useSecondStep(run, { client, catalog, address, finish });
  const passkey = usePasskeyStep(run, { client, finish, continuation: second.continuation });

  const withPasskey = view.mayHavePasskey && passkeysHere;
  const withPassword = view.password !== false;
  const [passwordChosen, setPasswordChosen] = useState(false);
  // The address may have changed since the page read it, which the site never tells apart from a wrong password: after a refusal it can be typed.
  const [refusedOnce, setRefusedOnce] = useState(false);
  const [otherEmail, setOtherEmail] = useState(false);
  const known = otherEmail ? null : view.email;
  const stage = made ? "made" : second.continuation !== null ? (second.signInEnded ? "ended" : second.emailOpen ? "email" : `code:${second.method}`)
    : withPassword && (!withPasskey || passwordChosen) ? "password" : "ways";

  const box = useRef<HTMLDivElement | null>(null);
  const passkeyButton = useRef<HTMLButtonElement | null>(null);
  const startAgain = useRef<HTMLButtonElement | null>(null);
  const firstField = (): HTMLElement | null => box.current?.querySelector<HTMLElement>("[name=email]:not([readonly]), [name=password]") ?? null;
  const place = (): HTMLElement | null => (stage === "password" ? firstField() : stage === "ways" ? passkeyButton.current : stage === "ended" ? startAgain.current
    : stage === "made" ? null : run.codeField.current) ?? title.current;
  // Before the dialog itself places the focus.
  useLayoutEffect(() => {
    start.current = stage === "password" ? firstField() : null;
    return () => { start.current = null; };
  }, []);
  // Each step takes the pressed control away, and a check switches the fields off: the focus never stays on nothing.
  const now = `${stage}:${otherEmail}`;
  const before = useRef(now);
  useEffect(() => {
    if (before.current === now) return;
    before.current = now;
    place()?.focus();
  }, [now]);
  useEffect(() => {
    if (run.busy || run.refusal === null) return;
    if (run.refusal === "credentials") setRefusedOnce(true);
    if (stage === "password") box.current?.querySelector<HTMLElement>("[name=password]")?.focus();
    else if (document.activeElement === null || document.activeElement === document.body) place()?.focus();
  }, [run.busy, run.refusal]);

  // What does not go on by itself is not promised: the person is told once they are signed in that they press again.
  const signedOut = t(catalog, "v4.signInAgain.text");
  const after = view.goesOn ? t(catalog, `v4.signInAgain.after.${view.purpose}`) : null;
  const page = (className: string) => (
    <a className={className} href={signInHrefHere()} target="_blank" rel="noopener" data-sign-in-again-page="">{t(catalog, "v4.digCheck.signIn")}</a>
  );
  // An account with a passkey uses it: this road is for one that has nothing else to sign in with here.
  const [googleFailed, setGoogleFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const googleFlight = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    // Back from Google with the page as it was left: the button is there to be pressed again.
    const here = (): void => { googleFlight.current = false; setLeaving(false); };
    window.addEventListener("pageshow", here);
    return () => {
      live.current = false;
      window.removeEventListener("pageshow", here);
    };
  }, []);
  const byGoogle = view.trip !== null && !withPasskey && !googleFailed && given.beginSocialLogin !== undefined;
  const toGoogle = async (): Promise<void> => {
    if (googleFlight.current) return;
    googleFlight.current = true;
    setLeaving(true);
    // Google is asked nothing about the page; the way back to it stays in this tab.
    const address = await given.beginSocialLogin!("google", { next: "/new" }).then((begun) => begun.authorization_url, () => null);
    // Cancelled while it was asked: the page is not left.
    if (!live.current) return;
    if (address !== null && leaveToSignIn(address, leave)) return;
    googleFlight.current = false;
    setLeaving(false);
    setGoogleFailed(true);
  };
  const google = (className: string) => (
    <button type="button" className={className} aria-disabled={leaving || undefined} aria-busy={leaving || undefined} onClick={() => { void toGoogle(); }}
      data-sign-in-again-google="">
      {leaving ? <Spinner /> : null}<span>{t(catalog, "auth.social.continue", { provider: "Google" })}</span>
    </button>
  );
  const elsewhere = (className: string) => (byGoogle ? google(className) : page(className));
  const toPassword = (): void => {
    // The device's own window may still be open: whatever it answers is dropped.
    run.end();
    run.setRefusal(null);
    setPasswordChosen(true);
  };
  const back = (): void => {
    if (stage !== "password") {
      second.startAgain();
      return;
    }
    password.typePassword("");
    run.setRefusal(null);
    setPasswordChosen(false);
  };
  // Empty: the known address in full would be shown to whoever types one wrong password.
  const askEmail = (): void => {
    password.typeEmail("");
    password.typePassword("");
    run.setRefusal(null);
    setOtherEmail(true);
  };
  const [icon, kind, heading, text]: readonly [IconName, TileKind, string, string] = stage === "email"
    ? ["mail", "tell", t(catalog, "auth.emailCode.title"), t(catalog, "auth.emailCode.sentTo", { email: address })]
    : stage === "ended" ? ["clock", "ask", t(catalog, "auth.login.twoStepVerification"), after ?? signedOut]
      : second.continuation !== null ? ["lock", "tell", t(catalog, "auth.login.twoStepVerification"), after ?? signedOut]
        : ["user", "ask", t(catalog, "v4.signInAgain.title"), stage === "ways" && byGoogle && view.trip?.words === true ? t(catalog, "v4.signInAgain.wordsSafe")
          : after === null ? signedOut : `${signedOut} ${after}`];

  return (
    <>
      <DialogHead icon={icon} kind={kind} id={titleId} title={title}>{heading}</DialogHead>
      <p className="sm t2" id={textId}>{text}</p>
      {/* In the page before it says anything, so a screen reader hears it. */}
      <div role="alert" data-sign-in-again-failed="">
        {run.refusal !== null ? <Note kind="bad">{refusalText(catalog, run.refusal)}</Note>
          : googleFailed ? <Note kind="bad">{t(catalog, "auth.social.unavailable")}</Note> : null}
      </div>
      <div ref={box} className="stack g16" data-sign-in-again-stage={stage.split(":")[0]}>
        {stage === "made" ? <p className="row g8 sm" role="status"><Spinner /><span>{t(catalog, "auth.login.checking")}</span></p>
          : stage === "ended" ? <SignInEnded step={second} catalog={catalog} button={startAgain} />
            : stage === "email" ? <EmailedCode run={run} step={second} catalog={catalog} />
              : second.continuation !== null ? (
                <>
                  {second.offered.includes("passkey") && passkeysHere ? <><PasskeyChoice run={run} step={passkey} catalog={catalog} lead /><hr className="hr" /></> : null}
                  <CodeForm run={run} step={second} catalog={catalog} />
                  <EmailCodeChoice run={run} step={second} catalog={catalog} />
                  <OtherCodes run={run} step={second} catalog={catalog} />
                </>
              ) : stage === "password" ? (
                <>
                  <PasswordForm run={run} step={password} catalog={catalog} {...(known === null ? {} : { address: (
                    // The address in full is for the site and the browser's own list of passwords; on the screen it is shortened.
                    <div className="v4SignInWho">
                      <span className="v4SignInWhoMark" aria-hidden="true">{Array.from(known)[0]?.toLocaleUpperCase(locale)}</span>
                      <span className="v4SignInWhoText" data-sign-in-again-email="">{shortEmail(known)}</span>
                      <input className="sr" type="text" name="email" autoComplete="username" value={known} readOnly tabIndex={-1} aria-hidden="true" />
                    </div>
                  ) })} />
                  {known !== null && refusedOnce ? (
                    <button type="button" className="link sm au-txt" disabled={run.busy} onClick={askEmail} data-sign-in-again-other-email="">{t(catalog, "v4.signInAgain.otherEmail")}</button>
                  ) : null}
                  <a className="link sm" href="/reset-password" target="_blank" rel="noopener" data-sign-in-again-forgot="">
                    {t(catalog, "auth.login.help.passwordLink")} {t(catalog, "v4.common.newTab")}</a>
                  {view.password === null ? elsewhere(byGoogle ? "link sm au-txt" : "link sm") : null}
                </>
              ) : (
                <>
                  {withPasskey ? (
                    // Never switched off while the device checks, so it keeps the focus; a second press does nothing.
                    <button ref={passkeyButton} type="button" className="btn wide" aria-disabled={run.busy || undefined} aria-busy={run.busy || undefined}
                      onClick={() => { void passkey.press(); }} data-sign-in-again-passkey="">
                      {run.busy ? <Spinner /> : <I.key />}<span>{t(catalog, run.busy ? "auth.login.checking" : "auth.passkey.signIn")}</span>
                    </button>
                  ) : null}
                  {view.password === true ? null : elsewhere(withPasskey ? "link sm" : "btn wide")}
                </>
              )}
      </div>
      {second.emailAnnouncement}
      <div className="row between g8">
        {stage === "ways" && withPassword ? (
          <button type="button" className="link sm au-txt" disabled={run.completing} onClick={toPassword} data-sign-in-again-password="">{t(catalog, "v4.signInAgain.usePassword")}</button>
        ) : (stage === "password" && withPasskey) || stage.startsWith("code") ? (
          <button type="button" className="link sm au-txt" disabled={run.busy} onClick={back} data-sign-in-again-back="">{t(catalog, "auth.emailCode.back")}</button>
        ) : <span />}
        <button type="button" className="btn out" onClick={onClose} data-sign-in-again-close="">{t(catalog, "v4.makePublic.cancel")}</button>
      </div>
    </>
  );
}
