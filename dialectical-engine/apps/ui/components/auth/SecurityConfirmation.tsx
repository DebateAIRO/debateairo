"use client";
import { useEffect, useId, useRef, useState } from 'react';
import { ContractHttpError, type AuthMethodsResponse, type ContractClient, type StepUpAuthorizationRequest, type StepUpResponse } from '@debateai/contract';
import { contractClient } from '@/lib/api';
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { namePasskeysForAccount } from '@/lib/passkeyNames';
import { matchingSecurityGrant, type ConfirmedSecurityAction } from '@/lib/securityConfirmation';
import { createCodeAttempt } from '@/lib/authCodeAttempt';
import { readSixDigitCode } from '@/lib/sixDigitCode';
import { InlineFieldMessage, useFormAnnouncer } from './InlineFieldMessage';
import { I } from '@/components/ui/kit';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { safeReturnPath } from '@/lib/returnPath';
export type SecurityConfirmationClient = Partial<Pick<ContractClient, 'authMethods' | 'beginPasskeyStepUp' | 'completePasskeyStepUp' | 'stepUp' | 'beginSocialStepUp' | 'readAccountEmail'>>;
export interface SecurityConfirmationProps {
    authorization: StepUpAuthorizationRequest;
    catalog: MessageCatalog;
    client?: SecurityConfirmationClient;
    browser?: ConsumerWebAuthnBrowser;
    initialProof?: StepUpResponse;
    disabled?: boolean;
    onConfirmed: (result: ConfirmedSecurityAction) => void | Promise<void>;
    onCancel?: () => void;
    onError?: (failure: unknown) => void;
    onBeforeProviderRedirect?: (context: {authorization: StepUpAuthorizationRequest; isCurrent: () => boolean}) => void | boolean | Promise<void | boolean>;
    /**
     * How the ways to confirm are drawn. "buttons" (default): the account pages' identity check (40-settings checkFirst /
     * checkCode), a wide button per way. "radios": the classic debate page's delete dialog (15-classic ClassicDelete), the
     * ways as a radio group, the fields under the chosen one, and Cancel before Confirm at the end of the row.
     */
    look?: 'buttons' | 'radios';
    /** What is confirmed cannot be undone: Confirm is drawn red (the design's .btn.danger). */
    destructive?: boolean;
}
/** Exact action/target proof. Callback executes with the current rotated cookie/CSRF pair. */
export function SecurityConfirmation({ authorization, catalog, client = contractClient, browser: provided, initialProof, disabled = false, onConfirmed, onCancel, onError, onBeforeProviderRedirect, look = 'buttons', destructive = false }: SecurityConfirmationProps) {
    const enabled = useRef(!disabled);
    enabled.current = !disabled;
    const usedInitial = useRef<string | null>(null);
    const id = useId();
    const browser = useRef(provided ?? createConsumerWebAuthnBrowser()).current;
    const flight = useRef(false);
    const sequence = useRef(0);
    const attempt = useRef(createCodeAttempt());
    const key = JSON.stringify(authorization);
    const authorizationKey = useRef(key);
    authorizationKey.current = key;
    const [methods, setMethods] = useState<AuthMethodsResponse | null>(null);
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Set when the session behind this check has ended: the sign-in link that brings the person back here.
    const [signInAgain, setSignInAgain] = useState<string | null>(null);
    const [passwordMode, setPasswordMode] = useState(false);
    // The radio look only: the passkey is the chosen way, and Confirm starts it.
    const [passkeyChosen, setPasskeyChosen] = useState(false);
    const announcer = useFormAnnouncer();
    // Keyboard audit 2026-11-12: a refused password + code disabled both fields while it ran, so focus fell to
    // <body>. Bumped on a refusal; the effect runs once the fields are enabled again.
    const passwordField = useRef<HTMLInputElement>(null);
    const codeField = useRef<HTMLInputElement>(null);
    const [refocusPassword, setRefocusPassword] = useState(0);
    useEffect(() => {
        if (refocusPassword)
            passwordField.current?.focus();
    }, [refocusPassword]);
    useEffect(() => {
        sequence.current++;
        browser.cancel();
        flight.current = false;
        setBusy(false);
        let active = true;
        void (client.authMethods ?? contractClient.authMethods)().then(value => {
            if (active)
                setMethods(value);
        }, () => {
            if (active)
                setError(t(catalog, "auth.security.unavailable"));
        });
        return () => {
            active = false;
            sequence.current++;
            browser.cancel();
            flight.current = false;
        };
    }, [key, client, browser, catalog, disabled]);
    async function finish(result: StepUpResponse) {
        if (!enabled.current || !matchingSecurityGrant(result, authorization))
            throw new Error('STEP_UP_TARGET_MISMATCH');
        setPassword('');
        setCode('');
        window.dispatchEvent(new Event('debateai:staff-session-ended'));
        // 2026-10-09: a used recovery code is never refilled, so nothing is held back to show a replacement code first.
        await onConfirmed(result);
    }
    async function passkey() {
        if (flight.current || disabled)
            return;
        flight.current = true;
        setBusy(true);
        setError(null);
        setSignInAgain(null);
        const owner = sequence.current;
        browser.cancel();
        try {
            const options = await (client.beginPasskeyStepUp ?? contractClient.beginPasskeyStepUp)(authorization);
            if (owner !== sequence.current)
                return;
            const credential = await browser.authenticate(options.options);
            if (owner !== sequence.current)
                return;
            const result = await (client.completePasskeyStepUp ?? contractClient.completePasskeyStepUp)({ challenge_handle: options.challenge_handle, credential });
            // The browser is given the account's email as this passkey's name (older passkeys carry a placeholder).
            // The action goes on at once; the rename is only a label.
            void namePasskeysForAccount({ readAccountEmail: client.readAccountEmail ?? contractClient.readAccountEmail }, credential.response?.userHandle);
            if (owner === sequence.current)
                await finish(result);
        }
        catch (failure) {
            if (owner === sequence.current) {
                if (onError)
                    onError(failure);
                else
                    setError(t(catalog, "auth.passkey.cancelled"));
            }
        }
        finally {
            if (owner === sequence.current) {
                flight.current = false;
                setBusy(false);
            }
        }
    }
    async function passwordProof(value: string, secret = password) {
        if (flight.current || disabled || !secret)
            return;
        if (!attempt.current.claim(key, value))
            return;
        flight.current = true;
        setBusy(true);
        setError(null);
        setSignInAgain(null);
        const owner = sequence.current;
        try {
            const result = await (client.stepUp ?? contractClient.stepUp)(secret, value, authorization);
            if (owner === sequence.current)
                await finish(result);
        }
        catch (failure) {
            if (owner === sequence.current) {
                const ended = failure instanceof ContractHttpError && (failure.serverCode === 'SESSION_REQUIRED' || failure.serverCode === 'COOKIE_SESSION_REQUIRED');
                if (!ended && failure instanceof ContractHttpError && (failure.status === 401 || failure.status === 429)) {
                    // The server never says whether the password or the code was wrong, so the password comes first;
                    // the old code goes, and typing the same six digits again is a new attempt.
                    setCode('');
                    attempt.current.edited();
                    setRefocusPassword(n => n + 1);
                }
                if (onError)
                    onError(failure);
                else if (failure instanceof ContractHttpError && (failure.serverCode === 'SESSION_REQUIRED' || failure.serverCode === 'COOKIE_SESSION_REQUIRED')) {
                    // The session itself ended (401 SESSION_REQUIRED, or 409 with no session cookie left): no password helps here.
                    setError(t(catalog, "auth.security.sessionExpired"));
                    setSignInAgain(`/login?next=${encodeURIComponent(safeReturnPath(window.location.pathname))}`);
                }
                else
                    // The server answers 401 for a wrong password or code (it never says which) and 429 while rate-limited.
                    setError(t(catalog, failure instanceof ContractHttpError && failure.status === 401 ? "auth.security.wrongPassword"
                        : failure instanceof ContractHttpError && failure.status === 429 ? "auth.security.tooManyAttempts" : "auth.security.unavailable"));
            }
        }
        finally {
            if (owner === sequence.current) {
                flight.current = false;
                setBusy(false);
            }
        }
    }
    async function provider(provider: 'google' | 'apple' | 'facebook' | 'x') {
        if (flight.current || disabled)
            return;
        const owner = sequence.current;
        const requestedAuthorization = key;
        flight.current = true;
        browser.cancel();
        setBusy(true);
        setError(null);
        setSignInAgain(null);
        try {
            const isCurrent = () => owner === sequence.current && requestedAuthorization === authorizationKey.current && enabled.current;
            const prepared = onBeforeProviderRedirect ? await onBeforeProviderRedirect({authorization, isCurrent}) : undefined;
            if (prepared === false) {
                if (isCurrent()) { flight.current = false; setBusy(false); setError(t(catalog, 'auth.social.unavailable')); }
                return;
            }
            if (!isCurrent()) return;
            const result = await (client.beginSocialStepUp ?? contractClient.beginSocialStepUp)(provider, authorization);
            if (owner !== sequence.current || requestedAuthorization !== authorizationKey.current || !enabled.current)
                return;
            window.location.assign(result.authorization_url);
        }
        catch {
            if (owner !== sequence.current || requestedAuthorization !== authorizationKey.current || !enabled.current)
                return;
            flight.current = false;
            setBusy(false);
            setError(t(catalog, "auth.social.unavailable"));
        }
    }
    // The design's identity check (40-settings checkFirst / checkCode): the ways to confirm as wide buttons, one under
    // the other; once "Password, 6-digit authentication code" is open, the passkey steps back to an outline, a rule
    // parts it from the open form, and the refusal sits on the red tint over the two fields.
    const cancel = (className: string) => onCancel ? <button type="button" className={className} onClick={() => {
                sequence.current++;
                browser.cancel();
                flight.current = false;
                setBusy(false);
                setError(null);
                setSignInAgain(null);
                setPassword('');
                setCode('');
                onCancel();
            }}>{t(catalog, "auth.security.cancel")}</button> : null;
    const passwordOpen = !!methods?.available_step_up_methods.includes('password_totp') && passwordMode;
    const hasPasskey = !!methods?.available_step_up_methods.includes('passkey');
    const refusal = error ? <div className="note bad" role="alert"><I.warn /><div><p className="t2">{error}{signInAgain ? <> <a className="link" href={signInAgain}>{t(catalog, "auth.signUp.logIn")}</a></> : null}</p></div></div> : null;
    // The catalogue joins the two words with a middle dot; the design shows them with a comma.
    const passwordWords = t(catalog, "auth.security.passwordMethod").split(/\s+·\s+/u).join(", ");
    const confirmClass = destructive ? "btn danger" : "btn";
    const hasPassword = !!methods?.available_step_up_methods.includes('password_totp');
    const passwordForm = (
 <form className="stack" method="post" action="/settings/security" noValidate onSubmit={e => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        const secret = String(data.get('security-password') ?? ''), typed = readSixDigitCode(String(data.get('security-code') ?? ''));
                        // Keyboard audit round 4: Confirm stays in the Tab order while something is missing (aria-disabled);
                        // a press, or Enter in a box, goes to the first of the two that is not complete.
                        if (!secret) { passwordField.current?.focus(); return; }
                        if (!typed.complete) { codeField.current?.focus(); return; }
                        void passwordProof(typed.digits, secret);
                    }}>
 <div className="field"><label className="label" htmlFor={`${id}-password`}>{t(catalog, "auth.password")}</label><input ref={passwordField} className="input" id={`${id}-password`} name="security-password" type="password" autoComplete="current-password" value={password} disabled={busy || disabled} onChange={e => {
                        setPassword(e.target.value);
                        attempt.current.edited();
                    }}/></div>
 <div className={codeError ? "field bad" : "field"}><label className="label" htmlFor={`${id}-code`}>{t(catalog, "auth.login.authenticationCodeLabel")}</label><input ref={codeField} className="input code" id={`${id}-code`} name="security-code" autoComplete="one-time-code" inputMode="numeric" value={code} disabled={busy || disabled} aria-invalid={!!codeError} aria-describedby={codeError ? `${id}-code-error` : undefined} onChange={e => {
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
                            void passwordProof(typed.digits, String(e.currentTarget.form ? new FormData(e.currentTarget.form).get('security-password') ?? '' : password));
                    }}/><InlineFieldMessage id={`${id}-code-error`} message={codeError}/></div>
 {look === 'radios'
 ? <div className="row end g8">{cancel("btn out")}<button type="submit" className={confirmClass} disabled={busy || disabled} aria-disabled={!password || !readSixDigitCode(code).complete || undefined}>{t(catalog, "auth.security.confirm")}</button></div>
 : <div className="row g12"><button type="submit" className={confirmClass} disabled={busy || disabled} aria-disabled={!password || !readSixDigitCode(code).complete || undefined}>{t(catalog, "auth.security.confirm")}</button>{cancel("btn quiet")}</div>}
 {announcer.region}
 </form>);
    // tabIndex -1: a screen that opens this check away from the pressed button puts focus on it (PublicationControl).
    return <section className="authSecurityConfirmation stack g12" tabIndex={-1} aria-label={t(catalog, "auth.security.title")}>
 {initialProof ? <>{refusal}<div className="row g12"><button type="button" className="btn" disabled={busy || disabled} onClick={async () => {
                const result = initialProof!;
                if (!matchingSecurityGrant(result, authorization)) {
                    setError(t(catalog, "auth.security.unavailable"));
                    return;
                }
                if (flight.current || usedInitial.current === result.step_up_grant.token)
                    return;
                usedInitial.current = result.step_up_grant.token;
                flight.current = true;
                setBusy(true);
                try {
                    window.dispatchEvent(new Event("debateai:staff-session-ended"));
                    await onConfirmed(result);
                }
                catch {
                    setError(t(catalog, "auth.security.unavailable"));
                }
                finally {
                    flight.current = false;
                    setBusy(false);
                }
            }}>{t(catalog, "auth.security.confirm")}</button>{cancel("btn quiet")}</div></> : <>
{look === 'radios' ? <>
 {refusal}
 {methods?.available_step_up_methods.includes('provider') ? <div className="stack g8"><p className="sm t2">{t(catalog, "auth.security.providerProof")}</p><div className="stack g8 authSecurityActions">{methods.step_up_providers.map(providerId => <button type="button" className="btn out wide" key={providerId} disabled={busy || disabled} onClick={() => void provider(providerId)}>{t(catalog, "auth.social.continue", { provider: providerId === 'google' ? 'Google' : providerId === 'apple' ? 'Apple' : providerId === 'facebook' ? 'Facebook' : 'X' })}</button>)}</div></div> : null}
 {methods && (hasPasskey || hasPassword) ? <div className="stack g8" role="radiogroup" aria-label={t(catalog, "auth.security.title")}>
 {hasPasskey ? <label className="rad"><input type="radio" name={`${id}-way`} checked={passkeyChosen} disabled={busy || disabled} onChange={() => { setPasskeyChosen(true); setPasswordMode(false); }}/><span className="radBox" aria-hidden="true"/><span>{t(catalog, "auth.passkey.use")}</span></label> : null}
 {hasPassword ? <label className="rad"><input type="radio" name={`${id}-way`} checked={passwordMode} disabled={busy || disabled} onChange={() => { browser.cancel(); setPasskeyChosen(false); setPasswordMode(true); }}/><span className="radBox" aria-hidden="true"/><span>{passwordWords}</span></label> : null}
 </div> : null}
 {passwordOpen ? passwordForm : methods ? <div className="row end g8">{cancel("btn out")}{passkeyChosen && hasPasskey ? <button type="button" className={confirmClass} disabled={busy || disabled} onClick={() => void passkey()}>{t(catalog, "auth.security.confirm")}</button> : null}</div> : null}
 {!methods && !error ? <p className="t2" role="status">{t(catalog, "auth.login.checking")}</p> : null}
 {!methods ? cancel("btn out") : null}
 </> : <>
 {passwordOpen ? null : refusal}
 {methods?.available_step_up_methods.includes('provider') ? <div className="stack g8"><p className="sm t2">{t(catalog, "auth.security.providerProof")}</p><div className="stack g8 authSecurityActions">{methods.step_up_providers.map(providerId => <button type="button" className="btn out wide" key={providerId} disabled={busy || disabled} onClick={() => void provider(providerId)}>{t(catalog, "auth.social.continue", { provider: providerId === 'google' ? 'Google' : providerId === 'apple' ? 'Apple' : providerId === 'facebook' ? 'Facebook' : 'X' })}</button>)}</div></div> : null}
 {methods ? <div className="stack g8 authSecurityActions">
 {hasPasskey ? <button type="button" className={passwordOpen ? "btn out wide" : "btn wide"} disabled={busy || disabled} onClick={() => void passkey()}><I.key />{t(catalog, "auth.passkey.use")}</button> : null}
 {methods.available_step_up_methods.includes('password_totp') && !passwordOpen ? <button type="button" className="btn out wide" aria-expanded={false} aria-pressed={false} disabled={busy || disabled} onClick={() => {
                    browser.cancel();
                    setPasswordMode(true);
                }}>{passwordWords}</button> : null}
 {passwordOpen ? null : cancel("btn quiet wide")}
 </div> : null}
 {passwordOpen ? <>
 {hasPasskey ? <hr className="hr" /> : null}
 <button type="button" className="b st-lb" aria-expanded={true} aria-pressed={true} disabled={busy || disabled} onClick={() => {
                    browser.cancel();
                    setPasswordMode(false);
                }}>{passwordWords}</button>
 {refusal}
 {passwordForm}</> : null}
 {!methods && !error ? <p className="t2" role="status">{t(catalog, "auth.login.checking")}</p> : null}
 {!methods ? cancel("btn quiet") : null}
 </>}
 </>}
 </section>;
}
