"use client";
import Link from 'next/link';
import { clearStoredSupportConversation } from '@/components/support/conversation';
import { announceSessionChange } from '@/components/support/sessionChange';
import { useEffect, useRef, useState } from 'react';
import type { ContractClient, AuthenticationResponse } from '@debateai/contract';
import { AuthShell } from '@/components/AuthShell';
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
 */
export function LoginFlow({ catalog = authEnglish, client = contractClient, onAuthenticated = navigateHome, browser: provided, turnstile }: {
    catalog?: MessageCatalog;
    client?: LoginClient;
    onAuthenticated?: () => void | Promise<void>;
    browser?: ConsumerWebAuthnBrowser;
    /**
     * Public Turnstile config: the email and password step's bot check (action "login", required by the server only
     * while its setting is on), and the verification-email resend entry's (always required there).
     */
    turnstile?: TurnstilePublicConfig;
}) {
    const { locale } = useChromeI18n();
    const run = useSignInRun({ client, browser: provided });
    const { busy, completing, dispatched, cancelConditional } = run;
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
        run.end();
        second.clear();
        password.clearPassword();
        passkeyHere.signedIn(proof);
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
    // Signed in: the passkey offer (30-auth's choice card and quiet second way, as the lockout card draws them).
    if (passkeyHere.stage)
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="key" title={t(catalog, "auth.afterSignIn.title")} description={passkeyHere.stage !== 'offer' ? '' : passkeyHere.emailed ? `${t(catalog, "auth.afterSignIn.lede")} ${t(catalog, "auth.afterSignIn.ledeWaits")}` : t(catalog, "auth.afterSignIn.lede")} focusTitle={moved} footer={null}>
 <PasskeyHereOffer run={run} offer={passkeyHere} catalog={catalog}/>
 </AuthShell>;
    // Signed in: the reminder for an account with no unused recovery code. While it checks, the screen says so under
    // "Welcome back"; an account that has codes goes on without seeing a card.
    if (reminding)
        return <LockoutPrompt moment="sign-in" catalog={catalog} client={client as LockoutPromptClient} onDone={() => void onAuthenticated()} frame={(head, body, focusTitle) => <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon={head?.icon ?? "key"} title={head?.title ?? t(catalog, "auth.login.welcomeBack")} description={head?.lede ?? ""} focusTitle={focusTitle} footer={null}>{body}</AuthShell>}/>;
    if (resending)
        return <VerificationResend catalog={catalog} client={client} turnstile={turnstile} onBack={() => {
                backFromResend.current = true;
                setResending(false);
            }}/>;
    const [resendQuestion, resendAction] = questionAndAction(t(catalog, "auth.login.resendVerification"), locale);
    /* "Can't sign in?": one way in for every recovery route, each with one plain sentence that says what it needs
       (auth UI repair, 2026-10-09), drawn as the design's fold of living rows (30-auth.js cant). */
    const cantSignIn = <div className="au-fold authHelp"><Fold head={t(catalog, "auth.login.cantSignIn")}><div className="au-routes">
 <RouteRow href="/reset-password" onClick={cancelConditional} text={t(catalog, "auth.login.help.passwordLink")} hint={t(catalog, "auth.login.help.passwordText")}/>
 <RouteRow href="/recover-authenticator" onClick={cancelConditional} text={t(catalog, "auth.login.help.authenticatorLink")} hint={t(catalog, "auth.login.help.authenticatorText")}/>
 <RouteRow href="/recover" onClick={cancelConditional} text={t(catalog, "auth.login.help.codeLink")} hint={t(catalog, "auth.login.help.codeText")}/>
 </div></Fold></div>;
    const refused = run.refusal ? <AuthAlert>{signInRefusalText(catalog, run.refusal)}</AuthAlert> : null;
    // The sign-in is over (the code's 10 minutes, or the site refused it): only starting again helps.
    if (continuation && signInEnded)
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="clock" title={t(catalog, "auth.login.twoStepVerification")} description="" focusTitle={moved} footer={null}>
 <SignInEnded step={second} catalog={catalog} button={startAgainButton}/>
 </AuthShell>;
    // "Check your email": the address shown is the one typed here; the site never says which address it wrote to.
    if (continuation && emailOpen && emailStep)
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="mail" title={t(catalog, "auth.emailCode.title")} description={t(catalog, "auth.emailCode.sentTo", { email: password.email })} focusTitle={moved} footer={null}>
 {refused}
 <EmailedCode run={run} step={second} catalog={catalog}/>
 {second.emailAnnouncement}
 </AuthShell>;
    return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon={continuation ? "lock" : "user"} title={continuation ? t(catalog, "auth.login.twoStepVerification") : t(catalog, "auth.login.backToGraph")} description={t(catalog, "auth.login.securityPolicy")} focusTitle={moved} footer={null}>
 {refused}
 {continuation ? <>
 {second.offered.includes('passkey') ? <><PasskeyChoice run={run} step={passkey} catalog={catalog} lead/><hr className="hr"/></> : null}
 <div className="stack g16">
 <CodeForm run={run} step={second} catalog={catalog}/>
 <EmailCodeChoice run={run} step={second} catalog={catalog}/>
 <OtherCodes run={run} step={second} catalog={catalog}>
 <button type="button" className="link sm au-txt authBackButton" disabled={busy} onClick={second.startAgain}>{t(catalog, "auth.login.backToSignIn")}</button>
 </OtherCodes>
 </div>
 {second.emailAnnouncement}
 {!dispatched.current ? cantSignIn : null}
 </> : <>
 {/* Google and the other companies first; the passkey button under them, drawn quieter, for a passkey kept on a phone
     or a security key. A passkey on this device needs no button: it shows in the email box's list. */}
 <SocialProviderButtons disabled={completing} client={client} catalog={catalog} onBegin={cancelConditional}/>
 <PasskeyChoice run={run} step={passkey} catalog={catalog}/>
 <hr className="hr"/>
 <div className="stack g16">
 <PasswordForm run={run} step={password} catalog={catalog}/>
 {/* The question is said as text and the action as a link (30-auth.js); the button keeps the whole sentence as its name. */}
 <p className="sm t2 authResendEntry">{resendQuestion ? <>{resendQuestion} </> : null}<button type="button" className="link au-txt" ref={resendEntry} disabled={busy} aria-label={resendQuestion ? t(catalog, "auth.login.resendVerification") : undefined} onClick={() => {
                cancelConditional();
                run.setRefusal(null);
                setResending(true);
            }}>{resendAction}</button></p>
 </div>
 {!dispatched.current ? <div className="stack g16">
 {cantSignIn}
 <p className="t2">{t(catalog, "auth.login.noAccountYet")} <Link className="link" href={signUpHref}>{t(catalog, "auth.login.createOne")}</Link></p>
 </div> : null}
 </>}
 </AuthShell>;
}
