"use client";
import Link from 'next/link';
import { clearStoredSupportConversation } from '@/components/support/conversation';
import { announceSessionChange } from '@/components/support/sessionChange';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ContractClient, AuthenticationResponse, AuthProvidersResponse } from '@debateai/contract';
import { AuthShell } from '@/components/AuthShell';
import { OnceShown } from '@/components/auth/OnceShown';
import { SocialProviderButtons } from '@/components/auth/SocialProviderButtons';
import { VerificationResend } from '@/components/auth/VerificationResend';
import { useStepFocus } from '@/components/auth/timedStep';
import { AuthAlert, RouteRow, questionAndAction } from '@/components/auth/AuthParts';
import { LockoutPrompt, type LockoutPromptClient } from '@/components/auth/LockoutPrompt';
import { PasskeyHereOffer, usePasskeyHereOffer, type PasskeyHereClient } from '@/components/auth/PasskeyHereOffer';
import { signInRefusalText, usePasskeyFromEmailBox, usePasskeyStep, usePasswordStep, useSecondStep, useSignInRun, type PasskeyStepClient, type SecondStepClient, type SignInProof } from '@/components/auth/signInSteps';
import { CodeForm, EmailCodeChoice, EmailedCode, OtherCodes, PasskeyChoice, PasswordForm, SignInEnded } from '@/components/auth/SignInStepParts';
import { Fold } from '@/components/ui/live';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import { ageConfirmationHref, ageConfirmationRequired } from '@/lib/ageConfirmation';
import { contractClient } from '@/lib/contractClient';
import type { ConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { safeReturnPath } from '@/lib/returnPath';
import { goBackToPageLeft } from '@/lib/signInAgain';
import authEnglish from '@/messages/en/auth.json';
type LoginClient = Pick<ContractClient, 'beginLogin'> & PasskeyStepClient & SecondStepClient & PasskeyHereClient & Partial<Pick<ContractClient, 'authProviders' | 'beginSocialLogin' | 'resendVerification'>> & Partial<LockoutPromptClient>;
async function navigateHome() {
    // A page left for Google, where the person then signed in here instead: it comes back as it was.
    if (await goBackToPageLeft())
        return;
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.assign(await ageConfirmationRequired() ? ageConfirmationHref(next) : safeReturnPath(next));
}
/**
 * The sign-in page: every step of components/auth/signInSteps.ts inside the sign-in shell, with what only a page has
 * around them (Google, "Can't log in?", the way to sign up, the verification email again) and what follows a sign-in
 * here (the passkey offer, the recovery-codes reminder, then the page the person was going to).
 *
 * The recovery-codes reminder is mounted around every screen from the start and only switched on after a sign-in, so
 * one shell serves the steps and the reminder's card alike: nothing is taken away and drawn again between them.
 */
export function LoginFlow({ catalog = authEnglish, client = contractClient, onAuthenticated = navigateHome, browser: provided, turnstile, providers = null, socialFailed = false }: {
    catalog?: MessageCatalog;
    client?: LoginClient;
    onAuthenticated?: () => void | Promise<void>;
    browser?: ConsumerWebAuthnBrowser;
    /** The other ways in as the page's server read them (app/login/page.tsx); null when it could not, and the browser asks. */
    providers?: AuthProvidersResponse['providers'] | null;
    /** The address says a return from such a company did not complete (?social=failed), as the server read it. */
    socialFailed?: boolean;
    /**
     * Public Turnstile config: the email and password step's bot check (action "login", required by the server only
     * while its setting is on), and the verification-email resend entry's (always required there).
     */
    turnstile?: TurnstilePublicConfig;
}) {
    const { locale } = useChromeI18n();
    const run = useSignInRun({ client, browser: provided });
    const { completing, dispatched, cancelConditional } = run;
    const password = usePasswordStep(run, { client, catalog, locale, turnstile, finish, secondStep: result => second.begin(result) });
    const second = useSecondStep(run, { client, catalog, address: password.email, finish });
    const { continuation, signInEnded, emailOpen, emailStep } = second;
    const passkeyHere = usePasskeyHereOffer(run, { client, catalog, locale, address: password.email, noOffer: remindOrGoOn, leave: () => void onAuthenticated() });
    usePasskeyFromEmailBox(run, { client, finish });
    const passkey = usePasskeyStep(run, { client, finish, continuation });
    const [signUpHref, setSignUpHref] = useState('/sign-up');
    const [resending, setResending] = useState(false);
    // Signed in with no passkey offer: the recovery-codes reminder checks the account and shows only when it has no
    // unused code (see LockoutPrompt). One card per sign-in, so a sign-in that offers a passkey never shows it too.
    const [reminding, setReminding] = useState(false);
    // Set once the site has signed the person in. The screen that did it then stays as it is, with its controls off,
    // until what follows takes its place: the passkey offer, the reminder's card, or the page the person was going to.
    // Putting the step away at that moment instead showed the email and password form again (it is the screen left
    // when no step is open), with its title focused, and then an empty screen while the account was checked.
    // `waysOff`: whether "Can't log in?" was already switched off when the sign-in ended; it stays as it was.
    const [signedIn, setSignedIn] = useState<{ waysOff: boolean } | null>(null);
    const held = signedIn !== null;
    const busy = run.busy || held;
    // What the steps' parts read: while the screen is held, every control of theirs stays off.
    const shown = held ? { ...run, busy: true, completing: true } : run;
    // Each step swaps out the control that was pressed (Continue, Back to sign in, the authenticator/recovery-code
    // switch): focus lands on the step's code field, or on the headline when it has none, never on <body>.
    // An ended sign-in puts focus on its "Start again", which the alert above it explains.
    const startAgainButton = useRef<HTMLButtonElement>(null);
    const moved = useStepFocus(passkeyHere.stage ? `after:${passkeyHere.stage}` : continuation ? signInEnded ? 'ended' : emailOpen ? 'email' : `code:${second.method}` : 'credentials', () => signInEnded ? startAgainButton.current : run.codeField.current);
    // Back from "Didn't get the verification email?" swaps sign-in back in: focus returns to the button that opened it.
    const resendEntry = useRef<HTMLButtonElement>(null);
    const backFromResend = useRef(false);
    useEffect(() => {
        if (resending || !backFromResend.current)
            return;
        backFromResend.current = false;
        resendEntry.current?.focus();
    }, [resending]);
    useEffect(() => {
        const next = new URLSearchParams(window.location.search).get('next');
        if (next !== null)
            setSignUpHref(`/sign-up?next=${encodeURIComponent(next)}`);
    }, []);
    function finish(result: AuthenticationResponse, proof: SignInProof) {
        if (result.status !== 'authenticated')
            return;
        clearStoredSupportConversation();
        announceSessionChange();
        setSignedIn({ waysOff: dispatched.current });
        run.end();
        passkeyHere.signedIn(proof);
    }
    /** What was typed is put away once the screen that held it is gone (the offer or the reminder's card is up). */
    function putAway() {
        second.clear();
        password.clearPassword();
    }
    /** After the sign-in, with no passkey to offer: the recovery-codes reminder, or the site. */
    function remindOrGoOn() {
        // The reminder needs to read the account and to make codes; a client without them goes straight on.
        if (client.authMethods && client.regenerateRecoveryCodes) {
            setReminding(true);
            return;
        }
        // A used recovery code is never refilled, so there is no replacement code to show first.
        void onAuthenticated();
    }
    /**
     * The screen of the step the person is at. `checking` is the reminder's line while it reads the account: the screen
     * that signed the person in stays up meanwhile, so the line is there for screen readers only.
     */
    function screen(checking: ReactNode) {
        const said = checking ? <div className="sr">{checking}</div> : null;
        // Signed in: the passkey offer (30-auth's choice card and quiet second way, as the lockout card draws them).
        if (passkeyHere.stage)
            return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="key" title={t(catalog, "auth.afterSignIn.title")} description={passkeyHere.stage !== 'offer' ? '' : passkeyHere.emailed ? `${t(catalog, "auth.afterSignIn.lede")} ${t(catalog, "auth.afterSignIn.ledeWaits")}` : t(catalog, "auth.afterSignIn.lede")} focusTitle={moved} footer={null}>
 <PasskeyHereOffer run={run} offer={passkeyHere} catalog={catalog}/>
 <OnceShown then={putAway}/>
 </AuthShell>;
        if (resending)
            return <VerificationResend catalog={catalog} client={client} turnstile={turnstile} onBack={() => {
                    backFromResend.current = true;
                    setResending(false);
                }}/>;
        const [resendQuestion, resendAction] = questionAndAction(t(catalog, "auth.login.resendVerification"), locale);
        /* "Can't sign in?": one way in for every recovery route, each with one plain sentence that says what it needs
           (auth UI repair, 2026-10-09), drawn as the design's fold of living rows (30-auth.js cant). */
        const cantSignIn = (off: boolean) => <div className="au-fold authHelp" inert={off}><Fold head={t(catalog, "auth.login.cantSignIn")}><div className="au-routes">
 <RouteRow href="/reset-password" onClick={cancelConditional} text={t(catalog, "auth.login.help.passwordLink")} hint={t(catalog, "auth.login.help.passwordText")}/>
 <RouteRow href="/recover-authenticator" onClick={cancelConditional} text={t(catalog, "auth.login.help.authenticatorLink")} hint={t(catalog, "auth.login.help.authenticatorText")}/>
 <RouteRow href="/recover" onClick={cancelConditional} text={t(catalog, "auth.login.help.codeLink")} hint={t(catalog, "auth.login.help.codeText")}/>
 </div></Fold></div>;
        // Once a proof is sent the person may be signed in, so no other way is open to them. The ways stay drawn, inert:
        // taken away and put back with the answer, they moved the foot of the page at every code tried.
        const waysOff = signedIn ? signedIn.waysOff : dispatched.current;
        const refused = run.refusal ? <AuthAlert round={run.refusalRound}>{signInRefusalText(catalog, run.refusal)}</AuthAlert> : null;
        // The sign-in is over (the code's 10 minutes, or the site refused it): only starting again helps. Never once
        // the person is signed in: the code's time running out then changes nothing.
        if (continuation && signInEnded && !held)
            return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="clock" title={t(catalog, "auth.login.twoStepVerification")} description="" focusTitle={moved} footer={null}>
 <SignInEnded step={second} catalog={catalog} button={startAgainButton}/>
 </AuthShell>;
        // "Check your email": the address shown is the one typed here; the site never says which address it wrote to.
        if (continuation && emailOpen && emailStep)
            return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="mail" title={t(catalog, "auth.emailCode.title")} description={t(catalog, "auth.emailCode.sentTo", { email: password.email })} focusTitle={moved} footer={null}>
 {refused}
 <EmailedCode run={shown} step={second} catalog={catalog}/>
 {second.emailAnnouncement}
 {said}
 </AuthShell>;
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon={continuation ? "lock" : "user"} title={continuation ? t(catalog, "auth.login.twoStepVerification") : t(catalog, "auth.login.backToGraph")} description={t(catalog, "auth.login.securityPolicy")} focusTitle={moved} footer={null}>
 {refused}
 {continuation ? <>
 {second.offered.includes('passkey') ? <><PasskeyChoice run={shown} step={passkey} catalog={catalog} lead/><hr className="hr"/></> : null}
 <div className="stack g16">
 <CodeForm run={shown} step={second} catalog={catalog}/>
 <EmailCodeChoice run={shown} step={second} catalog={catalog}/>
 <OtherCodes run={shown} step={second} catalog={catalog}>
 <button type="button" className="link sm au-txt authBackButton" disabled={busy} onClick={second.startAgain}>{t(catalog, "auth.login.backToSignIn")}</button>
 </OtherCodes>
 </div>
 {second.emailAnnouncement}
 {cantSignIn(waysOff)}
 </> : <>
 {/* Google and the other companies first; the passkey button under them, drawn quieter, for a passkey kept on a phone
     or a security key. A passkey on this device needs no button: it shows in the email box's list. */}
 <SocialProviderButtons disabled={completing || held} client={client} catalog={catalog} onBegin={cancelConditional} known={providers} failed={socialFailed}/>
 <PasskeyChoice run={shown} step={passkey} catalog={catalog}/>
 <hr className="hr"/>
 <div className="stack g16">
 <PasswordForm run={shown} step={password} catalog={catalog}/>
 {/* The question is said as text and the action as a link (30-auth.js); the button keeps the whole sentence as its name. */}
 <p className="sm t2 authResendEntry">{resendQuestion ? <>{resendQuestion} </> : null}<button type="button" className="link au-txt" ref={resendEntry} disabled={busy} aria-label={resendQuestion ? t(catalog, "auth.login.resendVerification") : undefined} onClick={() => {
                cancelConditional();
                run.setRefusal(null);
                setResending(true);
            }}>{resendAction}</button></p>
 </div>
 <div className="stack g16" inert={waysOff}>
 {cantSignIn(false)}
 <p className="t2">{t(catalog, "auth.login.noAccountYet")} <Link className="link" href={signUpHref}>{t(catalog, "auth.login.createOne")}</Link></p>
 </div>
 </>}
 {said}
 </AuthShell>;
    }
    // Signed in, with no passkey to offer: the reminder for an account with no unused recovery code. It is switched on
    // only then; until its card is wanted (`head`), and for an account that has codes, the screen above stays.
    return <LockoutPrompt active={reminding} moment="sign-in" catalog={catalog} client={client as LockoutPromptClient} onDone={() => void onAuthenticated()} frame={(head, body, focusTitle) => head === null ? screen(body) : <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon={head.icon} title={head.title} description={head.lede ?? ""} step={head.step} focusTitle={focusTitle} footer={null}>{body}<OnceShown then={putAway}/></AuthShell>}/>;
}
