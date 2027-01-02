"use client";
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ContractHttpError, type AuthenticationResponse, type ContractClient, type LoginContinuationResponse } from '@debateai/contract';
import { clearStoredSupportConversation } from '@/components/support/conversation';
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { namePasskeysForAccount } from '@/lib/passkeyNames';
import { createCodeAttempt } from '@/lib/authCodeAttempt';
import { readSixDigitCode, sixDigitCodeToSend } from '@/lib/sixDigitCode';
import { signInEmailShape } from '@/lib/emailShape';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { botCheckRefusal, useBotCheck, withProof } from './BotCheck';
import { useContinueFeedback } from './continueFeedback';
import { useHeldError } from './useHeldError';
import type { SentEmailCode } from './EmailCodeForm';
import { useFormAnnouncer } from './InlineFieldMessage';

/*
 * The steps of signing in, apart from any screen: what each asks the site, in which order, and what became of it. The
 * sign-in page puts all of them together (components/LoginFlow.tsx); a dialog may take only some. SignInStepParts.tsx
 * draws them.
 *
 * Every screen has one run (useSignInRun) and gives it to each step it takes, so one press at a time is answered and
 * leaving the screen drops whatever is still open. What is typed lives in the steps, so a dialog holds them inside itself,
 * never beside it. A step that signs the person in calls the screen's `finish`, unless the press was dropped meanwhile. The
 * screen decides what follows, and it is the screen that must tell the rest of the site: clearStoredSupportConversation()
 * and announceSessionChange(). A step clears the help chat itself only when the site may have signed the person in
 * without its answer reaching the page.
 */

/** How this sign-in's second step was done, as far as the offer of a passkey on this device needs to know. */
export type SignInProof = { kind: 'passkey'; attachment?: 'platform' | 'cross-platform' } | { kind: 'code'; accountHasPasskey: boolean; address: string } | { kind: 'email'; address: string }
    // The device was remembered earlier: the password alone, on a browser remembered for this account.
    | { kind: 'device' };
/** Called once the site has signed the person in. */
export type FinishSignIn = (result: AuthenticationResponse, proof: SignInProof) => void;

/** Why a step ended without signing in, for the screen to say in its own words or in the sign-in page's (signInRefusalText). */
export type SignInRefusal = 'passkey-closed' | 'passkey-not-here' | 'passkey-not-here-email-offered'
    /** `credentials`: the email and password were refused; `password-tries`: too many tries, whatever was typed; `sign-in-failed`: the site did not answer as it should. */
    | 'credentials' | 'password-tries' | 'sign-in-failed' | 'bot-check-rejected' | 'bot-check-unavailable' | 'country'
    | 'app-code' | 'recovery-code' | 'code-tries' | 'code-not-checked'
    | 'email-code' | 'email-code-tries' | 'email-code-not-checked' | 'email-code-limit' | 'email-code-not-sent';
const REFUSAL_KEYS: Readonly<Record<SignInRefusal, string>> = Object.freeze({
    'passkey-closed': "auth.passkey.cancelled",
    'passkey-not-here': "auth.passkey.notOnThisDevice",
    'passkey-not-here-email-offered': "auth.passkey.notOnThisDeviceEmail",
    'credentials': "auth.login.signInFailed",
    'password-tries': "auth.login.signInFailed",
    'sign-in-failed': "auth.login.signInFailed",
    'bot-check-rejected': "auth.botCheck.rejected",
    'bot-check-unavailable': "auth.botCheck.unavailable",
    'country': "auth.signUp.countryUnavailable",
    'app-code': "auth.login.authenticationCodeRejected",
    'recovery-code': "auth.login.recoveryCodeRejected",
    'code-tries': "auth.login.tooManyAttempts",
    'code-not-checked': "auth.login.verificationFailed",
    'email-code': "auth.emailCode.wrong",
    'email-code-tries': "auth.emailCode.tooManyTries",
    'email-code-not-checked': "auth.emailCode.checkFailed",
    'email-code-limit': "auth.emailCode.tooManyCodes",
    'email-code-not-sent': "auth.emailCode.sendFailed"
});
/** The sign-in page's sentence for a refusal. */
export function signInRefusalText(catalog: MessageCatalog, refusal: SignInRefusal): string {
    // The one sentence that points to another way names it as its choice card does.
    return refusal === 'passkey-not-here-email-offered' ? t(catalog, REFUSAL_KEYS[refusal], { action: t(catalog, "auth.emailCode.choice") })
        : t(catalog, REFUSAL_KEYS[refusal]);
}

