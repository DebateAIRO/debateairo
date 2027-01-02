"use client";
import {ContractHttpError} from "@debateai/contract";
import {clearStoredSupportConversation} from "../support/conversation";
import {announceSessionChange} from "../support/sessionChange";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { ContractClient, LocaleCode, CatalogLocaleCode, StepUpResponse, SocialStepUpStatusResponse, SocialLoginStatusResponse, AuthenticationResponse } from '@debateai/contract';
import { declaredRegionFromPick, ITALY_APPROVAL_REQUIRED, ITALY_COUNTRY } from '@debateai/kernel';
import { contractClient } from '@/lib/contractClient';
import { createConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { namePasskeysForAccount } from '@/lib/passkeyNames';
import { ownedPhoneCompletionDraft } from '@/lib/phoneCompletionDraft';
import { retainSocialStepUp } from '@/lib/socialStepUpHandoff';
import { safeSocialReturnPath } from '@/lib/returnPath';
import { readPendingExport } from '@/lib/dataExportPending';
import { goBackToPageLeft } from '@/lib/signInAgain';
import { signInTripIsOff } from '@/lib/signInTrip';
import { createCodeAttempt } from '@/lib/authCodeAttempt';
import { readSixDigitCode, sixDigitCodeToSend } from '@/lib/sixDigitCode';
import { validateSignup, type SignupFieldErrors } from '@/lib/authFormValidation';
import type { TurnstilePublicConfig } from '@/lib/turnstile';
import { TurnstileChallenge } from './TurnstileChallenge';
import { EmailPendingScreen } from './EmailPendingScreen';
import { SecurityEnrollment, type SetUpStep } from './SecurityEnrollment';
import { LockoutPrompt } from './LockoutPrompt';
import { OnceShown } from './OnceShown';
import { useStepFocus } from './timedStep';
import { useHeldError } from './useHeldError';
import { takeLinkToken, useLinkArrival } from './useLinkArrival';
import { dropFragment } from '@/lib/spentFragment';
import { PhoneField } from './PhoneField';
import { InlineFieldMessage, useFormAnnouncer } from './InlineFieldMessage';
import { ItalyApprovalBox, NO_SECTIONS } from './ItalyApprovalBox';
import { AgeConfirmBox } from './AgeConfirmBox';
import { RegionField, EMPTY_REGION_PICK, suggestedRegionPick, type RegionPick } from '../RegionField';
import { AuthScreen, AuthAlert, Choice, Statement, withoutArrow } from './AuthParts';
import { I } from '@/components/ui/kit';
import authEnglish from '@/messages/en/auth.json';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { canadaLegalLocale, canadaLegalSwitch, type CanadaLegalLocale } from '../consent/canadaLegalLanguage';
import { PrivacyPolicyModal } from '../consent/PrivacyPolicyModal';
import { TermsOfServiceModal } from '../consent/TermsOfServiceModal';
import { useLegalDocumentSummary } from '../consent/useLegalDocument';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import { catalogLocale } from '@/lib/i18n/locales';
type SocialFlowKind = 'signup' | 'login' | 'stepup' | 'enroll';
export function SocialCompleteFlow({ client = contractClient, catalog = authEnglish, turnstile, locale = 'en', uiLocale = 'en', onAuthenticated, onStepUp, suggestedCountry = null }: {
    /* The country the server read from the visitor's address: Country starts with it picked (as on /sign-up). */
    suggestedCountry?: string | null;
    client?: ContractClient;
    catalog?: MessageCatalog;
    turnstile?: TurnstilePublicConfig;
    locale?: CatalogLocaleCode;
    uiLocale?: LocaleCode;
    onAuthenticated?: () => void;
    onStepUp?: (result: StepUpResponse) => void;
}) {
    const [returnToQuestion, setReturnToQuestion] = useState(false);
    useEffect(() => {
        let current = true;
        void ownedPhoneCompletionDraft(client, () => current).then(value => { if (current) setReturnToQuestion(!!value); });
        return () => { current = false; };
    }, [client]);
    const router = useRouter();
    const started = useRef(false);
    const flight = useRef(false);
    const dispatched = useRef(false);
    const [completing, setCompleting] = useState(false);
    // Signed in: the screen that did it stays as it is, its controls off, until what follows takes its place.
    const [held, setHeld] = useState(false);
    const sequence = useRef(0);
    const browser = useRef(createConsumerWebAuthnBrowser()).current;
    const attempt = useRef(createCodeAttempt());
    const [returnPath, setReturnPath] = useState('/new');
    const [token, setToken] = useState('');
    const [kind, setKind] = useState<SocialFlowKind | null>(null);
    const authority = useRef<{ token: string; kind: SocialFlowKind | null }>({ token: '', kind: null });
    const startup = useRef<{ token: string; kind: 'signup' | 'login' | 'stepup' } | null>(null);
    const [email, setEmail] = useState('');
    const [name, setName] = useState<string | null>(null);
    const [phone, setPhone] = useState('');
    const [region, setRegion] = useState<RegionPick>(() => suggestedRegionPick(suggestedCountry));
    // True while Country still holds the address's country, untouched: the picker says where it came from.
    const [regionSuggested, setRegionSuggested] = useState(() => suggestedRegionPick(suggestedCountry).country !== null);
    const declaredRegion = declaredRegionFromPick(region.country, region.usState);
    // The required "I am 18 or over." box: it starts empty and only the person ticks it.
    const [ageConfirmed, setAgeConfirmed] = useState(false);
    const [errors, setErrors] = useState<SignupFieldErrors>({});
    // Set by a submit made with no region (or a US pick with no state); any region edit clears it (a11y repair, 2026-10-15).
    const [regionMissing, setRegionMissing] = useState(false);
    // The alert stays up while the next try runs (useHeldError.ts).
    const alert = useHeldError();
    const { error, say: setError } = alert;
    // What the page is for comes from the address, and who it is for from the server's answer: until both are in, the
    // shell stands alone (linkArrival.tsx).
    const { arriving, arrived, waits } = useLinkArrival();
    const [busy, setBusy] = useState(true);
    const [code, setCode] = useState('');
    const [recoveryMode, setRecoveryMode] = useState(false);
    // Set by a submit that did not hold exactly six digits; any edit clears it.
    const [codeIncomplete, setCodeIncomplete] = useState(false);
    const codeField = useRef<HTMLInputElement>(null);
    // Keyboard audit 2026-11-12: a refused code disabled its field while it ran, so focus fell to <body>.
    // Bumped on a refusal; the effect runs once the field is enabled again (as on LoginFlow).
    const [refocusCode, setRefocusCode] = useState(0);
    useEffect(() => {
        if (refocusCode)
            codeField.current?.focus();
    }, [refocusCode]);
    // One live region per form: says the first error of a failed submit (review fix, 2026-10-09).
    const signupAnnouncer = useFormAnnouncer();
    const codeAnnouncer = useFormAnnouncer();
    const [proof, setProof] = useState<string | null>(null);
    const [reset, setReset] = useState(0);
    const [pending, setPending] = useState<string | null>(null);
    const [stepUpResult, setStepUpResult] = useState<StepUpResponse | null>(null);
    const [loginStatus, setLoginStatus] = useState<SocialLoginStatusResponse | null>(null);
    const [stepUpStatus, setStepUpStatus] = useState<SocialStepUpStatusResponse | null>(null);
    const [flowExpiry, setFlowExpiry] = useState<string | null>(null);
    // Set once this flow's own MFA set-up has signed the person in: the "don't get locked out" card comes first,
    // still under the set-up heading (the flow's kind is cleared by then).
    const [secured, setSecured] = useState(false);
    const [setUp, setSetUp] = useState<SetUpStep>('ways');
    // Signed in (not a new account): the recovery-codes reminder checks the account, and shows only when it has no unused code.
    const [reminding, setReminding] = useState(false);
    const [privacyAccepted, setPrivacyAccepted] = useState(false);
    const [termsAccepted, setTermsAccepted] = useState(false);
    const [policyOpen, setPolicyOpen] = useState(false);
    const [termsOpen, setTermsOpen] = useState(false);
    /* The Italy approval box (mission italy-clause-approval S01), as on email sign-up: shown while Region says Italy
       (decided here at once, with no request) or after the server refused with ITALY_APPROVAL_REQUIRED (the request
       came from Italy), and then kept shown. It starts unticked and is never stored. */
    const [italyApproved, setItalyApproved] = useState(false);
    const [italyRevealed, setItalyRevealed] = useState(false);
    const [italyError, setItalyError] = useState<string | null>(null);
    // Keyboard audit 2026-11-12 (AUTH-4): a US state refusal sends focus to the state list the same way (as on email sign-up).
    const [italyFocusRequest, setItalyFocusRequest] = useState<{ request: number; target: () => HTMLElement | null }>({ request: 0, target: () => null });
    const italyFocusHandled = useRef(0);
    const italyInputRef = useRef<HTMLInputElement | null>(null);
    const italyShown = region.country === ITALY_COUNTRY || italyRevealed;
    const italyMissing = italyShown && !italyApproved;
    /* Canada (owner ruling 2026-11-02), as on email sign-up: while Region says Canada both documents open in French
       whatever the page language, the switch at the top of either one moves both to English and back, and the
       request's `locale` names the language of the pair it sends (emails and the account follow `ui_locale`). */
    const [canadaChoice, setCanadaChoice] = useState<CanadaLegalLocale>('fr');
    const legalOverride = canadaLegalLocale(region.country, canadaChoice);
    const { summary: privacyDocument, stale: privacyChanged } = useLegalDocumentSummary('privacy', legalOverride);
    const { summary: termsDocument, stale: termsChanged } = useLegalDocumentSummary('terms', legalOverride);
    const documentsChanged = termsChanged || privacyChanged;
    const chrome = useChromeI18n();
    const documentsLocale = legalOverride ?? catalogLocale(chrome.locale);
    // The documents the boxes accepted are no longer the ones on offer: every tick on them goes.
    function withdrawAcceptance() {
        setPrivacyAccepted(false);
        setTermsAccepted(false);
        setItalyApproved(false);
    }
    const languageSwitch = legalOverride === undefined ? undefined : canadaLegalSwitch(legalOverride, next => {
        setCanadaChoice(next);
        withdrawAcceptance();
    });
    /* A text fetched as it was opened is another edition than the page names (a release went out meanwhile): the
       ticks go and the page says the documents were updated, so the stale pair is never sent. */
    const showDocumentsUpdated = useRef(() => {});
    showDocumentsUpdated.current = () => {
        withdrawAcceptance();
        setError(t(catalog, "auth.signUp.documentsUpdated"));
    };
    useEffect(() => {
        if (documentsChanged)
            showDocumentsUpdated.current();
    }, [documentsChanged]);
    function replaceAuthority(nextToken: string, nextKind: SocialFlowKind | null) {
        authority.current = { token: nextToken, kind: nextKind };
        setToken(nextToken);
        setKind(nextKind);
    }
    function owns(owner: number, ownedToken: string, ownedKind: SocialFlowKind | null) {
        return owner === sequence.current && authority.current.token === ownedToken && authority.current.kind === ownedKind;
    }
    const navigateAuthenticated = () => {
        // A page left for this sign-in comes back as it was; else the place the sign-in was to lead to.
        void goBackToPageLeft(client).then(goesBack => {
            if (goesBack)
                return;
            if (onAuthenticated)
                onAuthenticated();
            else if (readPendingExport() !== null)
                router.push('/export');
            else
                window.location.assign(returnPath);
        });
    };
    useLayoutEffect(() => {
        let initial = startup.current;
        if (!started.current) {
            started.current = true;
            const fragment = new URLSearchParams(window.location.hash.slice(1));
            const mode = fragment.get('kind');
            const next = fragment.get('next');
            const validShape = fragment.getAll('kind').length === 1 && fragment.getAll('next').length <= 1;
            const value = takeLinkToken();
            dropFragment(window);
            setReturnPath(safeSocialReturnPath(next));
            if (!value || !validShape || !['signup', 'login', 'stepup'].includes(mode ?? '')) {
                setError(t(catalog, "auth.enroll.invalidLink"));
                setBusy(false);
                arrived();
                return;
            }
            initial = { token: value, kind: mode as 'signup' | 'login' | 'stepup' };
            // Google named someone with no account here, so not the person whose page was left: what that page put aside is destroyed.
            if (mode === 'signup')
                signInTripIsOff();
            startup.current = initial;
        }
        else if (!initial || authority.current.token || authority.current.kind)
            return;
        const { token: value, kind: initialKind } = initial;
        const owner = sequence.current;
        replaceAuthority(value, initialKind);
        setBusy(true);
        waits();
        void (async () => {
            try {
                if (initialKind === 'signup') {
                    const status = await client.socialSignupStatus({ continuation_token: value });
                    if (!owns(owner, value, initialKind))
                        return;
                    setEmail(status.email ?? '');
                    setName(status.name);
                    setFlowExpiry(status.expires_at);
                }
                else if (initialKind === 'login') {
                    const status = await client.socialLoginStatus(value);
                    if (!owns(owner, value, initialKind)) return;
                    setLoginStatus(status);
                    setRecoveryMode(!status.available_methods.includes('totp'));
                    setFlowExpiry(status.expires_at);
                }
                else if (initialKind === 'stepup') {
                    const status = await client.socialStepUpStatus(value);
                    if (!owns(owner, value, initialKind))
                        return;
                    setStepUpStatus(status);
                    setRecoveryMode(!status.available_methods.includes('totp'));
                    setFlowExpiry(status.expires_at);
                }
            }
            catch {
                if (!owns(owner, value, initialKind))
                    return;
                startup.current = null;
                setError(t(catalog, "auth.enroll.invalidLink"));
                replaceAuthority('', null);
            }
            finally {
                if (owner === sequence.current) {
                    setBusy(false);
                    arrived();
                }
            }
        })();
    }, [client, catalog, arrived, waits]);
    useEffect(() => () => {
        sequence.current++;
        authority.current = { token: '', kind: null };
        flight.current = false;
        dispatched.current = false;
        setCompleting(false);
        browser.cancel();
    }, [browser]);
    useEffect(() => {
        if (!flowExpiry || !token || held)
            return;
        const timer = setTimeout(() => {
            sequence.current++;
            browser.cancel();
            startup.current = null;
            replaceAuthority('', null);
            setCode('');
            setBusy(false);
            flight.current = false;
            dispatched.current = false;
            setCompleting(false);
            setError(t(catalog, 'auth.enroll.invalidLink'));
        }, Math.max(0, Date.parse(flowExpiry) - Date.now()));
        return () => clearTimeout(timer);
    }, [flowExpiry, token, held, browser, catalog]);
    /* The refusal that reveals the box also re-enables the form, so focus waits for that render; once per request. */
    useEffect(() => {
        if (italyFocusRequest.request === italyFocusHandled.current || busy)
            return;
        italyFocusHandled.current = italyFocusRequest.request;
        italyFocusRequest.target()?.focus();
    }, [italyFocusRequest, busy]);
    // Keyboard audit 2026-11-12 (AUTH-4): the security set-up, and then the lock-out card, replace the form under a new
    // headline; focus lands on it. The other changes keep the card, whose first line says what happened (the site's guard).
    const moved = useStepFocus(kind === 'enroll' || secured ? 'enroll' : 'flow', undefined, arriving);
    function finish(result: AuthenticationResponse, sessionAlreadyAnnounced = false, enrolled = false) {
        if (result.status !== 'authenticated')
            return;
        if (!sessionAlreadyAnnounced) { clearStoredSupportConversation(); announceSessionChange(); }
        startup.current = null;
        // The link's authority is spent. Only what is drawn stays, until the card or the next page is up (putAway): a new
        // turn keeps the finished request from switching the controls back on.
        sequence.current++;
        authority.current = { token: '', kind: null };
        setHeld(true);
        setBusy(true);
        setCompleting(true);
        setError(null);
        // 2026-10-09: a used recovery code is never refilled, so there is no replacement code to show first.
        if (enrolled)
            setSecured(true);
        else
            setReminding(true);
    }
    function putAway() {
        replaceAuthority('', null);
        setCode('');
    }
    function finishStepUp(result: StepUpResponse) {
        window.dispatchEvent(new Event('debateai:staff-session-ended'));
        startup.current = null;
        replaceAuthority('', null);
        setCode('');
        setStepUpResult(result);
    }
    function fieldError(field: keyof SignupFieldErrors) {
        return errors[field] ? t(catalog, errors[field]!) : undefined;
    }
    async function submitSignup(form: HTMLFormElement) {
        if (flight.current)
            return;
        const data = new FormData(form);
        const address = String(data.get('email') ?? '').trim();
        const rawPhone = String(data.get('phone') ?? '');
        setEmail(address);
        setPhone(rawPhone);
        const checked = validateSignup({ email: address, phone: rawPhone, age: data.get('age-confirmed') === 'on', privacy: data.get('privacy') === 'on', terms: data.get('terms') === 'on' });
        setErrors(checked);
        // No region is an error like any other (a11y repair, 2026-10-15): said, shown under the picker, and focused in page order.
        const noRegion = declaredRegion === null;
        setRegionMissing(noRegion);
        // The Italy box, while shown and unticked, is an error like its Terms box: said, shown under it, last in focus order.
        setItalyError(italyMissing ? t(catalog, "auth.signUp.italyApprovalHint") : null);
        if (Object.keys(checked).length || noRegion || italyMissing) {
            const regionControl = region.country === 'US' ? '#signup-region-state' : '#signup-region-trigger';
            form.querySelector<HTMLElement>(checked.email ? '[name=email]' : checked.phone ? '[name=phone]' : noRegion ? regionControl : checked.age ? '[name=age-confirmed]' : checked.privacy ? '[name=privacy]' : checked.terms ? '[name=terms]' : '[name=italy-approval]')?.focus();
            // The first error, in the order focus takes.
            const first = checked.email ?? checked.phone ?? (noRegion ? "auth.signUp.regionHint" : undefined) ?? checked.age ?? checked.privacy ?? checked.terms ?? (italyMissing ? "auth.signUp.italyApprovalHint" : undefined);
            if (first !== undefined)
                signupAnnouncer.announce(t(catalog, first));
            return;
        }
        if (declaredRegion === null) return;
        if (!proof) {
            setError(t(catalog, "auth.pending.proofUnavailable"));
            return;
        }
        // Only the edition whose text was shown is ever sent.
        if (termsDocument === null || privacyDocument === null || documentsChanged) {
            showDocumentsUpdated.current();
            return;
        }
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const owner = sequence.current;
        const ownedToken = token;
        const ownedKind = kind;
        try {
            const response = await client.completeSocialSignup({ continuation_token: ownedToken, email: address, ...(rawPhone.trim() === '' ? {} : { phone: rawPhone }), country: declaredRegion.country, ...(declaredRegion.country === "US" ? { us_state: declaredRegion.usState! } : {}), age_confirmed: true, terms: { version: termsDocument.version, sha256: termsDocument.sha256 }, privacy: { version: privacyDocument.version, sha256: privacyDocument.sha256 }, ...(italyShown && italyApproved ? { italy_approval: true as const } : {}), locale: documentsLocale, ui_locale: chrome.locale, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null, turnstile_token: proof });
            if (!owns(owner, ownedToken, ownedKind))
                return;
            startup.current = null;
            setAgeConfirmed(false);
            setRegion(EMPTY_REGION_PICK);
            setRegionSuggested(false);
            setPhone('');
            setPrivacyAccepted(false);
            setTermsAccepted(false);
            setItalyApproved(false);
            setItalyRevealed(false);
            setItalyError(null);
            setCanadaChoice('fr');
            if ('status' in response) {
                replaceAuthority(response.enrollment_token, 'enroll');
                setFlowExpiry(response.expires_at);
            }
            else {
                setPending(address);
                setEmail('');
                replaceAuthority('', null);
            }
        }
        catch (failure) {
            if (dispatched.current && ownedKind !== 'stepup' && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            if (owns(owner, ownedToken, ownedKind)) {
                if (failure instanceof ContractHttpError && failure.serverCode === ITALY_APPROVAL_REQUIRED) {
                    /* The IP leg, which only the server can see: the box appears unticked and stays shown, the
                       continuation token and every field are kept, and focus goes to the box. `finally` resets the
                       bot check as after every attempt, so the resubmit carries a fresh token. */
                    setItalyRevealed(true);
                    setItalyApproved(false);
                    setError(t(catalog, "auth.signUp.italyApprovalRequired"));
                    setItalyFocusRequest(current => ({ request: current.request + 1, target: () => italyInputRef.current }));
                }
                else if (failure instanceof ContractHttpError && failure.serverCode === 'STATE_SIGNUP_UNAVAILABLE') {
                    setError(t(catalog, "auth.signUp.stateUnavailable"));
                    setItalyFocusRequest(current => ({ request: current.request + 1, target: () => form.querySelector<HTMLElement>('#signup-region-state') }));
                }
                else
                    setError(t(catalog, "auth.signUp.creationFailed"));
            }
        }
        finally {
            if (owner === sequence.current) {
                alert.settle(noted);
                setProof(null);
                setReset(x => x + 1);
                flight.current = false;
                dispatched.current = false;
                setCompleting(false);
                setBusy(false);
            }
        }
    }
    async function passkey() {
        if (flight.current || !token)
            return;
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const owner = sequence.current;
        const ownedToken = token;
        const ownedKind = kind;
        try {
            const options = ownedKind === 'stepup' ? await client.beginSocialStepUpPasskey(ownedToken) : await client.beginPasskeyLogin({ continuation_token: ownedToken });
            if (!owns(owner, ownedToken, ownedKind))
                return;
            const credential = await browser.authenticate(options.options);
            if (!owns(owner, ownedToken, ownedKind))
                return;
            dispatched.current = true;
            setCompleting(true);
            const result = ownedKind === 'stepup'
                ? await client.completeSocialStepUp({ continuation_token: ownedToken, challenge_handle: options.challenge_handle, credential })
                : await client.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential });
            // A session exists now: the browser is given the account's email as this passkey's name.
            const naming = ownedKind === 'stepup' || (result as AuthenticationResponse).status === 'authenticated' ? namePasskeysForAccount(client, credential.response?.userHandle) : null;
            if (naming)
                await naming;
            if (!owns(owner, ownedToken, ownedKind))
                return;
            if (ownedKind === 'stepup')
                finishStepUp(result as StepUpResponse);
            else
                finish(result as AuthenticationResponse);
        }
        catch (failure) {
            if (dispatched.current && ownedKind !== 'stepup' && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            if (owns(owner, ownedToken, ownedKind))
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
    async function submitCode(value: string) {
        if (flight.current || !token || !value.trim())
            return;
        if (!recoveryMode && !attempt.current.claim(token, value))
            return;
        flight.current = true;
        setBusy(true);
        const noted = alert.since();
        const owner = sequence.current;
        const ownedToken = token;
        const ownedKind = kind;
        try {
            dispatched.current = true;
            setCompleting(true);
            const result = ownedKind === 'stepup'
                ? await client.completeSocialStepUp({ continuation_token: ownedToken, code: value.trim() })
                : await client.completeLogin(ownedToken, value.trim());
            if (!owns(owner, ownedToken, ownedKind))
                return;
            if (ownedKind === 'stepup')
                finishStepUp(result as StepUpResponse);
            else
                finish(result as AuthenticationResponse);
        }
        catch (failure) {
            if (dispatched.current && ownedKind !== 'stepup' && !(failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500)) clearStoredSupportConversation();
            if (owns(owner, ownedToken, ownedKind)) {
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
    if (pending)
        return <EmailPendingScreen email={pending} retryAfterSeconds={60} client={client} catalog={catalog} locale={uiLocale} turnstile={turnstile} onDifferentEmail={() => window.location.assign('/sign-up')}/>;
    const methods = kind === 'stepup' ? stepUpStatus?.available_methods ?? [] : loginStatus?.available_methods ?? [];
    const codeFormatError = !recoveryMode && (codeIncomplete || !readSixDigitCode(code).valid);
    /* The screen's head by variant (30-auth.js): a new account is welcomed by name with no lede (SocialComplete), the
       set-up and the lock-out card are "Protect your account", a returning account or a Settings action is the second step
       (as LogInSecondStep). A confirmed Settings action is a statement card instead (SocialCompleteConfirmed). */
    const head = stepUpResult ? null
        : kind === 'signup' ? { title: name ? t(catalog, "auth.social.welcome", { name }) : t(catalog, "auth.signUp.eyebrow"), icon: 'user' as const }
        : kind === 'enroll' ? { title: t(catalog, "auth.enroll.securityTitle"), lede: t(catalog, "auth.enroll.passkeyPreferred"), icon: 'shield' as const }
        : { title: t(catalog, "auth.security.title"), icon: 'lock' as const };
    const say = kind === 'signup' || kind === 'enroll' || secured ? t(catalog, "auth.signUp.title") : t(catalog, "auth.login.welcomeBack");
    /** The screen the person is at. `checking` is the card's line while it reads the account, for screen readers only. */
    const screen = (checking: ReactNode) => <AuthScreen say={say} head={head} focusTitle={moved} arriving={arriving} step={kind === 'enroll' ? `set-up-${setUp}` : undefined}>
 {error ? <AuthAlert round={alert.round}>{error}</AuthAlert> : null}
 {returnToQuestion && !stepUpResult ? <a className="btn wide authPrimary" href="/new">{t(catalog, 'auth.continue')}</a> : null}
 {token && kind === 'signup' ? <form className="au-form authForm" method="post" action="/social/complete" noValidate onSubmit={e => {
                e.preventDefault();
                void submitSignup(e.currentTarget);
            }} aria-busy={busy}>
 <div className="stack g16">
 <div className={errors.email ? "field bad authField" : "field authField"}><label className="label" htmlFor="social-email">{t(catalog, "auth.email")}</label><input className="input" id="social-email" name="email" type="email" autoComplete="email" placeholder={t(catalog, "auth.emailPlaceholder")} value={email} disabled={busy} onChange={e => setEmail(e.target.value)} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'social-email-error' : undefined}/><InlineFieldMessage id="social-email-error" message={fieldError('email')}/></div>
 <PhoneField optional id="social-phone" catalog={catalog} value={phone} onChange={setPhone} error={fieldError('phone')} disabled={busy}/>
 <div className={regionMissing ? "field bad" : "field"}><RegionField catalog={catalog} locale={chrome.locale} value={region} onChange={next => {
                // Picking or leaving Canada changes the documents' language, and a tick on the old pair does not carry over.
                if ((canadaLegalLocale(next.country, canadaChoice) ?? catalogLocale(chrome.locale)) !== documentsLocale)
                    withdrawAcceptance();
                setRegion(next);
                if (next.country !== region.country || next.usState === region.usState)
                    setRegionSuggested(false);
                setRegionMissing(false);
                // Leaving Italy before any refusal revealed the box unmounts it, and its tick goes with it.
                if (next.country !== ITALY_COUNTRY && !italyRevealed) {
                    setItalyApproved(false);
                    setItalyError(null);
                }
            }} disabled={busy} errorId={regionMissing ? "social-region-error" : undefined} hint={regionSuggested ? t(catalog, "auth.region.suggested") : undefined}/><InlineFieldMessage id="social-region-error" message={regionMissing ? t(catalog, "auth.signUp.regionHint") : null}/></div>
 </div>
 {/* The age box, then the two document boxes: each starts empty and one click ticks it; a document's name opens it
     for whoever wants to read it, and its "I have read it" ticks the box too. */}
 <div className="say au-agree consentGroup"><AgeConfirmBox idPrefix="social" catalog={catalog} checked={ageConfirmed} onChange={next => {
                setAgeConfirmed(next);
                setErrors(current => ({ ...current, age: undefined }));
            }} disabled={busy} error={fieldError('age') ?? null}/><div className={privacyAccepted ? "chk au-con on consentRow" : "chk au-con consentRow"}><input className="sr consentBox" id="social-privacy" name="privacy" type="checkbox" checked={privacyAccepted} disabled={busy} aria-labelledby="social-privacy-label" aria-invalid={!!errors.privacy} aria-describedby={errors.privacy ? 'social-privacy-error' : undefined} onChange={e => setPrivacyAccepted(e.currentTarget.checked)}/><label className="chkBox" htmlFor="social-privacy" aria-hidden="true"><I.tick/></label><div className="stack g4"><p className="consentText" id="social-privacy-label">{t(catalog, "auth.signUp.privacyAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" onClick={() => setPolicyOpen(true)}>{t(catalog, "auth.signUp.privacyPolicy")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</p><InlineFieldMessage id="social-privacy-error" message={fieldError('privacy')}/></div></div>
 <div className={termsAccepted ? "chk au-con on consentRow" : "chk au-con consentRow"}><input className="sr consentBox" id="social-terms" name="terms" type="checkbox" checked={termsAccepted} disabled={busy} aria-labelledby="social-terms-label" aria-invalid={!!errors.terms} aria-describedby={errors.terms ? 'social-terms-error' : undefined} onChange={e => setTermsAccepted(e.currentTarget.checked)}/><label className="chkBox" htmlFor="social-terms" aria-hidden="true"><I.tick/></label><div className="stack g4"><p className="consentText" id="social-terms-label">{t(catalog, "auth.signUp.termsAgreementPrefix")} <button type="button" className="link au-txt consentPolicyLink" onClick={() => setTermsOpen(true)}>{t(catalog, "auth.signUp.termsOfService")}</button>{t(catalog, "auth.signUp.privacyAgreementSuffix")}</p><InlineFieldMessage id="social-terms-error" message={fieldError('terms')}/></div></div>
 {italyShown ? <ItalyApprovalBox idPrefix="social" catalog={catalog} terms={termsDocument ?? NO_SECTIONS} checked={italyApproved} onChange={next => {
                setItalyApproved(next);
                setItalyError(null);
            }} disabled={busy} error={italyError} inputRef={italyInputRef}/> : null}</div>
 <div className="stack g12">
 {turnstile ? <TurnstileChallenge siteKey={turnstile.siteKey} nonce={turnstile.nonce} action="signup" locale={uiLocale} resetKey={reset} onToken={setProof} onError={() => {
                    setProof(null);
                    setError(t(catalog, "auth.pending.proofUnavailable"));
                }}/> : null}<button type="submit" className="btn wide authPrimary" disabled={busy}>{t(catalog, "auth.continue")}</button></div>{signupAnnouncer.region}</form> : null}
 {token && kind === 'enroll' ? <SecurityEnrollment catalog={catalog} client={client} authority={{ kind: 'pending', token }} accountLabel={email || undefined} onStep={setSetUp} onAuthenticated={result => finish(result, true, true)}/> : null}
{/* The confirmation stands where the code was, so Tab goes on from it to Return. */}
 {stepUpResult ? <Statement icon="tick" kind="done" title={t(catalog, "auth.security.complete")} acts={<button type="button" className="btn wide authPrimary" onClick={() => {
                const result = stepUpResult;
                setStepUpResult(null);
                if (onStepUp)
                    onStepUp(result);
                else {
                    retainSocialStepUp(result);
                    router.push('/settings/security');
                }
            }}><I.left/>{withoutArrow(t(catalog, "auth.security.return"))}</button>}/> : null}
 {token && (kind === 'login' || kind === 'stepup') ? <>
 {methods.includes('passkey') ? <><div className="au-pick authAltMethods"><Choice icon="key" main text={t(catalog, "auth.passkey.use")} disabled={busy} onClick={() => void passkey()}/></div><hr className="hr"/></> : null}
 {methods.includes('totp') || methods.includes('recovery_code') ? <div className="stack g16"><form className="stack g16 authForm authMfaForm" method="post" action="/social/complete" noValidate onSubmit={e => {
                    e.preventDefault();
                    const digits = recoveryMode ? code : sixDigitCodeToSend(code);
                    if (digits === null) {
                        setCodeIncomplete(true);
                        codeField.current?.focus();
                        codeAnnouncer.announce(t(catalog, "auth.login.codeFormat"));
                        return;
                    }
                    void submitCode(digits);
                }}><div className={codeFormatError ? "field bad authField" : "field authField"}><label className="label" htmlFor="social-code">{recoveryMode ? t(catalog, "auth.login.recoveryCodeLabel") : t(catalog, "auth.login.authenticationCodeLabel")}</label><input ref={codeField} className={recoveryMode ? 'input authRecoveryInput' : 'input code'} aria-invalid={codeFormatError} aria-describedby={[!recoveryMode ? 'social-code-help' : '', codeFormatError ? 'social-code-error' : ''].filter(Boolean).join(' ') || undefined} id="social-code" name="code" autoComplete="one-time-code" inputMode={recoveryMode ? 'text' : 'numeric'} maxLength={recoveryMode ? 128 : undefined} value={code} disabled={busy} onChange={e => {
                    // Exactly six digits (spaces and dashes ignored); a longer paste is shown and refused, never cut.
                    const typed = readSixDigitCode(e.target.value);
                    const value = recoveryMode || !typed.valid ? e.target.value : typed.digits;
                    if (value !== code)
                        attempt.current.edited();
                    setCode(value);
                    setCodeIncomplete(false);
                    // Said once when the field turns invalid (a letter typed), not on every further key.
                    if (!recoveryMode && !typed.valid && !codeFormatError)
                        codeAnnouncer.announce(t(catalog, "auth.login.codeFormat"));
                    if (!recoveryMode && typed.complete)
                        void submitCode(typed.digits);
                }}/>{!recoveryMode ? <p className="help" id="social-code-help">{t(catalog, 'auth.login.authenticatorInstruction')}</p> : null}<InlineFieldMessage id="social-code-error" message={codeFormatError ? t(catalog, "auth.login.codeFormat") : null}/></div><button type="submit" className="btn wide authPrimary" disabled={busy}>{t(catalog, "auth.continue")}</button>{codeAnnouncer.region}</form>{methods.includes('recovery_code') && methods.includes('totp') ? <div className="row between"><button type="button" className="link sm au-txt" disabled={completing} onClick={() => {
                        if (dispatched.current) return;
                        sequence.current++;
                        browser.cancel();
                        startup.current = null;
                        flight.current = false;
                        dispatched.current = false;
                        setCompleting(false);
                        setBusy(false);
                        setError(null);
                        setRecoveryMode(!recoveryMode);
                        setCode('');
                        setCodeIncomplete(false);
                        attempt.current.edited();
                    }}>{recoveryMode ? t(catalog, "auth.login.useAuthenticatorCode") : t(catalog, "auth.login.useRecoveryCode")}</button></div> : null}</div> : null}
 </> : null}
 {!token && !stepUpResult && !busy ? <a className="btn out wide" href="/login">{t(catalog, "auth.login.backToSignIn")}</a> : null}
 {policyOpen ? <PrivacyPolicyModal open mode="consent" locale={legalOverride} languageSwitch={languageSwitch} onClose={() => setPolicyOpen(false)} onAcknowledge={() => {
                setPrivacyAccepted(true);
                setPolicyOpen(false);
            }}/> : null}
 {termsOpen ? <TermsOfServiceModal open mode="consent" locale={legalOverride} languageSwitch={languageSwitch} onClose={() => setTermsOpen(false)} onAcknowledge={() => {
                setTermsAccepted(true);
                setTermsOpen(false);
            }}/> : null}
 {checking ? <div className="sr">{checking}</div> : null}
 </AuthScreen>;
    // The lock-out card after a set-up, or the recovery-codes reminder after a sign-in. It is mounted around the screen
    // from the start and only switched on then, so the screen that signed the person in stays until the card has
    // something to ask, or until the page is left when it has nothing.
    return <LockoutPrompt active={secured || reminding} moment={secured ? 'setup' : 'sign-in'} catalog={catalog} client={client} onDone={navigateAuthenticated} frame={(card, body, focusTitle) => card === null ? screen(body) : <AuthScreen say={say} head={card} step={card.step} focusTitle={focusTitle}>{body}<OnceShown then={putAway}/></AuthScreen>}/>;
}
