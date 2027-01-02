"use client";
import { useLayoutEffect, useRef, useState } from 'react';
import { useSelectedAuthCatalog } from '@/components/AuthShell';
import { AuthScreen, Statement } from '@/components/auth/AuthParts';
import { takeLinkToken, useLinkArrival } from '@/components/auth/useLinkArrival';
import { contractClient } from '@/lib/contractClient';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import { t } from '@/lib/i18n/translate';
export default function VerifyRecoveryEmailPage() {
    const { locale } = useChromeI18n();
    const catalog = useSelectedAuthCatalog(locale);
    const started = useRef(false);
    const [confirmed, setConfirmed] = useState(false);
    const [error, setError] = useState(false);
    const { arriving, arrived } = useLinkArrival();
    // Before the first paint: with no link there is nothing to verify, and the card must not say it is doing so.
    useLayoutEffect(() => {
        if (started.current)
            return;
        started.current = true;
        arrived();
        const token = takeLinkToken();
        if (!token) {
            setError(true);
            return;
        }
        void contractClient.confirmRecoveryEmail({ token }).then(() => setConfirmed(true), () => setError(true));
    }, []);
    // The headline stays in all three states, so the mark and the line under it say the outcome (RecoveryEmail,
    // RecoveryEmailConfirmed): the ring of the two threads turns while the link is really being checked.
    const status = error ? t(catalog, "auth.enroll.invalidLink") : confirmed ? t(catalog, "auth.recovery.emailConfirmed") : t(catalog, "auth.login.verifying");
    return <AuthScreen say={t(catalog, "auth.signUp.title")} arriving={arriving} step="link">
 <Statement icon={confirmed ? "tick" : error ? "link" : "mail"} kind={confirmed ? "done" : error ? "ask" : "pair"} run={!confirmed && !error} title={confirmed ? t(catalog, "auth.recovery.emailConfirmed") : t(catalog, "auth.recovery.emailTitle")}
   more={<p className={confirmed ? "sr" : "lead"} role="status">{status}</p>}
   acts={<a className={confirmed ? "btn wide" : "btn out wide"} href="/login">{t(catalog, "auth.signUp.logIn")}</a>}/>
 </AuthScreen>;
}
