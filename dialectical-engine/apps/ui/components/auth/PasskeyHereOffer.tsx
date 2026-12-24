"use client";
import { useEffect, useRef, useState } from 'react';
import { ContractHttpError, type ContractClient } from '@debateai/contract';
import { I } from '@/components/ui/kit';
import { formatDate, t, type MessageCatalog } from '@/lib/i18n/translate';
import type { LocaleCode } from '@/lib/i18n/locales';
import { matchingSecurityGrant } from '@/lib/securityConfirmation';
import { AuthAlert, Choice } from './AuthParts';
import { useFormAnnouncer } from './InlineFieldMessage';
import { makePasskey } from './SecurityEnrollment';
import type { SignInProof, SignInRun } from './signInSteps';

/*
 * What a finished sign-in may do about a passkey on this device: let the browser make one by itself, or offer "Add a
 * passkey on this device". The sign-in page runs it from its own `finish`; signing in works the same without it.
 */

/**
 * Whether to offer "Add a passkey on this device" once signed in: after a passkey from another device (a phone that
 * scanned the code, or a security key), and after a code typed by an account that already uses a passkey, which is how
 * a passkey-only account gets into a second device. A passkey this device already holds needs nothing more, and an
 * account that signs in with an authenticator app alone is offered a passkey in Settings instead.
 */
function offersPasskeyHere(proof: SignInProof): boolean {
    // A remembered browser was offered one when it was remembered; it is not asked again at every password.
    if (proof.kind === 'device')
        return false;
    // A code we emailed means this device has no passkey of the account's: it is always offered one.
    return proof.kind === 'passkey' ? proof.attachment === 'cross-platform' : proof.kind === 'email' || proof.accountHasPasskey;
}
/** The newest of the account's passkeys that is still waiting before it confirms account changes: the one just added. */
function newestWaitingPasskey(methods: { methods: ReadonlyArray<{ type: string; created_at: string; trusted_from?: string | null }> }): string | undefined {
    return methods.methods.filter(method => method.type === 'passkey' && typeof method.trusted_from === 'string')
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.trusted_from ?? undefined;
}

