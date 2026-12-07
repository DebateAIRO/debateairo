"use client";
import { useEffect, useRef, useState } from 'react';
import type { ContractClient, ConsumerRecoveryProofResponse } from '@debateai/contract';
import { contractClient } from '@/lib/contractClient';
import { takeFragmentToken } from '@/lib/mfaEnrollment';
import { safeReturnPath } from '@/lib/returnPath';
import { signInEmailShape } from '@/lib/authFormValidation';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import type { LocaleCode } from '@/lib/i18n/locales';
import { KnownPasswordRecoveryLink } from '../KnownPasswordRecoveryLink';
import resetEn from '@/messages/en/password-reset.json';
import { PASSWORD_RESET_LINK_KEY, useMfaRecoveryCatalog } from '@/components/MfaRecoveryCatalog';
import { AuthShell, useSelectedAuthCatalog } from '../AuthShell';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import { botCheckRefusal, useBotCheck, withProof } from './BotCheck';
import { OnboardingEvidence } from './OnboardingEvidence';
import { SecurityEnrollment } from './SecurityEnrollment';
import { clearStoredSupportConversation } from '../support/conversation';
import { useFormAnnouncer } from './InlineFieldMessage';
import { useDeadlineWarning, useStepFocus } from './timedStep';
import { AuthAlert, RouteRow, Ways, questionAndAction } from './AuthParts';
import { I } from '@/components/ui/kit';
/** The password-reset link's name in the reader's language, served by the layout of /recover; English when none was served. */
function PasswordResetLinkText() {
    const served = useMfaRecoveryCatalog()[PASSWORD_RESET_LINK_KEY];
    return <>{served ?? t(resetEn, "request.title")}</>;
}
/** The page at /recover: the reader's language and `auth` catalogue, and the public bot-check config its server page read. */
export function RecoveryPage({ turnstile }: { turnstile?: TurnstilePublicConfig }) {
    const { locale } = useChromeI18n();
    const catalog = useSelectedAuthCatalog(locale);
    return <RecoveryFlow catalog={catalog} locale={locale} turnstile={turnstile}/>;
}
export function RecoveryFlow({ catalog, locale, client = contractClient, onAuthenticated = () => window.location.assign(safeReturnPath(new URLSearchParams(window.location.search).get('next'))), turnstile }: {
    catalog: MessageCatalog;
    locale: LocaleCode;
    client?: ContractClient;
    onAuthenticated?: () => void;
    /** Public Turnstile config for the email step's bot check (required by the server only while its setting is on). */
    turnstile?: TurnstilePublicConfig;
}) {
    const botCheck = useBotCheck(turnstile, 'account-recovery', locale);
    const started = useRef(false);
    const flight = useRef(false);
    const [token, setToken] = useState('');
    const [email, setEmail] = useState('');
    const [code, setCode] = useState('');
    const [proof, setProof] = useState<ConsumerRecoveryProofResponse | null>(null);
    const [ready, setReady] = useState(false);
    const [expired, setExpired] = useState(false);
    const [sent, setSent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // The field the error belongs to, which then points at it (aria-invalid + aria-describedby).
    const [errorField, setErrorField] = useState<'email' | 'code' | null>(null);
    const expiredMessage = useRef<HTMLDivElement>(null);
    // Set when the proof runs out, so that step change lands on the expiry message (the email form, which
    // restarts recovery, follows it) instead of the headline.
    const expiryFocus = useRef(false);
    const announcer = useFormAnnouncer();
    // Each step replaces the controls that held focus: focus moves to the headline, or to the expiry message.
    const step = proof ? (ready ? 'enroll' : 'evidence') : token ? 'code' : sent ? 'sent' : 'email';
    const moved = useStepFocus(step, () => {
        if (!expiryFocus.current)
            return null;
        expiryFocus.current = false;
        return expiredMessage.current;
    });
    // About a minute before the proof's server deadline (WCAG 2.2.1). Once the set-up shows, SecurityEnrollment
    // warns about the same deadline itself.
    const warning = useDeadlineWarning(proof && !ready ? proof.expires_at : null, announcer.announce, t(catalog, 'auth.security.expiresSoon'));
    useEffect(() => {
        if (started.current)
            return;
        started.current = true;
        const hadToken = /token|%74oken/i.test(window.location.hash + window.location.search);
        const bearer = takeFragmentToken(window.location, window.history);
        if (bearer)
            setToken(bearer);
        else if (hadToken)
            setError(t(catalog, "auth.enroll.invalidLink"));
    }, []);
    useEffect(() => {
        if (!proof)
            return;
        const timer = setTimeout(() => {
            setProof(null);
            setReady(false);
            setToken('');
            setCode('');
            expiryFocus.current = true;
            setExpired(true);
        }, Math.max(0, new Date(proof.expires_at).getTime() - Date.now()));
        return () => clearTimeout(timer);
    }, [proof]);
    async function start(form: HTMLFormElement) {
        if (flight.current)
            return;
        const address = String(new FormData(form).get('email') ?? '').trim();
        setEmail(address);
        if (!signInEmailShape(address)) {
            setErrorField('email');
            setError(t(catalog, "auth.invalidEmail"));
            form.querySelector<HTMLElement>('[name=email]')?.focus();
            return;
        }
        flight.current = true;
        setBusy(true);
        setError(null);
        let checked = false;
        try {
            const proof = await botCheck.take();
            checked = true;
            await client.startRecovery(address, ...withProof(proof));
            setSent(true);
        }
        catch (failure) {
            const refusal = botCheckRefusal(failure);
            setErrorField(null);
            setError(refusal === 'rejected' ? t(catalog, "auth.botCheck.rejected") : refusal === 'unavailable' ? t(catalog, "auth.botCheck.unavailable")
                : t(catalog, "auth.login.verificationFailed"));
        }
        finally {
            // A proof is single-use, whatever the answer: the widget starts over for the next try.
            if (checked)
                botCheck.spent();
            flight.current = false;
            setBusy(false);
        }
    }
    async function prove(form: HTMLFormElement) {
        if (flight.current || !token)
            return;
        const savedCode = String(new FormData(form).get('code') ?? '').trim();
        setCode(savedCode);
        if (!savedCode) {
            setErrorField('code');
            setError(t(catalog, "auth.login.recoveryCodeRejected"));
            form.querySelector<HTMLElement>('[name=code]')?.focus();
            return;
        }
        flight.current = true;
        setBusy(true);
        setError(null);
        try {
            const result = await client.recoveryProve({ token, recovery_code: savedCode, method: 'passkey' });
            setToken('');
            setCode('');
            // Since 2026-10-09 a used code is never refilled: the proof carries no replacement code (the contract refuses one).
            setProof(result);
            clearStoredSupportConversation();
            window.dispatchEvent(new Event('debateai:staff-session-ended'));
        }
        catch {
            setErrorField('code');
            setError(t(catalog, "auth.login.recoveryCodeRejected"));
        }
        finally {
            flight.current = false;
            setBusy(false);
        }
    }
    const invalid = (field: 'email' | 'code') => error !== null && errorField === field;
    /* "No saved recovery code? Ask for help": the question as text, the way as a link (30-auth.js Recover). */
    const [askQuestion, askAction] = questionAndAction(t(catalog, 'auth.recoveryHelp.askLink'), locale);
    const askForHelp = <p className="sm t2">{askQuestion ? <>{askQuestion} </> : null}<a className="link" href="/recover/help" aria-label={askQuestion ? t(catalog, 'auth.recoveryHelp.askLink') : undefined}>{askAction}</a></p>;
    return <AuthShell eyebrow={t(catalog, "auth.login.recoveryAccess")} say={t(catalog, "auth.signUp.title")} icon="key" title={t(catalog, "auth.recovery.title")} description={t(catalog, "auth.recovery.description")} focusTitle={moved} footer={null}>
 {announcer.region}
 {error ? <AuthAlert id="recover-error">{error}</AuthAlert> : null}
 {/* Always mounted, so the expiry is announced as a change; focus lands here when the proof runs out. */}
 <div ref={expiredMessage} tabIndex={-1} className={expired ? 'note bad' : 'srOnly'} role="alert">{expired ? <><I.warn/><p>{t(catalog, "auth.recovery.restart")}</p></> : null}</div>
 {warning ? <div className="note ask"><I.clock/><div><p className="b">{t(catalog, 'auth.security.expiresSoon')}</p></div></div> : null}
 {proof ? ready ? <SecurityEnrollment catalog={catalog} client={client} authority={{ kind: 'recovery', token: proof.recovery_capability, expiresAt: proof.expires_at, availableMethods: proof.available_methods, totpUnavailableReason: proof.totp_unavailable_reason }} onAuthenticated={() => {
                setProof(null);
                onAuthenticated();
            }} onExpired={() => {
                setProof(null);
                setReady(false);
                expiryFocus.current = true;
                setExpired(true);
            }}/> : <OnboardingEvidence catalog={catalog} locale={locale} client={client} authority={{ kind: 'recovery', token: proof.recovery_capability }} onReady={() => setReady(true)}/> : token ? <div className="stack g16"><form className="stack g16 authForm" method="post" action="/recover" noValidate onSubmit={e => {
                e.preventDefault();
                void prove(e.currentTarget);
            }}><div className={invalid('code') ? "field bad authField" : "field authField"}><label className="label" htmlFor="recover-code">{t(catalog, "auth.login.recoveryCodeLabel")}</label><input className="input authRecoveryInput" id="recover-code" name="code" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} disabled={busy} aria-invalid={invalid('code')} aria-describedby={invalid('code') ? 'recover-error' : undefined}/></div><button type="submit" className="btn wide authPrimary" disabled={busy}>{t(catalog, "auth.continue")}</button></form>{askForHelp}</div> : sent ? <p className="t2 authFinePrint" role="status">{t(catalog, "auth.recovery.sent")}</p> : <div className="stack g16"><form className="stack g16 authForm" method="post" action="/recover" noValidate onSubmit={e => {
                e.preventDefault();
                void start(e.currentTarget);
            }}><div className={invalid('email') ? "field bad authField" : "field authField"}><label className="label" htmlFor="recover-email">{t(catalog, "auth.email")}</label><input className="input" id="recover-email" name="email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} disabled={busy} aria-invalid={invalid('email')} aria-describedby={invalid('email') ? 'recover-error' : undefined}/></div>{botCheck.widget}<button type="submit" className="btn wide authPrimary" disabled={busy}>{t(catalog, "auth.continue")}</button></form>{askForHelp}</div>}
 {!proof && !token ? <Ways><RouteRow href="/reset-password" text={<PasswordResetLinkText/>}/><KnownPasswordRecoveryLink/></Ways> : null}
 </AuthShell>;
}