/** The browser's prompt ended without a passkey (closed, or none of the named passkeys here), or the site refused the one given. */
function passkeyNotUsed(failure: unknown): boolean {
    return (typeof failure === 'object' && failure !== null && (failure as { name?: unknown }).name === 'NotAllowedError')
        || (failure instanceof ContractHttpError && failure.serverCode === 'AUTH_CREDENTIALS_INVALID');
}

/**
 * What the steps of one screen share: which press is being answered, why the last one was refused, the field a code is
 * typed in, and the Continue button's fill. `client` is only watched: a new one ends whatever the old one was asked.
 *
 * `flight` is held from a press to its answer, and `dispatched` once a proof has been sent: from then on the person may
 * be signed in, so nothing may change the way they are signing in. `sequence` numbers the presses: an answer whose number
 * is no longer the current one is dropped.
 */
export function useSignInRun({ client, browser: provided }: { client: object; browser?: ConsumerWebAuthnBrowser }) {
    const browser = useRef(provided ?? createConsumerWebAuthnBrowser()).current;
    const flight = useRef(false);
    const dispatched = useRef(false);
    const [completing, setCompleting] = useState(false);
    const sequence = useRef(0);
    const conditional = useRef<AbortController | null>(null);
    const conditionalOptions = useRef<Promise<unknown> | null>(null);
    const [busy, setBusy] = useState(false);
    // The refusal stays up while the next press runs and goes with its answer (useHeldError.ts).
    const held = useHeldError();
    const setRefusal: (refusal: SignInRefusal | null) => void = held.say;
    // Continue fills while the answer is checked, and a wrong answer shakes what it is about (continueFeedback.ts).
    const feedback = useContinueFeedback();
    const codeField = useRef<HTMLInputElement>(null);
    // Bumped after a refused code: once the field is enabled again, focus goes back to it.
    const [refocusCode, setRefocusCode] = useState(0);
    useEffect(() => {
        if (refocusCode)
            codeField.current?.focus();
    }, [refocusCode]);
    function cancelConditional() {
        sequence.current++;
        // A press still running is dropped (or has just signed the person in): the refusal it kept up goes with it.
        if (flight.current)
            held.settle(held.since());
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
    /**
     * The press numbered `owner` is over; one that was dropped meanwhile leaves the screen to whatever replaced it.
     * `noted` is what `noteRefusal` gave as the press began: a refusal from before it goes now, unless it was refused too.
     */
    function release(owner: number, noted?: number) {
        if (owner !== sequence.current)
            return;
        if (noted !== undefined)
            held.settle(noted);
        flight.current = false;
        dispatched.current = false;
        setCompleting(false);
        setBusy(false);
    }
    /** Ends the run once the person is signed in: nothing open may answer any more. */
    function end() {
        cancelConditional();
        release(sequence.current);
    }
    // Leaving the screen drops an open browser prompt, and any answer still to come.
    useEffect(() => () => {
        cancelConditional();
    }, [browser, client]);
    return {
        browser, flight, dispatched, sequence, conditional, conditionalOptions, feedback, codeField,
        completing, setCompleting, busy, setBusy, setRefusal,
        refusal: held.error as SignInRefusal | null,
        /** Changes with every refusal, so the same one is read out again. */
        refusalRound: held.round,
        noteRefusal: held.since,
        refocusCode: () => setRefocusCode(n => n + 1),
        cancelConditional, waitForConditionalPreparation, release, end
    };
}
export type SignInRun = ReturnType<typeof useSignInRun>;

export type PasskeyStepClient = Partial<Pick<ContractClient, 'beginPasskeyLogin' | 'completePasskeyLogin' | 'readAccountEmail' | 'sendEmailSignInCode'>>;
/**
 * The passkey the browser offers in the email box's own list: asked for once the screen opens, and answered only if the
 * person picks it there. Any other way of signing in drops it (run.cancelConditional). It needs an email box with
 * autocomplete "webauthn" on screen (SignInStepParts.tsx's PasswordForm has one).
 */
export function usePasskeyFromEmailBox(run: SignInRun, { client, finish }: { client: PasskeyStepClient; finish: FinishSignIn }): void {
    const { browser, flight, dispatched, sequence, conditional, conditionalOptions, setCompleting, setBusy } = run;
    // The run ends it with the screen, on the same change.
    useEffect(() => {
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
                run.release(owner);
            }
        })();
    }, [browser, client]);
}

