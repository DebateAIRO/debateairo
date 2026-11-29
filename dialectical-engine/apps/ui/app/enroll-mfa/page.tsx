"use client";
import { useEffect, useRef, useState } from 'react';
import { AuthShell, useSelectedAuthCatalog } from '@/components/AuthShell';
import { SecurityEnrollment } from '@/components/auth/SecurityEnrollment';
import { OnboardingEvidence } from '@/components/auth/OnboardingEvidence';
import { LockoutPrompt } from '@/components/auth/LockoutPrompt';
import { InlineFieldMessage } from '@/components/auth/InlineFieldMessage';
import { AuthAlert } from '@/components/auth/AuthParts';
import { takeFragmentToken, verifyMfaEmailWithPassword, MfaEnrollmentHttpError } from '@/lib/mfaEnrollment';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import { t } from '@/lib/i18n/translate';
import { safeReturnPath } from '@/lib/returnPath';
export default function EnrollMfaPage() {
    const { locale } = useChromeI18n();
    const catalog = useSelectedAuthCatalog(locale);
    const started = useRef(false);
    const [token, setToken] = useState('');
    // NV-14: the mailed bearer, taken and scrubbed on mount, is verified only with the password the inbox holder
    // chooses here, which replaces any password a registrant set at sign-up.
    const [bearer, setBearer] = useState('');
    const [password, setPassword] = useState('');
    const [passwordError, setPasswordError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const passwordInput = useRef<HTMLInputElement>(null);
    const [error, setError] = useState<string | null>(null);
    const [ready, setReady] = useState(false);
    // Set once MFA set-up has signed the person in: the "don't get locked out" card comes first.
    const [secured, setSecured] = useState(false);
    useEffect(() => {
        if (started.current)
            return;
        started.current = true;
        const bearer = takeFragmentToken(window.location, window.history, true);
        if (!bearer) {
            setError(t(catalog, "auth.enroll.invalidLink"));
            return;
        }
        setBearer(bearer);
    }, [catalog]);
    // A refused password re-enables the field after the request; focus it so its message is read.
    useEffect(() => {
        if (passwordError)
            passwordInput.current?.focus();
    }, [passwordError]);
    const submitPassword = async () => {
        if (submitting)
            return;
        if (!password) {
            setPasswordError(t(catalog, "auth.password.required"));
            return;
        }
        setSubmitting(true);
        setPasswordError(null);
        try {
            await verifyMfaEmailWithPassword(bearer, password);
            setPassword('');
            setToken(bearer);
        }
        catch (failure) {
            const code = failure instanceof MfaEnrollmentHttpError ? failure.code : null;
            const status = failure instanceof MfaEnrollmentHttpError ? failure.status : null;
            // An already-used link: continue into enrolment as before; the password is not applied.
            if (code === 'VERIFICATION_TOKEN_INVALID') {
                setPassword('');
                setToken(bearer);
            }
            // Below the minimum or over the ruled maximum (the route's own bound answers MALFORMED_REQUEST).
            else if (code === 'AUTH_INPUT_INVALID' || code === 'MALFORMED_REQUEST')
                setPasswordError(t(catalog, "auth.signUp.passwordInvalid"));
            // NV-14 Revision 3: a 404 is an API from before verify-email/password (a release switch or a rollback,
            // per request); nothing was consumed and the link still works, so keep the form for a retry.
            else if (code === 'AUTH_TEMPORARILY_UNAVAILABLE' || status === 503 || status === 429 || status === 404)
                setPasswordError(t(catalog, "auth.pending.proofUnavailable"));
            else {
                setPassword('');
                setError(t(catalog, "auth.enroll.invalidLink"));
            }
        }
        finally {
            setSubmitting(false);
        }
    };
    const say = t(catalog, "auth.signUp.title");
    // The lock-out card names the screen's head at each of its steps (30-auth.js ProtectLockout, ProtectCodes).
    if (secured)
        return <LockoutPrompt catalog={catalog} onDone={() => window.location.assign(safeReturnPath(new URLSearchParams(window.location.search).get('next')))} frame={(head, body, focusTitle) => <AuthShell eyebrow={t(catalog, "auth.signUp.eyebrow")} say={say} icon={head?.icon ?? "shield"} title={head?.title ?? t(catalog, "auth.enroll.securityTitle")} description={head ? head.lede ?? "" : t(catalog, "auth.enroll.passkeyPreferred")} focusTitle={focusTitle} footer={null}>{body}</AuthShell>}/>;
    // The password step has no lede (30-auth.js ProtectPassword); the set-up that follows says what it offers.
    const passwordStep = !error && !token && !!bearer;
    return <AuthShell eyebrow={t(catalog, "auth.signUp.eyebrow")} say={say} icon="shield" title={t(catalog, "auth.enroll.securityTitle")} description={passwordStep ? "" : t(catalog, "auth.enroll.passkeyPreferred")} footer={null}>
 {error ? <><AuthAlert>{error}</AuthAlert><a className="btn wide authPrimary" href="/login">{t(catalog, "auth.login.backToSignIn")}</a></> : !token ? (bearer ? <div className="stack g16"><div className={passwordError ? "field bad authField" : "field authField"}><label className="label" htmlFor="verify-password">{t(catalog, "auth.password")}</label><input className="input" ref={passwordInput} id="verify-password" name="password" type="password" autoComplete="new-password" value={password} onChange={e => {
                setPassword(e.target.value);
                setPasswordError(null);
            }} onKeyDown={e => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    void submitPassword();
                }
            }} disabled={submitting} aria-invalid={!!passwordError} aria-describedby={passwordError ? 'verify-password-error' : 'verify-password-hint'}/><p className="help" id="verify-password-hint">{t(catalog, "auth.signUp.passwordInvalid")}</p><InlineFieldMessage id="verify-password-error" message={passwordError}/></div><button type="button" className="btn wide authPrimary" disabled={submitting} onClick={() => void submitPassword()}>{t(catalog, "auth.continue")}</button></div> : <p className="t2" role="status">{t(catalog, "auth.enroll.verifyingEmail")}</p>) : ready ? <SecurityEnrollment catalog={catalog} authority={{ kind: 'pending', token }} onAuthenticated={() => {
                setToken('');
                setSecured(true);
            }}/> : <OnboardingEvidence catalog={catalog} locale={locale} authority={{ kind: 'pending', token }} onReady={() => setReady(true)}/>}
 </AuthShell>;
}
