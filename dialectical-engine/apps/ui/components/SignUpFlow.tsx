"use client";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { ContractHttpError, type AuthProvidersResponse, type ContractClient } from '@debateai/contract';
import { declaredRegionFromPick, ITALY_APPROVAL_REQUIRED, ITALY_COUNTRY } from '@debateai/kernel';
import { RegionField, EMPTY_REGION_PICK, suggestedRegionPick, type RegionPick } from '@/components/RegionField';
import { AuthShell } from '@/components/AuthShell';
import { AgeConfirmBox } from '@/components/auth/AgeConfirmBox';
import { useContinueFeedback } from '@/components/auth/continueFeedback';
import { useHeldError } from '@/components/auth/useHeldError';
import { focusInView } from '@/components/auth/focusInView';
import { AuthAlert } from '@/components/auth/AuthParts';
import { I } from '@/components/ui/kit';
import { EmailPendingScreen } from '@/components/auth/EmailPendingScreen';
import { ItalyApprovalBox, NO_SECTIONS } from '@/components/auth/ItalyApprovalBox';
import { SocialProviderButtons } from '@/components/auth/SocialProviderButtons';
import { PhoneField } from '@/components/auth/PhoneField';
import { InlineFieldMessage, useFormAnnouncer } from '@/components/auth/InlineFieldMessage';
import { TurnstileChallenge } from '@/components/auth/TurnstileChallenge';
import { canadaLegalLocale, canadaLegalSwitch, type CanadaLegalLocale } from '@/components/consent/canadaLegalLanguage';
import { PrivacyPolicyModal } from '@/components/consent/PrivacyPolicyModal';
import { TermsOfServiceModal } from '@/components/consent/TermsOfServiceModal';
import { loadClientLegalDocument, useLegalDocumentSummary } from '@/components/consent/useLegalDocument';
import { contractClient } from '@/lib/contractClient';
import { validateSignup, type SignupFieldErrors } from '@/lib/authFormValidation';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import { catalogLocale, legalLocale } from '@/lib/i18n/locales';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import authEnglish from '@/messages/en/auth.json';
type RegistrationClient = Pick<ContractClient, 'register'> & Partial<Pick<ContractClient, 'resendVerification' | 'authProviders' | 'beginSocialLogin'>>;
const PRIVACY_CONSENT_TEXT_ID = 'signup-privacy-consent-text';
const TERMS_CONSENT_TEXT_ID = 'signup-terms-consent-text';
/* A click anywhere on a consent row ticks or unticks its box, as a click on the box itself does. The row is a <div>,
   not a <label>, so a click that did not land ON the input is driven through `.click()`, the path React's change
   detection listens to; the `event.target !== input` guard also stops that click, which bubbles back through this
   same handler, from toggling twice. */
function rowClick(inputRef: RefObject<HTMLInputElement | null>): (event: ReactMouseEvent<HTMLElement>) => void {
    return (event) => {
        const input = inputRef.current;
        if (input !== null && event.target !== input)
            input.click();
    };
}
/* The Privacy Policy / Terms of Service button inside a consent sentence only opens its document, for whoever wants to
   read it; it never ticks or unticks the box. Left to bubble, the row handler above would toggle the box. Focus goes
   to the input first, so closing the document returns focus to the box it is about. */
