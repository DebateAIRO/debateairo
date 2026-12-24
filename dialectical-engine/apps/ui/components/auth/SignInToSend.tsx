"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { I, Note, Spinner } from "@/components/ui/kit";
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from "@/lib/consumerWebAuthn";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { personChanged, signInWithPasskey, type PasskeySignInClient } from "@/lib/passkeySignIn";
import { pageAccountHasPasskey, signInMadeHere } from "@/lib/signInAgain";
import { onSignInEnd, signInEnded, watchSignInEnd, type SignInEnded } from "@/lib/signInEnd";

/**
 * For a part of a page that sends the person's words: once the page knows that its sign-in is over (lib/signInEnd.ts), its button signs in and
 * sends with one press. `first` is the sign-in made with that press, for `askSignInAgain`: the device's own check where the account has a
 * passkey and this browser can use one; otherwise it makes none, and the dialog opens at once. Undefined while the sign-in is not known to be
 * over: the button then sends, and a refusal opens the dialog. `active`: whether the part is on screen with something to send.
 */
export function useSignInToSend(active: boolean, { client = contractClient, browser: given }: Readonly<{
  client?: PasskeySignInClient; browser?: ConsumerWebAuthnBrowser;
}> = {}): Readonly<{ ended: SignInEnded | null; first: () => (() => Promise<unknown>) | undefined }> {
  const [browser] = useState(() => given ?? createConsumerWebAuthnBrowser());
  const ended = useSyncExternalStore(onSignInEnd, signInEnded, () => null);
  useEffect(() => (active ? watchSignInEnd() : undefined), [active]);
  useEffect(() => () => { browser.cancel(); }, [browser]);
  // Only when the button drawn says that it signs in, and still so at the press: another tab may have signed in since.
  const first = () => (!active || ended === null || signInEnded() === null ? undefined : async () => {
    if (pageAccountHasPasskey() !== true || typeof PublicKeyCredential === "undefined") return;
    try {
      await signInWithPasskey({ client, browser, sent: () => undefined, made: signInMadeHere });
    } catch (failure) {
      // The answer was lost, but this browser holds a sign-in now: it was made, and perhaps by another person.
      if (!holdsNoSession()) {
        signInMadeHere();
        personChanged();
      }
      throw failure;
    }
  });
  return { ended: active ? ended : null, first };
}

/** Beside the button, above it: what ended, and that the words stay. The place is there before it says anything, so a screen reader hears it. */
export function SignInEndedLine({ ended, catalog }: Readonly<{ ended: SignInEnded | null; catalog: MessageCatalog }>) {
  return (
    <div role="status" className="signInEndedAt" data-sign-in-ended={ended ?? ""}>
      {ended === null ? null : <Note kind="ask" icon="clock">{t(catalog, ended === "THIRTY_DAYS" ? "v4.signInAgain.ended.thirtyDays" : "v4.signInAgain.text")}</Note>}
    </div>
  );
}

/** What the button says once the sign-in is over; `busy`: the sign-in is being made. */
export function SignInAndSend({ catalog, busy = false }: Readonly<{ catalog: MessageCatalog; busy?: boolean }>) {
  return <>{busy ? <Spinner /> : <I.key />}<span>{t(catalog, "v4.signInAgain.ended.send")}</span></>;
}
