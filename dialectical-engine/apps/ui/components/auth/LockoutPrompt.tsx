"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { IconName } from '@/components/ui/kit';
import { AUTH_TITLE_ID, AuthAlert, Check, Choice } from './AuthParts';
import type { ContractClient, StepUpAuthorizationRequest } from '@debateai/contract';
import { contractClient } from '@/lib/contractClient';
import { matchingSecurityGrant, type ConfirmedSecurityAction } from '@/lib/securityConfirmation';
import { hasNoRecoveryCodes, lockoutNeed, type LockoutNeed } from '@/lib/lockoutRisk';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { SecurityConfirmation, type SecurityConfirmationClient } from './SecurityConfirmation';
import { SecurityEnrollment, type SetUpStep, type EnrollmentClient } from './SecurityEnrollment';
import { EphemeralCodes } from './EphemeralCodes';
import { useFormAnnouncer } from './InlineFieldMessage';
import { I } from '@/components/ui/kit';
import { focusIsLost } from '@/lib/focusGuard';
export type LockoutPromptClient = Pick<ContractClient, 'authMethods' | 'regenerateRecoveryCodes'> & Partial<Pick<ContractClient, 'readAccountEmail'>> & EnrollmentClient & SecurityConfirmationClient;
type Choice = 'REGENERATE_RECOVERY_CODES' | 'ADD_PASSKEY' | 'ADD_TOTP';
/** The account check may take this long; after it the card is skipped and the person moves on. */
const CHECK_TIMEOUT_MS = 5000;
/**
 * "Don't get locked out": shown once, right after the sign-up's security set-up, while the account could still be
 * locked out by losing one sign-in step (see `lockoutNeed`). Every action reuses the Settings flows (fresh proof, then
 * new recovery codes or a new sign-in step). Nothing is stored: the card belongs to the set-up moment, and
 * Settings → Security keeps a reminder line for as long as the account has no recovery code.
 *
 * Two forms:
 * - authenticator app only: save recovery codes, add a passkey, or Later;
 * - passkey only: the recovery codes are the one way back if the passkey is lost, so the card has no Later. It
 *   shows the codes, and Continue works only once "I saved these codes" is ticked; adding an authenticator app is
 *   then offered as an optional extra.
 *
 * After a sign-in (`moment="sign-in"`) the same card is the reminder for an account with no unused recovery code,
 * whatever sign-in steps it has: "You have no recovery codes", one sentence or two on why, "Make recovery codes" and
 * "Not now". It only makes codes, and it can always be left. Nothing is stored, so it comes back at the next sign-in
 * while the account still has no code.
 *
 * A pending check says so and is skipped after five seconds. Focus moves to the card's heading at each step, and a
 * polite live region says each step once.
 *
 * A page that draws the card on its own screen (`frame`) keeps that screen when the card is skipped, until the page is
 * left: drawing nothing there took the whole screen away, and the site's bar showed for a moment before the next page.
 */
/** What the screen's head says at the card's step (30-auth.js ProtectLockout and ProtectCodes): the card's title is the page's. */
export type LockoutHead = Readonly<{
    title: string;
    lede?: string;
    icon: IconName;
    /** Set where the title does not tell the step: the authenticator app's QR code, much taller than the choice before it. */
    step?: string;
}>;
/**
 * Draws the card on its page: the head the step names (null while the account is still being checked, and before the
 * card is wanted: the page keeps its own), the step's body, and whether the headline takes focus. Without one the card
 * draws its own heading (h2).
 */
