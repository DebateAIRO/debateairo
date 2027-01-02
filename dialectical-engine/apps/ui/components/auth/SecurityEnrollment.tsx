"use client";
import {ContractHttpError} from "@debateai/contract";
import {clearStoredSupportConversation} from "../support/conversation";
import {announceSessionChange} from "../support/sessionChange";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { I } from '@/components/ui/kit';
import { Choice } from './AuthParts';
import { Fold } from '@/components/ui/live';
import type { AuthenticationResponse, ConsumerRegistrationCredential, ContractClient, PasskeyRegistrationOptionsResponse, RecoveryEnrollmentOptionsResponse, TotpEnrollmentResponse } from '@debateai/contract';
import { contractClient } from '@/lib/contractClient';
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { namePasskeysForAccount } from '@/lib/passkeyNames';
import { createCodeAttempt } from '@/lib/authCodeAttempt';
import { readSixDigitCode } from '@/lib/sixDigitCode';
import { InlineFieldMessage, useFormAnnouncer } from './InlineFieldMessage';
import { useDeadlineWarning } from './timedStep';
import { useHeldError } from './useHeldError';
import { totpQrMatrix } from '@/lib/totpQr';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import authEnglish from '@/messages/en/auth.json';
import { focusIsLost } from '@/lib/focusGuard';
export type EnrollmentAuthority = {
    kind: 'pending';
    token: string;
} | {
    kind: 'grant';
    token: string;
} | {
    kind: 'recovery';
    token: string;
    expiresAt: string;
    availableMethods: readonly ('passkey' | 'totp')[];
    totpUnavailableReason?: 'PASSWORD_UNAVAILABLE' | null;
};
/** The set-up's own steps: the ways to choose from, or the authenticator app's QR code and the field for its code. */
export type SetUpStep = 'ways' | 'code';
/** The set-up key as the design shows it (30-auth.js ProtectAuthenticator: "JBSW Y3DP EHPK 3PXP"): in groups of four, so it is read and typed in parts. Copy takes the key itself. */
export function keyInFours(secret: string): string {
    return (secret.match(/.{1,4}/gu) ?? [secret]).join(' ');
}
/**
 * Making a passkey, written once for every page that makes one: the site's options for it, the browser's prompt, the
 * new passkey sent back, then the account's email given to the browser as its name when the page did not know it.
 * `current` is asked after each wait, so a step that was left or started again stops there and answers null; `sending`
 * is called just before the passkey is sent, from which point the step can no longer be taken back. A closed browser
 * prompt and every refusal are thrown to the caller.
 */
