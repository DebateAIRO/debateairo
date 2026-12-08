"use client";
import Link from 'next/link';
import { clearStoredSupportConversation } from '@/components/support/conversation';
import { announceSessionChange } from '@/components/support/sessionChange';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ContractHttpError, type ContractClient, type LoginContinuationResponse, type AuthenticationResponse } from '@debateai/contract';
import { AuthShell } from '@/components/AuthShell';
import { SocialProviderButtons } from '@/components/auth/SocialProviderButtons';
import { InlineFieldMessage, useFormAnnouncer } from '@/components/auth/InlineFieldMessage';
import { EmailCodeForm, type SentEmailCode } from '@/components/auth/EmailCodeForm';
import { useContinueFeedback } from '@/components/auth/continueFeedback';
import { VerificationResend } from '@/components/auth/VerificationResend';
import { botCheckRefusal, useBotCheck, withProof } from '@/components/auth/BotCheck';
import { useStepFocus } from '@/components/auth/timedStep';
import { AuthAlert, Choice, RouteRow, questionAndAction } from '@/components/auth/AuthParts';
import { makePasskey } from '@/components/auth/SecurityEnrollment';
import { LockoutPrompt, type LockoutPromptClient } from '@/components/auth/LockoutPrompt';
import { Fold } from '@/components/ui/live';
import { I } from '@/components/ui/kit';
import { matchingSecurityGrant } from '@/lib/securityConfirmation';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import { ageConfirmationHref, ageConfirmationRequired } from '@/lib/ageConfirmation';
import { contractClient } from '@/lib/contractClient';
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { namePasskeysForAccount } from '@/lib/passkeyNames';
import { createCodeAttempt } from '@/lib/authCodeAttempt';
import { readSixDigitCode, sixDigitCodeToSend } from '@/lib/sixDigitCode';
import { signInEmailShape } from '@/lib/emailShape';
import { formatDate, t, type MessageCatalog } from '@/lib/i18n/translate';
import { safeReturnPath } from '@/lib/returnPath';
import authEnglish from '@/messages/en/auth.json';
type LoginClient = Pick<ContractClient, 'beginLogin' | 'completeLogin'> & Partial<Pick<ContractClient, 'authProviders' | 'beginSocialLogin' | 'beginPasskeyLogin' | 'completePasskeyLogin' | 'resendVerification' | 'readAccountEmail' | 'passkeyGrantAfterSignIn' | 'beginPasskeyEnrollment' | 'completePasskeyEnrollment' | 'sendEmailSignInCode' | 'completeEmailSignInCode' | 'authMethods'>> & Partial<LockoutPromptClient>;
/** How this sign-in's second step was done, as far as the offer of a passkey on this device needs to know. */
type SignInProof = { kind: 'passkey'; attachment?: 'platform' | 'cross-platform' } | { kind: 'code'; accountHasPasskey: boolean; address: string } | { kind: 'email'; address: string }
    // Remember this device (0208): the password alone, on a browser remembered for this account.
    | { kind: 'device' };
/**
 * Whether to offer "Add a passkey on this device" once signed in: after a passkey from another device (a phone that
 * scanned the code, or a security key), and after a code typed by an account that already uses a passkey, which is how
 * a passkey-only account gets into a second device. A passkey this device already holds needs nothing more, and an
 * account that signs in with an authenticator app alone is offered a passkey in Settings instead.
 */