/**
 * The passkey button. On its own it signs in with any passkey of the site; after email and password, with the
 * `continuation` the site gave, only with one of that account's.
 */
export function usePasskeyStep(run: SignInRun, { client, finish, continuation = null }: {
    client: PasskeyStepClient;
    finish: FinishSignIn;
    continuation?: LoginContinuationResponse | null;
}) {
    const { browser, flight, dispatched, sequence } = run;
    async function press() {
        if (flight.current || !client.beginPasskeyLogin || !client.completePasskeyLogin)
            return;
        run.cancelConditional();
        const owner = sequence.current;
        flight.current = true;
        run.setBusy(true);
        const noted = run.noteRefusal();
        try {
            if (!await run.waitForConditionalPreparation(owner))
                return;
            const options = await client.beginPasskeyLogin(continuation ? { continuation_token: continuation.challenge_token } : undefined);
            if (owner !== sequence.current)
                return;
            const credential = await browser.authenticate(options.options);
            if (owner !== sequence.current)
                return;
            dispatched.current = true;
            run.setCompleting(true);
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
                run.setRefusal(!continuation || !passkeyNotUsed(failure) ? 'passkey-closed'
                    : continuation.available_methods.includes('email_code') && client.sendEmailSignInCode ? 'passkey-not-here-email-offered'
                    : 'passkey-not-here');
        }
        finally {
            run.release(owner, noted);
        }
    }
    return { press };
}
export type PasskeyStep = ReturnType<typeof usePasskeyStep>;

/**
 * Email and password. `submit` reads the form's own fields named `email` and `password`, so a password a browser filled
 * in without telling the page still counts. The answer is either a second step to do (`secondStep`) or, on a browser
 * remembered for this account, the sign-in itself (`finish`).
 */