export async function makePasskey({ begin, complete, browser, client, accountLabel, current, sending }: {
    begin: () => Promise<PasskeyRegistrationOptionsResponse | RecoveryEnrollmentOptionsResponse>;
    complete: (challengeHandle: string, credential: ConsumerRegistrationCredential) => Promise<TotpEnrollmentResponse>;
    browser: ConsumerWebAuthnBrowser;
    client: Partial<Pick<ContractClient, 'readAccountEmail'>>;
    accountLabel?: string;
    current: () => boolean;
    sending: () => void;
}): Promise<TotpEnrollmentResponse | null> {
    const options = await begin();
    if (!current())
        return null;
    if (!('options' in options))
        throw new Error('PASSKEY_OPTIONS_INVALID');
    const credential = await browser.register(options.options, undefined, accountLabel);
    if (!current())
        return null;
    sending();
    const result = await complete(options.challenge_handle, credential);
    // A sign-up or recovery page may not know the account's email before the passkey is made (or knows it
    // only as typed); once the session exists, the browser is given the account's own email as the passkey's
    // name. A signed-in page that passed the email has nothing to fix.
    const naming = result.status === 'authenticated' || !accountLabel ? namePasskeysForAccount(client, options.options.user?.id) : null;
    if (naming)
        await naming;
    return result;
}
export type EnrollmentClient = Pick<ContractClient,'beginPasskeyEnrollment' | 'completePasskeyEnrollment' | 'beginTotpEnrollment' | 'completeTotpEnrollment' | 'beginRecoveryEnrollment' | 'completeRecoveryEnrollment'> & Partial<Pick<ContractClient, 'readAccountEmail'>>;
export function SecurityEnrollment({ authority, client = contractClient, catalog = authEnglish, browser: provided, onAuthenticated, onEnrolled, onExpired, availableMethods, deadline, accountLabel, variant = 'page', after, onStep }: {
    authority: EnrollmentAuthority;
    client?: EnrollmentClient;
    catalog?: MessageCatalog;
    browser?: ConsumerWebAuthnBrowser;
    onAuthenticated?: (result: AuthenticationResponse) => void;
    onEnrolled?: () => void;
    onExpired?: () => void;
    availableMethods?: readonly ('passkey' | 'totp')[];
    /**
     * An outer time limit this set-up runs under (the Settings step-up grant). It is warned about together
     * with the set-up's own, so one warning is shown; the caller still ends the step when it passes.
     */
    deadline?: string;
    /** The account's email, when the page knows it: the name the browser shows for the new passkey. */
    accountLabel?: string;
    /**
     * How it is drawn. 'page' (the sign-in pages, build/app/screens/30-auth.js ProtectChoose / ProtectAuthenticator):
     * the ways as living choice cards, the QR code on its own panel, the setup key in a fold. 'dialog' (Security,
     * 40-settings SecurityPasskey / SecurityAuthenticator): the body of the dialog whose title and sentence the caller
     * draws, its buttons in one row with `after` (the dialog's Cancel) beside them.
     */
    variant?: 'page' | 'dialog';
    after?: ReactNode;
    /**
     * Says which of its steps is drawn, before the step is painted. Both are under one title and the QR step is much the
     * taller, so the page's shell is told (its `step`) and centres each for itself.
     */
    onStep?: (step: SetUpStep) => void;
}) {
    const browser = useRef(provided ?? createConsumerWebAuthnBrowser()).current;
    const sequence = useRef(0);
    const flight = useRef(false);
    const dispatched = useRef(false);
    const [completing, setCompleting] = useState(false);
    const attempt = useRef(createCodeAttempt());
    const [busy, setBusy] = useState(false);
    // The alert stays up while the next try runs (useHeldError.ts).
    const alert = useHeldError();
    const { error, say: setError } = alert;
    // Set once this set-up has signed the person in: it stays drawn as it is, with its controls off, until the page
    // puts what follows in its place. Going back to the first choices there showed them for a moment.
    const over = useRef(false);
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState<string | null>(null);
    const codeField = useRef<HTMLInputElement>(null);
    const [refocusCode, setRefocusCode] = useState(0);
    const announcer = useFormAnnouncer();
    // A second, always-mounted polite region for the time warning: the form's region exists only with the form.
    const warningAnnouncer = useFormAnnouncer();
    const section = useRef<HTMLElement>(null);
    const expiredMessage = useRef<HTMLParagraphElement>(null);
    // Keyboard audit round 4: the time-out takes focus only from inside the set-up (or from nowhere), read before it goes.
    const expiryTakesFocus = useRef(false);
    // Set by the warning's Start again, so the new code field takes focus once the new set-up arrives.
    const restarted = useRef(false);
    useEffect(() => {
        if (refocusCode)
            codeField.current?.focus();
    }, [refocusCode]);
    const [showKey, setShowKey] = useState(false);
    const [expired, setExpired] = useState(false);
    const [enrolled, setEnrolled] = useState(false);
    const [totp, setTotp] = useState<{
        secret: string;
        uri: string;
        token: string;
        expiresAt: string;
    } | null>(null);
    // About a minute before the earliest server deadline (WCAG 2.2.1); no lifetime is changed here.
    const own = authority.kind === 'recovery' ? authority.expiresAt : totp?.expiresAt;
    const earliest = [own, deadline].filter((value): value is string => !!value).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
    const warning = useDeadlineWarning(expired || enrolled ? null : earliest, warningAnnouncer.announce, t(catalog, 'auth.security.expiresSoon'));
    // Starting the authenticator set-up again gives a new key with a fresh time limit, unless a recovery or
    // outer deadline is the one running out.
    const restartable = warning && authority.kind !== 'recovery' && totp !== null && earliest === totp.expiresAt;
    useEffect(() => {
        if (totp && restarted.current) {
            restarted.current = false;
            codeField.current?.focus();
        }
    }, [totp]);
    const stepShown = useRef(onStep);
    stepShown.current = onStep;
    useLayoutEffect(() => {
        // Started again: the choices stand in only until the new QR code comes, so the screen keeps its place for it.
        if (!totp && busy && restarted.current)
            return;
        stepShown.current?.(totp ? 'code' : 'ways');
    }, [totp, busy]);
    // The time-out message replaces the set-up the person was in: focus lands on it, and Start again follows.
    useEffect(() => {
        if (expired && (expiryTakesFocus.current || focusIsLost()))
            expiredMessage.current?.focus();
    }, [expired]);
    const allowed = authority.kind === 'recovery' ? authority.availableMethods : authority.kind === 'grant' ? availableMethods ?? ['passkey', 'totp'] : ['passkey', 'totp'];
    function clearCeremony() {
        sequence.current++;
        browser.cancel();
        flight.current = false;
        dispatched.current = false;
        setCompleting(false);
        setBusy(false);
        setTotp(null);
        setCode('');
        setCodeError(null);
        setShowKey(false);
        attempt.current.edited();
    }
    useEffect(() => {
        over.current = false;
        clearCeremony();
        setExpired(false);
        setEnrolled(false);
        return () => {
            sequence.current++;
            browser.cancel();
            flight.current = false;
            dispatched.current = false;
            setCompleting(false);
        };
    }, [authority.token, browser]);
    // Settings' dialog for an authenticator app (its only method): the person chose the app before the identity check,
    // so the dialog opens on the QR code itself (design SecurityAuthenticator) rather than asking for the same choice
    // again. A passkey still waits for its button, since the browser needs that press to make one. Beginning again with
    // the same grant is allowed (Start again does it), so a repeated effect only replaces the set-up.
    const straightToTotp = variant === 'dialog' && authority.kind === 'grant' && allowed.length === 1 && allowed[0] === 'totp';
    useEffect(() => {
        if (straightToTotp)
            void beginTotp();
    }, [authority.token, straightToTotp]);
    useEffect(() => {
        const expiresAt = authority.kind === 'recovery' ? authority.expiresAt : totp?.expiresAt;
        if (!expiresAt)
            return;
        const timer = setTimeout(() => {
            if (over.current)
                return;
            expiryTakesFocus.current = !!section.current?.contains(document.activeElement) || focusIsLost();
            clearCeremony();
            setExpired(true);
            onExpired?.();
        }, Math.max(0, new Date(expiresAt).getTime() - Date.now()));
        return () => clearTimeout(timer);
    }, [authority.token, authority.kind === 'recovery' ? authority.expiresAt : totp?.expiresAt]);
    function finish(result: TotpEnrollmentResponse) {
        if (result.status === 'authenticated') {
            // A new turn, so the request that ends here leaves the controls off.
            over.current = true;
            sequence.current++;
            browser.cancel();
            setError(null);
            clearStoredSupportConversation();
            announceSessionChange();
            onAuthenticated?.(result);
        }
        else {
            clearCeremony();
            setEnrolled(true);
            onEnrolled?.();
        }
    }
    async function passkey() {
        if (flight.current || expired)
            return;
        clearCeremony();
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const owner = sequence.current;
        try {
            const input = authority.kind === 'grant' ? { step_up_grant: authority.token } : { enrollment_token: authority.token };
            const recovery = authority.kind === 'recovery';
            const result = await makePasskey({
                begin: () => recovery ? client.beginRecoveryEnrollment({ recovery_capability: authority.token, method: 'passkey' }) : client.beginPasskeyEnrollment(input),
                complete: (challenge_handle, credential) => recovery ? client.completeRecoveryEnrollment({ recovery_capability: authority.token, challenge_handle, credential }) : client.completePasskeyEnrollment({ challenge_handle, credential }),
                browser, client, accountLabel,
                current: () => owner === sequence.current,
                sending: () => {
                    dispatched.current = true;
                    setCompleting(true);
                }
            });
            if (result && owner === sequence.current)
                finish(result);
        }
        catch (failure) {
            if (dispatched.current && authority.kind !== 'grant' && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            if (owner === sequence.current)
                setError(t(catalog, "auth.passkey.cancelled"));
        }
        finally {
            if (owner === sequence.current) {
                alert.settle(noted);
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    async function beginTotp() {
        if (expired || dispatched.current)
            return;
        clearCeremony();
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const owner = sequence.current;
        try {
            if (authority.kind === 'recovery') {
                const result = await client.beginRecoveryEnrollment({ recovery_capability: authority.token, method: 'totp' });
                if (result.method !== 'totp')
                    throw new Error('TOTP_OPTIONS_INVALID');
                if (owner === sequence.current)
                    setTotp({ secret: result.secret, uri: result.otpauthUri, token: result.challenge_handle, expiresAt: result.expires_at });
            }
            else {
                const result = await client.beginTotpEnrollment(authority.kind === 'grant' ? { step_up_grant: authority.token } : { enrollment_token: authority.token });
                if (owner === sequence.current)
                    setTotp({ secret: result.secret, uri: result.otpauthUri, token: result.enrollment_token, expiresAt: result.expires_at });
            }
        }
        catch (failure) {
            if (dispatched.current && authority.kind !== 'grant' && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            if (owner === sequence.current)
                setError(t(catalog, "auth.enroll.totpUnavailable"));
        }
        finally {
            if (owner === sequence.current) {
                alert.settle(noted);
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    async function submitCode(value: string) {
        if (!totp || flight.current || expired || !attempt.current.claim(`${authority.token}:${totp.token}`, value))
            return;
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const owner = sequence.current;
        try {
            dispatched.current = true;
            setCompleting(true);
            const result = authority.kind === 'recovery' ? await client.completeRecoveryEnrollment({ recovery_capability: authority.token, challenge_handle: totp.token, code: value }) : await client.completeTotpEnrollment({ enrollment_token: totp.token, code: value });
            if (owner === sequence.current)
                finish(result);
        }
        catch (failure) {
            if (dispatched.current && authority.kind !== 'grant' && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            if (owner === sequence.current) {
                setError(t(catalog, "auth.login.authenticationCodeRejected"));
                setCode('');
                attempt.current.edited();
                setRefocusCode(n => n + 1);
            }
        }
        finally {
            if (owner === sequence.current) {
                alert.settle(noted);
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    const matrix = totp ? totpQrMatrix(totp.uri) : null;
    if (enrolled)
        return <p role="status">{t(catalog, "auth.enroll.methodAdded")}</p>;
    const dialog = variant === 'dialog';
    // Drawn black on a white square whatever the theme, so it stays scannable in the dark theme.
    const qr = matrix ? <svg viewBox={`0 0 ${matrix.length + 8} ${matrix.length + 8}`} aria-hidden="true" focusable="false"><rect width="100%" height="100%" fill="white"/><path fill="black" d={matrix.flatMap((row, y) => row.flatMap((v, x) => v ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join('')}/></svg> : null;
    const refusal = error ? <div className="note bad" role="alert"><I.warn /><div><p className="t2" key={alert.round}>{error}</p></div></div> : null;
    const passkeyHelp = <>{t(catalog, "auth.enroll.passkeyExplanation")}{authority.kind === 'pending' ? <> {t(catalog, "auth.enroll.passkeyRecoveryCodesNext")}</> : null}</>;
    const restart = restartable ? <button type="button" className={dialog ? 'link st-lb' : 'link au-txt'} disabled={busy} onClick={() => {
                restarted.current = true;
                void beginTotp();
            }}>{t(catalog, "auth.enroll.startAgain")}</button> : null;
    const keyBox = totp ? <div className={dialog ? 'st-key' : 'au-key'}><span className={dialog ? 'st-keyT' : 'au-keyT'}>{dialog ? totp.secret : keyInFours(totp.secret)}</span><button type="button" className="btn out sm" onClick={() => void navigator.clipboard.writeText(totp.secret)}>{t(catalog, "auth.enroll.copySetupKey")}</button></div> : null;
    const codeComplete = readSixDigitCode(code).complete;
    const codeForm = totp ? <form className={dialog ? 'stack' : 'stack g16'} method="post" action="/enroll-mfa" noValidate onSubmit={e => {
                e.preventDefault();
                void submitCode(code);
            }}>
        <div className={codeError ? 'field bad' : 'field'}><label className="label" htmlFor="enrollment-code">{t(catalog, "auth.enroll.currentSixDigitCode")}</label>
        <input ref={codeField} className="input code" id="enrollment-code" name="code" value={code} autoComplete="one-time-code" inputMode="numeric" disabled={busy} aria-invalid={!!codeError} aria-describedby={codeError ? 'enrollment-code-error' : dialog ? 'enrollment-code-help' : undefined} onChange={e => {
                const typed = readSixDigitCode(e.target.value);
                const shown = typed.valid ? typed.digits : e.target.value;
                if (shown !== code)
                    attempt.current.edited();
                setCode(shown);
                setCodeError(typed.valid ? null : t(catalog, "auth.login.codeFormat"));
                // Said once when the field turns invalid (a letter typed), not on every further key.
                if (!typed.valid && codeError === null)
                    announcer.announce(t(catalog, "auth.login.codeFormat"));
                if (typed.complete)
                    void submitCode(typed.digits);
            }}/>{dialog && !codeError ? <p className="help" id="enrollment-code-help">{t(catalog, "auth.login.codeFormat")}</p> : null}<InlineFieldMessage id="enrollment-code-error" message={codeError}/></div>
        {dialog
            ? <div className="row g12"><button type="submit" className={busy || !codeComplete ? 'btn off' : 'btn'} disabled={busy || !codeComplete}>{t(catalog, "auth.continue")}</button>{after}</div>
            : <button type="submit" className={busy || !codeComplete ? 'btn wide off' : 'btn wide'} disabled={busy || !codeComplete}>{t(catalog, "auth.continue")}</button>}
        {announcer.region}
      </form> : null;
    // The setup's own time limit ran out (the link, if any, was used long before): say so and let the person start over.
    // The alert is always mounted, so the time-out is announced as a change.
    const expiredLine = <p ref={expiredMessage} tabIndex={-1} className={expired ? 'err' : 'srOnly'} role="alert">{expired ? <><I.warn /><span>{t(catalog, "auth.enroll.timedOut")}</span></> : null}</p>;
    const startOver = <button type="button" className={dialog ? 'btn' : 'btn wide'} onClick={() => {
                clearCeremony();
                setError(null);
                setExpired(false);
                // The choices replace the button that held focus.
                section.current?.focus();
            }}>{t(catalog, "auth.enroll.startAgain")}</button>;
    if (dialog)
        return <section ref={section} tabIndex={-1} className="authEnrollment stack g16" aria-label={t(catalog, "auth.enroll.securityTitle")}>
    {warningAnnouncer.region}
    {expiredLine}
    {expired ? <div className="row g12">{authority.kind === 'recovery' ? null : startOver}{after}</div> : <>
    {refusal}
    {warning ? <p className="sm t2">{t(catalog, 'auth.security.expiresSoon')} {restart}</p> : null}
    {allowed.includes('passkey') ? <p className="sr" id="enrollment-passkey-help">{passkeyHelp}</p> : null}
    {totp ? <>
      <div className="st-qrRow">
        <div className={qr ? 'st-qr is-code' : 'st-qr'} role="img" aria-label={t(catalog, "auth.enroll.scanQr")}>{qr}</div>
        <button type="button" className="link st-lb" aria-expanded={showKey} onClick={() => setShowKey(!showKey)}>{t(catalog, "auth.enroll.useSetupKey")}</button>
      </div>
      {showKey ? keyBox : null}
      {codeForm}
    </> : <div className="row g12">
      {allowed.includes('passkey') ? <button type="button" className={busy ? 'btn off' : 'btn'} aria-describedby="enrollment-passkey-help" disabled={busy} onClick={() => void passkey()}>{t(catalog, "auth.passkey.create")}</button> : null}
      {allowed.includes('totp') ? <button type="button" className={completing ? (allowed.includes('passkey') ? 'btn out off' : 'btn off') : allowed.includes('passkey') ? 'btn out' : 'btn'} disabled={completing} onClick={() => void beginTotp()}>{t(catalog, "auth.enroll.useAuthenticator")}</button> : null}
      {after}
    </div>}
    {totp && allowed.includes('passkey') ? <div className="row g12"><button type="button" className="btn out" aria-describedby="enrollment-passkey-help" disabled={busy} onClick={() => void passkey()}>{t(catalog, "auth.passkey.create")}</button></div> : null}
    {authority.kind === 'recovery' && authority.totpUnavailableReason === 'PASSWORD_UNAVAILABLE' ? <p className="t2">{t(catalog, "auth.recovery.passwordUnavailable")}</p> : null}
    </>}
  </section>;
    // The sign-in pages' set-up (30-auth ProtectChoose, ProtectAuthenticator): the ways are living choice cards (AuthParts
    // `Choice`), the passkey leading in blue; once the authenticator is chosen, its QR code in a panel, the setup key in a
    // fold, the code and a wide Continue, then a rule and the passkey as the other way.
    return <section ref={section} tabIndex={-1} className="authEnrollment stack g16" aria-label={t(catalog, "auth.enroll.securityTitle")}>
    {warningAnnouncer.region}
    {expiredLine}
    {expired ? authority.kind === 'recovery' ? null : startOver : <>
    {refusal}
    {warning ? <p className="sm t2">{t(catalog, 'auth.security.expiresSoon')}</p> : null}
    {restart}
    {totp ? <>
      <div className="panel au-qrRow">
        <div className="au-qr" role="img" aria-label={t(catalog, "auth.enroll.scanQr")}>{qr}</div>
        <p className="t2">{t(catalog, "auth.enroll.scanQr")}</p>
      </div>
      <div><Fold head={t(catalog, "auth.enroll.useSetupKey")} open={showKey} onToggle={setShowKey}>{keyBox}</Fold></div>
      {codeForm}
      {allowed.includes('passkey') ? <><hr className="hr" />
        <div className="au-pick"><Choice icon="key" text={t(catalog, "auth.passkey.create")} describedBy="enrollment-passkey-help" disabled={busy} onClick={() => void passkey()}/></div>
        <p className="srOnly" id="enrollment-passkey-help">{passkeyHelp}</p></> : null}
    </> : <div className="au-pick">
      {allowed.includes('passkey') ? <Choice icon="key" main text={t(catalog, "auth.passkey.create")} say={passkeyHelp} sayId="enrollment-passkey-help" describedBy="enrollment-passkey-help" disabled={busy} onClick={() => void passkey()}/> : null}
      {allowed.includes('totp') ? <Choice icon="phone" main={!allowed.includes('passkey')} text={t(catalog, "auth.enroll.useAuthenticator")} say={t(catalog, "auth.enroll.authenticatorSay")} disabled={completing} onClick={() => void beginTotp()}/> : null}
    </div>}
    {authority.kind === 'recovery' && authority.totpUnavailableReason === 'PASSWORD_UNAVAILABLE' ? <p className="t2">{t(catalog, "auth.recovery.passwordUnavailable")}</p> : null}
    </>}
  </section>;
}
