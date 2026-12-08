import type { ContractClient } from '@debateai/contract';
import { clearStoredSupportConversation } from '@/components/support/conversation';
import { announceSessionChange } from '@/components/support/sessionChange';
import { ageConfirmationHref, ageConfirmationRequired } from '@/lib/ageConfirmation';
import { contractClient } from '@/lib/contractClient';
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from '@/lib/consumerWebAuthn';
import { namePasskeysForAccount } from '@/lib/passkeyNames';
import { safeReturnPath } from '@/lib/returnPath';

/** The links that open the passkey sheet first: every "Log in" and sign-in gate in the site's bars carries it. */
export const PASSKEY_FIRST_ATTRIBUTE = 'data-passkey-first';

type PasskeyFirstClient = Partial<Pick<ContractClient, 'beginPasskeyLogin' | 'completePasskeyLogin' | 'readAccountEmail'>>;

/**
 * "Log in" with no sign-in page in between (Chrome's immediate UI, Chrome 149+): pressing a link that carries
 * `data-passkey-first` asks the browser for a passkey of this site held on this device. With one, the browser's own
 * sheet asks for the face, fingerprint or PIN and the person is signed in where the link was taking them. Without one,
 * or when the sheet is closed or anything fails, the link simply opens the sign-in page, as it always did.
 *
 * Only on browsers that say they can (getClientCapabilities().immediateGet); every other browser follows the link at
 * once. Never on the sign-in page itself (Chrome's guidance: there the email box's list and the passkey button reach
 * a phone or a security key too). A click with a modifier key, or any button but the main one, is left to the browser.
 */
export function installPasskeyFirstSignIn({ browser = createConsumerWebAuthnBrowser(), client = contractClient, go = (url: string) => window.location.assign(url), doc = document }: {
    browser?: ConsumerWebAuthnBrowser;
    client?: PasskeyFirstClient;
    go?: (url: string) => void;
    doc?: Document;
} = {}): () => void {
    let ready = false;
    let running = false;
    let alive = true;
    void (browser.supportsCapability?.('immediateGet') ?? Promise.resolve(false)).then(value => {
        ready = alive && value === true;
    }, () => { });
    function onClick(event: MouseEvent) {
        if (!ready || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
        const target = event.target as Element | null;
        const link = typeof target?.closest === 'function' ? target.closest(`a[${PASSKEY_FIRST_ATTRIBUTE}]`) : null;
        if (!link || typeof (link as HTMLAnchorElement).href !== 'string' || !client.beginPasskeyLogin || !client.completePasskeyLogin)
            return;
        event.preventDefault();
        if (running)
            return;
        running = true;
        void signInFirst((link as HTMLAnchorElement).href, { browser, client, go }).finally(() => {
            running = false;
        });
    }
    doc.addEventListener('click', onClick);
    return () => {
        alive = false;
        doc.removeEventListener('click', onClick);
    };
}

async function signInFirst(href: string, { browser, client, go }: { browser: ConsumerWebAuthnBrowser; client: PasskeyFirstClient; go: (url: string) => void }): Promise<void> {
    let signedIn = false;
    try {
        const options = await client.beginPasskeyLogin!();
        const credential = await browser.authenticate(options.options, { immediate: true });
        const result = await client.completePasskeyLogin!({ challenge_handle: options.challenge_handle, credential });
        if (result.status !== 'authenticated')
            throw new Error('PASSKEY_FIRST_NOT_SIGNED_IN');
        signedIn = true;
        clearStoredSupportConversation();
        announceSessionChange();
        // The browser is given the account's email as this passkey's name (older passkeys carry a placeholder).
        const naming = namePasskeysForAccount(client, credential.response?.userHandle);
        if (naming)
            await naming;
    }
    catch {
        // No passkey here, the sheet closed, or the site refused: the sign-in page, as the link always led to.
        if (!signedIn) {
            go(href);
            return;
        }
    }
    const next = new URL(href, window.location.origin).searchParams.get('next');
    go(await ageConfirmationRequired() ? ageConfirmationHref(next) : safeReturnPath(next));
}