function offersPasskeyHere(proof: SignInProof): boolean {
    // A remembered browser was offered one when it was remembered; it is not asked again at every password.
    if (proof.kind === 'device')
        return false;
    // A code we emailed means this device has no passkey of the account's: it is always offered one.
    return proof.kind === 'passkey' ? proof.attachment === 'cross-platform' : proof.kind === 'email' || proof.accountHasPasskey;
}
/** The newest of the account's passkeys that is still waiting before it confirms account changes: the one just added. */
function newestWaitingPasskey(methods: { methods: ReadonlyArray<{ type: string; created_at: string; trusted_from?: string | null }> }): string | undefined {
    return methods.methods.filter(method => method.type === 'passkey' && typeof method.trusted_from === 'string')
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.trusted_from ?? undefined;
}
/** The browser's prompt ended without a passkey (closed, or none of the named passkeys here), or the site refused the one given. */
function passkeyNotUsed(failure: unknown): boolean {
    return (typeof failure === 'object' && failure !== null && (failure as { name?: unknown }).name === 'NotAllowedError')
        || (failure instanceof ContractHttpError && failure.serverCode === 'AUTH_CREDENTIALS_INVALID');
}
async function navigateHome() {
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.assign(await ageConfirmationRequired() ? ageConfirmationHref(next) : safeReturnPath(next));
}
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
    const browser = useRef(provided ?? createConsumerWebAuthnBrowser()).current;
    const { locale } = useChromeI18n();
    const botCheck = useBotCheck(turnstile, 'login', locale);
    const flight = useRef(false);
    const dispatched = useRef(false);
    const [completing, setCompleting] = useState(false);
    const sequence = useRef(0);
    const conditional = useRef<AbortController | null>(null);
    const conditionalOptions = useRef<Promise<unknown> | null>(null);
    const attempt = useRef(createCodeAttempt());
    const [continuation, setContinuation] = useState<LoginContinuationResponse | null>(null);
    const [method, setMethod] = useState<'totp' | 'recovery_code'>('totp');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState<string | null>(null);
    const codeField = useRef<HTMLInputElement>(null);
    // Bumped after a refused code: once the field is enabled again, focus goes back to it.
    const [refocusCode, setRefocusCode] = useState(0);
    const [emailError, setEmailError] = useState<string | null>(null);
    const [passwordError, setPasswordError] = useState<string | null>(null);
    const [signUpHref, setSignUpHref] = useState('/sign-up');
    const [resending, setResending] = useState(false);
    // One live region per form: says the first error of a failed submit (review fix, 2026-10-09).
    const credentialsAnnouncer = useFormAnnouncer();
    const codeAnnouncer = useFormAnnouncer();
    // Continue fills while the answer is checked, and a wrong answer shakes what it is about (continueFeedback.ts).
    const feedback = useContinueFeedback();
    // Signed in, with "Add a passkey on this device" offered before going on: 'offer' asks, 'added' says it worked,
    // 'ended' says in `error` why it did not. `accountLabel` is the address the person signed in with, the name the
    // browser shows for the new passkey (unknown after a passkey sign-in: it is named once made). Nothing is stored,
    // so the offer comes back at each sign-in that meets the rule.
    // `emailed`: the sign-in used a code we emailed, so a passkey added now waits 7 days before it confirms account changes;
    // `trustedFrom` is from when, once the site has said.
    const [after, setAfter] = useState<{ stage: 'offer' | 'added' | 'ended'; accountLabel?: string; emailed?: boolean; trustedFrom?: string } | null>(null);
    // Signed in with no passkey offer: the recovery-codes reminder checks the account and shows only when it has no
    // unused code (see LockoutPrompt). One card per sign-in, so a sign-in that offers a passkey never shows it too.
    const [reminding, setReminding] = useState(false);
    // "Email me a code": the last code sent (a new object for each), kept while "Back" shows the other ways, so pressing
    // the choice again reopens it instead of sending another; `emailOpen` is whether its step is on screen.
    // `signInEnded` is set once the sign-in itself is over (the code's 10 minutes, or the site refused it), when only
    // starting again helps.
    const [emailStep, setEmailStep] = useState<SentEmailCode | null>(null);
    const [emailOpen, setEmailOpen] = useState(false);
    const [signInEnded, setSignInEnded] = useState(false);
    // "Remember this device for 30 days" (0208), ticked before the authenticator or emailed code is typed (both send on
    // their sixth digit). Never sent with a recovery code: the site would not remember a browser for one.
    const [rememberDevice, setRememberDevice] = useState(false);
    const [clearEmailCode, setClearEmailCode] = useState(0);
    const emailAnnouncer = useFormAnnouncer();
    const afterAnnouncer = useFormAnnouncer();
    // Read once when the page opens, so the sign-in never waits on it; until it answers, nothing is offered.
    const platformPasskey = useRef(false);
    // Whether this browser makes a passkey by itself after a password sign-in (conditional create); read once, like the above.
    const quietPasskey = useRef(false);
    // The offer leads on to the site once only, whichever of its buttons is pressed.
    const left = useRef(false);
    // Each step swaps out the control that was pressed (Continue, Back to sign in, the authenticator/recovery-code
    // switch): focus lands on the step's code field, or on the headline when it has none, never on <body>.
    // An ended sign-in puts focus on its "Start again", which the alert above it explains.
    const startAgainButton = useRef<HTMLButtonElement>(null);
    const moved = useStepFocus(after ? `after:${after.stage}` : continuation ? signInEnded ? 'ended' : emailOpen ? 'email' : `code:${method}` : 'credentials', () => signInEnded ? startAgainButton.current : codeField.current);
    // Back from "Didn't get the verification email?" swaps sign-in back in: focus returns to the button that opened it.
    const resendEntry = useRef<HTMLButtonElement>(null);
    const backFromResend = useRef(false);
    useEffect(() => {
        if (resending || !backFromResend.current)
            return;
        backFromResend.current = false;
        resendEntry.current?.focus();
    }, [resending]);
    function cancelConditional() {
        sequence.current++;
        conditional.current?.abort();
        conditional.current = null;
        browser.cancel();
    }
    async function waitForConditionalPreparation(owner: number) {
        const pending = conditionalOptions.current;
        if (pending) {
            try {
                await pending;
            }
            catch {
                // Conditional discovery is only an ordering barrier. Its failure cannot poison an explicit method.
            }
        }
        return owner === sequence.current;
    }
    function finish(result: AuthenticationResponse, proof: SignInProof) {
        if (result.status !== 'authenticated')
            return;
        clearStoredSupportConversation();
        announceSessionChange();
        cancelConditional();
        flight.current = false;
        dispatched.current = false;
        setCompleting(false);
        setBusy(false);
        setContinuation(null);
        setEmailStep(null);
        setEmailOpen(false);
        setPassword('');
        setCode('');
        // A password sign-in on a browser that makes passkeys by itself: it is asked for one first, with no prompt, so
        // the next sign-in needs only a face, fingerprint or PIN. The page waits a moment for it, then goes on as before.
        if (proof.kind !== 'passkey' && quietPasskey.current && client.passkeyGrantAfterSignIn && client.beginPasskeyEnrollment && client.completePasskeyEnrollment) {
            const owner = sequence.current;
            flight.current = true;
            setCompleting(true);
            setBusy(true);
            void makePasskeyQuietly().then(made => {
                if (owner !== sequence.current)
                    return;
                flight.current = false;
                setCompleting(false);
                setBusy(false);
                goOnAfterSignIn(proof, made);
            });
            return;
        }
        goOnAfterSignIn(proof, false);
    }
    /** After the sign-in: the passkey offer (unless one was just made quietly), the recovery-codes reminder, or the site. */
    function goOnAfterSignIn(proof: SignInProof, madeQuietly: boolean) {
        if (!madeQuietly && platformPasskey.current && offersPasskeyHere(proof) && client.passkeyGrantAfterSignIn && client.beginPasskeyEnrollment && client.completePasskeyEnrollment) {
            left.current = false;
            setError(null);
            setAfter({ stage: 'offer', accountLabel: proof.kind === 'passkey' || proof.kind === 'device' ? undefined : proof.address, emailed: proof.kind === 'email' });
            return;
        }
        // The reminder needs to read the account and to make codes; a client without them goes straight on.
        if (client.authMethods && client.regenerateRecoveryCodes) {
            setError(null);
            setReminding(true);
            return;
        }
        // A used recovery code is never refilled, so there is no replacement code to show first.
        void onAuthenticated();
    }
    /**
     * The browser's automatic passkey (WebAuthn conditional create): the site gives this session its one-time permission
     * to add a passkey, and the browser makes one with no prompt if its password manager filled the password just now.
     * Anything else (no such password, a passkey this device already holds, a refusal, more than 3 seconds) answers
     * false and shows nothing. The passkey is named with the address typed, the name the saved password has.
     */
    async function makePasskeyQuietly(): Promise<boolean> {
        const { passkeyGrantAfterSignIn, beginPasskeyEnrollment, completePasskeyEnrollment } = client;
        if (!passkeyGrantAfterSignIn || !beginPasskeyEnrollment || !completePasskeyEnrollment)
            return false;
        const stop = new AbortController();
        const timer = setTimeout(() => stop.abort(), 3000);
        try {
            const answer = await passkeyGrantAfterSignIn();
            if (!matchingSecurityGrant(answer, { action: 'ADD_PASSKEY' }) || stop.signal.aborted)
                return false;
            const options = await beginPasskeyEnrollment({ step_up_grant: answer.step_up_grant.token });
            if (!('options' in options) || stop.signal.aborted)
                return false;
            const credential = await browser.register(options.options, stop.signal, email || undefined, { quiet: true });
            clearTimeout(timer);
            await completePasskeyEnrollment({ challenge_handle: options.challenge_handle, credential });
            return true;
        }
        catch {
            return false;
        }
        finally {
            clearTimeout(timer);
        }
    }
    /** Leaves the offer for where the person was going; a browser prompt or a request still open is dropped. */
    function goOn() {
        if (left.current)
            return;
        left.current = true;
        sequence.current++;
        browser.cancel();
        flight.current = false;
        setBusy(false);
        void onAuthenticated();
    }
    /**
     * "Add a passkey on this device": the site gives this session a one-time permission to add a passkey (it does so
     * only in the first minutes after a full sign-in), and the passkey is made with it at once, from the same press.
     * A closed browser prompt leaves the offer up to try again; anything else says why and leads on.
     */
    async function addPasskeyHere() {
        if (flight.current || !after || !client.passkeyGrantAfterSignIn || !client.beginPasskeyEnrollment || !client.completePasskeyEnrollment)
            return;
        const { passkeyGrantAfterSignIn, beginPasskeyEnrollment, completePasskeyEnrollment } = client;
        const owner = sequence.current;
        flight.current = true;
        setBusy(true);
        setError(null);
        let granted = false;
        try {
            const answer = await passkeyGrantAfterSignIn();
            if (owner !== sequence.current)
                return;
            if (!matchingSecurityGrant(answer, { action: 'ADD_PASSKEY' }))
                throw new Error('PASSKEY_GRANT_INVALID');
            granted = true;
            const grant = answer.step_up_grant.token;
            const result = await makePasskey({
                begin: () => beginPasskeyEnrollment({ step_up_grant: grant }),
                complete: (challenge_handle, credential) => completePasskeyEnrollment({ challenge_handle, credential }),
                browser, client, accountLabel: after.accountLabel,
                current: () => owner === sequence.current,
                sending: () => { }
            });
            if (result === null || owner !== sequence.current)
                return;
            // After an emailed code the new passkey waits before it confirms account changes: the success line says from
            // when, read from the account's passkeys. Without that answer it says "after 7 days" instead.
            let trustedFrom: string | undefined;
            if (after.emailed && client.authMethods) {
                try {
                    trustedFrom = newestWaitingPasskey(await client.authMethods());
                }
                catch {
                    trustedFrom = undefined;
                }
                if (owner !== sequence.current)
                    return;
            }
            setAfter({ ...after, stage: 'added', trustedFrom });
        }
        catch (failure) {
            if (owner !== sequence.current)
                return;
            const closed = granted && typeof failure === 'object' && failure !== null && (failure as { name?: unknown }).name === 'NotAllowedError';
            if (closed) {
                setError(t(catalog, "auth.afterSignIn.cancelled", { action: t(catalog, "auth.afterSignIn.notNow") }));
                return;
            }
            // Every refusal of the permission is the same answer, and the usual one is that the minutes after
            // signing in are over.
            setError(t(catalog, !granted && failure instanceof ContractHttpError && failure.status === 401 ? "auth.afterSignIn.timeOver" : "auth.afterSignIn.failed"));
            setAfter({ ...after, stage: 'ended' });
        }
        finally {
            if (owner === sequence.current) {
                flight.current = false;
                setBusy(false);
            }
        }
    }
    useEffect(() => {
        if (refocusCode)
            codeField.current?.focus();
    }, [refocusCode]);
    useEffect(() => {
        let current = true;
        void (browser.supportsPlatformPasskey?.() ?? Promise.resolve(false)).then(value => {
            if (current)
                platformPasskey.current = value;
        }, () => { });
        void (browser.supportsCapability?.('conditionalCreate') ?? Promise.resolve(false)).then(value => {
            if (current)
                quietPasskey.current = value;
        }, () => { });
        return () => {
            current = false;
        };
    }, [browser]);
    // The success line after "Add a passkey on this device". After an emailed code it also says the new passkey waits
    // before it confirms account changes, and how the wait ends sooner.
    const addedLine = !after ? '' : !after.emailed ? t(catalog, "auth.afterSignIn.added", { action: t(catalog, "auth.passkey.signIn") })
        : after.trustedFrom ? t(catalog, "auth.afterSignIn.addedWaitsUntil", { action: t(catalog, "auth.passkey.signIn"), date: formatDate(locale, after.trustedFrom, { dateStyle: 'long' }), trust: t(catalog, "auth.newPasskey.itWasMe") })
        : t(catalog, "auth.afterSignIn.addedWaits", { action: t(catalog, "auth.passkey.signIn"), trust: t(catalog, "auth.newPasskey.itWasMe") });
    // The offer says each of its steps once; focus is moved to the headline by useStepFocus.
    useEffect(() => {
        if (after?.stage === 'offer')
            afterAnnouncer.announce(t(catalog, "auth.afterSignIn.title"));
        else if (after?.stage === 'added')
            afterAnnouncer.announce(addedLine);
    }, [after?.stage, afterAnnouncer.announce, catalog]);
    useEffect(() => {
        const next = new URLSearchParams(window.location.search).get('next');
        if (next !== null)
            setSignUpHref(`/sign-up?next=${encodeURIComponent(next)}`);
        const owner = sequence.current;
        const abort = new AbortController();
        conditional.current = abort;
        void (async () => {
            try {
                if (!client.beginPasskeyLogin || !client.completePasskeyLogin || !await browser.supportsConditional() || abort.signal.aborted || owner !== sequence.current)
                    return;
                const pending = client.beginPasskeyLogin();
                conditionalOptions.current = pending;
                let options;
                try {
                    options = await pending;
                }
                finally {
                    if (conditionalOptions.current === pending)
                        conditionalOptions.current = null;
                }
                if (abort.signal.aborted || owner !== sequence.current)
                    return;
                const credential = await browser.authenticate(options.options, { mediation: 'conditional', signal: abort.signal });
                if (abort.signal.aborted || owner !== sequence.current || flight.current)
                    return;
                flight.current = true;
                dispatched.current = true;
                setCompleting(true);
                setBusy(true);
                const result = await client.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential });
                const naming = result.status === 'authenticated' ? namePasskeysForAccount(client, credential.response?.userHandle) : null;
                if (naming)
                    await naming;
                if (owner === sequence.current && !abort.signal.aborted)
                    finish(result, { kind: 'passkey', attachment: credential.authenticatorAttachment });
            }
            catch (failure) {
                if (dispatched.current && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            }
            finally {
                if (owner === sequence.current) {
                    flight.current = false;
                    dispatched.current = false;
                    setCompleting(false);
                    setBusy(false);
                }
            }
        })();
        return () => {
            cancelConditional();
        };
    }, [browser, client]);
    async function passkey() {
        if (flight.current || !client.beginPasskeyLogin || !client.completePasskeyLogin)
            return;
        cancelConditional();
        const owner = sequence.current;
        flight.current = true;
        setBusy(true);
        setError(null);
        try {
            if (!await waitForConditionalPreparation(owner))
                return;
            const options = await client.beginPasskeyLogin(continuation ? { continuation_token: continuation.challenge_token } : undefined);
            if (owner !== sequence.current)
                return;
            const credential = await browser.authenticate(options.options);
            if (owner !== sequence.current)
                return;
            dispatched.current = true;
            setCompleting(true);
            const result = await client.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential });
            // Signed in: the browser is given the account's email as this passkey's name (older passkeys carry a placeholder).
            const naming = result.status === 'authenticated' ? namePasskeysForAccount(client, credential.response?.userHandle) : null;
            if (naming)
                await naming;
            if (owner === sequence.current)
                finish(result, { kind: 'passkey', attachment: credential.authenticatorAttachment });
        }
        catch (failure) {
            if (dispatched.current && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            // After email and password the browser offers only this account's passkeys. A closed prompt or a refused passkey there
            // may mean this device holds none of them, where trying again cannot help: say so, and point to the other ways in.
            // When a code by email is offered, that is the way the message points to.
            if (owner === sequence.current)
                setError(!continuation || !passkeyNotUsed(failure) ? t(catalog, "auth.passkey.cancelled")
                    : continuation.available_methods.includes('email_code') && client.sendEmailSignInCode ? t(catalog, "auth.passkey.notOnThisDeviceEmail", { action: t(catalog, "auth.emailCode.choice") })
                    : t(catalog, "auth.passkey.notOnThisDevice"));
        }
        finally {
            if (owner === sequence.current) {
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    async function submitCredentials(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (flight.current)
            return;
        cancelConditional();
        const form = event.currentTarget;
        const data = new FormData(form);
        const address = String(data.get('email') ?? '').trim();
        const secret = String(data.get('password') ?? '');
        setEmail(address);
        setPassword(secret);
        const addressError = signInEmailShape(address) ? null : t(catalog, "auth.invalidEmail");
        const secretError = secret ? null : t(catalog, "auth.password.required");
        setEmailError(addressError);
        setPasswordError(secretError);
        if (addressError !== null || secretError !== null) {
            form.querySelector<HTMLElement>(addressError !== null ? '[name=email]' : '[name=password]')?.focus();
            credentialsAnnouncer.announce(addressError ?? secretError);
            feedback.shake();
            return;
        }
        flight.current = true;
        setBusy(true);
        setError(null);
        feedback.start();
        const owner = sequence.current;
        let checked = false;
        try {
            if (!await waitForConditionalPreparation(owner))
                return;
            const proof = await botCheck.take();
            checked = true;
            if (owner !== sequence.current)
                return;
            const result = await client.beginLogin(address, secret, ...withProof(proof));
            if (owner !== sequence.current)
                return;
            // Right: the fill reaches the end and the tick shows before the next step comes.
            const filled = feedback.right();
            if (filled) {
                await filled;
                if (owner !== sequence.current)
                    return;
            }
            // A browser remembered for this account: the password was enough, and the session is made.
            if (result.status === 'authenticated') {
                finish(result, { kind: 'device' });
                return;
            }
            setPassword('');
            setContinuation(result);
            setEmailStep(null);
            setEmailOpen(false);
            setSignInEnded(false);
            setMethod(result.available_methods.includes('totp') ? 'totp' : 'recovery_code');
            setCode('');
            attempt.current.edited();
        }
        catch (failure) {
            // The bot check's refusal says what to do about it. Paid plans G3a: an address where the service is not
            // offered gets the sign-up page's sentence.
            const refusal = botCheckRefusal(failure);
            const drained = feedback.wrong();
            if (drained)
                await drained;
            if (owner === sequence.current) {
                setError(refusal === 'rejected' ? t(catalog, "auth.botCheck.rejected") : refusal === 'unavailable' ? t(catalog, "auth.botCheck.unavailable")
                    : failure instanceof ContractHttpError && failure.serverCode === 'COUNTRY_SERVICE_UNAVAILABLE'
                    ? t(catalog, "auth.signUp.countryUnavailable") : t(catalog, "auth.login.signInFailed"));
                // The site refused the email and password: both shake together, as the message never says which was wrong.
                // Any other refusal (the bot check, the country, the site down) shakes the alert that says it.
                const credentialsRefused = refusal === null && failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500
                    && failure.serverCode !== 'COUNTRY_SERVICE_UNAVAILABLE';
                feedback.shake(credentialsRefused ? ['[name=email]', '[name=password]'] : []);
            }
        }
        finally {
            feedback.stop();
            // A proof is single-use, whatever the answer, and a check that failed may pass when run again: the widget
            // starts over for the next try.
            if (checked)
                botCheck.spent();
            if (owner === sequence.current) {
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    async function submitCode(value: string) {
        if (!continuation || flight.current)
            return;
        if (method === 'totp' && !attempt.current.claim(continuation.challenge_token, value))
            return;
        if (method === 'recovery_code' && !value.trim())
            return;
        flight.current = true;
        setBusy(true);
        setError(null);
        feedback.start();
        const owner = sequence.current;
        try {
            dispatched.current = true;
            setCompleting(true);
            const result = method === 'totp' && rememberDevice
                ? await client.completeLogin(continuation.challenge_token, value.trim(), true)
                : await client.completeLogin(continuation.challenge_token, value.trim());
            const filled = owner === sequence.current ? feedback.right() : null;
            if (filled)
                await filled;
            if (owner === sequence.current)
                finish(result, { kind: 'code', accountHasPasskey: continuation.available_methods.includes('passkey'), address: email });
        }
        catch (failure) {
            const credentialRefused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;
            if (!credentialRefused) clearStoredSupportConversation();
            const drained = feedback.wrong();
            if (drained)
                await drained;
            if (owner === sequence.current) {
                setError(failure instanceof ContractHttpError && failure.status === 429
                    ? t(catalog, "auth.login.tooManyAttempts")
                    : !credentialRefused ? t(catalog, "auth.login.verificationFailed")
                    : method === 'recovery_code' ? t(catalog, "auth.login.recoveryCodeRejected") : t(catalog, "auth.login.authenticationCodeRejected"));
                setCode('');
                attempt.current.edited();
                setRefocusCode(n => n + 1);
                // The wrong code is gone from the field; the field shakes, so the person sees it was that.
                feedback.shake(['[name=code]']);
            }
        }
        finally {
            feedback.stop();
            if (owner === sequence.current) {
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    /**
     * "Email me a code", and "Send a new code": the site emails a 6-digit code to the account's sign-in address (it never
     * says which), and the code step shows. A new code ends the one before. Refusals: the sign-in has ended (401), or a
     * limit on how many codes may be sent (429).
     */
    async function sendEmailCode() {
        if (!continuation || flight.current || !client.sendEmailSignInCode)
            return;
        cancelConditional();
        const owner = sequence.current;
        const again = emailOpen;
        flight.current = true;
        setBusy(true);
        setError(null);
        try {
            const sent = await client.sendEmailSignInCode(continuation.challenge_token);
            if (owner !== sequence.current)
                return;
            setEmailStep({ expires_at: sent.expires_at, resend_after: sent.resend_after });
            setEmailOpen(true);
            setCodeError(null);
            // Said once per code: where it went, or that a new one replaced the last; the wait is beside its button.
            emailAnnouncer.announce(again ? t(catalog, "auth.emailCode.resent") : `${t(catalog, "auth.emailCode.title")}. ${t(catalog, "auth.emailCode.sentTo", { email })}`);
            if (again)
                setRefocusCode(n => n + 1);
        }
        catch (failure) {
            if (owner !== sequence.current)
                return;
            if (failure instanceof ContractHttpError && failure.status === 401)
                setSignInEnded(true);
            else
                setError(t(catalog, failure instanceof ContractHttpError && failure.status === 429 ? "auth.emailCode.tooManyCodes" : "auth.emailCode.sendFailed"));
        }
        finally {
            if (owner === sequence.current) {
                flight.current = false;
                setBusy(false);
            }
        }
    }
    /** The choice "Email me a code": a code sent earlier in this sign-in, still in its time, is shown again as it was. */
    function openEmailCode() {
        if (flight.current)
            return;
        if (emailStep && Date.parse(emailStep.expires_at) > Date.now()) {
            cancelConditional();
            setError(null);
            setEmailOpen(true);
            return;
        }
        void sendEmailCode();
    }
    async function submitEmailCode(value: string) {
        if (!continuation || !emailStep || flight.current || !client.completeEmailSignInCode)
            return;
        const owner = sequence.current;
        const expiresAt = emailStep.expires_at;
        flight.current = true;
        setBusy(true);
        setError(null);
        feedback.start();
        try {
            dispatched.current = true;
            setCompleting(true);
            const result = rememberDevice
                ? await client.completeEmailSignInCode(continuation.challenge_token, value, true)
                : await client.completeEmailSignInCode(continuation.challenge_token, value);
            const filled = owner === sequence.current ? feedback.right() : null;
            if (filled)
                await filled;
            if (owner === sequence.current)
                finish(result, { kind: 'email', address: email });
        }
        catch (failure) {
            const credentialRefused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;
            if (!credentialRefused) clearStoredSupportConversation();
            // A wrong code shakes in EmailCodeForm, once its field is emptied (`clear`).
            const drained = feedback.wrong();
            if (drained)
                await drained;
            if (owner === sequence.current) {
                // A 401 is a wrong code, or a sign-in that is over; past the code's time it can only be the second.
                if (failure instanceof ContractHttpError && failure.status === 401 && Date.now() >= Date.parse(expiresAt))
                    setSignInEnded(true);
                else {
                    setError(t(catalog, failure instanceof ContractHttpError && failure.status === 429 ? "auth.emailCode.tooManyTries"
                        : failure instanceof ContractHttpError && failure.status === 401 ? "auth.emailCode.wrong" : "auth.emailCode.checkFailed"));
                    setClearEmailCode(n => n + 1);
                    setRefocusCode(n => n + 1);
                }
            }
        }
        finally {
            feedback.stop();
            if (owner === sequence.current) {
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    // The code and the sign-in end together: once its time is over, the step says to start again.
    useEffect(() => {
        if (!emailStep || signInEnded)
            return;
        const timer = setTimeout(() => {
            if (!flight.current) setSignInEnded(true);
        }, Math.max(0, Date.parse(emailStep.expires_at) - Date.now()));
        return () => clearTimeout(timer);
    }, [emailStep, signInEnded]);
    /** Back to the email and password form, as "Back to log in" does: a sign-in that ended can only start again. */
    function startAgain() {
        cancelConditional();
        setContinuation(null);
        setEmailStep(null);
        setEmailOpen(false);
        setSignInEnded(false);
        setRememberDevice(false);
        setCode('');
        setError(null);
        setCodeError(null);
    }
    const offered = continuation?.available_methods ?? [];
    // The tick that keeps this browser for 30 days, with why not to on a shared computer; above the code it applies to.
    const rememberChoice = (id: string) => <div className="stack g4">
 <label className={rememberDevice ? "chk on" : "chk"}>
 <input className="sr" type="checkbox" id={id} name="remember_device" checked={rememberDevice} disabled={busy} aria-describedby={`${id}-hint`} onChange={e => setRememberDevice(e.target.checked)}/>
 <span className="chkBox" aria-hidden="true"><I.tick/></span>
 <span>{t(catalog, "auth.login.rememberDevice")}</span>
 </label>
 <p className="sm t2" id={`${id}-hint`}>{t(catalog, "auth.login.rememberDeviceHint")}</p>
 </div>;
    // Signed in: the passkey offer (30-auth's choice card and quiet second way, as the lockout card draws them).
    if (after)
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="key" title={t(catalog, "auth.afterSignIn.title")} description={after.stage !== 'offer' ? '' : after.emailed ? `${t(catalog, "auth.afterSignIn.lede")} ${t(catalog, "auth.afterSignIn.ledeWaits")}` : t(catalog, "auth.afterSignIn.lede")} focusTitle={moved} footer={null}>
 {error ? <AuthAlert>{error}</AuthAlert> : null}
 {after.stage === 'offer' ? <>
 <div className="au-pick"><Choice icon="key" main text={t(catalog, "auth.afterSignIn.add")} disabled={busy} onClick={() => void addPasskeyHere()}/></div>
 <button type="button" className="btn quiet wide" onClick={goOn}>{t(catalog, "auth.afterSignIn.notNow")}</button>
 </> : <>
 {after.stage === 'added' ? <div className="note tell"><I.tick/><div><p className="b">{addedLine}</p></div></div> : null}
 <button type="button" className="btn wide authPrimary" onClick={goOn}>{t(catalog, "auth.continue")}</button>
 </>}
 {afterAnnouncer.region}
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
    const passkeyChoice = <Choice icon="key" text={t(catalog, "auth.passkey.signIn")} disabled={busy} onClick={() => void passkey()}/>;
    /* "Can't sign in?": one way in for every recovery route, each with one plain sentence that says what it needs
       (auth UI repair, 2026-10-09), drawn as the design's fold of living rows (30-auth.js cant). */
    const cantSignIn = <div className="au-fold authHelp"><Fold head={t(catalog, "auth.login.cantSignIn")}><div className="au-routes">
 <RouteRow href="/reset-password" onClick={cancelConditional} text={t(catalog, "auth.login.help.passwordLink")} hint={t(catalog, "auth.login.help.passwordText")}/>
 <RouteRow href="/recover-authenticator" onClick={cancelConditional} text={t(catalog, "auth.login.help.authenticatorLink")} hint={t(catalog, "auth.login.help.authenticatorText")}/>
 <RouteRow href="/recover" onClick={cancelConditional} text={t(catalog, "auth.login.help.codeLink")} hint={t(catalog, "auth.login.help.codeText")}/>
 </div></Fold></div>;
    const codeInvalid = !!codeError;
    // The sign-in is over (the code's 10 minutes, or the site refused it): only starting again helps.
    if (continuation && signInEnded)
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="clock" title={t(catalog, "auth.login.twoStepVerification")} description="" focusTitle={moved} footer={null}>
 <AuthAlert>{t(catalog, "auth.emailCode.ended")}</AuthAlert>
 <button type="button" className="btn wide authPrimary" ref={startAgainButton} onClick={startAgain}>{t(catalog, "auth.emailCode.startAgain")}</button>
 </AuthShell>;
    // "Check your email": the address shown is the one typed here; the site never says which address it wrote to.
    if (continuation && emailOpen && emailStep)
        return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon="mail" title={t(catalog, "auth.emailCode.title")} description={t(catalog, "auth.emailCode.sentTo", { email })} focusTitle={moved} footer={null}>
 {error ? <AuthAlert>{error}</AuthAlert> : null}
 {rememberChoice("login-remember-email")}
 <EmailCodeForm catalog={catalog} id="login-email" sent={emailStep} busy={busy} clear={clearEmailCode} inputRef={codeField} submitLabel={t(catalog, "auth.continue")} submitClass="btn wide authPrimary" feedback={feedback} onCode={value => void submitEmailCode(value)} onResend={() => void sendEmailCode()}/>
 <div className="row between authMfaAlternatives">
 <button type="button" className="link sm au-txt authBackButton" disabled={busy} onClick={() => {
                setEmailOpen(false);
                setError(null);
            }}>{t(catalog, "auth.emailCode.back")}</button>
 </div>
 {emailAnnouncer.region}
 </AuthShell>;
    // The last of the ways after a password, drawn quieter than the passkey: the fallback for a device without one.
    const emailChoice = offered.includes('email_code') && client.sendEmailSignInCode && client.completeEmailSignInCode
        ? <div className="au-pick authEmailChoice"><Choice icon="mail" text={t(catalog, "auth.emailCode.choice")} say={t(catalog, "auth.emailCode.choiceHint")} sayId="login-email-code-hint" describedBy="login-email-code-hint" disabled={busy} onClick={openEmailCode}/></div>
        : null;
    return <AuthShell eyebrow={t(catalog, "auth.login.welcomeBack")} say={t(catalog, "auth.login.welcomeBack")} icon={continuation ? "lock" : "user"} title={continuation ? t(catalog, "auth.login.twoStepVerification") : t(catalog, "auth.login.backToGraph")} description={t(catalog, "auth.login.securityPolicy")} focusTitle={moved} footer={null}>
 {error ? <AuthAlert>{error}</AuthAlert> : null}
 {continuation ? <>
 {/* After email and password the browser offers only this account's passkeys; one kept on a phone is reached through
     the browser's phone option and its code, which the quiet line under the choice says. */}
 {offered.includes('passkey') ? <><div className="au-pick"><Choice icon="key" main text={t(catalog, "auth.passkey.signIn")} say={t(catalog, "auth.passkey.phoneHint")} sayId="login-passkey-phone" describedBy="login-passkey-phone" disabled={busy} onClick={() => void passkey()}/></div><hr className="hr"/></> : null}
 <div className="stack g16">
 {offered.includes('totp') || offered.includes('recovery_code') ? <form className="stack g16 authForm authMfaForm" noValidate method="post" action="/login" onSubmit={e => {
                    e.preventDefault();
                    const digits = method === 'totp' ? sixDigitCodeToSend(code) : code;
                    if (digits === null) {
                        setCodeError(t(catalog, "auth.login.codeFormat"));
                        codeField.current?.focus();
                        codeAnnouncer.announce(t(catalog, "auth.login.codeFormat"));
                        feedback.shake();
                        return;
                    }
                    void submitCode(digits);
                }} aria-busy={busy}>
 {method === 'totp' ? rememberChoice("login-remember") : null}
 <div className={codeInvalid ? "field bad authField" : "field authField"}>
 <label className="label" htmlFor="login-code">{method === 'totp' ? t(catalog, "auth.login.authenticationCodeLabel") : t(catalog, "auth.login.recoveryCodeLabel")}</label>
 <input ref={codeField} className={method === 'totp' ? 'input code' : 'input authRecoveryInput'} aria-invalid={codeInvalid} aria-describedby={[method === 'totp' ? 'login-code-help' : '', codeError ? 'login-code-error' : ''].filter(Boolean).join(' ') || undefined} id="login-code" name="code" value={code} autoComplete="one-time-code" inputMode={method === 'totp' ? 'numeric' : 'text'} maxLength={method === 'totp' ? undefined : 128} disabled={busy} autoFocus onChange={e => {
                    if (method !== 'totp') {
                        if (e.target.value !== code)
                            attempt.current.edited();
                        setCode(e.target.value);
                        return;
                    }
                    // No maxLength here: a browser would silently cut a pasted 8-digit string to 6 digits.
                    const typed = readSixDigitCode(e.target.value);
                    const shown = typed.valid ? typed.digits : e.target.value;
                    if (shown !== code)
                        attempt.current.edited();
                    setCode(shown);
                    setCodeError(typed.valid ? null : t(catalog, "auth.login.codeFormat"));
                    // Said once when the field turns invalid (a letter typed), not on every further key.
                    if (!typed.valid && codeError === null)
                        codeAnnouncer.announce(t(catalog, "auth.login.codeFormat"));
                    if (typed.complete)
                        void submitCode(typed.digits);
                }}/>
 <p className="help" id="login-code-help" hidden={method !== 'totp'}>{t(catalog, "auth.login.authenticatorInstruction")}</p>
 <InlineFieldMessage id="login-code-error" message={codeError}/>
 </div>
 <button ref={feedback.button} className="btn wide" type="submit" disabled={busy}>{t(catalog, "auth.continue")}</button>
 {codeAnnouncer.region}
 </form> : null}
 {emailChoice}
 <div className="row between authMfaAlternatives">
 {offered.includes('recovery_code') && method !== 'recovery_code' ? <button type="button" className="link sm au-txt" disabled={completing} onClick={() => {
                        if (dispatched.current) return;
                        cancelConditional();
                        flight.current = false;
                        setBusy(false);
                        setMethod('recovery_code');
                        setCodeError(null);
                        setCode('');
                        attempt.current.edited();
                    }}>{t(catalog, "auth.login.useRecoveryCode")}</button> : null}
 {offered.includes('totp') && method !== 'totp' ? <button type="button" className="link sm au-txt" disabled={completing} onClick={() => {
                        if (dispatched.current) return;
                        cancelConditional();
                        flight.current = false;
                        setBusy(false);
                        setMethod('totp');
                        setCodeError(null);
                        setCode('');
                        attempt.current.edited();
                    }}>{t(catalog, "auth.login.useAuthenticatorCode")}</button> : null}
 <button type="button" className="link sm au-txt authBackButton" disabled={busy} onClick={startAgain}>{t(catalog, "auth.login.backToSignIn")}</button>
 </div>
 </div>
 {emailAnnouncer.region}
 {!dispatched.current ? cantSignIn : null}
 </> : <>
 {/* Google and the other companies first; the passkey button under them, drawn quieter, for a passkey kept on a phone
     or a security key. A passkey on this device needs no button: it shows in the email box's list (below). */}
 <SocialProviderButtons disabled={completing} client={client} catalog={catalog} onBegin={cancelConditional}/>
 <div className="au-pick">{passkeyChoice}</div>
 <hr className="hr"/>
 <div className="stack g16">
 <form className="stack g16 authForm" noValidate method="post" action="/login" onSubmit={submitCredentials} aria-busy={busy}>
 <div className={emailError ? "field bad authField" : "field authField"}><label className="label" htmlFor="login-email">{t(catalog, "auth.email")}</label><input className="input" id="login-email" name="email" type="email" autoComplete="username webauthn" autoFocus placeholder={t(catalog, "auth.emailPlaceholder")} value={email} onChange={e => {
                cancelConditional();
                setEmail(e.target.value);
                setEmailError(null);
            }} required aria-invalid={!!emailError} aria-describedby={emailError ? 'login-email-error' : undefined} disabled={busy}/><InlineFieldMessage id="login-email-error" message={emailError}/></div>
 <div className={passwordError ? "field bad authField" : "field authField"}><label className="label" htmlFor="login-password">{t(catalog, "auth.password")}</label><input className="input" id="login-password" name="password" type="password" autoComplete="current-password" value={password} onChange={e => {
                cancelConditional();
                setPassword(e.target.value);
                setPasswordError(null);
            }} required aria-invalid={!!passwordError} aria-describedby={passwordError ? 'login-password-error' : undefined} disabled={busy}/><InlineFieldMessage id="login-password-error" message={passwordError}/></div>
 {botCheck.widget}
 <button ref={feedback.button} type="submit" className="btn wide authPrimary" disabled={busy}>{busy ? t(catalog, "auth.login.checking") : t(catalog, "auth.continue")}</button>
 {credentialsAnnouncer.region}
 </form>
 {/* The question is said as text and the action as a link (30-auth.js); the button keeps the whole sentence as its name. */}
 <p className="sm t2 authResendEntry">{resendQuestion ? <>{resendQuestion} </> : null}<button type="button" className="link au-txt" ref={resendEntry} disabled={busy} aria-label={resendQuestion ? t(catalog, "auth.login.resendVerification") : undefined} onClick={() => {
                cancelConditional();
                setError(null);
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
