"use client";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ContractHttpError, createRecoveryPermitClient, type ContractClient, type RecoveryPermitClient, type RecoveryPermitOpened, type StepUpAuthorizationRequest } from '@debateai/contract';
import { API_BASE, contractClient, createRecoveryFetch } from '@/lib/contractClient';
import { signInEmailShape } from '@/lib/emailShape';
import { matchingSecurityGrant, type ConfirmedSecurityAction } from '@/lib/securityConfirmation';
import { formatDate, formatDateAndTime, t, type MessageCatalog } from '@/lib/i18n/translate';
import type { LocaleCode } from '@/lib/i18n/locales';
import { AuthScreen, AuthAlert, Check, DateThenTime, RouteRow, Statement, WaitDate, Ways, aroundPlaceholder, emphasise, firstSentence, sentences } from './AuthParts';
import { Facts, I, Note, type IconName } from '@/components/ui/kit';
import { OnboardingEvidence } from './OnboardingEvidence';
import { SecurityEnrollment, type SetUpStep } from './SecurityEnrollment';
import { SecurityConfirmation } from './SecurityConfirmation';
import { EphemeralCodes } from './EphemeralCodes';
import { clearStoredSupportConversation } from '../support/conversation';
import { useFormAnnouncer } from './InlineFieldMessage';
import { useDeadlineWarning, useStepFocus } from './timedStep';
import { useHeldError } from './useHeldError';
import { useLinkArrival } from './useLinkArrival';
import { dropFragment } from '@/lib/spentFragment';
import { botCheckRefusal, useBotCheck, withProof } from './BotCheck';
import { useSelectedAuthCatalog } from '../AuthShell';
import { useChromeI18n } from '@/lib/i18n/I18nProvider';
import type { TurnstilePublicConfig } from '@/lib/turnstile';

const browserClient = createRecoveryPermitClient(createRecoveryFetch(API_BASE), API_BASE);
/** The fresh proof the new recovery codes need, as on Settings and in the "Don't get locked out" card. */
const REGENERATE: StepUpAuthorizationRequest = { action: 'REGENERATE_RECOVERY_CODES' };

/**
 * start → sent: the address is typed and the answer is the same for every address.
 * request → requested: the emailed link plus the account password put the request before the Owner.
 * cancelling → cancelled: the cancel link in the notice stops the request as soon as the page opens.
 * finishCheck → finishWait | finishReady: the finish link says whether the 72 hours are over; nothing is spent by asking.
 * finishReady → evidence → enroll → codes: the password opens the same set-up a saved recovery code opens on /recover,
 * and once a new sign-in method has signed the person in, the page offers new recovery codes before they leave.
 * expired: the 5 minutes for the set-up ran out. invalid: a link the server no longer takes, said in one sentence.
 */
type Phase = 'start' | 'sent' | 'request' | 'requested' | 'cancelling' | 'cancelled' | 'finishCheck' | 'finishWait' | 'finishReady' | 'evidence' | 'enroll' | 'codes' | 'expired' | 'invalid';
type Field = 'email' | 'password';
const HEADINGS: Readonly<Record<Phase, readonly [string, string]>> = {
    start: ['auth.recoveryHelp.start.title', 'auth.recoveryHelp.start.description'],
    sent: ['auth.recoveryHelp.sent.title', 'auth.recoveryHelp.sent.description'],
    request: ['auth.recoveryHelp.request.title', 'auth.recoveryHelp.request.description'],
    requested: ['auth.recoveryHelp.requested.title', 'auth.recoveryHelp.requested.description'],
    cancelling: ['auth.recoveryHelp.cancelling.title', 'auth.recoveryHelp.moment'],
    cancelled: ['auth.recoveryHelp.cancelled.title', 'auth.recoveryHelp.cancelled.description'],
    finishCheck: ['auth.recoveryHelp.finishCheck.title', 'auth.recoveryHelp.moment'],
    finishWait: ['auth.recoveryHelp.finishWait.title', 'auth.recoveryHelp.finishWait.description'],
    finishReady: ['auth.recoveryHelp.finish.title', 'auth.recoveryHelp.finishReady.description'],
    evidence: ['auth.recoveryHelp.finish.title', 'auth.recoveryHelp.enroll.description'],
    enroll: ['auth.recoveryHelp.finish.title', 'auth.recoveryHelp.enroll.description'],
    codes: ['auth.recoveryHelp.codes.title', 'auth.recoveryHelp.codes.description'],
    expired: ['auth.recoveryHelp.expired.title', 'auth.recoveryHelp.expired.description'],
    invalid: ['auth.recoveryHelp.invalid.title', 'auth.recoveryHelp.invalid.description']
};
const FIELD_ID: Readonly<Record<Field, string>> = { email: 'recover-help-email', password: 'recover-help-password' };
const ERROR_ID = 'recover-help-error';

