"use client";
import { useEffect, useRef, useState } from 'react';
import { ContractHttpError, PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS, type AuthMethodsResponse, type AuthProvidersResponse, type ContractClient, type MfaRecoveryPendingResponse, type RecoveryEmailSettings, type SocialLinksResponse, type StepUpAuthorizationRequest } from '@debateai/contract';
import { contractClient } from '@/lib/contractClient';
import { useRouter } from 'next/navigation';
import { ownedPhoneCompletionDraft, acknowledgePhoneDraftUpdate } from '@/lib/phoneCompletionDraft';
import { emailShape } from '@/lib/emailShape';
import type { DeleteEndings } from '@/lib/v4/deleteEndings';
import { matchingSecurityGrant, type ConfirmedSecurityAction } from '@/lib/securityConfirmation';
import { formatDate, t, type MessageCatalog } from '@/lib/i18n/translate';
import type { LocaleCode } from '@/lib/i18n/locales';
import { PhoneProfileCard, type SecurityResume } from './PhoneProfileCard';
import { BackupEmailVerification } from './BackupEmailVerification';
import { SessionControls } from './SessionControls';
import { AuthGate } from './AuthGate';
import { SecurityConfirmation } from './auth/SecurityConfirmation';
import { SecurityActionResume } from './auth/SecurityActionResume';
import { SecurityEnrollment } from './auth/SecurityEnrollment';
import { EphemeralCodes } from './auth/EphemeralCodes';
import { useFormAnnouncer } from './auth/InlineFieldMessage';
import { useDeadlineWarning } from './auth/timedStep';
import { focusIsLost } from '@/lib/focusGuard';
import { hasNoRecoveryCodes, lockoutNeed } from '@/lib/lockoutRisk';
import { useMfaRecoveryCatalog } from './MfaRecoveryCatalog';
import { OkTag, Sec, SettingsNav, SettingsPage, StDialog, StTile, bareWords, usePressedPlaceHeld, type SettingsNavLabels } from './settings/SettingsFrame';
import type { SecurityFirstScreen } from '@/lib/accountFirstScreen';
import { useOwnTimeZone, useSeed } from '@/lib/firstScreenSeed';
import { I } from './ui/kit';
const PROVIDER_NAMES = { google: 'Google' } as const;
const providerName = (id: keyof typeof PROVIDER_NAMES) => PROVIDER_NAMES[id];
/**
 * A passkey still waiting before it confirms account changes: one added after a sign-in with an emailed code, until its
 * date or until someone says "It was me". The site sends no date once it is trusted.
 */
function waiting(method: AuthMethodsResponse['methods'][number] | undefined): method is AuthMethodsResponse['methods'][number] & { trusted_from: string } {
    return method?.type === 'passkey' && typeof method.trusted_from === 'string' && Date.parse(method.trusted_from) > Date.now();
}
/** The list at the side: its words and whether it offers "Update your card" (read on the server, lib/settingsNav.ts). */
export type SecurityNav = Readonly<{ labels: SettingsNavLabels; card: boolean }>;
/**
 * `first`: what the page's server already read with the session cookie (lib/accountFirstScreen.ts). With it the passkey
 * rows, the recovery codes' count, "Emailed sign-in codes" and its entry in the list at the side, the recovery address and
 * the phone are in the page from the first look; without it each arrived when its read answered and pushed what was under
 * it. Null or left out: every part reads in the browser, as before.
 */