export function usePasswordStep(run: SignInRun, { client, catalog, locale, turnstile, finish, secondStep }: {
    client: Pick<ContractClient, 'beginLogin'>;
    catalog: MessageCatalog;
    /** The language the bot check's widget speaks. */
    locale: string;
    /** Public Turnstile config for the bot check (action "login"), which the server requires only while its setting is on. */
    turnstile?: TurnstilePublicConfig;
    finish: FinishSignIn;
    secondStep: (continuation: LoginContinuationResponse) => void;
}) {
    const { flight, sequence, feedback } = run;
    const botCheck = useBotCheck(turnstile, 'login', locale);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [emailError, setEmailError] = useState<string | null>(null);
    const [passwordError, setPasswordError] = useState<string | null>(null);
    // One live region per form: says the first error of a failed submit.
    const announcer = useFormAnnouncer();
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (flight.current)
            return;
        run.cancelConditional();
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
            announcer.announce(addressError ?? secretError);
            feedback.shake();
            return;
        }
        flight.current = true;
        run.setBusy(true);
        const noted = run.noteRefusal();
        feedback.start();
        const owner = sequence.current;
        let checked = false;
        try {
            if (!await run.waitForConditionalPreparation(owner))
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
            secondStep(result);
        }
        catch (failure) {
            // The bot check's refusal says what to do about it. An address where the service is not offered gets the
            // sign-up page's sentence.
            const refusal = botCheckRefusal(failure);
            const drained = feedback.wrong();
            if (drained)
                await drained;
            if (owner === sequence.current) {
                // The site refused the email and password: both shake together, as the message never says which was wrong.
                // Any other refusal (the bot check, the country, the site down) shakes the alert that says it.
                const country = failure instanceof ContractHttpError && failure.serverCode === 'COUNTRY_SERVICE_UNAVAILABLE';
                const credentialsRefused = refusal === null && !country && failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;
                run.setRefusal(refusal === 'rejected' ? 'bot-check-rejected' : refusal === 'unavailable' ? 'bot-check-unavailable'
                    : country ? 'country' : !credentialsRefused ? 'sign-in-failed' : (failure as ContractHttpError).status === 429 ? 'password-tries' : 'credentials');
                feedback.shake(credentialsRefused ? ['[name=email]', '[name=password]'] : []);
            }
        }
        finally {
            feedback.stop();
            // A proof is single-use, whatever the answer, and a check that failed may pass when run again: the widget
            // starts over for the next try.
            if (checked)
                botCheck.spent();
            run.release(owner, noted);
        }
    }
    return {
        email, password, emailError, passwordError, submit,
        /** The bot check's widget to draw inside the form, or null. */
        botCheckWidget: botCheck.widget,
        /** The form's live region, drawn once inside it. */
        announcement: announcer.region,
        typeEmail(value: string) {
            run.cancelConditional();
            setEmail(value);
            setEmailError(null);
        },
        typePassword(value: string) {
            run.cancelConditional();
            setPassword(value);
            setPasswordError(null);
        },
        /** Empties the password box; the address stays, for the second step and the passkey's name. */
        clearPassword: () => setPassword('')
    };
}
export type PasswordStep = ReturnType<typeof usePasswordStep>;

export type SecondStepClient = Pick<ContractClient, 'completeLogin'> & Partial<Pick<ContractClient, 'sendEmailSignInCode' | 'completeEmailSignInCode'>>;
/**
 * The second step after email and password: the authenticator app's code, a recovery code, or a code we email. `begin`
 * starts it with what the site answered to the password; until then `continuation` is null and nothing here is on screen.
 * `offered` are the ways the site allows for this account (a passkey among them: usePasskeyStep with `continuation`).
 */