export type LockoutFrame = (head: LockoutHead | null, body: ReactNode, focusTitle: boolean) => ReactNode;
export function LockoutPrompt({ catalog, client = contractClient, onDone, frame, moment = 'setup', active = true }: {
    catalog: MessageCatalog;
    client?: LockoutPromptClient;
    onDone: () => void;
    frame?: LockoutFrame;
    /** When the card shows: right after the sign-up's security set-up, or right after a sign-in (the reminder). */
    moment?: 'setup' | 'sign-in';
    /**
     * False: the card is not wanted yet. Nothing is asked about the account, and `frame` draws the page's own screen
     * with nothing of the card's. A page that mounts the card around its screen from the start keeps one screen from
     * its first step to the card, so the screen is never taken away and put back (the sign-in page does).
     */
    active?: boolean;
}) {
    const reminder = moment === 'sign-in';
    const [check, setCheck] = useState<'pending' | 'needed' | 'skipped'>('pending');
    const [need, setNeed] = useState<LockoutNeed>('none');
    // Whether the account's passkey is kept in a password manager that copies it to the person's other devices.
    const [synced, setSynced] = useState(false);
    // Whether another device can sign in with the password and a code we email, so the reason names that way too.
    const [emailCodes, setEmailCodes] = useState(false);
    const [choice, setChoice] = useState<StepUpAuthorizationRequest | null>(null);
    const [codes, setCodes] = useState<string[] | null>(null);
    const [grant, setGrant] = useState<{ token: string; expiresAt: string } | null>(null);
    const [added, setAdded] = useState(false);
    const [setUp, setSetUp] = useState<SetUpStep>('ways');
    const [saved, setSaved] = useState(false);
    // Set by a press on Continue before "I saved these codes" is ticked: the reason is then shown as an error.
    const [savedMissing, setSavedMissing] = useState(false);
    const [accountEmail, setAccountEmail] = useState<string | undefined>(undefined);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const flight = useRef(false);
    const done = useRef(onDone);
    done.current = onDone;
    const finished = useRef(false);
    const heading = useRef<HTMLHeadingElement>(null);
    const card = useRef<HTMLElement>(null);
    const savedBox = useRef<HTMLInputElement>(null);
    // An expiry moves focus only when it was in the card or nowhere; read before the step goes.
    const expiryStays = useRef(false);
    const announcer = useFormAnnouncer();
    const id = useId();
    function finish() {
        if (finished.current) return;
        finished.current = true;
        done.current();
    }
    useEffect(() => {
        if (!active) return;
        let waiting = true;
        const skip = () => { waiting = false; clearTimeout(timer); setCheck('skipped'); finish(); };
        // A check that never answers must not hold the person on a blank card.
        const timer = setTimeout(() => { if (waiting) skip(); }, CHECK_TIMEOUT_MS);
        // Started in a promise, so a read that cannot even begin is a failed read: the person moves on.
        void Promise.resolve().then(() => client.authMethods()).then(value => {
            if (!waiting) return;
            // The reminder asks for codes only, as the passkey-only card does, and adds a way to leave it (below).
            const needed: LockoutNeed = !reminder ? lockoutNeed(value) : hasNoRecoveryCodes(value) ? 'codes' : 'none';
            if (needed === 'none') skip();
            else { waiting = false; clearTimeout(timer); setNeed(needed); setSynced(value.methods.some(method => method.type === 'passkey' && method.synced === true)); setEmailCodes(value.email_codes === 'on'); setCheck('needed'); }
        }, () => { if (waiting) skip(); });
        return () => { waiting = false; clearTimeout(timer); };
    }, [client, reminder, active]);
    // The account's email names a passkey added here in the browser's password manager. Without it the passkey is
    // still made, and named right after instead.
    useEffect(() => {
        if (check !== 'needed' || need !== 'codes-or-passkey' || !client.readAccountEmail) return;
        let current = true;
        void Promise.resolve().then(() => client.readAccountEmail!()).then(value => { if (current) setAccountEmail(value.email); }).catch(() => { /* Named after it is made. */ });
        return () => { current = false; };
    }, [check, need, client]);
    const mustSave = need === 'codes' && !reminder;
    function choose(action: Choice) { setError(null); setGrant(null); setChoice({ action }); }
    function back() { setChoice(null); setGrant(null); setError(null); }
    function expired() {
        expiryStays.current = !(card.current?.contains(document.activeElement) || focusIsLost());
        back(); setError(t(catalog, 'auth.lockout.expired'));
    }
    async function confirmed(result: ConfirmedSecurityAction) {
        if (!choice || flight.current || !matchingSecurityGrant(result, choice)) return;
        if (choice.action === 'ADD_PASSKEY' || choice.action === 'ADD_TOTP') { setGrant({ token: result.step_up_grant.token, expiresAt: result.step_up_grant.expires_at }); return; }
        flight.current = true; setBusy(true); setError(null);
        try { setCodes((await client.regenerateRecoveryCodes(result.step_up_grant.token)).codes); setChoice(null); }
        catch { setError(t(catalog, 'auth.lockout.failed')); setChoice(null); }
        finally { flight.current = false; setBusy(false); }
    }
    function continueAfterCodes() {
        if (saved) { finish(); return; }
        // Continue stays in the Tab order (aria-disabled): a press says why and goes to the box.
        setSavedMissing(true);
        savedBox.current?.focus();
        announcer.announce(t(catalog, 'auth.lockout.savedCodesHint'));
    }
    // Authenticator app only: new codes or a new passkey end the card. Passkey only: only Continue after the codes
    // are saved ends it, and an authenticator app added after them comes back to a plain Continue.
    const complete = mustSave ? added : codes !== null || added;
    const codesShown = codes !== null && !complete && !choice;
    // A set-up started from the card spends its fresh proof only when the new sign-in step is created; once the proof
    // expires, creating one would fail, so the card goes back a step and says why.
    useEffect(() => {
        if (!grant || added) return;
        const timer = setTimeout(expired, Math.max(0, Date.parse(grant.expiresAt) - Date.now()));
        return () => clearTimeout(timer);
    }, [grant, added]);
    const step = check !== 'needed' ? null : complete ? 'done' : codesShown ? 'codes' : !choice ? 'choices' : grant ? `setup:${choice.action}` : `confirm:${choice.action}`;
    const title = reminder ? 'auth.codesReminder.title' : mustSave ? 'auth.lockout.passkeyTitle' : 'auth.lockout.title';
    const saveCodes = reminder ? 'auth.codesReminder.make' : 'auth.lockout.saveCodes';
    const stepLabel = t(catalog, choice?.action === 'ADD_PASSKEY' ? 'auth.lockout.addPasskey' : choice?.action === 'ADD_TOTP' ? 'auth.lockout.addAuthenticator'
        : choice || codes ? saveCodes : title);
    // The card replaces a set-up form that held focus, and each step replaces the controls of the last.
    useEffect(() => {
        if (step === null) return;
        if (expiryStays.current) expiryStays.current = false;
        else if (frame) document.getElementById(AUTH_TITLE_ID)?.focus();
        else heading.current?.focus();
        announcer.announce(stepLabel);
    }, [step, stepLabel, announcer.announce]);
    if (!active) return frame ? frame(null, null, false) : null;
    // Skipped, on a page's own screen: the screen stays as it was while the account was checked, until the page is left.
    if (check === 'pending' || (check === 'skipped' && frame)) return frame ? frame(null, <p className="t2" role="status">{t(catalog, 'auth.lockout.checking')}</p>, false) : <p role="status">{t(catalog, 'auth.lockout.checking')}</p>;
    if (check === 'skipped') return null;
    const setup = choice && grant && !complete && (choice.action === 'ADD_PASSKEY' || choice.action === 'ADD_TOTP') ? choice.action : null;
    const savedHint = `${id}-saved-hint`;
    /* The head the design gives the step: "Don't get locked out" with its reason and a key, or, where the codes are the one
       way back, "Save your recovery codes" with a document; once the codes show they say it themselves, so no lede. Its
       reason says where the passkey lives: kept in a password manager that syncs it, or on this device only, which is
       also said when the site does not say (the reason that asks hardest for the codes to be saved). */
    const head: LockoutHead = setup ? { title: stepLabel, icon: setup === 'ADD_PASSKEY' ? 'key' : 'phone', ...(setUp === 'code' ? { step: 'set-up-code' } : {}) }
        : codes !== null && (codesShown || complete) ? { title: t(catalog, 'auth.lockout.passkeyTitle'), icon: 'doc' }
        : reminder ? { title: t(catalog, title), lede: t(catalog, emailCodes ? 'auth.codesReminder.whyEmailCode' : 'auth.codesReminder.why'), icon: 'doc' }
        : mustSave ? { title: t(catalog, title), lede: t(catalog, synced ? 'auth.lockout.passkeyWhySynced' : emailCodes ? 'auth.lockout.passkeyWhyEmailCode' : 'auth.lockout.passkeyWhy'), icon: 'doc' }
        : { title: t(catalog, title), lede: t(catalog, 'auth.lockout.why'), icon: 'key' };
    const body = <>
        {error ? <AuthAlert>{error}</AuthAlert> : null}
        {codes && (!mustSave || codesShown) ? <EphemeralCodes catalog={catalog} codes={codes}/> : null}
        {codesShown && mustSave ? <>
            <hr className="hr"/>
            <div className="stack g12 authLockoutActions">
                <div className="say au-agree"><Check className="authCheck" inputRef={savedBox} checked={saved} invalid={savedMissing && !saved} describedBy={saved ? undefined : savedHint} onChange={next => { setSaved(next); setSavedMissing(false); }}>{t(catalog, 'auth.lockout.savedCodes')}</Check></div>
                <button type="button" className="btn wide authPrimary" aria-disabled={!saved || undefined} aria-describedby={saved ? undefined : savedHint} onClick={continueAfterCodes}>{t(catalog, 'auth.continue')}</button>
                {saved ? null : savedMissing ? <p id={savedHint} className="err"><I.warn/><span>{t(catalog, 'auth.lockout.savedCodesHint')}</span></p> : <p id={savedHint} className="sm t2">{t(catalog, 'auth.lockout.savedCodesHint')}</p>}
            </div>
            {saved ? <div className="stack g12">
                <p className="t2">{t(catalog, 'auth.lockout.authenticatorOptional')}</p>
                <div className="au-pick"><Choice icon="phone" text={t(catalog, 'auth.lockout.addAuthenticator')} onClick={() => choose('ADD_TOTP')}/></div>
            </div> : null}
        </> : null}
        {setup ? <>
            <SecurityEnrollment authority={{ kind: 'grant', token: grant!.token }} deadline={grant!.expiresAt} availableMethods={setup === 'ADD_TOTP' ? ['totp'] : ['passkey']} catalog={catalog} client={client} accountLabel={setup === 'ADD_PASSKEY' ? accountEmail : undefined} onStep={setSetUp} onEnrolled={() => setAdded(true)} onExpired={expired}/>
            <div className="row g8 authLockoutActions">
                <button type="button" className="btn out" onClick={back}>{t(catalog, 'auth.lockout.back')}</button>
                <button type="button" className="btn quiet" onClick={finish}>{t(catalog, 'auth.lockout.later')}</button>
            </div>
        </> : null}
        {added ? <div className="note tell" role="status"><I.tick/><div><p className="b">{t(catalog, 'auth.enroll.methodAdded')}</p></div></div> : null}
        {choice && !grant && !complete ? <SecurityConfirmation catalog={catalog} client={client} authorization={choice} disabled={busy} onConfirmed={confirmed} onCancel={back}/> : null}
        {complete ? <button type="button" className="btn wide authPrimary" onClick={finish}>{t(catalog, 'auth.continue')}</button> : null}
        {!choice && !complete && !codesShown ? <>
            <div className="au-pick authLockoutActions">
                <Choice icon="doc" main text={t(catalog, saveCodes)} onClick={() => choose('REGENERATE_RECOVERY_CODES')}/>
                {mustSave || reminder ? null : <Choice icon="key" text={t(catalog, 'auth.lockout.addPasskey')} onClick={() => choose('ADD_PASSKEY')}/>}
            </div>
            {mustSave ? null : <button type="button" className="btn quiet wide" onClick={finish}>{t(catalog, reminder ? 'auth.afterSignIn.notNow' : 'auth.lockout.later')}</button>}
        </> : null}
        {announcer.region}
    </>;
    // The card's groups stay the page flow's own children (au-group draws no box of its own).
    if (frame) return frame(head, <div className="au-group authLockout" ref={node => { card.current = node; }}>{body}</div>, true);
    return <section className="authLockout" ref={card} aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>{head.title}</h2>
        {head.lede ? <p>{head.lede}</p> : null}
        {body}
    </section>;
}
