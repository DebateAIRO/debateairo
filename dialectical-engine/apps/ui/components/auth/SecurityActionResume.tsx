"use client";
import { useEffect, useRef, useState } from 'react';
import { ContractHttpError, type PublicationRefusalStatement, type PublicationReviewState } from '@debateai/contract';
import { PublicationStatement } from '../PublicationControl';
import type { ContractClient, StepUpAuthorizationRequest, StepUpResponse } from '@debateai/contract';
import { contractClient } from '@/lib/contractClient';
import { takeSocialStepUp } from '@/lib/socialStepUpHandoff';
import { matchingSecurityGrant, type ConfirmedSecurityAction } from '@/lib/securityConfirmation';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { confirmationPhraseMatches } from '../AccountErasureControls';
import type { LocaleCode } from '@/lib/i18n/locales';
import { SecurityConfirmation } from './SecurityConfirmation';
import { StTile, bareWords } from '../settings/SettingsFrame';
import { I } from '../ui/kit';
import { emailShape } from '@/lib/emailShape';
import { refusalMessage } from '../DataExportCard';
import { formatDate } from '@/lib/i18n/translate';
import { publishFailureOf } from '@/lib/publication/publishDebate';
/**
 * Where "Return to your debate" leads. A private debate's Delete leads to the debate's current page (`/debates/<id>`), which has the
 * Delete; the page that started it cannot be told apart after the provider's round trip, and the site keeps no note of it in the
 * browser. Publishing keeps leading to the older page, as before.
 */
function debateHref(action: StepUpAuthorizationRequest['action'], runId: string): string {
    return action === 'DELETE_PRIVATE_DEBATE' ? `/debates/${encodeURIComponent(runId)}` : `/debate/${runId}`;
}
/**
 * The debate page's endings: a debate that cannot be deleted here ("… Nothing was deleted."), and one that could not be checked just
 * now. The resumed Delete cannot know whether the run is a dig, so it says "debate".
 */