/** Each part cut again where `phrase` starts a sentence inside it (the text before it ends with a stop), else as it was. */
export function splitBefore(parts: readonly string[], phrase: string): string[] {
    if (!phrase) return [...parts];
    return parts.flatMap(part => {
        const at = part.indexOf(phrase);
        if (at <= 0) return [part];
        const before = part.slice(0, at);
        return /[.!?。．！？]\s+$/u.test(before) ? [before, part.slice(at)] : [part];
    });
}

/**
 * Help for a locked-out account with no saved recovery code: the Owner's permit. Every link arrives in the URL fragment,
 * is read once and taken out of the address bar, and stays only in memory. The set-up after the finish link reuses the
 * /recover pieces unchanged, with the same short-lived authority they get after a saved code.
 */
/** The page at /recover/help: the reader's language and `auth` catalogue, and the public bot-check config its server page read. */
export function RecoveryHelpPage({ turnstile }: { turnstile?: TurnstilePublicConfig }) {
    const { locale } = useChromeI18n();
    const catalog = useSelectedAuthCatalog(locale);
    return <RecoveryHelpFlow catalog={catalog} locale={locale} turnstile={turnstile}/>;
}
export function RecoveryHelpFlow({ catalog, locale, client = browserClient, accountClient = contractClient, onDone = () => window.location.assign('/'), turnstile }: {
    catalog: MessageCatalog;
    locale: LocaleCode;
    client?: RecoveryPermitClient;
    accountClient?: ContractClient;
    onDone?: () => void;
    /**
     * Public Turnstile config for the start step's bot check. The server asks for it with /recover's own action while
     * its recovery setting is on, as the request goes to the same people.
     */
    turnstile?: TurnstilePublicConfig;
}) {
    const botCheck = useBotCheck(turnstile, 'account-recovery', locale);
    const started = useRef(false);
    const mounted = useRef(true);
    const flight = useRef(false);
    // The emailed link of this visit (request, cancel or finish), held only here.
    const link = useRef<string | null>(null);
    const [phase, setPhase] = useState<Phase>('start');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [notBefore, setNotBefore] = useState<string | null>(null);
    const [proof, setProof] = useState<RecoveryPermitOpened | null>(null);
    const [setUp, setSetUp] = useState<SetUpStep>('ways');
    const [codes, setCodes] = useState<string[] | null>(null);
    const [saved, setSaved] = useState(false);
    // Bumped when making the codes failed, so the fresh proof starts over.
    const [confirmRound, setConfirmRound] = useState(0);
    const [busy, setBusy] = useState(false);
    // The alert stays up while the next try runs (useHeldError.ts).
    const alert = useHeldError<Field>();
    const { error, field: errorField } = alert;
    // The first step comes from the emailed link's address, when there is one.
    const { arriving, arrived } = useLinkArrival();
    // The field to focus once the form is enabled again after a refusal.
    const refocus = useRef<Field | null>(null);
    const announcer = useFormAnnouncer();
    const text = (key: string, vars?: Record<string, string>) => t(catalog, key, vars);
    // Each step replaces the controls that held focus: focus moves to the headline.
    const moved = useStepFocus(phase, undefined, arriving);
    // About a minute before the set-up's deadline (WCAG 2.2.1). Once the set-up shows, SecurityEnrollment warns itself.
    const warning = useDeadlineWarning(proof && phase === 'evidence' ? proof.expires_at : null, announcer.announce, text('auth.security.expiresSoon'));

    function fail(field: Field | null, key: string) { alert.say(text(key), field); refocus.current = field; }
    function forget() { link.current = null; setPassword(''); setProof(null); }
    async function perform(operation: () => Promise<void>, field: Field | null) {
        if (flight.current) return;
        flight.current = true; setBusy(true); const noted = alert.since();
        try { await operation(); }
        catch (failure) {
            if (!mounted.current) return;
            const server = failure instanceof ContractHttpError ? failure.serverCode : null;
            const status = failure instanceof ContractHttpError ? failure.status : 0;
            const refusal = botCheckRefusal(failure);
            // The bot check refused the start step: nothing was sent, so the form stays and says what to do.
            if (refusal !== null) fail(null, refusal === 'rejected' ? 'auth.botCheck.rejected' : 'auth.botCheck.unavailable');
            else if (server === 'RECOVERY_PERMIT_PROOF_INVALID' && field === 'password') fail('password', 'auth.recoveryHelp.wrongPassword');
            else if (server === 'RECOVERY_PERMIT_INPUT_INVALID' && field === 'email') fail('email', 'auth.invalidEmail');
            // A link the server no longer takes, or a request it cannot take: one sentence, no reason.
            else if (server === 'RECOVERY_PERMIT_INVALID' || server === 'RECOVERY_PERMIT_INPUT_INVALID' || status === 410) { forget(); setPhase('invalid'); }
            else if (server === 'RECOVERY_PERMIT_RATE_LIMITED' || status === 429) fail(null, 'auth.recoveryHelp.rateLimited');
            else fail(null, field === 'email' ? 'auth.recoveryHelp.start.failed' : 'auth.recoveryHelp.failed');
        } finally {
            flight.current = false;
            alert.settle(noted);
            if (mounted.current) { setPassword(''); setBusy(false); }
        }
    }
    function bearer(): string {
        if (!link.current) throw new Error('RECOVERY_HELP_LINK_MISSING');
        return link.current;
    }
    async function cancelNow() {
        await client.cancel(bearer());
        if (!mounted.current) return;
        forget(); setPhase('cancelled');
    }
    // Only reads the finish link (nothing is spent); the server says whether the 72 hours are over.
    async function loadFinish() {
        const state = await client.finishStatus(bearer());
        if (!mounted.current) return;
        if (state.status === 'waiting') { setNotBefore(state.not_before); setPhase('finishWait'); }
        else setPhase('finishReady');
    }
    async function finish() {
        let opened: RecoveryPermitOpened;
        try { opened = await client.finish(bearer(), password); }
        catch (failure) {
            if (failure instanceof ContractHttpError && failure.serverCode === 'RECOVERY_PERMIT_TOO_EARLY') { setPassword(''); await loadFinish(); return; }
            throw failure;
        }
        if (!mounted.current) return;
        forget();
        // As /recover does with its proof: the support chat and any team session of this browser end here.
        clearStoredSupportConversation();
        window.dispatchEvent(new Event('debateai:staff-session-ended'));
        // The password form stays, with its controls off, until the set-up's first step has something to show.
        setProof(opened);
    }

    useLayoutEffect(() => {
        mounted.current = true;
        if (!started.current) {
            started.current = true;
            const hash = window.location.hash.slice(1);
            if (hash) {
                dropFragment(window);
                const entries = [...new URLSearchParams(hash).entries()];
                const [name, value] = entries.length === 1 ? entries[0]! : ['', ''];
                if (!/^[A-Za-z0-9_-]{43}$/.test(value)) setPhase('invalid');
                else if (name === 'token') { link.current = value; setPhase('request'); }
                else if (name === 'cancel') { link.current = value; setPhase('cancelling'); void perform(cancelNow, null); }
                else if (name === 'finish') { link.current = value; setPhase('finishCheck'); void perform(loadFinish, null); }
                else setPhase('invalid');
            }
            arrived();
        }
        return () => { mounted.current = false; };
    }, []);
    // The set-up's 5 minutes are the server's; when they run out nothing more can be made with them.
    useEffect(() => {
        if (!proof) return;
        const timer = setTimeout(expire, Math.max(0, Date.parse(proof.expires_at) - Date.now()));
        return () => clearTimeout(timer);
    }, [proof, phase]);
    useEffect(() => {
        if (busy || refocus.current === null) return;
        document.getElementById(FIELD_ID[refocus.current])?.focus();
        refocus.current = null;
    });
    function expire() { setProof(null); setPhase('expired'); }

    async function confirmed(result: ConfirmedSecurityAction) {
        if (flight.current || !matchingSecurityGrant(result, REGENERATE)) return;
        flight.current = true; setBusy(true); const noted = alert.since();
        try {
            const made = await accountClient.regenerateRecoveryCodes(result.step_up_grant.token);
            if (mounted.current) setCodes(made.codes);
        } catch {
            if (mounted.current) { alert.say(text('auth.recoveryHelp.codes.failed')); setConfirmRound(round => round + 1); }
        } finally {
            flight.current = false;
            alert.settle(noted);
            if (mounted.current) setBusy(false);
        }
    }
    // The codes stay on screen until the page goes; nothing of them is kept anywhere else.
    function leave() { onDone(); }

    const submit = (field: Field, operation: () => Promise<void>) => (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void perform(operation, field); };
    // The password was right and the set-up's first step is still being read: the form that led there is kept, busy.
    const opening = phase === 'finishReady' && proof !== null;
    const invalid = (field: Field) => error !== null && errorField === field;
    const describedBy = (field: Field, hint: string) => [hint, invalid(field) ? ERROR_ID : null].filter(Boolean).join(' ');
    const [title, description] = HEADINGS[phase];
    const passwordForm = (operation: () => Promise<void>, button: string) => <form className="stack g16 authForm" method="post" action="/recover/help" noValidate onSubmit={submit('password', async () => {
        if (!password) { fail('password', 'auth.recoveryHelp.passwordMissing'); return; }
        await operation();
    })}>
        <div className={invalid('password') ? 'field bad authField' : 'field authField'}><label className="label" htmlFor={FIELD_ID.password}>{text('auth.password')}</label><input className="input" id={FIELD_ID.password} name="current-password" type="password" autoComplete="current-password" disabled={busy || opening} value={password} onChange={event => setPassword(event.target.value)} aria-invalid={invalid('password')} aria-describedby={describedBy('password', 'recover-help-password-hint')}/><p id="recover-help-password-hint" className="help">{text('auth.recoveryHelp.password.hint')}</p></div>
        <button type="submit" className="btn wide authPrimary" disabled={busy || opening}>{busy || opening ? text('auth.recoveryHelp.working') : button}</button>
    </form>;
    /* The ways on under a form (30-auth.js ways): the plain link back to log in, and on the first step the living row to
       the saved-code recovery. The set-up and the codes have none; a statement's own way on is its button. */
    const backToLogIn = <a className="link" href="/login">{text('auth.recoveryHelp.signIn')}</a>;
    const ways = phase === 'evidence' || phase === 'enroll' || phase === 'codes' ? null
        : <Ways back={backToLogIn}>{phase === 'start' ? <RouteRow href="/recover" text={text('auth.recoveryHelp.savedCode')}/> : null}</Ways>;
    const backButton = <a className="btn out wide" href="/login">{text('auth.recoveryHelp.signIn')}</a>;
    const retry = (phase === 'cancelling' || phase === 'finishCheck') && error ? <button type="button" className="btn wide authPrimary" disabled={busy} onClick={() => void perform(phase === 'cancelling' ? cancelNow : loadFinish, null)}>{text('auth.recoveryHelp.retry')}</button> : null;
    // A form's head (30-auth.js head): each step that asks for something has its title, one line and a tile.
    const HEAD_ICON: Partial<Record<Phase, IconName>> = { start: 'chat', request: 'lock', finishReady: 'key', evidence: 'shield', enroll: 'shield', codes: 'doc' };
    const headIcon = HEAD_ICON[phase];
    // "Ask us for help": the lede is the description's first sentence; the wait it states goes on the blue tint (RecoverHelp).
    const [startLede, startWait] = firstSentence(text('auth.recoveryHelp.start.description'), locale);
    const head = headIcon === undefined ? null : { title: text(title), lede: phase === 'start' ? startLede : text(description), icon: headIcon };
    const [whenBefore, whenAfter] = aroundPlaceholder(text('auth.recoveryHelp.finishWait.when'), 'date');
    const whenStop = /^\s*[.。．]\s*/u.exec(whenAfter);
    // RecoverHelpRequested draws three facts. A sentence that starts with a number ("72 hours later you get…") is not
    // one the sentence rules break before, so where the emphasised phrase starts a sentence inside a part, the part is
    // cut there too: after the stop that ends the sentence before it.
    const requestedFacts = splitBefore(sentences(text('auth.recoveryHelp.requested.next'), locale), text('auth.recoveryHelp.requested.laterEmphasis'));
    const REQUESTED_ICONS: readonly IconName[] = ['mail', 'clock', 'lock'];

    // A check and its result are one card whose words change, so the result does not arrive as a second card.
    const stopping = phase === 'cancelling' || phase === 'cancelled', checking = phase === 'finishCheck' || phase === 'finishWait';
    return <AuthScreen lang={undefined} say={text('auth.recoveryHelp.eyebrow')} head={head} focusTitle={moved} arriving={arriving} step={stopping ? 'stop' : checking ? 'check' : phase === 'evidence' ? 'evidence' : phase === 'enroll' ? `set-up-${setUp}` : undefined}>
        {announcer.region}
        {error ? <AuthAlert id={ERROR_ID} round={alert.round}>{error}</AuthAlert> : null}
        {warning ? <div className="note ask"><I.clock/><div><p className="b">{text('auth.security.expiresSoon')}</p></div></div> : null}
        {phase === 'start' ? <>
            {startWait ? <Note kind="tell" icon="clock">{<p className="t2">{emphasise(startWait, text('auth.recoveryHelp.start.waitEmphasis'))}</p>}</Note> : null}
            <form className="stack g16 authForm" method="post" action="/recover/help" noValidate onSubmit={submit('email', async () => {
                const address = email.trim();
                if (!signInEmailShape(address)) { fail('email', 'auth.invalidEmail'); return; }
                const proof = await botCheck.take();
                // A proof is single-use, whatever the answer: the widget starts over for the next try.
                try { await client.start(address, ...withProof(proof)); } finally { botCheck.spent(); }
                if (mounted.current) { setEmail(''); setPhase('sent'); }
            })}>
                <div className={invalid('email') ? 'field bad authField' : 'field authField'}><label className="label" htmlFor={FIELD_ID.email}>{text('auth.email')}</label><input className="input" id={FIELD_ID.email} name="email" type="email" autoComplete="email" disabled={busy} value={email} onChange={event => setEmail(event.target.value)} aria-invalid={invalid('email')} aria-describedby={describedBy('email', 'recover-help-email-hint')}/><p id="recover-help-email-hint" className="help">{text('auth.recoveryHelp.email.hint')}</p></div>
                {botCheck.widget}
                <button type="submit" className="btn wide authPrimary" disabled={busy}>{busy ? text('auth.recoveryHelp.working') : text('auth.recoveryHelp.start.button')}</button>
            </form>
        </> : null}
        {phase === 'sent' ? <Statement icon="mail" title={text(title)} text={text(description)} more={<p className="t2 authFinePrint" role="status">{text('auth.recoveryHelp.sent.status')}</p>}/> : null}
        {phase === 'request' ? passwordForm(async () => {
            await client.request(bearer(), password);
            if (mounted.current) { forget(); setPhase('requested'); }
        }, text('auth.recoveryHelp.request.button')) : null}
        {/* Request sent (RecoverHelpRequested): what follows, a fact card a sentence, the time in bold; the way on is the button. */}
        {phase === 'requested' ? <Statement icon="send" title={text(title)} text={text(description)}
            more={<div role="status" className="authFinePrint"><Facts items={requestedFacts.map((line, index) => ({ icon: REQUESTED_ICONS[index] ?? 'info', text: emphasise(line, text('auth.recoveryHelp.requested.laterEmphasis')) }))}/></div>}
            acts={backButton}/> : null}
        {stopping ? <Statement icon={phase === 'cancelled' ? 'tick' : 'refresh'} kind={phase === 'cancelled' ? 'done' : 'pair'} run={phase === 'cancelling' && busy} title={text(title)} text={text(description)}
            more={phase === 'cancelled' ? <div role="status" className="authFinePrint"><Facts items={[{ icon: 'key', kind: 'ask', text: text('auth.recoveryHelp.cancelled.next') }]}/></div> : busy ? <p className="sr authFinePrint" role="status">{text('auth.recoveryHelp.moment')}</p> : null}
            acts={phase === 'cancelled' ? backButton : retry}/> : null}
        {/* Approved, the 72-hour wait (RecoverHelpWait): the date the link works from, set large on the blue tint. */}
        {checking ? <Statement icon={phase === 'finishWait' ? 'clock' : 'refresh'} kind={phase === 'finishWait' ? undefined : 'pair'} run={phase === 'finishCheck' && busy} title={text(title)} text={text(description)}
            more={phase === 'finishWait' && notBefore ? <WaitDate role="status" before={whenBefore} date={<><DateThenTime text={formatDateAndTime(locale, notBefore)} time={formatDate(locale, notBefore, { timeStyle: 'short', hourCycle: 'h23' })}/>{whenStop ? <span className="sr">{whenStop[0].trim()}</span> : null}</>} after={whenStop ? whenAfter.slice(whenStop[0].length) : whenAfter.trim()}/> : null}
            acts={phase === 'finishWait' ? backButton : retry}/> : null}
        {phase === 'finishReady' ? passwordForm(finish, text('auth.continue')) : null}
        {(opening || phase === 'evidence') && proof ? <OnboardingEvidence catalog={catalog} locale={locale} client={accountClient} authority={{ kind: 'recovery', token: proof.recovery_capability }} held={opening} onShown={() => setPhase('evidence')} onReady={() => setPhase('enroll')}/> : null}
        {phase === 'enroll' && proof ? <SecurityEnrollment catalog={catalog} client={accountClient} authority={{ kind: 'recovery', token: proof.recovery_capability, expiresAt: proof.expires_at, availableMethods: proof.available_methods, totpUnavailableReason: proof.totp_unavailable_reason }} onStep={setSetUp} onAuthenticated={() => {
            setProof(null);
            setPhase('codes');
        }} onExpired={expire}/> : null}
        {phase === 'codes' ? codes ? <>
            <EphemeralCodes catalog={catalog} codes={codes}/>
            <hr className="hr"/>
            <div className="stack g12">
                <div className="say au-agree"><Check className="authCheck" name="codes-saved" checked={saved} onChange={setSaved}>{text('auth.recoveryHelp.codes.saved')}</Check></div>
                <button type="button" className="btn wide authPrimary" disabled={!saved} onClick={leave}>{text('auth.continue')}</button>
            </div>
        </> : <>
            <p className="t2 authFinePrint">{text('auth.recoveryHelp.codes.confirmHint')}</p>
            <SecurityConfirmation key={confirmRound} catalog={catalog} client={accountClient} authorization={REGENERATE} disabled={busy} onConfirmed={confirmed}/>
            <div className="stack g12">
                <button type="button" className="btn quiet wide" disabled={busy} onClick={leave}>{text('auth.recoveryHelp.codes.later')}</button>
                <p className="sm t2 authFinePrint">{text('auth.recoveryHelp.codes.laterHint')}</p>
            </div>
        </> : null}
        {phase === 'expired' ? <Statement icon="clock" kind="ask" title={text(title)} text={text(description)} more={<p className="t2 authFinePrint" role="alert">{text('auth.recoveryHelp.expired.next')}</p>}/> : null}
        {phase === 'invalid' ? <Statement icon="link" kind="ask" title={text(title)} text={text(description)} acts={<button type="button" className="btn wide authPrimary" onClick={() => { forget(); alert.say(null); setPhase('start'); }}>{text('auth.recoveryHelp.invalid.button')}</button>}/> : null}
        {phase === 'requested' || phase === 'finishWait' || phase === 'cancelled' ? null : ways}
    </AuthScreen>;
}
