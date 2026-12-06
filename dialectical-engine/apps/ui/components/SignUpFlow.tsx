"use client";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { ContractHttpError, type ContractClient } from '@debateai/contract';
import { checkDob, declaredRegionFromPick, dobToIso, ITALY_APPROVAL_REQUIRED, ITALY_COUNTRY, meetsMinimumAge, type DobErrorCode, type DobParts } from '@debateai/kernel';
import { RegionField, EMPTY_REGION_PICK, type RegionPick } from '@/components/RegionField';
import { AgeRefusal } from '@/components/AgeRefusal';
import { AuthShell } from '@/components/AuthShell';
import { AuthAlert } from '@/components/auth/AuthParts';
import { I } from '@/components/ui/kit';
import { DateOfBirthField, EMPTY_DOB, firstFlaggedDobSelector } from '@/components/DateOfBirthField';
import { EmailPendingScreen } from '@/components/auth/EmailPendingScreen';
import { ItalyApprovalBox, NO_SECTIONS } from '@/components/auth/ItalyApprovalBox';
import { SocialProviderButtons } from '@/components/auth/SocialProviderButtons';
import { PhoneField } from '@/components/auth/PhoneField';
import { InlineFieldMessage, useFormAnnouncer } from '@/components/auth/InlineFieldMessage';
import { TurnstileChallenge } from '@/components/auth/TurnstileChallenge';
import { canadaLegalLocale, canadaLegalSwitch, type CanadaLegalLocale } from '@/components/consent/canadaLegalLanguage';
import { PrivacyPolicyModal } from '@/components/consent/PrivacyPolicyModal';
import { TermsOfServiceModal } from '@/components/consent/TermsOfServiceModal';
import { useLegalDocumentSummary } from '@/components/consent/useLegalDocument';
import { contractClient } from '@/lib/api';
import { validateSignup, type SignupFieldErrors } from '@/lib/authFormValidation';
import { dobErrorMessage, resolveDobLocale, type DobLocale } from '@/lib/dob/dobLocale';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import { catalogLocale } from '@/lib/i18n/locales';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import authEnglish from '@/messages/en/auth.json';
type RegistrationClient = Pick<ContractClient, 'checkAge' | 'register'> & Partial<Pick<ContractClient, 'resendVerification' | 'authProviders' | 'beginSocialLogin'>>;
const PRIVACY_CONSENT_TEXT_ID = 'signup-privacy-consent-text';
const TERMS_CONSENT_TEXT_ID = 'signup-terms-consent-text';
function gatedRowClick(inputRef: RefObject<HTMLInputElement | null>, accepted: boolean, open: () => void): (event: ReactMouseEvent<HTMLElement>) => void {
    return (event) => {
        const input = inputRef.current;
        if (input === null)
            return;
        /* THE PREDICATE READS THE REACT MIRROR, NEVER THE DOM. The pre-click activation steps
           have ALREADY flipped `input.checked` by the time this runs, so `if (input.checked)`
           takes the CHECKED branch on a bare click on an EMPTY box: the document would never open
           and the box would tick — the one behaviour V's goal forbids. `accepted` is the
           settled value (ARCH-REV-S02 r3 N12, measured). */
        if (accepted) {
            /* No preventDefault: the box unchecks directly, with no modal. A click that did not
               originate ON the input toggles nothing natively — the row is a <div>, not a <label>
               — so it is driven through `.click()`, the path React's change detection listens to.
               The `event.target !== input` guard is also what stops that synthesised click, which
               bubbles back through this same handler, from recursing. */
            if (event.target !== input)
                input.click();
            return;
        }
        event.preventDefault();
        /* The helper returns focus to whatever was focused when the surface opened, so focusing
           the input HERE is what makes focus come back to it from every entry point. */
        input.focus();
        open();
        /* THE TRACKER RESYNC, and it runs AFTER the dispatch, never inside it.
           React's value tracker desynchronises across a cancelled click: the box is toggled
           BEFORE dispatch, React's change extraction records `true`, and the canceled-activation
           steps revert the DOM to `false` AFTER dispatch — leaving tracker `true` over DOM
           `false`, so a later genuine change can go unannounced. A PLAIN instance assignment
           re-syncs it (the prototype setter and a synthesised `.click()` are both measured NOT
           to: probe code-rev-s02-c3c4-r1-recovery.test.tsx, R1 against R2/R3).
           PLACEMENT IS LOAD-BEARING AND IS MEASURED. Assigning inside this handler leaves the
           box CHECKED under jsdom 30.0.1, whose canceled-activation behaviour for a checkbox is
           `this.checked = !this.checked` — a TOGGLE, not the spec's restore-to-pre-click-value
           (jsdom/living/nodes/HTMLInputElement-impl.js:179-182) — so it inverts the `false` this
           line writes. Measured that way round: `the box must stay unticked: expected true to be
           false`. A microtask runs after the activation steps in every environment, and touches
           only the tracker (the DOM value is already `false`), so no frame shows a ticked box. */
        queueMicrotask(() => {
            const box = inputRef.current;
            if (box !== null)
                box.checked = false;
        });
    };
}
/* The Privacy Policy / Terms of Service button inside a consent sentence only ever opens its document (a11y
   repair, 2026-10-15). Left to bubble, the row handler above would untick a ticked box with no word said; the
   click never reaches the input (the row is a <div>, not a <label>), so it toggles nothing natively either. Ticking
   still happens only through the document's own "I have read it". Focus goes to the input first, as the row does,
   so closing the document returns focus to the box it is about. */