export const DIG_REFUSED_KEY = 'v4.deletePrivate.notOffered';
export const NOT_CHECKED_KEY = 'v4.deletePrivate.readFailed';
export type SecurityResumeHandler = (authorization: StepUpAuthorizationRequest, initialProof: ConfirmedSecurityAction) => void | Promise<void>;
/** Task12 consumes onResume for its profile/method/provider panels; proof remains one-use and exact. */
export function SecurityActionResume({ catalog, settingsCatalog, publicCatalog, deleteCatalog, locale, client = contractClient, takeProof = takeSocialStepUp, onResume, onRemovedByCheck }: {
    catalog: MessageCatalog;
    settingsCatalog: MessageCatalog;
    publicCatalog: MessageCatalog;
    /** The debate page's own Delete endings (`v4.deletePrivate.notOffered`, `v4.deletePrivate.readFailed`), in the reader's language. */
    deleteCatalog?: MessageCatalog | undefined;
    locale: LocaleCode;
    client?: ContractClient;
    takeProof?: () => StepUpResponse | null;
    onResume?: SecurityResumeHandler;
    onRemovedByCheck?: (runId: string) => void;
}) {
    const started = useRef(false);
    const consumed = useRef(false);
    const active = useRef(true);
    const [proof, setProof] = useState<ConfirmedSecurityAction | null>(null);
    const [email, setEmail] = useState('');
    const [phrase, setPhrase] = useState('');
    const [acknowledged, setAcknowledged] = useState(false);
    const [publishReview, setPublishReview] = useState<PublicationReviewState | null | undefined>(undefined);
    const [statement, setStatement] = useState<PublicationRefusalStatement | null>(null);
    const [status, setStatus] = useState<string | null>(null);
    const [cancellation, setCancellation] = useState<string | null>(null);
    // Until an action comes back from a provider, there is nothing to resume: the account's list at the side is the
    // way back to Settings, so the section stays out of sight (the design draws none).
    const [resumed, setResumed] = useState(false);
    useEffect(() => {
        active.current = true;
        if (!started.current) {
            started.current = true;
            const value = takeProof();
            if (value?.step_up_grant) {
                const { token, expires_at, ...authorization } = value.step_up_grant;
                if (matchingSecurityGrant(value, authorization)) {
                    setProof(value);
                    setResumed(true);
                }
            }
        }
        return () => {
            active.current = false;
        };
    }, [takeProof]);
    useEffect(() => {
        if (!proof)
            return;
        const timer = setTimeout(() => {
            setProof(null);
            setStatus(t(catalog, "auth.security.expired"));
        }, Math.max(0, Date.parse(proof.step_up_grant.expires_at) - Date.now()));
        return () => clearTimeout(timer);
    }, [proof, catalog]);
    useEffect(() => {
        const grant = proof?.step_up_grant;
        if (!grant || grant.action !== 'PUBLISH' || !('target_run_id' in grant)) return;
        let active = true;
        setPublishReview(undefined);
        setAcknowledged(false);
        void client.readPublicationReview(grant.target_run_id).then((state) => {
            if (active) { setPublishReview(state); setAcknowledged(false); }
        }, () => {
            if (active) { setPublishReview(null); setStatus(t(publicCatalog, 'public.publication.statusUnavailable')); }
        });
        return () => { active = false; };
    }, [proof, client, publicCatalog]);
    // The row of ways on is drawn anew when "Cancel deletion" goes, so focus that was on it waits on the section, whose
    // first line says what happened (keyboard audit AUTH-12), not on the row.
    if (!proof)
        return <section className="panel stack g12 st-resume" hidden={!resumed && !status && !statement && !cancellation}>{statement ? <PublicationStatement statement={statement} catalog={publicCatalog}/> : null}{status ? <p className="b" role="status">{status}</p> : <p className="t2">{t(catalog, "auth.security.resumeEmpty")}</p>}<div className="row g16" key={cancellation ? 'cancel' : 'return'}>{cancellation ? <button type="button" className="btn out" onClick={async () => {
                    try {
                        await client.cancelAccountErasure(cancellation);
                        setCancellation(null);
                        setStatus(t(settingsCatalog, "settings.erasure.cancelled"));
                    }
                    catch {
                        setStatus(t(settingsCatalog, "settings.erasure.cancelFailed"));
                    }
                }}>{t(settingsCatalog, "settings.erasure.cancel")}</button> : null}<a className="link" href="/settings">{bareWords(t(catalog, "auth.security.return"))}</a></div></section>;
    const grant = proof.step_up_grant;
    const { token, expires_at, ...authorization } = grant;
    const action = grant.action;
    const isRun = 'target_run_id' in grant;
    const asksReview = action === 'PUBLISH' && publishReview?.flagged === true && publishReview.state !== 'APPROVED';
    if (action === 'PUBLISH' && publishReview === undefined) return <section className="panel stack g12 st-resume authSecurityConfirmation"><a className="link" href={`/debate/${grant.target_run_id}`}>{t(catalog, "auth.security.returnToDebate")}</a></section>;
    if (action === 'PUBLISH' && publishReview === null) return <section className="panel stack g12 st-resume authSecurityConfirmation"><p className="t2" role="status">{t(publicCatalog, 'public.publication.statusUnavailable')}</p><a className="link" href={`/debate/${grant.target_run_id}`}>{t(catalog, "auth.security.returnToDebate")}</a></section>;
    const warning = action === 'PUBLISH' ? t(publicCatalog, asksReview ? "public.publicationReview.askWarning" : "public.publication.publishWarning") : action === 'DELETE_PRIVATE_DEBATE' ? t(publicCatalog, "public.publication.deleteExplanation") : action === 'DELETE_ACCOUNT' ? t(settingsCatalog, "settings.erasure.dataWarning") : action === 'EXPORT_DATA' ? t(settingsCatalog, "settings.export.title") : t(catalog, "auth.security.providerProof");
    const destructive = action === 'PUBLISH' || action === 'DELETE_PRIVATE_DEBATE';
    const allowed = destructive ? acknowledged : action === 'DELETE_ACCOUNT' ? confirmationPhraseMatches(phrase, t(settingsCatalog, "settings.erasure.confirmationPhrase"), locale) : action === 'CHANGE_EMAIL' ? emailShape(email) : true;
    async function confirm(result: ConfirmedSecurityAction) {
        if (consumed.current || !active.current || !matchingSecurityGrant(result, authorization) || !allowed)
            return;
        consumed.current = true;
        try {
            let message = t(catalog, "auth.security.complete");
            if (action === 'PUBLISH' && 'target_run_id' in grant) {
                if (asksReview) {
                    await client.requestPublicationReview(grant.target_run_id, result.step_up_grant.token);
                    message = t(publicCatalog, "public.publicationReview.asked");
                } else {
                    const published = await client.publishRun(grant.target_run_id, result.step_up_grant.token);
                    // A check could not run: the debate goes public by itself when its checks pass.
                    message = t(publicCatalog, published.state === "WAITING_FOR_CHECKS" ? "public.publication.waiting" : "public.publication.publishedSuccess");
                }
            }
            else if (action === 'DELETE_PRIVATE_DEBATE' && 'target_run_id' in grant) {
                const response = await client.deletePrivateDebate(grant.target_run_id, result.step_up_grant.token);
                message = t(publicCatalog, response.status === 'CLEANED' ? 'public.publication.deletedCleaned' : 'public.publication.deletionPending');
            }
            else if (action === 'DELETE_ACCOUNT') {
                const response = await client.scheduleAccountErasure(result.step_up_grant.token);
                if (active.current)
                    setCancellation(response.cancellation_ref);
                message = t(settingsCatalog, "settings.erasure.scheduled");
            }
            else if (action === 'EXPORT_DATA') {
                const response = await client.requestDataExport(result.step_up_grant.token, locale === 'en-US' || locale === 'en-GB' ? 'en' : locale);
                message = response.status === 'NONE' ? t(settingsCatalog, "settings.export.statusUnavailable") : t(settingsCatalog, "settings.export.preparing", {
                    time: formatDate(locale, response.requested_at, { dateStyle: 'medium', timeStyle: 'short' })
                });
            }
            else if (action === 'CHANGE_EMAIL') {
                await client.requestEmailChange(email.trim(), result.step_up_grant.token);
                message = t(settingsCatalog, "settings.email.requested");
            }
            else if (onResume) {
                await onResume(authorization, result);
            }
            else
                message = t(catalog, "auth.security.resumeEmpty");
            if (active.current) {
                setProof(null);
                setStatus(message);
            }
        }
        catch (failure) {
            if (active.current) {
                setProof(null);
                if (asksReview) {
                    // Security review F2 (0171): a dig is never put in the team's queue; the page says the ask is not allowed.
                    const key = failure instanceof ContractHttpError && failure.serverCode === 'PUBLICATION_REVIEW_PENDING'
                        ? 'public.publicationReview.pendingError'
                        : failure instanceof ContractHttpError && (failure.serverCode === 'PUBLICATION_REVIEW_NOT_ALLOWED' || failure.serverCode === 'DIG_NOT_PUBLISHABLE')
                            ? 'public.publicationReview.notAllowed'
                            : failure instanceof ContractHttpError && failure.status === 404
                                ? 'public.publication.changeUnauthorized'
                                : 'public.publication.statusUnavailable';
                    setStatus(t(publicCatalog, key));
                    return;
                }
                // What a publish's answer means is the one shared reading (lib/publication/publishDebate.ts).
                const published = action === 'PUBLISH' ? publishFailureOf(failure) : null;
                if (published?.kind === 'REMOVED' && 'target_run_id' in grant) {
                    if (onRemovedByCheck) onRemovedByCheck(grant.target_run_id);
                    else window.location.assign(`/debate/${grant.target_run_id}`);
                    return;
                }
                if (published?.kind === 'APPROVAL_REQUIRED') {
                    setStatus(t(publicCatalog, 'public.publication.approvalRequired'));
                }
                // Security review F2 (0171): a dig is never published; a resumed publish of one is no failed proof.
                else if (published?.kind === 'DIG') {
                    setStatus(t(publicCatalog, 'public.publication.statusUnavailable'));
                }
                else if (published?.kind === 'REFUSED') {
                    setStatement(published.statement);
                    setStatus(null);
                }
                else if (published !== null)
                    setStatus(t(publicCatalog, published.kind === 'CHECK_UNAVAILABLE' ? 'public.publication.contentCheck.unavailable'
                        : published.kind === 'UNKNOWN' || published.kind === 'PUBLISHING_UNAVAILABLE' ? 'public.publication.statusUnavailable' : 'public.publication.changeUnauthorized'));
                // A dig is part of its debate: the server refuses deleting one alone, with nothing deleted (migration 0248). The plain
                // ending the debate page says for it, not a sentence about credentials.
                else if (action === 'DELETE_PRIVATE_DEBATE' && failure instanceof ContractHttpError && failure.serverCode === 'DIG_NOT_DELETABLE' && deleteCatalog?.[DIG_REFUSED_KEY] !== undefined)
                    setStatus(t(deleteCatalog, DIG_REFUSED_KEY));
                // The same rule could not be checked just now: nothing was deleted, try again.
                else if (action === 'DELETE_PRIVATE_DEBATE' && failure instanceof ContractHttpError && failure.serverCode === 'DELETE_NOT_CHECKED' && deleteCatalog?.[NOT_CHECKED_KEY] !== undefined)
                    setStatus(t(deleteCatalog, NOT_CHECKED_KEY));
                else if (action === 'DELETE_PRIVATE_DEBATE')
                    setStatus(t(publicCatalog, failure instanceof ContractHttpError && failure.serverCode === 'DEBATE_MUST_BE_PRIVATE' ? 'public.publication.mustBePrivate' : failure instanceof ContractHttpError && failure.serverCode === 'LEGACY_CONTENT_RETAINED' ? 'public.publication.legacyRetained' : 'public.publication.deletionUnauthorized'));
                else if (action === 'DELETE_ACCOUNT')
                    setStatus(t(settingsCatalog, failure instanceof ContractHttpError && failure.serverCode === 'ACCOUNT_NOTIFICATION_CHANNEL_REQUIRED' ? 'settings.erasure.notificationChannelRequired' : 'settings.erasure.notAuthorized'));
                else if (action === 'EXPORT_DATA')
                    setStatus(refusalMessage(failure, settingsCatalog, locale));
                else if (action === 'CHANGE_EMAIL')
                    setStatus(failure instanceof ContractHttpError && failure.serverCode === 'EMAIL_INVALID' ? t(catalog, 'auth.emailUndeliverable') : t(settingsCatalog, 'settings.emailChange.failed'));
                else
                    setStatus(t(catalog, 'auth.security.unavailable'));
            }
        }
    }
    // The action that came back from the provider asks to be confirmed: a lit surface with an orange tile (it asks).
    return <section className="panel lg stack crest lit st-resume authSecurityConfirmation"><div className="st-head top"><StTile icon="lock" kind="ask" /><p className="t2 read">{warning}</p></div>{isRun ? <a className="link" href={debateHref(action, grant.target_run_id)}>{t(catalog, "auth.security.returnToDebate")}</a> : null}
 {destructive ? <div className="say st-agree"><label className={acknowledged ? 'chk on' : 'chk'}><input className="sr" type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)}/><span className="chkBox" aria-hidden="true"><I.tick /></span><span>{t(publicCatalog, action === 'PUBLISH' ? (asksReview ? 'public.publicationReview.askAcknowledge' : 'public.publication.acknowledgePublish') : 'public.publication.deleteAcknowledgement')}</span></label></div> : null}
 {action === 'DELETE_ACCOUNT' ? <div className="field st-phrase"><label className="label" htmlFor="resume-erasure-phrase">{t(settingsCatalog, "settings.erasure.typeConfirmation", { confirmation: t(settingsCatalog, "settings.erasure.confirmationPhrase") })}</label><input className="input" id="resume-erasure-phrase" value={phrase} onChange={e => setPhrase(e.target.value)} autoComplete="off"/></div> : null}
 {action === 'CHANGE_EMAIL' ? <div className="field"><label className="label" htmlFor="resume-new-email">{t(settingsCatalog, "settings.emailChange.newLabel")}</label><input className="input" id="resume-new-email" type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email"/></div> : null}
 <SecurityConfirmation catalog={catalog} client={client} authorization={authorization} initialProof={proof} disabled={!allowed} onConfirmed={confirm} onCancel={() => {
            consumed.current = true;
            setProof(null);
        }}/>
 </section>;
}