export type PasskeyHereClient = Partial<Pick<ContractClient, 'passkeyGrantAfterSignIn' | 'beginPasskeyEnrollment' | 'completePasskeyEnrollment' | 'readAccountEmail' | 'authMethods'>>;
export function usePasskeyHereOffer(run: SignInRun, { client, catalog, locale, address, noOffer, leave }: {
    client: PasskeyHereClient;
    catalog: MessageCatalog;
    locale: LocaleCode;
    /** The address typed at the sign-in, the name a passkey the browser makes by itself is given. */
    address: string;
    /** There is nothing to offer: the sign-in goes on to what comes next. */
    noOffer: () => void;
    /** The person is done with the offer, whichever of its buttons was pressed. */
    leave: () => void;
}) {
    const { browser, flight, sequence } = run;
    // The offer, once shown: 'offer' asks, 'added' says it worked, 'ended' says in `error` why it did not. `accountLabel`
    // is the address the person signed in with, the name the browser shows for the new passkey (unknown after a passkey
    // sign-in: it is named once made). Nothing is stored, so the offer comes back at each sign-in that meets the rule.
    // `emailed`: the sign-in used a code we emailed, so a passkey added now waits 7 days before it confirms account changes;
    // `trustedFrom` is from when, once the site has said.
    const [after, setAfter] = useState<{ stage: 'offer' | 'added' | 'ended'; accountLabel?: string; emailed?: boolean; trustedFrom?: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const announcer = useFormAnnouncer();
    // Read once when the page opens, so the sign-in never waits on it; until it answers, nothing is offered.
    const platformPasskey = useRef(false);
    // Whether this browser makes a passkey by itself after a password sign-in (conditional create); read once, like the above.
    const quietPasskey = useRef(false);
    // The offer leads on to the site once only, whichever of its buttons is pressed.
    const left = useRef(false);
    useEffect(() => {
        let current = true;
        void (browser.supportsPlatformPasskey?.() ?? Promise.resolve(false)).then(value => {
            if (current)
                platformPasskey.current = value;
        }, () => { });
        void (browser.supportsCapability?.('conditionalCreate') ?? Promise.resolve(false)).then(value => {
            if (current)
                quietPasskey.current = value;
        }, () => { });
        return () => {
            current = false;
        };
    }, [browser]);
    /** Once signed in: the browser's own passkey if it makes one, then the offer, or `noOffer`. */
    function signedIn(proof: SignInProof) {
        // A password sign-in on a browser that makes passkeys by itself: it is asked for one first, with no prompt, so
        // the next sign-in needs only a face, fingerprint or PIN. The page waits a moment for it, then goes on as before.
        if (proof.kind !== 'passkey' && quietPasskey.current && client.passkeyGrantAfterSignIn && client.beginPasskeyEnrollment && client.completePasskeyEnrollment) {
            const owner = sequence.current;
            flight.current = true;
            run.setCompleting(true);
            run.setBusy(true);
            void makePasskeyQuietly().then(made => {
                if (owner !== sequence.current)
                    return;
                run.release(owner);
                offerOrGoOn(proof, made);
            });
            return;
        }
        offerOrGoOn(proof, false);
    }
    function offerOrGoOn(proof: SignInProof, madeQuietly: boolean) {
        if (!madeQuietly && platformPasskey.current && offersPasskeyHere(proof) && client.passkeyGrantAfterSignIn && client.beginPasskeyEnrollment && client.completePasskeyEnrollment) {
            left.current = false;
            setError(null);
            setAfter({ stage: 'offer', accountLabel: proof.kind === 'passkey' || proof.kind === 'device' ? undefined : proof.address, emailed: proof.kind === 'email' });
            return;
        }
        noOffer();
    }
    /**
     * The browser's automatic passkey (WebAuthn conditional create): the site gives this session its one-time permission
     * to add a passkey, and the browser makes one with no prompt if its password manager filled the password just now.
     * Anything else (no such password, a passkey this device already holds, a refusal, more than 3 seconds) answers
     * false and shows nothing. The passkey is named with the address typed, the name the saved password has.
     */
    async function makePasskeyQuietly(): Promise<boolean> {
        const { passkeyGrantAfterSignIn, beginPasskeyEnrollment, completePasskeyEnrollment } = client;
        if (!passkeyGrantAfterSignIn || !beginPasskeyEnrollment || !completePasskeyEnrollment)
            return false;
        const stop = new AbortController();
        const timer = setTimeout(() => stop.abort(), 3000);
        try {
            const answer = await passkeyGrantAfterSignIn();
            if (!matchingSecurityGrant(answer, { action: 'ADD_PASSKEY' }) || stop.signal.aborted)
                return false;
            const options = await beginPasskeyEnrollment({ step_up_grant: answer.step_up_grant.token });
            if (!('options' in options) || stop.signal.aborted)
                return false;
            const credential = await browser.register(options.options, stop.signal, address || undefined, { quiet: true });
            clearTimeout(timer);
            await completePasskeyEnrollment({ challenge_handle: options.challenge_handle, credential });
            return true;
        }
        catch {
            return false;
        }
        finally {
            clearTimeout(timer);
        }
    }
    /** Leaves the offer for where the person was going; a browser prompt or a request still open is dropped. */
    function goOn() {
        if (left.current)
            return;
        left.current = true;
        sequence.current++;
        browser.cancel();
        flight.current = false;
        run.setBusy(false);
        leave();
    }
    /**
     * "Add a passkey on this device": the site gives this session a one-time permission to add a passkey (it does so
     * only in the first minutes after a full sign-in), and the passkey is made with it at once, from the same press.
     * A closed browser prompt leaves the offer up to try again; anything else says why and leads on.
     */
    async function add() {
        if (flight.current || !after || !client.passkeyGrantAfterSignIn || !client.beginPasskeyEnrollment || !client.completePasskeyEnrollment)
            return;
        const { passkeyGrantAfterSignIn, beginPasskeyEnrollment, completePasskeyEnrollment } = client;
        const owner = sequence.current;
        flight.current = true;
        run.setBusy(true);
        setError(null);
        let granted = false;
        try {
            const answer = await passkeyGrantAfterSignIn();
            if (owner !== sequence.current)
                return;
            if (!matchingSecurityGrant(answer, { action: 'ADD_PASSKEY' }))
                throw new Error('PASSKEY_GRANT_INVALID');
            granted = true;
            const grant = answer.step_up_grant.token;
            const result = await makePasskey({
                begin: () => beginPasskeyEnrollment({ step_up_grant: grant }),
                complete: (challenge_handle, credential) => completePasskeyEnrollment({ challenge_handle, credential }),
                browser, client, accountLabel: after.accountLabel,
                current: () => owner === sequence.current,
                sending: () => { }
            });
            if (result === null || owner !== sequence.current)
                return;
            // After an emailed code the new passkey waits before it confirms account changes: the success line says from
            // when, read from the account's passkeys. Without that answer it says "after 7 days" instead.
            let trustedFrom: string | undefined;
            if (after.emailed && client.authMethods) {
                try {
                    trustedFrom = newestWaitingPasskey(await client.authMethods());
                }
                catch {
                    trustedFrom = undefined;
                }
                if (owner !== sequence.current)
                    return;
            }
            setAfter({ ...after, stage: 'added', trustedFrom });
        }
        catch (failure) {
            if (owner !== sequence.current)
                return;
            const closed = granted && typeof failure === 'object' && failure !== null && (failure as { name?: unknown }).name === 'NotAllowedError';
            if (closed) {
                setError(t(catalog, "auth.afterSignIn.cancelled", { action: t(catalog, "auth.afterSignIn.notNow") }));
                return;
            }
            // Every refusal of the permission is the same answer, and the usual one is that the minutes after
            // signing in are over.
            setError(t(catalog, !granted && failure instanceof ContractHttpError && failure.status === 401 ? "auth.afterSignIn.timeOver" : "auth.afterSignIn.failed"));
            setAfter({ ...after, stage: 'ended' });
        }
        finally {
            run.release(owner);
        }
    }
    // The success line after "Add a passkey on this device". After an emailed code it also says the new passkey waits
    // before it confirms account changes, and how the wait ends sooner.
    const addedLine = !after ? '' : !after.emailed ? t(catalog, "auth.afterSignIn.added", { action: t(catalog, "auth.passkey.signIn") })
        : after.trustedFrom ? t(catalog, "auth.afterSignIn.addedWaitsUntil", { action: t(catalog, "auth.passkey.signIn"), date: formatDate(locale, after.trustedFrom, { dateStyle: 'long' }), trust: t(catalog, "auth.newPasskey.itWasMe") })
        : t(catalog, "auth.afterSignIn.addedWaits", { action: t(catalog, "auth.passkey.signIn"), trust: t(catalog, "auth.newPasskey.itWasMe") });
    // The offer says each of its steps once; the screen moves focus to its headline.
    useEffect(() => {
        if (after?.stage === 'offer')
            announcer.announce(t(catalog, "auth.afterSignIn.title"));
        else if (after?.stage === 'added')
            announcer.announce(addedLine);
    }, [after?.stage, announcer.announce, catalog]);
    return { stage: after?.stage ?? null, emailed: after?.emailed === true, error, addedLine, announcement: announcer.region, signedIn, add, goOn };
}
export type PasskeyHere = ReturnType<typeof usePasskeyHereOffer>;

/** The offer's body, under the screen's own title and lede: the choice card and a quiet "Not now", then the result and Continue. */
export function PasskeyHereOffer({ run, offer, catalog }: { run: SignInRun; offer: PasskeyHere; catalog: MessageCatalog }) {
    return <>
 {offer.error ? <AuthAlert>{offer.error}</AuthAlert> : null}
 {offer.stage === 'offer' ? <>
 <div className="au-pick"><Choice icon="key" main text={t(catalog, "auth.afterSignIn.add")} disabled={run.busy} onClick={() => void offer.add()}/></div>
 <button type="button" className="btn quiet wide" onClick={offer.goOn}>{t(catalog, "auth.afterSignIn.notNow")}</button>
 </> : <>
 {offer.stage === 'added' ? <div className="note tell"><I.tick/><div><p className="b">{offer.addedLine}</p></div></div> : null}
 <button type="button" className="btn wide authPrimary" onClick={offer.goOn}>{t(catalog, "auth.continue")}</button>
 </>}
 {offer.announcement}
 </>;
}