function documentButtonClick(inputRef: RefObject<HTMLInputElement | null>, open: () => void): (event: ReactMouseEvent<HTMLButtonElement>) => void {
    return (event) => {
        event.stopPropagation();
        event.preventDefault();
        inputRef.current?.focus();
        open();
    };
}
export function SignUpFlow({ turnstile, catalog = authEnglish, client = contractClient, reloadPage = () => window.location.reload(), suggestedCountry = null, providers = null }: {
    /** The other ways in as the page's server read them (app/sign-up/page.tsx); null when it could not, and the browser asks. */
    providers?: AuthProvidersResponse['providers'] | null;
    /* The country the server read from the visitor's address (GET /v1/geo/availability): Country starts with it
       picked, and the person changes it when they live elsewhere. */
    suggestedCountry?: string | null;
    turnstile?: TurnstilePublicConfig;
    catalog?: MessageCatalog;
    client?: RegistrationClient;
    reloadPage?: () => void;
}) {
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [region, setRegion] = useState<RegionPick>(() => suggestedRegionPick(suggestedCountry));
    // True while Country still holds the address's country, untouched: the picker says where it came from.
    const [regionSuggested, setRegionSuggested] = useState(() => suggestedRegionPick(suggestedCountry).country !== null);
    const declaredRegion = declaredRegionFromPick(region.country, region.usState);
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
    const [retryAfterSeconds, setRetryAfterSeconds] = useState(60);
    const [busy, setBusy] = useState(false);
    // A page served without a bot-check key (the page's server sends an empty one when it has none it can use) can
    // make no proof. That is known as the page is made, so its alert is in the first page: said only after the check
    // had tried in the browser, it arrived over a form already on screen and pushed every field down.
    const botCheckKeyless = turnstile !== undefined && turnstile.siteKey === "";
    // It stays up while the next try runs and goes with its answer (useHeldError.ts).
    const alert = useHeldError(() => botCheckKeyless ? t(catalog, "auth.pending.proofUnavailable") : null);
    const { error, say: setError } = alert;
    // The check failed later, while the person may be typing (its script blocked, or no answer in time): said under
    // Create account, where it moves no field. A press on Create account still says it at the top, as any refusal.
    const [proofFailed, setProofFailed] = useState(false);
    const [loginHref, setLoginHref] = useState('/login');
    // The required "I am 18 or over." box: it starts empty and only the person ticks it.
    const [ageConfirmed, setAgeConfirmed] = useState(false);
    const [privacyAccepted, setPrivacyAccepted] = useState(false);
    const [termsAccepted, setTermsAccepted] = useState(false);
    const [policyOpen, setPolicyOpen] = useState(false);
    const [termsOpen, setTermsOpen] = useState(false);
    const [documentsStale, setDocumentsStale] = useState(false);
    const [errors, setErrors] = useState<SignupFieldErrors>({});
    const [proof, setProof] = useState<string | null>(null);
    const [proofReset, setProofReset] = useState(0);
    /* The Italy approval box (mission italy-clause-approval S01). It is shown while Region says Italy (the picked leg,
       decided here at once, with no request) or after the server refused the sign-up with ITALY_APPROVAL_REQUIRED
       (the IP leg: the request came from Italy), and it then stays shown. It starts unticked and lives in this state
       only: nothing about it is stored. */
    const [italyApproved, setItalyApproved] = useState(false);
    const [italyRevealed, setItalyRevealed] = useState(false);
    const [italyError, setItalyError] = useState<string | null>(null);
    // Keyboard audit 2026-11-12 (AUTH-5): not only the Italy box. A refusal whose fix sits elsewhere on the card (the
    // email, the region, the reload of updated documents) names the control the focus request lands on.
    const [italyFocusRequest, setItalyFocusRequest] = useState<{ request: number; target: () => HTMLElement | null }>({ request: 0, target: () => null });
    const italyFocusHandled = useRef(0);
    const reloadButton = useRef<HTMLButtonElement>(null);
    // Keyboard audit round 4: a refusal that names no field sends focus to the alert at the top that says it.
    const alertBox = useRef<HTMLDivElement>(null);
    function focusAfterRefusal(target: () => HTMLElement | null) {
        setItalyFocusRequest(current => ({ request: current.request + 1, target }));
    }
    const italyInputRef = useRef<HTMLInputElement | null>(null);
    /* Canada (owner ruling 2026-11-02): while Region says Canada, both documents open in French whatever the page
       language, and the switch at the top of either one moves both to English, and back, for the rest of this
       sign-up. The request's `locale` names the language of the pair it sends; it drives only the legal check and
       the acceptance record, while emails and the account follow `ui_locale`. */
    const [canadaChoice, setCanadaChoice] = useState<CanadaLegalLocale>('fr');
    const ageInputRef = useRef<HTMLInputElement | null>(null);
    const privacyInputRef = useRef<HTMLInputElement | null>(null);
    const termsInputRef = useRef<HTMLInputElement | null>(null);
    const flight = useRef(false);
    const announcer = useFormAnnouncer();
    // Create account fills while the account is made, and a refusal shakes what it is about (continueFeedback.ts).
    const feedback = useContinueFeedback();
    const { locale } = useChromeI18n();
    const legalOverride = canadaLegalLocale(region.country, canadaChoice);
    const documentsLocale = legalOverride ?? catalogLocale(locale);
    const { summary: termsDocument, stale: termsChanged } = useLegalDocumentSummary('terms', legalOverride);
    const { summary: privacyDocument, stale: privacyChanged } = useLegalDocumentSummary('privacy', legalOverride);
    const documentsChanged = termsChanged || privacyChanged;
    useEffect(() => {
        const next = new URLSearchParams(window.location.search).get('next');
        if (next !== null)
            setLoginHref(`/login?next=${encodeURIComponent(next)}`);
    }, []);
    /* The refusal that reveals the box also re-enables the form, so the box exists and can take focus only after that
       render commits; each request is honoured once. */
    useEffect(() => {
        if (italyFocusRequest.request === italyFocusHandled.current || busy)
            return;
        italyFocusHandled.current = italyFocusRequest.request;
        italyFocusRequest.target()?.focus();
    }, [italyFocusRequest, busy]);
    const italyShown = region.country === ITALY_COUNTRY || italyRevealed;
    const italyMissing = italyShown && !italyApproved;
    function fieldError(field: keyof SignupFieldErrors) {
        return errors[field] ? t(catalog, errors[field]!) : undefined;
    }
    function edit(field: keyof SignupFieldErrors) {
        setErrors(current => ({ ...current, [field]: undefined }));
    }
    /* The documents the boxes accepted are no longer the ones on offer (a stale pair, Canada picked or left, or the
       French/English switch): every tick on them goes, so nobody accepts a document they did not see. */
    function withdrawAcceptance() {
        if (privacyInputRef.current)
            privacyInputRef.current.checked = false;
        if (termsInputRef.current)
            termsInputRef.current.checked = false;
        setPrivacyAccepted(false);
        setTermsAccepted(false);
        setItalyApproved(false);
    }
    const languageSwitch = legalOverride === undefined ? undefined : canadaLegalSwitch(legalOverride, next => {
        setCanadaChoice(next);
        withdrawAcceptance();
    });
    /* The pair on this page can no longer be accepted (the server said so, or a text fetched as it was opened is
       another edition than the page names): the ticks go and the page offers the reload that brings the current pair. */
    function documentsUpdated() {
        withdrawAcceptance();
        setDocumentsStale(true);
        setError(t(catalog, "auth.signUp.documentsUpdated"));
        focusAfterRefusal(() => reloadButton.current);
    }
    const showDocumentsUpdated = useRef(documentsUpdated);
    showDocumentsUpdated.current = documentsUpdated;
    useEffect(() => {
        if (documentsChanged)
            showDocumentsUpdated.current();
    }, [documentsChanged]);
    async function submitRegistration(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (flight.current)
            return;
        const form = event.currentTarget;
        /* No account without a region and the age box and both document boxes ticked, and the Italy box too while it
           is shown. Create account stays focusable (aria-disabled), so a press made while one is missing — a click on
           it, or Enter in a field, both of which name it (the form's only submit button) as the submitter — is
           answered here and sends nothing: the hint is said, and focus goes to the first thing still missing. A
           submission with no submitter still meets validateSignup's three boxes, the region check and the Italy box
           check below. */
        if ((event.nativeEvent as SubmitEvent).submitter && (declaredRegion === null || !ageConfirmed || !privacyAccepted || !termsAccepted || italyMissing)) {
            const missing = declaredRegion === null
                ? form.querySelector<HTMLElement>(region.country === 'US' ? '#signup-region-state' : '#signup-region-trigger')
                : !ageConfirmed ? ageInputRef.current : !privacyAccepted ? privacyInputRef.current : !termsAccepted ? termsInputRef.current : italyInputRef.current;
            focusInView(missing);
            announcer.announce(submitHint.join(' '));
            // What is still missing shakes: the region, or the first box not ticked.
            feedback.shake([missing]);
            return;
        }
        const data = new FormData(form);
        const submitted = String(data.get('email') ?? '').trim();
        const rawPassword = String(data.get('password') ?? '');
        const rawPhone = String(data.get('phone') ?? '');
        setEmail(submitted);
        setPhone(rawPhone);
        setPassword(rawPassword);
        const checked = validateSignup({ email: submitted, phone: rawPhone, password: rawPassword, age: data.get('age-confirmed') === 'on', privacy: data.get('privacy-accepted') === 'on', terms: data.get('terms-accepted') === 'on' });
        setErrors(checked);
        // A submission with no submitter also meets the Italy box: unticked, it says so under the box, last in focus order.
        const italyHint = t(catalog, "auth.signUp.italyApprovalHint");
        setItalyError(italyMissing ? italyHint : null);
        if (Object.keys(checked).length) {
            const selector = checked.email ? '[name=email]' : checked.phone ? '[name=phone]' : checked.password ? '[name=password]' : checked.age ? '[name=age-confirmed]' : checked.privacy ? '[name=privacy-accepted]' : '[name=terms-accepted]';
            focusInView(form.querySelector<HTMLElement>(selector));
            // The first error, in the order focus takes.
            const first = checked.email ?? checked.phone ?? checked.password ?? checked.age ?? checked.privacy ?? checked.terms;
            if (first !== undefined)
                announcer.announce(t(catalog, first));
            feedback.shake();
            return;
        }
        if (declaredRegion === null) return;
        if (italyMissing) {
            focusInView(italyInputRef.current);
            announcer.announce(italyHint);
            feedback.shake([italyInputRef.current]);
            return;
        }
        if (!proof) {
            setError(t(catalog, "auth.pending.proofUnavailable"));
            focusAfterRefusal(() => alertBox.current);
            feedback.shake([]);
            return;
        }
        // Only the edition whose text was shown is ever sent.
        if (termsDocument === null || privacyDocument === null || documentsChanged) {
            documentsUpdated();
            return;
        }
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const offeredReload = documentsStale;
        feedback.start();
        try {
            const acknowledgement = await client.register({ email: submitted, password: rawPassword, ...(rawPhone.trim() === '' ? {} : { phone: rawPhone }), country: declaredRegion.country, ...(declaredRegion.country === "US" ? { us_state: declaredRegion.usState! } : {}), age_confirmed: true, terms: { version: termsDocument.version, sha256: termsDocument.sha256 }, privacy: { version: privacyDocument.version, sha256: privacyDocument.sha256 }, ...(italyShown && italyApproved ? { italy_approval: true as const } : {}), locale: documentsLocale, ui_locale: locale, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null, turnstile_token: proof });
            // Right: the fill reaches the end and the tick shows before "Check your email" comes.
            const filled = feedback.right();
            if (filled)
                await filled;
            setEmail('');
            setPhone('');
            setRegion(EMPTY_REGION_PICK);
            setRegionSuggested(false);
            setPassword('');
            setAgeConfirmed(false);
            setPrivacyAccepted(false);
            setTermsAccepted(false);
            setPolicyOpen(false);
            setTermsOpen(false);
            setItalyApproved(false);
            setItalyRevealed(false);
            setItalyError(null);
            setCanadaChoice('fr');
            setRetryAfterSeconds(acknowledgement.retry_after_seconds);
            setDocumentsStale(false);
            setSubmittedEmail(submitted);
        }
        catch (failure) {
            const drained = feedback.wrong();
            if (drained)
                await drained;
            // The reload belongs to the old refusal; documents changed again put it back (documentsUpdated).
            if (offeredReload)
                setDocumentsStale(false);
            if (failure instanceof ContractHttpError && failure.serverCode === ITALY_APPROVAL_REQUIRED) {
                /* The IP leg, which only the server can see: the box appears unticked and stays shown whatever Region
                   says next, every field is kept, and focus goes to the box. The bot-check token was spent on this
                   refusal; `finally` resets the challenge as after every attempt, so the resubmit carries a fresh one. */
                setItalyRevealed(true);
                setItalyApproved(false);
                setError(t(catalog, "auth.signUp.italyApprovalRequired"));
                focusAfterRefusal(() => italyInputRef.current);
                feedback.shake([italyInputRef.current]);
                return;
            }
            if (failure instanceof ContractHttpError && failure.serverCode === 'LEGAL_DOCUMENT_STALE') {
                documentsUpdated();
                return;
            }
            const code = failure instanceof ContractHttpError ? failure.serverCode ?? '' : '';
            setError(code === 'EMAIL_INVALID' ? t(catalog, "auth.emailUndeliverable")
                : code === 'MAIL_DAILY_LIMIT' ? t(catalog, "auth.mailDailyLimit")
                : code === 'STATE_SIGNUP_UNAVAILABLE' ? t(catalog, "auth.signUp.stateUnavailable")
                : ['COUNTRY_SIGNUP_UNAVAILABLE', 'COUNTRY_UNKNOWN', 'TOR_REFUSED'].includes(code) ? t(catalog, "auth.signUp.countryUnavailable") : t(catalog, "auth.signUp.creationFailed"));
            // The refusal shakes what it is about: the address, the region, or else the alert that says it.
            feedback.shake(code === 'EMAIL_INVALID' ? ['#signup-email'] : code === 'STATE_SIGNUP_UNAVAILABLE' ? ['#signup-region-state']
                : code === 'COUNTRY_SIGNUP_UNAVAILABLE' ? ['#signup-region-trigger'] : []);
            // Any other refusal names no field: focus goes to the alert that says it (round 4), not back to the foot.
            if (code === 'EMAIL_INVALID')
                focusAfterRefusal(() => form.querySelector<HTMLElement>('#signup-email'));
            else if (code === 'STATE_SIGNUP_UNAVAILABLE' || code === 'COUNTRY_SIGNUP_UNAVAILABLE')
                focusAfterRefusal(() => form.querySelector<HTMLElement>(code === 'STATE_SIGNUP_UNAVAILABLE' ? '#signup-region-state' : '#signup-region-trigger'));
            else
                focusAfterRefusal(() => alertBox.current);
        }
        finally {
            alert.settle(noted);
            feedback.stop();
            setProof(null);
            setProofReset(x => x + 1);
            flight.current = false;
            setBusy(false);
        }
    }
    /* A document's text is asked for as soon as a hand or the keyboard reaches its name, so it is usually in the tab
       by the time the press opens it and the dialog opens with its text in it. */
    const warm = (key: 'privacy' | 'terms') => () => void loadClientLegalDocument(legalOverride ?? legalLocale(locale), key).catch(() => undefined);
    const warmPrivacy = warm('privacy');
    const warmTerms = warm('terms');
    const proofLine = t(catalog, "auth.pending.proofUnavailable");
    const onPrivacyRowClick = rowClick(privacyInputRef);
    const onTermsRowClick = rowClick(termsInputRef);
    const onPrivacyDocumentClick = documentButtonClick(privacyInputRef, () => setPolicyOpen(true));
    const onTermsDocumentClick = documentButtonClick(termsInputRef, () => setTermsOpen(true));
    // "I have read it" in an opened document ticks its box too, as one click on the box does.
    function acknowledgePolicy() {
        if (privacyInputRef.current)
            privacyInputRef.current.checked = true;
        setPrivacyAccepted(true);
        setPolicyOpen(false);
        edit('privacy');
    }
    function acknowledgeTerms() {
        if (termsInputRef.current)
            termsInputRef.current.checked = true;
        setTermsAccepted(true);
        setTermsOpen(false);
        edit('terms');
    }
    const submitHint = [
        ...(declaredRegion === null ? [t(catalog, "auth.signUp.regionHint")] : []),
        ...(!ageConfirmed || !privacyAccepted || !termsAccepted ? [t(catalog, "auth.signUp.consentHint")] : []),
        ...(italyMissing ? [t(catalog, "auth.signUp.italyApprovalHint")] : [])
    ];
    if (submittedEmail !== null)
        return <EmailPendingScreen email={submittedEmail} retryAfterSeconds={retryAfterSeconds} client={{ resendVerification: client.resendVerification ?? contractClient.resendVerification }} catalog={catalog} locale={locale} turnstile={turnstile} onDifferentEmail={() => setSubmittedEmail(null)}/>;
    const unavailable = declaredRegion === null || !ageConfirmed || !privacyAccepted || !termsAccepted || italyMissing;
    /* The design's one form (30-auth.js signUpForm): the other ways in, a hairline, the fields, the boxes a person agrees
       to on the orange tint, the bot check and Create account with what is still missing, then the way to log in. The
       head says "Create an account"; the large sentence moved to the threads' side. */
    return <AuthShell eyebrow={t(catalog, "auth.signUp.eyebrow")} title={t(catalog, "auth.signUp.eyebrow")} say={t(catalog, "auth.signUp.title")} icon="user" description={t(catalog, "auth.signUp.description")} footer={null}>
 {error ? <AuthAlert alertRef={alertBox} tabIndex={-1} round={alert.round}>{error}</AuthAlert> : null}{documentsStale ? <button ref={reloadButton} type="button" className="btn out wide authSecondary" aria-disabled={busy || undefined} onClick={() => { if (!busy) reloadPage(); }}>{t(catalog, "auth.signUp.reloadDocuments")}</button> : null}
 <SocialProviderButtons client={client} catalog={catalog} separator known={providers}/>
 <form className="au-form authForm" data-form="signup" noValidate method="post" action="/sign-up" aria-busy={busy} onSubmit={submitRegistration}>
 <div className="stack g16">
 <div className={errors.email ? "field bad authField" : "field authField"}><label className="label" htmlFor="signup-email">{t(catalog, "auth.email")}</label><input className="input" id="signup-email" name="email" type="email" autoComplete="username" placeholder={t(catalog, "auth.emailPlaceholder")} value={email} onChange={e => {
            setEmail(e.target.value);
            edit('email');
        }} required autoFocus disabled={busy} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'signup-email-error' : undefined}/><InlineFieldMessage id="signup-email-error" message={fieldError('email')}/></div>
 <PhoneField optional catalog={catalog} value={phone} onChange={raw => {
            setPhone(raw);
            edit('phone');
        }} error={fieldError('phone')} disabled={busy}/>
 <div className={errors.password ? "field bad authField" : "field authField"}><label className="label" htmlFor="signup-password">{t(catalog, "auth.password")}</label><span className="au-in authInputRow"><input className="input" id="signup-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={e => {
            setPassword(e.target.value);
            edit('password');
        }} required disabled={busy} aria-invalid={!!errors.password} aria-describedby={errors.password ? 'signup-password-error' : 'signup-password-hint'}/><button type="button" className="au-inBtn authInlineToggle" aria-controls="signup-password" aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? t(catalog, "auth.password.hide") : t(catalog, "auth.password.show")}</button></span><p className="help" id="signup-password-hint">{t(catalog, "auth.signUp.passwordInvalid")}</p><InlineFieldMessage id="signup-password-error" message={fieldError('password')}/></div>
 <RegionField catalog={catalog} locale={locale} value={region} onChange={next => {
            // Picking or leaving Canada changes the documents' language, and a tick on the old pair does not carry over.
            if ((canadaLegalLocale(next.country, canadaChoice) ?? catalogLocale(locale)) !== documentsLocale)
                withdrawAcceptance();
            setRegion(next);
            // Choosing a country (the same one too) makes it the person's own; a US state leaves the country as it came.
            if (next.country !== region.country || next.usState === region.usState)
                setRegionSuggested(false);
            // Leaving Italy before any refusal revealed the box unmounts it, and its tick goes with it.
            if (next.country !== ITALY_COUNTRY && !italyRevealed) {
                setItalyApproved(false);
                setItalyError(null);
            }
        }} disabled={busy} hint={regionSuggested ? t(catalog, "auth.region.suggested") : undefined}/>
 </div>
 {/* What a person is asked to confirm and agree to sits on the orange tint (30-auth.js consents): the age box, then the
     two document boxes. Each starts empty and one click ticks it; a document's name opens it for whoever wants to read it. */}
 <div className="say au-agree consentGroup">
 <AgeConfirmBox idPrefix="signup" catalog={catalog} checked={ageConfirmed} onChange={next => {
            setAgeConfirmed(next);
            edit('age');
        }} disabled={busy} error={fieldError('age') ?? null} inputRef={ageInputRef}/>
 <div className={privacyAccepted ? "chk au-con on consentRow" : "chk au-con consentRow"} onClick={onPrivacyRowClick}><input className="sr consentBox" name="privacy-accepted" type="checkbox" required disabled={busy} aria-labelledby={PRIVACY_CONSENT_TEXT_ID} ref={privacyInputRef} aria-invalid={!!errors.privacy} aria-describedby={errors.privacy ? 'signup-privacy-error' : undefined} onChange={e => {
            setPrivacyAccepted(e.currentTarget.checked);
            edit('privacy');
        }}/><span className="chkBox" aria-hidden="true"><I.tick/></span><div className="stack g4"><p className="consentText" id={PRIVACY_CONSENT_TEXT_ID}>{t(catalog, "auth.signUp.privacyAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" onClick={onPrivacyDocumentClick} onPointerEnter={warmPrivacy} onPointerDown={warmPrivacy} onFocus={warmPrivacy}>{t(catalog, "auth.signUp.privacyPolicy")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</p><InlineFieldMessage id="signup-privacy-error" message={fieldError('privacy')}/></div></div>
 <div className={termsAccepted ? "chk au-con on consentRow" : "chk au-con consentRow"} onClick={onTermsRowClick}><input className="sr consentBox" name="terms-accepted" type="checkbox" required disabled={busy} aria-labelledby={TERMS_CONSENT_TEXT_ID} ref={termsInputRef} aria-invalid={!!errors.terms} aria-describedby={errors.terms ? 'signup-terms-error' : undefined} onChange={e => {
            setTermsAccepted(e.currentTarget.checked);
            edit('terms');
        }}/><span className="chkBox" aria-hidden="true"><I.tick/></span><div className="stack g4"><p className="consentText" id={TERMS_CONSENT_TEXT_ID}>{t(catalog, "auth.signUp.termsAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" onClick={onTermsDocumentClick} onPointerEnter={warmTerms} onPointerDown={warmTerms} onFocus={warmTerms}>{t(catalog, "auth.signUp.termsOfService")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</p><InlineFieldMessage id="signup-terms-error" message={fieldError('terms')}/></div></div>
 {italyShown ? <ItalyApprovalBox idPrefix="signup" catalog={catalog} terms={termsDocument ?? NO_SECTIONS} checked={italyApproved} onChange={next => {
            setItalyApproved(next);
            setItalyError(null);
        }} disabled={busy} error={italyError} inputRef={italyInputRef}/> : null}
 </div>
 <div className="stack g12">
 {turnstile && !botCheckKeyless ? <TurnstileChallenge siteKey={turnstile.siteKey} nonce={turnstile.nonce} action="signup" locale={locale} resetKey={proofReset} onToken={token => {
                setProof(token);
                if (token !== null)
                    setProofFailed(false);
            }} onError={() => {
                setProof(null);
                setProofFailed(true);
            }}/> : null}
 {/* Create account stays unavailable until a region is chosen and the age box and both document boxes are ticked,
     and the Italy approval box too while it is shown; the hint says which of those is still missing. It is
     aria-disabled, not disabled, so Tab still reaches it and its hint; submitRegistration refuses the press. */}
 <button ref={feedback.button} className="btn wide authPrimary" type="submit" aria-describedby={submitHint.length ? 'signup-submit-hint' : undefined} disabled={busy} aria-disabled={unavailable || undefined}>{busy ? t(catalog, "auth.signUp.creating") : t(catalog, "auth.signUp.createAccount")}</button>
 {submitHint.length ? <p className="sm t2" id="signup-submit-hint">{submitHint.join(' ')}</p> : null}
 {/* Last in its group, so its arrival moves only the line under it. Not twice: the alert at the top may already say it. */}
 {proofFailed && error !== proofLine ? <p className="err" role="alert"><I.warn/><span>{proofLine}</span></p> : null}
 </div>
 <p className="t2 authPanelFooter">{t(catalog, "auth.signUp.alreadyHaveOne")} <a className="link" href={loginHref}>{t(catalog, "auth.signUp.logIn")}</a></p>
 {announcer.region}
 </form>
 {policyOpen ? <PrivacyPolicyModal open mode="consent" locale={legalOverride} languageSwitch={languageSwitch} onClose={() => {
                setPolicyOpen(false);
            }} onAcknowledge={acknowledgePolicy}/> : null}
 {termsOpen ? <TermsOfServiceModal open mode="consent" locale={legalOverride} languageSwitch={languageSwitch} onClose={() => {
                setTermsOpen(false);
            }} onAcknowledge={acknowledgeTerms}/> : null}
 </AuthShell>;
}