export function useSecondStep(run: SignInRun, { client, catalog, address, finish }: {
    client: SecondStepClient;
    catalog: MessageCatalog;
    /** The address typed with the password: the site never says which address it wrote to. */
    address: string;
    finish: FinishSignIn;
}) {
    const { flight, dispatched, sequence, feedback, cancelConditional } = run;
    const attempt = useRef(createCodeAttempt());
    const [continuation, setContinuation] = useState<LoginContinuationResponse | null>(null);
    const [method, setMethod] = useState<'totp' | 'recovery_code'>('totp');
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState<string | null>(null);
    const codeAnnouncer = useFormAnnouncer();
    // "Email me a code": the last code sent (a new object for each), kept while "Back" shows the other ways, so pressing
    // the choice again reopens it instead of sending another; `emailOpen` is whether its step is on screen.
    // `signInEnded` is set once the sign-in itself is over (the code's 10 minutes, or the site refused it), when only
    // starting again helps.
    const [emailStep, setEmailStep] = useState<SentEmailCode | null>(null);
    const [emailOpen, setEmailOpen] = useState(false);
    const [signInEnded, setSignInEnded] = useState(false);
    // "Remember this device for 30 days", ticked before the authenticator or emailed code is typed (both send on
    // their sixth digit). Never sent with a recovery code: the site would not remember a browser for one.
    const [rememberDevice, setRememberDevice] = useState(false);
    const [clearEmailCode, setClearEmailCode] = useState(0);
    const emailAnnouncer = useFormAnnouncer();
    const offered = continuation?.available_methods ?? [];
    function begin(result: LoginContinuationResponse) {
        setContinuation(result);
        setEmailStep(null);
        setEmailOpen(false);
        setSignInEnded(false);
        setMethod(result.available_methods.includes('totp') ? 'totp' : 'recovery_code');
        setCode('');
        attempt.current.edited();
    }
    /** Puts the step away once the person is signed in; the next sign-in ticks "Remember this device" for itself. */
    function clear() {
        setContinuation(null);
        setEmailStep(null);
        setEmailOpen(false);
        setCode('');
        setRememberDevice(false);
    }
    /** Back to the email and password form, as "Back to log in" does: a sign-in that ended can only start again. */
    function startAgain() {
        cancelConditional();
        clear();
        setSignInEnded(false);
        run.setRefusal(null);
        setCodeError(null);
    }
    async function submitCode(value: string) {
        if (!continuation || flight.current)
            return;
        if (method === 'totp' && !attempt.current.claim(continuation.challenge_token, value))
            return;
        if (method === 'recovery_code' && !value.trim())
            return;
        flight.current = true;
        run.setBusy(true);
        const noted = run.noteRefusal();
        feedback.start();
        const owner = sequence.current;
        try {
            dispatched.current = true;
            run.setCompleting(true);
            const result = method === 'totp' && rememberDevice
                ? await client.completeLogin(continuation.challenge_token, value.trim(), true)
                : await client.completeLogin(continuation.challenge_token, value.trim());
            const filled = owner === sequence.current ? feedback.right() : null;
            if (filled)
                await filled;
            if (owner === sequence.current)
                finish(result, { kind: 'code', accountHasPasskey: continuation.available_methods.includes('passkey'), address });
        }
        catch (failure) {
            const credentialRefused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;
            if (!credentialRefused) clearStoredSupportConversation();
            const drained = feedback.wrong();
            if (drained)
                await drained;
            if (owner === sequence.current) {
                run.setRefusal(failure instanceof ContractHttpError && failure.status === 429 ? 'code-tries'
                    : !credentialRefused ? 'code-not-checked'
                    : method === 'recovery_code' ? 'recovery-code' : 'app-code');
                setCode('');
                attempt.current.edited();
                run.refocusCode();
                // The wrong code is gone from the field; the field shakes, so the person sees it was that.
                feedback.shake(['[name=code]']);
            }
        }
        finally {
            feedback.stop();
            run.release(owner, noted);
        }
    }
    /** The code form's own button (or Enter): six digits for the authenticator app, anything typed for a recovery code. */
    function submitTypedCode() {
        const digits = method === 'totp' ? sixDigitCodeToSend(code) : code;
        if (digits === null) {
            setCodeError(t(catalog, "auth.login.codeFormat"));
            run.codeField.current?.focus();
            codeAnnouncer.announce(t(catalog, "auth.login.codeFormat"));
            feedback.shake();
            return;
        }
        void submitCode(digits);
    }
    /** What the code field holds now; the authenticator app's sixth digit sends it. */
    function typeCode(value: string) {
        if (method !== 'totp') {
            if (value !== code)
                attempt.current.edited();
            setCode(value);
            return;
        }
        const typed = readSixDigitCode(value);
        const shown = typed.valid ? typed.digits : value;
        if (shown !== code)
            attempt.current.edited();
        setCode(shown);
        setCodeError(typed.valid ? null : t(catalog, "auth.login.codeFormat"));
        // Said once when the field turns invalid (a letter typed), not on every further key.
        if (!typed.valid && codeError === null)
            codeAnnouncer.announce(t(catalog, "auth.login.codeFormat"));
        if (typed.complete)
            void submitCode(typed.digits);
    }
    /** The authenticator app's code, or a recovery code, in the same field. */
    function switchMethod(next: 'totp' | 'recovery_code') {
        if (dispatched.current) return;
        cancelConditional();
        flight.current = false;
        run.setBusy(false);
        run.setRefusal(null);
        setMethod(next);
        setCodeError(null);
        setCode('');
        attempt.current.edited();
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
        run.setBusy(true);
        const noted = run.noteRefusal();
        try {
            const sent = await client.sendEmailSignInCode(continuation.challenge_token);
            if (owner !== sequence.current)
                return;
            setEmailStep({ expires_at: sent.expires_at, resend_after: sent.resend_after });
            setEmailOpen(true);
            setCodeError(null);
            // Said once per code: where it went, or that a new one replaced the last; the wait is beside its button.
            emailAnnouncer.announce(again ? t(catalog, "auth.emailCode.resent") : `${t(catalog, "auth.emailCode.title")}. ${t(catalog, "auth.emailCode.sentTo", { email: address })}`);
            if (again)
                run.refocusCode();
        }
        catch (failure) {
            if (owner !== sequence.current)
                return;
            if (failure instanceof ContractHttpError && failure.status === 401)
                setSignInEnded(true);
            else
                run.setRefusal(failure instanceof ContractHttpError && failure.status === 429 ? 'email-code-limit' : 'email-code-not-sent');
        }
        finally {
            run.release(owner, noted);
        }
    }
    /** The choice "Email me a code": a code sent earlier in this sign-in, still in its time, is shown again as it was. */
    function openEmailCode() {
        if (flight.current)
            return;
        if (emailStep && Date.parse(emailStep.expires_at) > Date.now()) {
            cancelConditional();
            run.setRefusal(null);
            setEmailOpen(true);
            return;
        }
        void sendEmailCode();
    }
    /** Back from the emailed code to the other ways; the code stays good. */
    function closeEmailCode() {
        setEmailOpen(false);
        run.setRefusal(null);
    }
    async function submitEmailCode(value: string) {
        if (!continuation || !emailStep || flight.current || !client.completeEmailSignInCode)
            return;
        const owner = sequence.current;
        const expiresAt = emailStep.expires_at;
        flight.current = true;
        run.setBusy(true);
        const noted = run.noteRefusal();
        feedback.start();
        try {
            dispatched.current = true;
            run.setCompleting(true);
            const result = rememberDevice
                ? await client.completeEmailSignInCode(continuation.challenge_token, value, true)
                : await client.completeEmailSignInCode(continuation.challenge_token, value);
            const filled = owner === sequence.current ? feedback.right() : null;
            if (filled)
                await filled;
            if (owner === sequence.current)
                finish(result, { kind: 'email', address });
        }
        catch (failure) {
            const credentialRefused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500;
            if (!credentialRefused) clearStoredSupportConversation();
            // A wrong code shakes in EmailCodeForm, once its field is emptied (`clearEmailCode`).
            const drained = feedback.wrong();
            if (drained)
                await drained;
            if (owner === sequence.current) {
                // A 401 is a wrong code, or a sign-in that is over; past the code's time it can only be the second.
                if (failure instanceof ContractHttpError && failure.status === 401 && Date.now() >= Date.parse(expiresAt))
                    setSignInEnded(true);
                else {
                    run.setRefusal(failure instanceof ContractHttpError && failure.status === 429 ? 'email-code-tries'
                        : failure instanceof ContractHttpError && failure.status === 401 ? 'email-code' : 'email-code-not-checked');
                    setClearEmailCode(n => n + 1);
                    run.refocusCode();
                }
            }
        }
        finally {
            feedback.stop();
            run.release(owner, noted);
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
    return {
        continuation, offered, begin, clear, startAgain,
        /** The sign-in itself is over: only `startAgain` helps. */
        signInEnded,
        method, code, codeError, typeCode, submitTypedCode, switchMethod,
        rememberDevice, setRememberDevice,
        /** The site offers a code by email for this account, and this screen can ask for one. */
        emailCodeOffered: offered.includes('email_code') && !!client.sendEmailSignInCode && !!client.completeEmailSignInCode,
        emailStep, emailOpen, clearEmailCode, openEmailCode, closeEmailCode, sendEmailCode, submitEmailCode,
        /** The code form's live region, drawn once inside it. */
        codeAnnouncement: codeAnnouncer.region,
        /** Says that a code was sent: drawn once on every screen of the second step, the emailed code's included. */
        emailAnnouncement: emailAnnouncer.region
    };
}
export type SecondStep = ReturnType<typeof useSecondStep>;
