"use client";
import { useEffect } from 'react';

type Capabilities = Readonly<{ getClientCapabilities?: () => Promise<Readonly<Record<string, boolean>>> }>;
type PasskeyFirstPart = Readonly<{ installPasskeyFirstSignIn: () => () => void }>;
const fetchThePart = (): Promise<PasskeyFirstPart> => import('../../lib/passkeyFirstSignIn.js');

/**
 * Mounted once per page: "Log in" links marked data-passkey-first open the passkey sheet first where the browser can
 * (lib/passkeyFirstSignIn.ts). That code and the schemas it reads are fetched apart from the page, and only by browsers
 * that say they have Chrome's immediate UI; every other browser never downloads it (tests/architecture/every-page-scripts).
 */
export function PasskeyFirstSignIn({ load = fetchThePart }: { load?: () => Promise<PasskeyFirstPart> } = {}) {
    useEffect(() => {
        let alive = true;
        let stop: (() => void) | undefined;
        const credential = (globalThis as { PublicKeyCredential?: Capabilities }).PublicKeyCredential;
        if (typeof credential?.getClientCapabilities !== 'function')
            return;
        void credential.getClientCapabilities()
            .then(capabilities => (alive && capabilities.immediateGet === true ? load() : null))
            .then(part => {
                if (alive && part)
                    stop = part.installPasskeyFirstSignIn();
            }, () => { });
        return () => {
            alive = false;
            stop?.();
        };
    }, [load]);
    return null;
}
