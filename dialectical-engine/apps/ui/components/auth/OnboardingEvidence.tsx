"use client";
import { useEffect, useRef, useState } from 'react';
import { ContractHttpError, type ContractClient, type OnboardingRequirementsResponse } from '@debateai/contract';
import { contractClient } from '@/lib/contractClient';
import { catalogLocale, type LocaleCode } from '@/lib/i18n/locales';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { loadClientLegalDocument } from '@/components/consent/useLegalDocument';
import { LegalDocumentModal } from '@/components/consent/LegalDocumentModal';
import type { LegalDocument } from '@/lib/legalDocument';
import { I } from '@/components/ui/kit';
import { AuthAlert } from './AuthParts';
import { AgeConfirmBox } from './AgeConfirmBox';
import { useHeldError } from './useHeldError';
export type EvidenceAuthority = {
    kind: 'pending' | 'recovery';
    token: string;
};
type EvidenceClient = Pick<ContractClient, 'pendingOnboardingStatus' | 'completePendingOnboarding' | 'recoveryEnrollmentStatus' | 'completeRecoveryEvidence'>;
export function OnboardingEvidence({ authority, client = contractClient, locale, catalog, onReady, held = false, onShown }: {
    authority: EvidenceAuthority;
    client?: EvidenceClient;
    locale: LocaleCode;
    catalog: MessageCatalog;
    onReady: () => void;
    /**
     * True while the page keeps the screen that led here (its form busy) until this step has something to show: the
     * waiting line is then for screen readers only. `onShown` says when it has, the boxes or a failed read; when
     * nothing is owed, `onReady` is called alone.
     */
    held?: boolean;
    onShown?: () => void;
}) {
    const [requirements, setRequirements] = useState<OnboardingRequirementsResponse | null>(null);
    const [documents, setDocuments] = useState<{
        terms: LegalDocument;
        privacy: LegalDocument;
    } | null>(null);
    const [open, setOpen] = useState<'terms' | 'privacy' | null>(null);
    const [accepted, setAccepted] = useState({ terms: false, privacy: false });
    // The required "I am 18 or over." box, asked only while the account still owes its age check; it starts empty.
    const [ageConfirmed, setAgeConfirmed] = useState(false);
    const [ageError, setAgeError] = useState<string | null>(null);
    // The alert stays up while the next try runs, and with it Try again.
    const alert = useHeldError();
    const { error, say, since, settle } = alert;
    const [reading, setReading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [reload, setReload] = useState(0);
    const flight = useRef(false);
    // Keyboard audit 2026-11-12 (AUTH-8): documents updated meanwhile are fixed only by Try again, above the form, so a
    // stale save sends focus there. Any other failed save keeps it on Continue (the site's focus guard gives it back).
    const tryAgain = useRef<HTMLButtonElement>(null);
    const [staleFocus, setStaleFocus] = useState(0);
    useEffect(() => {
        if (staleFocus)
            tryAgain.current?.focus();
    }, [staleFocus]);
    const ready = useRef(onReady);
    ready.current = onReady;
    const shown = useRef(onShown);
    shown.current = onShown;
    useEffect(() => {
        let active = true;
        setAccepted({ terms: false, privacy: false });
        setReading(true);
        const noted = since();
        void (async () => {
            try {
                const requested = { locale: catalogLocale(locale) };
                const r = authority.kind === 'pending' ? await client.pendingOnboardingStatus({ ...requested, enrollment_token: authority.token }) : await client.recoveryEnrollmentStatus({ ...requested, recovery_capability: authority.token });
                if (!active)
                    return;
                if (r.status !== (authority.kind === 'pending' ? 'pending_mfa' : 'RECOVERY_ENROLL_ONLY'))
                    throw new Error('EVIDENCE_AUTHORITY_INVALID');
                if (!r.age_confirmation_required && !r.legal_acceptance_required) {
                    setRequirements(r);
                    ready.current();
                    return;
                }
                const [terms, privacy] = await Promise.all([loadClientLegalDocument(r.terms.locale, 'terms'), loadClientLegalDocument(r.privacy.locale, 'privacy')]);
                if (!active)
                    return;
                if (r.terms.locale !== r.privacy.locale || terms.version !== r.terms.version || terms.sha256 !== r.terms.sha256 || privacy.version !== r.privacy.version || privacy.sha256 !== r.privacy.sha256)
                    throw new Error('LEGAL_DOCUMENT_STALE');
                setRequirements(r);
                setDocuments({ terms, privacy });
                shown.current?.();
            }
            catch (failure) {
                // Only a document that changed since it was shown is "updated while you were reading".
                if (active) {
                    setRequirements(null);
                    setDocuments(null);
                    say(t(catalog, failure instanceof Error && failure.message === 'LEGAL_DOCUMENT_STALE' ? "auth.signUp.documentsUpdated" : "auth.onboarding.loadFailed"));
                    shown.current?.();
                }
            }
            finally {
                if (active) {
                    settle(noted);
                    setReading(false);
                }
            }
        })();
        return () => {
            active = false;
        };
    }, [authority.token, authority.kind, locale, client, catalog, reload, say, since, settle]);
    async function submit(form: HTMLFormElement) {
        if (!requirements || !documents || reading || flight.current)
            return;
        if (requirements.age_confirmation_required && !ageConfirmed) {
            setAgeError(t(catalog, "auth.age.required"));
            form.querySelector<HTMLElement>('#onboarding-age-confirmed')?.focus();
            return;
        }
        if (requirements.legal_acceptance_required && (!accepted.terms || !accepted.privacy)) {
            say(t(catalog, "auth.onboarding.consentRequired"));
            form.querySelector<HTMLElement>(!accepted.privacy ? '#onboarding-privacy' : '#onboarding-terms')?.focus();
            return;
        }
        flight.current = true;
        setBusy(true);
        const noted = since();
        try {
            const evidence = { locale: requirements.terms.locale, terms: { version: documents.terms.version, sha256: documents.terms.sha256 }, privacy: { version: documents.privacy.version, sha256: documents.privacy.sha256 }, terms_accepted: true as const, privacy_acknowledged: true as const, adult_affirmed: true as const, ...(requirements.age_confirmation_required ? { age_confirmed: true as const } : {}) };
            if (authority.kind === 'pending')
                await client.completePendingOnboarding({ ...evidence, enrollment_token: authority.token });
            else
                await client.completeRecoveryEvidence({ ...evidence, recovery_capability: authority.token });
            setAgeConfirmed(false);
            ready.current();
        }
        catch (failure) {
            const stale = failure instanceof ContractHttpError && failure.serverCode === 'LEGAL_DOCUMENT_STALE';
            if (stale) {
                setAccepted({ terms: false, privacy: false });
                setStaleFocus(n => n + 1);
            }
            say(t(catalog, stale ? "auth.signUp.documentsUpdated" : "auth.onboarding.saveFailed"));
        }
        finally {
            settle(noted);
            flight.current = false;
            setBusy(false);
        }
    }
    /* Drawn with the sign-up form's parts (30-auth.js signUpForm): the age box and the two document boxes on the orange
       tint, and Continue; a failure is the alert with Try again. Its groups stay the page flow's own children. */
    return <section className="au-group">{error ? <><AuthAlert round={alert.round}>{error}</AuthAlert><button ref={tryAgain} type="button" className="btn out wide authSecondary" aria-disabled={reading || undefined} onClick={() => { if (!reading) setReload(n => n + 1); }}>{t(catalog, "auth.onboarding.tryAgain")}</button></> : null}
 {!requirements || !documents ? <p className={held ? "sr" : "t2"} role="status">{/* New words for each try, so a screen reader hears that the step is loading again. */}<span key={reload}>{t(catalog, "auth.enroll.verifyingEmail")}</span></p> : <form className="au-form authForm" method="post" action="/enroll-mfa" noValidate onSubmit={e => {
                e.preventDefault();
                void submit(e.currentTarget);
            }}>
 {/* One group on the orange tint: the age box while the age check is owed, then the two document boxes while they
     are owed. Each box has a visible label and one click ticks or unticks it; a document's name opens it for whoever
     wants to read it, and its "I have read it" ticks the box too. */}
 {requirements.age_confirmation_required || requirements.legal_acceptance_required ? <div className="say au-agree consentGroup">{requirements.age_confirmation_required ? <AgeConfirmBox idPrefix="onboarding" catalog={catalog} checked={ageConfirmed} onChange={next => {
                    setAgeConfirmed(next);
                    setAgeError(null);
                }} disabled={busy || reading} error={ageError}/> : null}{requirements.legal_acceptance_required ? (['privacy', 'terms'] as const).map(name => <div className={accepted[name] ? "chk au-con on consentRow" : "chk au-con consentRow"} key={name}><input className="sr consentBox" id={`onboarding-${name}`} type="checkbox" checked={accepted[name]} disabled={busy || reading} onChange={event => {
                        const next = event.currentTarget.checked;
                        setAccepted(x => ({ ...x, [name]: next }));
                    }}/><span className="chkBox" aria-hidden="true" onClick={() => document.getElementById(`onboarding-${name}`)?.click()}><I.tick/></span><div className="stack g4"><label className="consentText" htmlFor={`onboarding-${name}`}>{t(catalog, name === 'privacy' ? "auth.signUp.privacyAgreementPrefix" : "auth.signUp.termsAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" data-document={name} onClick={event => {
                        // Inside the box's label: it opens the document and never ticks or unticks the box.
                        event.preventDefault();
                        setOpen(name);
                    }}>{t(catalog, name === 'privacy' ? "auth.signUp.privacyPolicy" : "auth.signUp.termsOfService")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</label></div></div>) : null}</div> : null}
 <button type="submit" className="btn wide authPrimary" disabled={busy || reading}>{t(catalog, "auth.continue")}</button></form>}
 {open && documents ? <LegalDocumentModal document={documents[open]} open mode="consent" onClose={() => setOpen(null)} onAcknowledge={() => {
                setAccepted(x => ({ ...x, [open]: true }));
                setOpen(null);
            }}/> : null}
 </section>;
}