function documentButtonClick(inputRef: RefObject<HTMLInputElement | null>, open: () => void): (event: ReactMouseEvent<HTMLButtonElement>) => void {
    return (event) => {
        event.stopPropagation();
        event.preventDefault();
        inputRef.current?.focus();
        open();
    };
}
export function SignUpFlow({ turnstile, catalog = authEnglish, client = contractClient, dobLocale = resolveDobLocale('en'), refused: refusedOnArrival = false, reloadPage = () => window.location.reload() }: {
    turnstile?: TurnstilePublicConfig;
    catalog?: MessageCatalog;
    client?: RegistrationClient;
    dobLocale?: DobLocale;
    refused?: boolean;
    reloadPage?: () => void;
}) {
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [region, setRegion] = useState<RegionPick>(EMPTY_REGION_PICK);
    const declaredRegion = declaredRegionFromPick(region.country, region.usState);
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
    const [retryAfterSeconds, setRetryAfterSeconds] = useState(60);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loginHref, setLoginHref] = useState('/login');
    const [dateOfBirth, setDateOfBirth] = useState<DobParts>(EMPTY_DOB);
    const [dateOfBirthError, setDateOfBirthError] = useState<DobErrorCode | null>(null);
    const [refused, setRefused] = useState(refusedOnArrival);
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
    const privacyInputRef = useRef<HTMLInputElement | null>(null);
    const termsInputRef = useRef<HTMLInputElement | null>(null);
    const flight = useRef(false);
    const announcer = useFormAnnouncer();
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
        /* Owner ruling V-18 (R17): no account without a region and both boxes ticked, and the Italy box too while it
           is shown (italy-clause-approval S01). Create account stays
           focusable (aria-disabled, a11y repair 2026-10-15), so a press made while one is missing — a click on it,
           or Enter in a field, both of which name it (the form's only submit button) as the submitter — is answered
           here and sends nothing: the hint is said, and focus goes to the first thing still missing. That is exactly
           what the native `disabled` used to block; a submission with no submitter was never blocked by it, and it
           still meets validateSignup's two boxes, the region check and the Italy box check below. */
        if ((event.nativeEvent as SubmitEvent).submitter && (declaredRegion === null || !privacyAccepted || !termsAccepted || italyMissing)) {
            const missing = declaredRegion === null
                ? form.querySelector<HTMLElement>(region.country === 'US' ? '#signup-region-state' : '#signup-region-trigger')
                : !privacyAccepted ? privacyInputRef.current : !termsAccepted ? termsInputRef.current : italyInputRef.current;
            missing?.focus();
            announcer.announce(submitHint.join(' '));
            return;
        }
        const data = new FormData(form);
        const submitted = String(data.get('email') ?? '').trim();
        const rawPassword = String(data.get('password') ?? '');
        const rawPhone = String(data.get('phone') ?? '');
        setEmail(submitted);
        setPhone(rawPhone);
        setPassword(rawPassword);
        const checked = validateSignup({ email: submitted, phone: rawPhone, password: rawPassword, dateOfBirth, privacy: data.get('privacy-accepted') === 'on', terms: data.get('terms-accepted') === 'on' });
        setErrors(checked);
        const dateCheck = checkDob(dateOfBirth);
        setDateOfBirthError(dateCheck.code === 'ok' ? null : dateCheck.code);
        // A submission with no submitter also meets the Italy box: unticked, it says so under the box, last in focus order.
        const italyHint = t(catalog, "auth.signUp.italyApprovalHint");
        setItalyError(italyMissing ? italyHint : null);
        if (Object.keys(checked).length) {
            const selector = checked.email ? '[name=email]' : checked.phone ? '[name=phone]' : checked.password ? '[name=password]' : checked.dateOfBirth ? firstFlaggedDobSelector(dateOfBirth, dobLocale.order) : checked.privacy ? '[name=privacy-accepted]' : '[name=terms-accepted]';
            form.querySelector<HTMLElement>(selector)?.focus();
            // The first error, in the order focus takes; a date of birth says what its own field says.
            const first = checked.email ?? checked.phone ?? checked.password ?? (checked.dateOfBirth === undefined ? checked.privacy ?? checked.terms : undefined);
            announcer.announce(first !== undefined ? t(catalog, first) : dateCheck.code !== 'ok' ? dobErrorMessage(catalog, dateCheck.code, dobLocale.order) : t(catalog, "auth.dob.underAge"));
            return;
        }
        if (declaredRegion === null) return;
        if (italyMissing) {
            italyInputRef.current?.focus();
            announcer.announce(italyHint);
            return;
        }
        if (!proof) {
            setError(t(catalog, "auth.pending.proofUnavailable"));
            focusAfterRefusal(() => alertBox.current);
            return;
        }
        // Only the edition whose text was shown is ever sent.
        if (termsDocument === null || privacyDocument === null || documentsChanged) {
            documentsUpdated();
            return;
        }
        flight.current = true;
        setBusy(true);
        setError(null);
        setDocumentsStale(false);
        try {
            const isoDate = dobToIso(dateOfBirth);
            const age = await client.checkAge(isoDate);
            if (age.outcome === 'refused') {
                setRefused(true);
                return;
            }
            const acknowledgement = await client.register({ email: submitted, password: rawPassword, ...(rawPhone.trim() === '' ? {} : { phone: rawPhone }), country: declaredRegion.country, ...(declaredRegion.country === "US" ? { us_state: declaredRegion.usState! } : {}), date_of_birth: isoDate, terms: { version: termsDocument.version, sha256: termsDocument.sha256 }, privacy: { version: privacyDocument.version, sha256: privacyDocument.sha256 }, ...(italyShown && italyApproved ? { italy_approval: true as const } : {}), locale: documentsLocale, ui_locale: locale, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null, turnstile_token: proof });
            setEmail('');
            setPhone('');
            setRegion(EMPTY_REGION_PICK);
            setPassword('');
            setDateOfBirth(EMPTY_DOB);
            setDateOfBirthError(null);
            setPrivacyAccepted(false);
            setTermsAccepted(false);
            setPolicyOpen(false);
            setTermsOpen(false);
            setItalyApproved(false);
            setItalyRevealed(false);
            setItalyError(null);
            setCanadaChoice('fr');
            setRetryAfterSeconds(acknowledgement.retry_after_seconds);
            setSubmittedEmail(submitted);
        }
        catch (failure) {
            if (failure instanceof ContractHttpError && failure.serverCode === 'AUTH_AGE_REFUSED') {
                setRefused(true);
                return;
            }
            if (failure instanceof ContractHttpError && failure.serverCode === ITALY_APPROVAL_REQUIRED) {
                /* The IP leg, which only the server can see: the box appears unticked and stays shown whatever Region
                   says next, every field is kept, and focus goes to the box. The bot-check token was spent on this
                   refusal; `finally` resets the challenge as after every attempt, so the resubmit carries a fresh one. */
                setItalyRevealed(true);
                setItalyApproved(false);
                setError(t(catalog, "auth.signUp.italyApprovalRequired"));
                focusAfterRefusal(() => italyInputRef.current);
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
            // Any other refusal names no field: focus goes to the alert that says it (round 4), not back to the foot.
            if (code === 'EMAIL_INVALID')
                focusAfterRefusal(() => form.querySelector<HTMLElement>('#signup-email'));
            else if (code === 'STATE_SIGNUP_UNAVAILABLE' || code === 'COUNTRY_SIGNUP_UNAVAILABLE')
                focusAfterRefusal(() => form.querySelector<HTMLElement>(code === 'STATE_SIGNUP_UNAVAILABLE' ? '#signup-region-state' : '#signup-region-trigger'));
            else
                focusAfterRefusal(() => alertBox.current);
        }
        finally {
            setProof(null);
            setProofReset(x => x + 1);
            flight.current = false;
            setBusy(false);
        }
    }
    const onPrivacyRowClick = gatedRowClick(privacyInputRef, privacyAccepted, () => setPolicyOpen(true));
    const onTermsRowClick = gatedRowClick(termsInputRef, termsAccepted, () => setTermsOpen(true));
    const onPrivacyDocumentClick = documentButtonClick(privacyInputRef, () => setPolicyOpen(true));
    const onTermsDocumentClick = documentButtonClick(termsInputRef, () => setTermsOpen(true));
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
        ...(!privacyAccepted || !termsAccepted ? [t(catalog, "auth.signUp.consentHint")] : []),
        ...(italyMissing ? [t(catalog, "auth.signUp.italyApprovalHint")] : [])
    ];
    if (refused)
        return <AgeRefusal catalog={catalog} focusTitle={!refusedOnArrival}/>;
    if (submittedEmail !== null)
        return <EmailPendingScreen email={submittedEmail} retryAfterSeconds={retryAfterSeconds} client={{ resendVerification: client.resendVerification ?? contractClient.resendVerification }} catalog={catalog} locale={locale} turnstile={turnstile} onDifferentEmail={() => setSubmittedEmail(null)}/>;
    const unavailable = declaredRegion === null || !privacyAccepted || !termsAccepted || italyMissing || (checkDob(dateOfBirth).code !== 'incomplete' && !meetsMinimumAge(dateOfBirth));
    /* The design's one form (30-auth.js signUpForm): the other ways in, a hairline, the fields, the boxes a person agrees
       to on the orange tint, the bot check and Create account with what is still missing, then the way to log in. The
       head says "Create an account"; the large sentence moved to the threads' side. */
    return <AuthShell eyebrow={t(catalog, "auth.signUp.eyebrow")} title={t(catalog, "auth.signUp.eyebrow")} say={t(catalog, "auth.signUp.title")} icon="user" description={t(catalog, "auth.signUp.description")} footer={null}>
 {error ? <AuthAlert alertRef={alertBox} tabIndex={-1}>{error}</AuthAlert> : null}{documentsStale ? <button ref={reloadButton} type="button" className="btn out wide authSecondary" onClick={reloadPage}>{t(catalog, "auth.signUp.reloadDocuments")}</button> : null}
 <SocialProviderButtons client={client} catalog={catalog} separator/>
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
            // Leaving Italy before any refusal revealed the box unmounts it, and its tick goes with it.
            if (next.country !== ITALY_COUNTRY && !italyRevealed) {
                setItalyApproved(false);
                setItalyError(null);
            }
        }} disabled={busy}/>
 <div className="authField"><DateOfBirthField catalog={catalog} locale={dobLocale} value={dateOfBirth} error={dateOfBirthError} onChange={next => {
            setDateOfBirth(next);
            setDateOfBirthError(null);
            edit('dateOfBirth');
        }} disabled={busy} minimumAgeMessage={t(catalog, "auth.dob.underAge")}/></div>
 </div>
 {/* What a person is asked to agree to sits on the orange tint (30-auth.js consents): a click on an empty box opens the
     document and only "I have read it" ticks it, so the reason is written under the box until it is ticked. */}
 <div className="say au-agree consentGroup">
 <div className={privacyAccepted ? "chk au-con on consentRow" : "chk au-con consentRow"} onClick={onPrivacyRowClick}><input className="sr consentBox" name="privacy-accepted" type="checkbox" required disabled={busy} aria-labelledby={PRIVACY_CONSENT_TEXT_ID} ref={privacyInputRef} aria-invalid={!!errors.privacy} aria-describedby={[privacyAccepted ? '' : 'signup-privacy-how', errors.privacy ? 'signup-privacy-error' : ''].filter(Boolean).join(' ') || undefined} onChange={e => setPrivacyAccepted(e.currentTarget.checked && !e.nativeEvent.defaultPrevented)}/><span className="chkBox" aria-hidden="true"><I.tick/></span><div className="stack g4"><p className="consentText" id={PRIVACY_CONSENT_TEXT_ID}>{t(catalog, "auth.signUp.privacyAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" onClick={onPrivacyDocumentClick}>{t(catalog, "auth.signUp.privacyPolicy")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</p>{privacyAccepted ? null : <p className="help" id="signup-privacy-how">{t(catalog, "auth.signUp.privacyHow")}</p>}<InlineFieldMessage id="signup-privacy-error" message={fieldError('privacy')}/></div></div>
 <div className={termsAccepted ? "chk au-con on consentRow" : "chk au-con consentRow"} onClick={onTermsRowClick}><input className="sr consentBox" name="terms-accepted" type="checkbox" required disabled={busy} aria-labelledby={TERMS_CONSENT_TEXT_ID} ref={termsInputRef} aria-invalid={!!errors.terms} aria-describedby={[termsAccepted ? '' : 'signup-terms-how', errors.terms ? 'signup-terms-error' : ''].filter(Boolean).join(' ') || undefined} onChange={e => setTermsAccepted(e.currentTarget.checked && !e.nativeEvent.defaultPrevented)}/><span className="chkBox" aria-hidden="true"><I.tick/></span><div className="stack g4"><p className="consentText" id={TERMS_CONSENT_TEXT_ID}>{t(catalog, "auth.signUp.termsAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" onClick={onTermsDocumentClick}>{t(catalog, "auth.signUp.termsOfService")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</p>{termsAccepted ? null : <p className="help" id="signup-terms-how">{t(catalog, "auth.signUp.termsHow")}</p>}<InlineFieldMessage id="signup-terms-error" message={fieldError('terms')}/></div></div>
 {italyShown ? <ItalyApprovalBox idPrefix="signup" catalog={catalog} terms={termsDocument ?? NO_SECTIONS} checked={italyApproved} onChange={next => {
            setItalyApproved(next);
            setItalyError(null);
        }} disabled={busy} error={italyError} inputRef={italyInputRef}/> : null}
 </div>
 <div className="stack g12">
 {turnstile ? <TurnstileChallenge siteKey={turnstile.siteKey} nonce={turnstile.nonce} action="signup" locale={locale} resetKey={proofReset} onToken={setProof} onError={() => {
                setProof(null);
                setError(t(catalog, "auth.pending.proofUnavailable"));
            }}/> : null}
 {/* Owner ruling V-18 (R17) keeps Create account unavailable until a region is chosen and both boxes are
     ticked, and the Italy approval box too while it is shown; the hint says which of those is still missing (auth
     UI repair, 2026-10-09). It is aria-disabled, not disabled, so Tab still reaches it and its hint (a11y repair,
     2026-10-15); submitRegistration refuses the press. */}
 <button className="btn wide authPrimary" type="submit" aria-describedby={submitHint.length ? 'signup-submit-hint' : undefined} disabled={busy} aria-disabled={unavailable || undefined}>{busy ? t(catalog, "auth.signUp.creating") : t(catalog, "auth.signUp.createAccount")}</button>
 {submitHint.length ? <p className="sm t2" id="signup-submit-hint">{submitHint.join(' ')}</p> : null}
 </div>
 <p className="t2 authPanelFooter">{t(catalog, "auth.signUp.alreadyHaveOne")} <a className="link" href={loginHref}>{t(catalog, "auth.signUp.logIn")}</a></p>
 {announcer.region}
 </form>
 {policyOpen ? <PrivacyPolicyModal open mode="consent" locale={legalOverride} languageSwitch={languageSwitch} onClose={() => {
                setPrivacyAccepted(privacyInputRef.current?.checked ?? false);
                setPolicyOpen(false);
            }} onAcknowledge={acknowledgePolicy}/> : null}
 {termsOpen ? <TermsOfServiceModal open mode="consent" locale={legalOverride} languageSwitch={languageSwitch} onClose={() => {
                setTermsAccepted(termsInputRef.current?.checked ?? false);
                setTermsOpen(false);
            }} onAcknowledge={acknowledgeTerms}/> : null}
 </AuthShell>;
}