export function SecuritySettings({ catalog, authCatalog, publicCatalog, deleteEndings, locale, client = contractClient, resume: provided, nav, first }: {
    catalog: MessageCatalog; authCatalog: MessageCatalog; publicCatalog: MessageCatalog; deleteEndings?: DeleteEndings | undefined; locale: LocaleCode; client?: ContractClient; resume?: SecurityResume | null; nav?: SecurityNav; first?: SecurityFirstScreen | null | undefined;
}) {
    const mfaCatalog = useMfaRecoveryCatalog();
    const router = useRouter();
    const [returnToQuestion, setReturnToQuestion] = useState(false);
    const phoneReturnFlight = useRef(false);
    const seeded = useSeed(first ? { value: first, stamp: first.stamp } : undefined, 'security');
    // The server's reads of this visit are the first reads: the browser asks again only when one of the four is missing, or
    // when the page is drawn again from reads made for an earlier look at it.
    const firstReadDone = seeded.fresh && !!seeded.value?.methods && !!seeded.value.providers && !!seeded.value.links && !!seeded.value.recovery;
    const ownZone = useOwnTimeZone();
    const [methods, setMethods] = useState<AuthMethodsResponse | null>(seeded.value?.methods ?? null);
    const [providers, setProviders] = useState<AuthProvidersResponse | null>(seeded.value?.providers ?? null);
    const [links, setLinks] = useState<SocialLinksResponse | null>(seeded.value?.links ?? null);
    const [recovery, setRecovery] = useState<RecoveryEmailSettings | null>(seeded.value?.recovery ?? null);
    const [phoneResume, setPhoneResume] = useState<SecurityResume | null>(null);
    const [selected, setSelected] = useState<StepUpAuthorizationRequest | null>(null);
    const [held, setHeld] = useState<ConfirmedSecurityAction | null>(null);
    const [enrollment, setEnrollment] = useState<{ token: string; expiresAt: string } | null>(null);
    const [codes, setCodes] = useState<string[] | null>(null);
    const [email, setEmail] = useState('');
    const [removeRecovery, setRemoveRecovery] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // Which button's press the page is busy with: that one alone takes the pale look at once (see `off`).
    const [pressed, setPressed] = useState<string | null>(null);
    // The section a press was made in stays where it is on the screen while the answer's line comes and goes above it.
    usePressedPlaceHeld();
    // Owner ruling 2026-10-09: an authenticator recovery waiting its 24 hours, which any signed-in session can cancel.
    const [pendingRecovery, setPendingRecovery] = useState<MfaRecoveryPendingResponse['pending']>(seeded.value?.pendingRecovery?.pending ?? null);
    const [recoveryCancelled, setRecoveryCancelled] = useState(false);
    const [recoveryError, setRecoveryError] = useState<string | null>(null);
    const [recoveryBusy, setRecoveryBusy] = useState(false);
    const recoveryFlight = useRef(false);
    const generation = useRef(0);
    const metadataSequence = useRef(0);
    const active = useRef(true);
    const flight = useRef(false);
    // "Create a passkey" while it asks the site, before its dialog opens (createPasskey): nothing else can end that wait.
    const passkeyAsk = useRef<symbol | null>(null);
    const seen = useRef<string | null>(null);
    // Screen-reader fixes (2026-10-15): the confirm card opens far below its button, so focus moves to the card's
    // heading and returns to the button when the card closes; the step-up grant's deadline is warned about and,
    // when it passes, focus lands on the message with Try again (which keeps a typed recovery address) after it.
    const announcer = useFormAnnouncer();
    const pageTitle = useRef<HTMLHeadingElement>(null);
    const errorMessage = useRef<HTMLParagraphElement>(null);
    const card = useRef<HTMLDivElement>(null);
    // Keyboard audit round 4: whether the expiry may take focus, read before the card goes (focus was in it, or nowhere).
    const expiryTakesFocus = useRef(false);
    const opener = useRef<HTMLElement | null>(null);
    // Keyboard audit 2026-11-12: an opener that leaves with its row (a removed method) hands focus to its list's heading,
    // so the person carries on in that list; the page title is only the last resort.
    const openerList = useRef<HTMLElement | null>(null);
    const returnFocus = useRef(false);
    const recoveryCancelledLine = useRef<HTMLParagraphElement>(null);
    const recoveryReturn = useRef(false);
    const [retry, setRetry] = useState<{ authorization: StepUpAuthorizationRequest; remove: boolean; email: string } | null>(null);
    const [expiredAt, setExpiredAt] = useState(0);
    const latest = useRef({ selected, removeRecovery, email });
    latest.current = { selected, removeRecovery, email };
    async function refresh() {
        const epoch = ++metadataSequence.current;
        // Partial metadata failure does not erase successfully loaded, safe account metadata.
        await Promise.all([
            client.authMethods().then(value => { if (active.current && epoch === metadataSequence.current) setMethods(value); }),
            client.authProviders().then(value => { if (active.current && epoch === metadataSequence.current) setProviders(value); }),
            client.linkedSocialProviders().then(value => { if (active.current && epoch === metadataSequence.current) setLinks(value); }),
            client.recoveryEmail().then(value => { if (active.current && epoch === metadataSequence.current) setRecovery(value); })
        ]);
    }
    useEffect(() => {
        active.current = true;
        const epoch = ++generation.current;
        if (!firstReadDone) void refresh().catch(() => { if (active.current && epoch === generation.current) setError(t(catalog, 'settings.email.unavailable')); });
        const ended = (event: Event) => { if (event instanceof CustomEvent && event.detail?.ended === true) { metadataSequence.current++; generation.current++; setHeld(null); setSelected(null); setEnrollment(null); setCodes(null); setEmail(''); } };
        window.addEventListener('debateai:staff-session-ended', ended);
        return () => { active.current = false; metadataSequence.current++; generation.current++; window.removeEventListener('debateai:staff-session-ended', ended); };
    }, [client, catalog]);
    useEffect(() => {
        if (!provided || seen.current === provided.initialProof.step_up_grant.token) return;
        seen.current = provided.initialProof.step_up_grant.token;
        receive(provided.authorization, provided.initialProof);
    }, [provided]);
    useEffect(() => {
        const deadline = held?.step_up_grant.expires_at ?? enrollment?.expiresAt;
        if (!deadline) return;
        const timer = setTimeout(() => expire('auth.security.expired'), Math.max(0, Date.parse(deadline) - Date.now()));
        return () => clearTimeout(timer);
    }, [held, enrollment, authCatalog]);
    // The grant behind a resumed confirmation (WCAG 2.2.1); a set-up warns about its grant itself (`deadline`).
    const warning = useDeadlineWarning(held?.step_up_grant.expires_at ?? null, announcer.announce, t(authCatalog, 'auth.security.expiresSoon'));
    useEffect(() => {
        if (expiredAt && (expiryTakesFocus.current || focusIsLost()))
            errorMessage.current?.focus();
    }, [expiredAt]);
    // The action opens as a dialog, which takes focus itself; when the identity check inside it gives way to the set-up,
    // the pressed button goes with it, so focus goes back to the dialog.
    useEffect(() => {
        if (selected && enrollment && focusIsLost())
            document.querySelector<HTMLElement>('[role=dialog][aria-labelledby="security-card-title"]')?.focus();
    }, [selected, enrollment]);
    useEffect(() => {
        if (!returnFocus.current || busy)
            return;
        returnFocus.current = false;
        const back = opener.current;
        if (back && back !== document.body && back.isConnected && !(back instanceof HTMLButtonElement && back.disabled)) back.focus();
        else (openerList.current?.isConnected ? openerList.current : pageTitle.current)?.focus();
    });
    // Keyboard audit 2026-11-12: the banner goes with its Cancel button, so focus moves to the line that says it was
    // cancelled (the page title when the recovery had already ended and there is nothing to say).
    useEffect(() => {
        if (!recoveryReturn.current || pendingRecovery) return;
        recoveryReturn.current = false;
        if (focusIsLost()) (recoveryCancelledLine.current ?? pageTitle.current)?.focus();
    });
    // Opened from the notice about a new passkey (/settings/security#passkey-<id>): once the passkeys are read, that row's
    // line is brought into view and takes focus, so its "It was me" and "Remove it" follow. The line stands in the middle
    // of the window by its own scroll margin (40-settings.css), which the browser keeps too when the row is already in the
    // page the server sent and it goes there by itself: the page is then drawn at the row and does not move again here.
    const linkedRow = useRef(false);
    useEffect(() => {
        if (linkedRow.current || !methods) return;
        const hash = window.location.hash.slice(1);
        if (!hash.startsWith('passkey-')) return;
        linkedRow.current = true;
        const line = document.getElementById(hash);
        line?.scrollIntoView?.({ block: 'start' });
        line?.focus({ preventScroll: true });
    }, [methods]);
    // The account's email names a new passkey in the browser's password manager. Without it the passkey is still
    // made, and named right after instead.
    const [accountEmail, setAccountEmail] = useState<string | undefined>(undefined);
    useEffect(() => {
        let current = true;
        void Promise.resolve().then(() => client.readAccountEmail()).then(value => { if (current) setAccountEmail(value.email); }).catch(() => { /* The passkey is named after it is made. */ });
        return () => { current = false; };
    }, [client]);
    const pendingRead = seeded.fresh && !!seeded.value?.pendingRecovery;
    useEffect(() => {
        let current = true;
        if (pendingRead) return () => { current = false; };
        void Promise.resolve().then(() => client.pendingMfaRecovery()).then(value => { if (current) setPendingRecovery(value.pending); }).catch(() => { /* No banner when the state cannot be read; nothing is changed. */ });
        return () => { current = false; };
    }, [client, pendingRead]);
    async function cancelPendingRecovery() {
        if (recoveryFlight.current) return;
        recoveryFlight.current = true; setRecoveryBusy(true); setRecoveryError(null);
        const failed = t(catalog, 'settings.security.pendingRecovery.failed');
        try {
            await client.cancelPendingMfaRecovery();
            if (active.current) { recoveryReturn.current = true; setPendingRecovery(null); setRecoveryCancelled(true); }
        } catch (failure) {
            if (!active.current) return;
            // Nothing left to cancel: the recovery already ended (finished, cancelled elsewhere or expired). Read it again.
            if (failure instanceof ContractHttpError && failure.status === 409) {
                try { const value = await client.pendingMfaRecovery(); if (active.current) { recoveryReturn.current = !value.pending; setPendingRecovery(value.pending); if (value.pending) setRecoveryError(failed); } }
                catch { if (active.current) setRecoveryError(failed); }
            } else setRecoveryError(failed);
        } finally { recoveryFlight.current = false; if (active.current) setRecoveryBusy(false); }
    }
    function withTime(message: string, iso: string) {
        // The reader's own time; in the page the server draws it is UTC's, until the browser has taken the page over.
        const time = <time dateTime={iso} suppressHydrationWarning>{formatDate(locale, iso, { dateStyle: 'medium', timeStyle: 'short', ...(ownZone ? {} : { timeZone: 'UTC' }) })}</time>, at = message.indexOf('{time}');
        return at < 0 ? <>{message} {time}</> : <>{message.slice(0, at)}{time}{message.slice(at + '{time}'.length)}</>;
    }
    useEffect(() => {
        let current = true;
        void ownedPhoneCompletionDraft(client, () => current).then(value => { if (current) setReturnToQuestion(!!value); });
        return () => { current = false; };
    }, [client]);
    async function phoneUpdated() {
        if (phoneReturnFlight.current) return;
        const epoch = generation.current;
        const value = await ownedPhoneCompletionDraft(client, () => active.current && epoch === generation.current);
        if (!value || !active.current || epoch !== generation.current || phoneReturnFlight.current) return;
        if (acknowledgePhoneDraftUpdate(value.id, value.owner)) { phoneReturnFlight.current = true; router.push('/new'); }
    }
    function receive(authorization: StepUpAuthorizationRequest, initialProof: ConfirmedSecurityAction) {
        if (!matchingSecurityGrant(initialProof, authorization)) return;
        if (authorization.action === 'READ_PHONE_PROFILE' || authorization.action === 'CHANGE_PHONE_PROFILE') setPhoneResume({ authorization, initialProof });
        else if (['REMOVE_AUTH_METHOD', 'ADD_PASSKEY', 'ADD_TOTP', 'REGENERATE_RECOVERY_CODES', 'CHANGE_RECOVERY_EMAIL', 'LINK_PROVIDER', 'UNLINK_PROVIDER'].includes(authorization.action)) { setSelected(authorization); setHeld(initialProof); setEmail(''); setRemoveRecovery(false); setCodes(null); }
    }
    function cancel() { generation.current++; flight.current = false; passkeyAsk.current = null; setBusy(false); setSelected(null); setHeld(null); setEnrollment(null); setEmail(''); setRemoveRecovery(false); setCodes(null); setRetry(null); }
    function choose(authorization: StepUpAuthorizationRequest, remove = false) {
        const focused = document.activeElement;
        opener.current = focused instanceof HTMLElement ? focused : null;
        const list = focused instanceof HTMLElement ? focused.closest('section.st-sec') : null;
        openerList.current = list?.querySelector<HTMLElement>('h2.h-sec') ?? null;
        cancel(); setNotice(null); setError(null); setSelected(authorization); setRemoveRecovery(remove);
    }
    /**
     * "Create a passkey". In the first minutes after a full sign-in the site lets this session add a passkey without
     * confirming again (the permission the sign-in page's offer uses), so the dialog goes straight to the set-up. Later,
     * or when the site says no, the dialog asks the person to confirm it is them, as it always did.
     */
    async function createPasskey() {
        if (flight.current || !active.current) return;
        // The site is asked before the dialog opens, with the button locked meanwhile, so the dialog opens once, as what it
        // will be: the set-up, or the check. Opened first, it showed the check and then changed to the set-up under the hand.
        const focused = document.activeElement;
        const epoch = ++generation.current;
        const ask = Symbol('passkey');
        passkeyAsk.current = ask;
        flight.current = true; setBusy(true); setPressed('passkey'); setNotice(null); setError(null);
        let grant: { token: string; expiresAt: string } | null = null;
        try {
            const session = (await client.listSessions()).sessions.find(value => value.current);
            if (session && Date.now() - Date.parse(session.last_mfa_at) < PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS * 1000) {
                const answer = await client.passkeyGrantAfterSignIn();
                if (matchingSecurityGrant(answer, { action: 'ADD_PASSKEY' })) grant = { token: answer.step_up_grant.token, expiresAt: answer.step_up_grant.expires_at };
            }
        } catch {
            // The dialog asks to confirm it is you, as outside those minutes.
        }
        if (!active.current) return;
        if (epoch !== generation.current) {
            // The session ended meanwhile (a Cancel would have unlocked the page itself): no dialog opens, and the page is unlocked.
            if (passkeyAsk.current === ask) { passkeyAsk.current = null; flight.current = false; setBusy(false); }
            return;
        }
        choose({ action: 'ADD_PASSKEY' });
        // The button was switched off while the site was asked, so it may no longer be the focused one: it is still what opened the dialog.
        if (focused instanceof HTMLElement && focused !== document.body) {
            opener.current = focused;
            openerList.current = focused.closest('section.st-sec')?.querySelector<HTMLElement>('h2.h-sec') ?? null;
        }
        if (grant) setEnrollment(grant);
    }
    /** Closes the card and gives focus back to the button that opened it (the page title when it is gone). */
    function dismiss() { cancel(); returnFocus.current = true; }
    // The step-up grant (or the set-up's own limit) ran out and the action was cancelled: say so, put focus on the
    // message, and keep what was chosen and typed for Try again.
    function expire(key: 'auth.security.expired' | 'auth.enroll.timedOut') {
        const { selected: action, removeRecovery: remove, email: typed } = latest.current;
        // Focus elsewhere on the page stays where the person is: the alert says the time ran out.
        expiryTakesFocus.current = !!card.current?.closest('[role=dialog]')?.contains(document.activeElement) || focusIsLost();
        cancel();
        setNotice(null);
        setError(t(authCatalog, key));
        setRetry(action ? { authorization: action, remove, email: typed } : null);
        setExpiredAt(Date.now());
    }
    /**
     * A new passkey's "It was me" and "Remove it" when this session may do them at once (`new_passkey_actions` says
     * "now"), and "Never sign me in with an emailed code", which needs only the session. The page then reads the account
     * again, so it shows what is true now.
     */
    async function decideNow(work: () => Promise<unknown>, done: string, button: string) {
        if (flight.current || !active.current) return;
        setPressed(button);
        const focused = document.activeElement;
        opener.current = focused instanceof HTMLElement ? focused : null;
        openerList.current = focused instanceof HTMLElement ? focused.closest('section.st-sec')?.querySelector<HTMLElement>('h2.h-sec') ?? null : null;
        const epoch = ++generation.current;
        flight.current = true; setBusy(true); setError(null); setNotice(null);
        try {
            await work();
            if (!active.current || epoch !== generation.current) return;
            setNotice(done);
            returnFocus.current = true;
            await refresh();
        } catch {
            if (active.current && epoch === generation.current) { returnFocus.current = true; setError(t(catalog, 'settings.email.actionFailed')); }
        } finally { if (active.current && epoch === generation.current) { flight.current = false; setBusy(false); } }
    }
    function enrollmentFinished() {
        cancel();
        returnFocus.current = true;
        const epoch = ++generation.current;
        setError(null);
        setNotice(t(authCatalog, 'auth.enroll.methodAdded'));
        void refresh().catch(() => {
            if (active.current && epoch === generation.current) setError(t(catalog, 'settings.security.refreshFailed'));
        });
    }
    const allowed = selected?.action === 'REMOVE_AUTH_METHOD' ? !!methods?.methods.find(value => value.factor_id === selected.target_factor_id && value.removable)
        : selected?.action === 'UNLINK_PROVIDER' ? !!links?.providers.find(value => value.provider === selected.target_provider && value.removable)
        : selected?.action === 'LINK_PROVIDER' ? !!providers?.providers.find(value => value.id === selected.target_provider) && !links?.providers.some(value => value.provider === selected.target_provider)
        : selected?.action === 'CHANGE_RECOVERY_EMAIL' ? (removeRecovery ? recovery?.state !== 'absent' : emailShape(email)) : true;
    async function execute(result: ConfirmedSecurityAction) {
        if (!selected || !allowed || flight.current || !active.current || !matchingSecurityGrant(result, selected)) return;
        const authorization = selected; const epoch = ++generation.current;
        flight.current = true; setBusy(true); setPressed('confirm'); setError(null); setHeld(null);
        try {
            const token = result.step_up_grant.token;
            if (authorization.action === 'ADD_PASSKEY' || authorization.action === 'ADD_TOTP') {
                setEnrollment({ token, expiresAt: result.step_up_grant.expires_at });
                return;
            }
            let done: string | null = null;
            if (authorization.action === 'REMOVE_AUTH_METHOD') {
                // A passkey still waiting is removed the way that also signs out whoever it let in.
                if (waiting(methods?.methods.find(value => value.factor_id === authorization.target_factor_id))) {
                    await client.removeNewPasskey(authorization.target_factor_id, token);
                    done = t(catalog, 'settings.security.newPasskeyRemoved');
                } else await client.removeAuthMethod(authorization.target_factor_id, token);
            }
            else if (authorization.action === 'TRUST_PASSKEY') { await client.trustNewPasskey(authorization.target_factor_id, token); done = t(catalog, 'settings.security.newPasskeyTrusted'); }
            else if (authorization.action === 'ENABLE_EMAIL_CODES') { await client.switchOnEmailCodes(token); done = t(catalog, 'settings.security.emailCodes.switchedOn'); }
            else if (authorization.action === 'REGENERATE_RECOVERY_CODES') {
                const value = await client.regenerateRecoveryCodes(token);
                if (active.current && epoch === generation.current) setCodes(value.codes);
            } else if (authorization.action === 'CHANGE_RECOVERY_EMAIL') {
                if (removeRecovery) await client.removeRecoveryEmail({ grantToken: token });
                else await client.requestRecoveryEmail({ email: email.trim(), grantToken: token });
            } else if (authorization.action === 'UNLINK_PROVIDER') await client.unlinkSocialProvider(authorization.target_provider, token);
            else if (authorization.action === 'LINK_PROVIDER') {
                const value = await client.beginSocialLink(authorization.target_provider, token);
                if (active.current && epoch === generation.current) window.location.assign(value.authorization_url);
            }
            if (active.current && epoch === generation.current) { setSelected(null); setEmail(''); if (done) setNotice(done); returnFocus.current = true; await refresh(); }
        } catch (failure) {
            if (active.current && epoch === generation.current) {
                setSelected(null); setEmail(''); returnFocus.current = true;
                // A recovery address the server refused (its domain takes no mail) says so; anything else stays generic.
                setError(authorization.action === 'CHANGE_RECOVERY_EMAIL' && failure instanceof ContractHttpError && failure.serverCode === 'EMAIL_INVALID'
                    ? t(authCatalog, 'auth.emailUndeliverable') : t(catalog, 'settings.email.actionFailed'));
            }
        } finally { if (active.current && epoch === generation.current) { flight.current = false; setBusy(false); } }
    }
    // Each Remove button is named for what it removes; the card's heading repeats the button's name.
    const removeMethodLabel = (method: AuthMethodsResponse['methods'][number]) => method.label ? t(catalog, 'settings.security.removeNamed', { method: method.label })
        : method.type === 'passkey' ? t(catalog, 'settings.security.removePasskey') : t(catalog, 'settings.security.removeAuthenticator');
    const recoveryAddress = recovery?.email ?? recovery?.pending?.email ?? t(authCatalog, 'auth.recovery.emailTitle');
    function cardTitle(authorization: StepUpAuthorizationRequest): string {
        switch (authorization.action) {
            case 'REMOVE_AUTH_METHOD': {
                const method = methods?.methods.find(value => value.factor_id === authorization.target_factor_id);
                return method ? removeMethodLabel(method) : t(authCatalog, 'auth.enroll.securityTitle');
            }
            case 'UNLINK_PROVIDER': return t(catalog, 'settings.security.removeNamed', { method: providerName(authorization.target_provider) });
            case 'LINK_PROVIDER': return t(authCatalog, 'auth.social.continue', { provider: providers?.providers.find(value => value.id === authorization.target_provider)?.name ?? providerName(authorization.target_provider) });
            case 'ADD_PASSKEY': return t(authCatalog, 'auth.passkey.create');
            case 'ADD_TOTP': return t(authCatalog, 'auth.enroll.useAuthenticator');
            case 'REGENERATE_RECOVERY_CODES': return t(catalog, 'settings.security.regenerate');
            case 'TRUST_PASSKEY': return t(authCatalog, 'auth.newPasskey.itWasMe');
            case 'ENABLE_EMAIL_CODES': return t(catalog, 'settings.security.emailCodes.switchOn');
            case 'CHANGE_RECOVERY_EMAIL': return removeRecovery ? t(catalog, 'settings.security.removeNamed', { method: recoveryAddress }) : t(catalog, 'settings.email.change');
            default: return t(authCatalog, 'auth.security.title');
        }
    }
    const need = methods ? lockoutNeed(methods) : 'none';
    // The reminder line shows for every account with no unused recovery code; `need` picks its sentence.
    const noCodes = !!methods && hasNoRecoveryCodes(methods);
    const emailCodes = methods?.email_codes;
    // Switching emailed codes off would leave one passkey as the only way in: no authenticator app, no recovery code left.
    const onePasskeyLeft = !!methods && methods.recovery_codes_remaining === 0 && !methods.methods.some(value => value.type === 'totp')
        && methods.methods.filter(value => value.type === 'passkey').length === 1;
    const newPasskeyActions = methods?.new_passkey_actions ?? { trust: 'not_available', remove: 'not_available' } as const;
    // The reader's own day; in the page the server draws it is UTC's, until the browser has taken the page over.
    const longDate = (iso: string) => formatDate(locale, iso, { dateStyle: 'long', ...(ownZone ? {} : { timeZone: 'UTC' }) });
    /*
     * Under a passkey that is still waiting: when it was added and from when it confirms account changes, then "It was me"
     * and "Remove it" as this session may do them: at once ("now"), after confirming it is you ("after_confirmation"), or
     * not from here, which one line explains. The line carries the row's id, the address the notice on other pages links to.
     */
    function newPasskeyRow(method: AuthMethodsResponse['methods'][number] & { trusted_from: string }) {
        const until = longDate(method.trusted_from);
        const lineId = `passkey-${method.factor_id}`;
        const trusted = t(catalog, 'settings.security.newPasskeyTrusted'), removed = t(catalog, 'settings.security.newPasskeyRemoved');
        const elsewhere = newPasskeyActions.trust === 'not_available' || newPasskeyActions.remove === 'not_available';
        return <>
            <p className="sm t2" id={lineId} tabIndex={-1} data-new-passkey suppressHydrationWarning>{t(catalog, 'settings.security.newPasskey', { added: longDate(method.created_at), date: until })}</p>
            {elsewhere ? <p className="sm t2" data-new-passkey-elsewhere suppressHydrationWarning>{t(catalog, 'settings.security.newPasskeyElsewhere', { date: until })}</p> : null}
            {newPasskeyActions.trust !== 'not_available' || newPasskeyActions.remove !== 'not_available' ? <div className="row g8">
                {newPasskeyActions.trust === 'not_available' ? null : <button type="button" className={off('btn out sm', false, `trust ${method.factor_id}`)} disabled={busy} aria-describedby={lineId} data-trust-passkey
                    onClick={() => newPasskeyActions.trust === 'now' ? void decideNow(() => client.trustNewPasskey(method.factor_id), trusted, `trust ${method.factor_id}`) : choose({ action: 'TRUST_PASSKEY', target_factor_id: method.factor_id })}>{t(authCatalog, 'auth.newPasskey.itWasMe')}</button>}
                {newPasskeyActions.remove === 'not_available' ? null : <button type="button" className={off('btn out sm', !method.removable, `remove ${method.factor_id}`)} disabled={busy || !method.removable} aria-describedby={lineId} data-remove-new-passkey
                    onClick={() => newPasskeyActions.remove === 'now' ? void decideNow(() => client.removeNewPasskey(method.factor_id), removed, `remove ${method.factor_id}`) : choose({ action: 'REMOVE_AUTH_METHOD', target_factor_id: method.factor_id })}>{t(authCatalog, 'auth.newPasskey.removeIt')}</button>}
            </div> : null}
        </>;
    }
    // The section the page is about carries the crest and the two lights, unless the alert above it or a dialog has them.
    const lit = !pendingRecovery && !selected;
    const labels: SettingsNavLabels = nav?.labels ?? { label: t(catalog, 'settings.operator.title'), settings: t(catalog, 'settings.operator.title'), security: t(catalog, 'settings.security.title'), card: t(catalog, 'settings.nav.card'), notices: t(catalog, 'settings.notices.title') };
    const secs: ReadonlyArray<readonly [string, string]> = [['phone', t(authCatalog, 'auth.phone.label')], ['protect', t(authCatalog, 'auth.enroll.securityTitle')], ...(emailCodes ? [['emailcodes', t(catalog, 'settings.security.emailCodes.title')] as const] : []), ['recovery', t(authCatalog, 'auth.recovery.emailTitle')], ['backup', t(mfaCatalog, 'backup.title')], ['ways', t(catalog, 'settings.security.waysTitle')], ['sessions', t(catalog, 'settings.sessions.title')]];
    // "Recovery codes: {count}": the count is set bold, as the design shows it.
    const [codesBefore = '', codesAfter = ''] = t(catalog, 'settings.security.codesRemaining', { count: '\u0000' }).split('\u0000');
    // One press locks every button of the page while its request runs. The pressed one (`button`) takes the pale look at
    // once, as does a button that is off for a reason of its own (`unusable`). The others are switched off too, but turn
    // pale only if the wait is long (.st-wait, 40-settings.css): with all of them pale at once, every quick answer made
    // the whole page blink.
    const off = (base: string, unusable: boolean, button?: string) => unusable || (busy && button !== undefined && button === pressed) ? `${base} off` : busy ? `${base} st-wait` : base;
    const enrolling = selected?.action === 'ADD_TOTP' ? 'totp' : 'passkey';
    return <SettingsPage title={t(catalog, 'settings.security.title')} titleRef={pageTitle} titleFocusable nav={<SettingsNav page="security" secs={secs} labels={labels} card={nav?.card ?? false}/>} pages={{ page: 'security', labels, card: nav?.card ?? false }}>
        {announcer.region}
        {pendingRecovery ? <section className="panel lg crest lit st-sec" data-pending-recovery aria-labelledby="h-replacing">
            <div className="st-head"><StTile icon="warn" kind="ask"/><h2 className="h-sec" id="h-replacing">{t(catalog, 'settings.security.pendingRecovery.title')}</h2></div>
            {/* Review M2 2026-10-09: it never finishes by itself; say from when it can be finished, and "now" once that time has passed. */}
            <div className="stack g8 read"><p className="t2">{Date.parse(pendingRecovery.not_before) <= Date.now() ? t(catalog, 'settings.security.pendingRecovery.bodyReady') : withTime(t(catalog, 'settings.security.pendingRecovery.body'), pendingRecovery.not_before)}</p>
            <p className="t2">{t(catalog, 'settings.security.pendingRecovery.keep')}</p></div>
            {recoveryError ? <div className="note bad"><I.warn /><div><p className="t2" role="alert">{recoveryError}</p></div></div> : null}
            <button type="button" className={recoveryBusy ? 'btn sm off' : 'btn sm'} disabled={recoveryBusy} onClick={() => void cancelPendingRecovery()}>{t(catalog, 'settings.security.pendingRecovery.cancel')}</button>
        </section> : recoveryCancelled ? <div className="note tell"><I.tick /><div><p className="t2" role="status" ref={recoveryCancelledLine} tabIndex={-1}>{t(catalog, 'settings.security.pendingRecovery.cancelled')}</p></div></div> : null}
        <SecurityActionResume catalog={authCatalog} settingsCatalog={catalog} publicCatalog={publicCatalog} deleteEndings={deleteEndings} locale={locale} client={client} onResume={receive}/>
        {notice ? <div className="note tell"><I.tick /><div><p className="t2" role="status">{notice}</p></div></div> : null}
        {/* Always mounted, so a new error is announced as a change; focus lands here when the grant runs out. */}
        <div className={error ? 'note bad' : 'srOnly'}>{error ? <I.warn /> : null}<div><p ref={errorMessage} tabIndex={-1} className={error ? 't2' : undefined} role="alert">{error}</p>
        {error && retry ? <div className="row st-retry"><button type="button" className="btn out sm" onClick={() => {
            const again = retry, back = opener.current;
            choose(again.authorization, again.remove);
            setEmail(again.email);
            opener.current = back;
        }}>{t(authCatalog, 'auth.onboarding.tryAgain')}</button></div> : null}</div></div>
        <PhoneProfileCard catalog={catalog} authCatalog={authCatalog} client={client} resume={phoneResume} onUpdated={phoneUpdated} seed={first?.phone ? { value: first.phone, stamp: first.stamp } : undefined} knownMethods={methods}/>
        {returnToQuestion ? <div className="row"><a className="btn" href="/new">{t(authCatalog, 'auth.continue')}</a></div> : null}
        <Sec id="protect" title={t(authCatalog, 'auth.enroll.securityTitle')} icon="shield" kind={noCodes ? 'ask' : 'tell'} cls={lit ? 'crest lit' : undefined} headingFocusable>
            {noCodes ? <div className="note ask" data-lockout-reminder><I.warn /><div className="stack g8"><p className="t2">{need === 'none' ? t(catalog, 'settings.security.lockoutReminderBoth') : need !== 'codes' ? t(catalog, 'settings.security.lockoutReminder') : emailCodes === 'on' ? t(catalog, 'settings.security.lockoutReminderPasskeyEmail') : t(catalog, 'settings.security.lockoutReminderPasskey')}</p>
                <div className="row"><button type="button" className={off('btn sm', false)} disabled={busy} data-make-codes onClick={() => choose({ action: 'REGENERATE_RECOVERY_CODES' })}>{t(authCatalog, 'auth.codesReminder.make')}</button></div></div></div> : null}
            <div className="stack g12">
                {methods && methods.methods.length > 0 ? <ul className="rows">{methods.methods.map(method => <li key={method.factor_id}><div className="st-meth st-row">
                    <StTile icon={method.type === 'passkey' ? 'key' : 'phone'} size="sm"/>
                    <div className="stack g4 grow"><p className="b">{method.label ?? t(authCatalog, method.type === 'passkey' ? 'auth.passkey.use' : 'auth.login.useAuthenticatorCode')}</p>
                        {/* Where a passkey lives, when the site knows: a synced one also signs in on the person's other devices. */}
                        {method.type === 'passkey' && typeof method.synced === 'boolean' ? <p className="sm t2" data-passkey-where>{method.synced ? t(catalog, 'settings.security.passkeySynced') : t(catalog, 'settings.security.passkeyThisDevice')}</p> : null}
                        {!method.removable ? <p className="sm t2">{t(catalog, 'settings.security.lastMethod')}</p> : null}
                        {waiting(method) ? newPasskeyRow(method) : null}</div>
                    {waiting(method) ? null : <button type="button" className={off('btn out sm', !method.removable)} data-remove-factor aria-label={removeMethodLabel(method)} disabled={busy || !method.removable} onClick={() => choose({ action: 'REMOVE_AUTH_METHOD', target_factor_id: method.factor_id })}>{t(catalog, 'settings.security.remove')}</button>}
                </div></li>)}</ul> : null}
                <div className="row g12">
                    <button type="button" className={off('btn out', false, 'passkey')} disabled={busy} onClick={() => void createPasskey()}>{t(authCatalog, 'auth.passkey.create')}</button>
                    <button type="button" className={off('btn out', false)} disabled={busy} onClick={() => choose({ action: 'ADD_TOTP' })}>{t(authCatalog, 'auth.enroll.useAuthenticator')}</button>
                </div>
            </div>
            <div className="fact st-fact"><StTile icon="doc" kind={methods && methods.recovery_codes_remaining > 0 ? 'tell' : 'ask'} size="sm"/>
                <p className="grow">{methods ? <>{codesBefore}<span className="b num">{methods.recovery_codes_remaining}</span>{codesAfter}</> : null}</p>
                <button type="button" className={off('btn out sm', !methods)} disabled={busy || !methods} onClick={() => choose({ action: 'REGENERATE_RECOVERY_CODES' })}>{t(catalog, 'settings.security.regenerate')}</button>
            </div>
            {codes ? <EphemeralCodes catalog={authCatalog} codes={codes} variant="settings"/> : null}
        </Sec>
        {emailCodes ? <Sec id="emailcodes" title={t(catalog, 'settings.security.emailCodes.title')} icon="mail" headingFocusable>
            {emailCodes === 'on' ? <div className="stack g12" data-email-codes="on">
                <p className="t2 read">{t(catalog, 'settings.security.emailCodes.on')}</p>
                {onePasskeyLeft ? <div className="note ask"><I.warn /><div><p className="t2" id="email-codes-lockout">{t(catalog, 'settings.security.emailCodes.lockout')}</p></div></div> : null}
                <div className="row"><button type="button" className={off('btn out', false, 'emailcodes')} disabled={busy} aria-describedby={onePasskeyLeft ? 'email-codes-lockout' : undefined} onClick={() => void decideNow(() => client.switchOffEmailCodes(), t(catalog, 'settings.security.emailCodes.switchedOff'), 'emailcodes')}>{t(catalog, 'settings.security.emailCodes.switchOff')}</button></div>
            </div> : emailCodes === 'off' ? <div className="stack g12" data-email-codes="off">
                <p className="t2 read">{t(catalog, 'settings.security.emailCodes.off')}</p>
                <p className="sm t2">{t(catalog, 'settings.security.emailCodes.switchOnNote')}</p>
                <div className="row"><button type="button" className={off('btn out', false)} disabled={busy} onClick={() => choose({ action: 'ENABLE_EMAIL_CODES' })}>{t(catalog, 'settings.security.emailCodes.switchOn')}</button></div>
            </div> : <p className="sm t2" data-email-codes="not_offered">{t(catalog, 'settings.security.emailCodes.notOffered')}</p>}
        </Sec> : null}
        <Sec id="recovery" title={t(authCatalog, 'auth.recovery.emailTitle')} icon="mail" tag={recovery?.state === 'verified' ? <OkTag>{bareWords(t(catalog, 'settings.email.verified'))}</OkTag> : null} headingFocusable>
            <div className="row between">{recovery?.email ? <p className="b">{recovery.email}</p> : <span />}<div className="row g8">
                <button type="button" className={off('btn out sm', false)} disabled={busy} onClick={() => choose({ action: 'CHANGE_RECOVERY_EMAIL' })}>{t(catalog, 'settings.email.change')}</button>
                {recovery && recovery.state !== 'absent' ? <button type="button" className={off('btn out sm', false)} aria-label={t(catalog, 'settings.security.removeNamed', { method: recoveryAddress })} disabled={busy} onClick={() => choose({ action: 'CHANGE_RECOVERY_EMAIL' }, true)}>{t(catalog, 'settings.security.remove')}</button> : null}
            </div></div>
            {recovery?.pending ? <p className="row g8"><span className="tag ask">{t(catalog, 'settings.email.pendingBadge')}</span><span className="t2">{recovery.pending.email}</span></p> : null}
        </Sec>
        <BackupEmailVerification locale={locale}/>
        <Sec id="ways" title={t(catalog, 'settings.security.waysTitle')} icon="link" headingFocusable>
            {links && links.providers.length > 0 ? <ul className="rows">{links.providers.map(link => <li key={link.provider}><div className="rowi st-row">
                <span className="grow stack g4"><span className="b">{providerName(link.provider)}</span>{!link.removable ? <span className="sm t2">{t(catalog, 'settings.security.lastMethod')}</span> : null}</span>
                <button type="button" className={off('btn out sm', !link.removable)} aria-label={t(catalog, 'settings.security.removeNamed', { method: providerName(link.provider) })} disabled={busy || !link.removable} onClick={() => choose({ action: 'UNLINK_PROVIDER', target_provider: link.provider })}>{t(catalog, 'settings.security.remove')}</button>
            </div></li>)}</ul> : null}
            <div className="row g12">
                {(providers?.providers ?? []).filter(provider => !links?.providers.some(link => link.provider === provider.id)).map(provider => <button type="button" className={off('btn out', !links)} key={provider.id} disabled={busy || !links} onClick={() => choose({ action: 'LINK_PROVIDER', target_provider: provider.id })}>{t(authCatalog, 'auth.social.continue', { provider: provider.name })}</button>)}
            </div>
        </Sec>
        {selected ? <StDialog titleId="security-card-title" title={cardTitle(selected)} onClose={dismiss}
            icon={enrollment ? (enrolling === 'totp' ? 'phone' : 'key') : 'lock'}
            sub={enrollment ? t(authCatalog, enrolling === 'totp' ? 'auth.enroll.scanQr' : 'auth.enroll.passkeyExplanation') : held ? undefined : t(authCatalog, 'auth.security.title')}>
            <div className="stack" ref={card}>
            {warning ? <p className="sm t2">{t(authCatalog, 'auth.security.expiresSoon')}</p> : null}
            {selected.action === 'CHANGE_RECOVERY_EMAIL' ? <>{removeRecovery ? null : <div className="field"><label className="label" htmlFor="security-recovery-email">{t(authCatalog, 'auth.recovery.emailTitle')}</label><input className="input" id="security-recovery-email" type="email" value={email} autoComplete="email" onChange={event => setEmail(event.target.value)}/></div>}
                {held ? <button type="button" className="link st-lb" onClick={() => setRemoveRecovery(!removeRecovery)}>{t(catalog, removeRecovery ? 'settings.email.change' : 'settings.security.remove')}</button> : null}</> : null}
            {enrollment ? <SecurityEnrollment variant="dialog" after={<button type="button" className="btn quiet" onClick={dismiss}>{t(authCatalog, 'auth.security.cancel')}</button>} authority={{ kind: 'grant', token: enrollment.token }} deadline={enrollment.expiresAt} availableMethods={selected.action === 'ADD_TOTP' ? ['totp'] : ['passkey']} catalog={authCatalog} client={client} accountLabel={accountEmail} onEnrolled={enrollmentFinished} onExpired={() => expire('auth.enroll.timedOut')}/>
                : held ? <div className="row g12"><button type="button" className={off('btn', !allowed, 'confirm')} data-resumed-confirm disabled={busy || !allowed} onClick={() => void execute(held)}>{t(authCatalog, 'auth.security.confirm')}</button><button type="button" className="btn quiet" onClick={dismiss}>{t(authCatalog, 'auth.security.cancel')}</button></div>
                : <SecurityConfirmation catalog={authCatalog} client={client} authorization={selected} disabled={busy || !allowed} onConfirmed={execute} onCancel={dismiss} knownMethods={methods}/>}
            </div>
        </StDialog> : null}
        <SessionControls catalog={catalog} locale={locale} client={client}/>
    </SettingsPage>;
}

export function SecuritySettingsPageClient(props: {catalog: MessageCatalog; authCatalog: MessageCatalog; publicCatalog: MessageCatalog; deleteEndings?: DeleteEndings | undefined; newDebateCatalog: MessageCatalog; locale: LocaleCode; nav?: SecurityNav; first?: SecurityFirstScreen | null}) {
    // With the server's own answer to the gate's checks the page is the first thing drawn; without it, "One moment…" first.
    return <AuthGate catalog={props.newDebateCatalog} legalGate={false} serverChecks={props.first?.checks}>{() => <SecuritySettings {...props} deleteEndings={props.deleteEndings}/>}</AuthGate>;
}
