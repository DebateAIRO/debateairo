"use client";

import { useMemo, useRef, useState } from "react";
import { Note } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { askSignInAgain, pressNow, type SignInPurpose } from "@/lib/signInAgain";
import { signInHasEnded } from "@/lib/signInEnded";
import { SecurityConfirmation, type SecurityConfirmationClient, type SecurityConfirmationProps } from "./SecurityConfirmation";

/** The confirmation's requests that only begin or read something: sent once more after the sign-in. */
const BEGINNINGS = ["authMethods", "beginPasskeyStepUp", "beginSocialStepUp", "sendEmailConfirmCode"] as const;
/** The ones that carry a proof made for the sign-in that ended (a used code, another session's challenge): the confirmation starts afresh. */
const PROOFS = ["stepUp", "completePasskeyStepUp", "completeEmailConfirmCode"] as const;

type AnyRequest = (...input: unknown[]) => Promise<unknown>;

/**
 * The security check of an action on a page that is never left: a sign-in that ended during it is asked for over the page (lib/signInAgain.ts),
 * and the check goes on after it. `ranOut`: the confirmation given before was over its five minutes, said above the check. A sign-in not made
 * is `onCancel`; `onNotTheirs`: somebody else had pressed, and the page's own person is here and was told nothing.
 */
export function SignedInSecurityConfirmation({ purpose, ranOut = false, v4Catalog, client = contractClient, onCancel, onNotTheirs = onCancel, ...check }:
  Omit<SecurityConfirmationProps, "onError" | "onCancel"> & Readonly<{
    purpose: SignInPurpose; ranOut?: boolean; v4Catalog: MessageCatalog; onCancel: () => void; onNotTheirs?: () => void;
  }>) {
  const [round, setRound] = useState(0);
  const now = useRef({ purpose, onCancel, onNotTheirs });
  now.current = { purpose, onCancel, onNotTheirs };
  const asking = useMemo<SecurityConfirmationClient>(() => {
    const held = client as Readonly<Record<string, AnyRequest | undefined>>;
    const wrapped: Record<string, AnyRequest> = {};
    if (held.readAccountEmail !== undefined) wrapped.readAccountEmail = held.readAccountEmail;
    for (const name of [...BEGINNINGS, ...PROOFS]) {
      const request = held[name];
      if (request === undefined) continue;
      wrapped[name] = async (...input) => {
        const pressedAtMs = Date.now();
        const press = pressNow();
        try {
          return await request(...input);
        } catch (failure) {
          if (!signInHasEnded(failure)) throw failure;
          const how = await askSignInAgain({ pressedAtMs, press, purpose: now.current.purpose });
          if (how !== "GO_ON") {
            // Where the dialog cannot be shown, the check says the ended sign-in itself.
            if (how === "NOT_THEIRS") now.current.onNotTheirs();
            else if (how !== "CANNOT_ASK") now.current.onCancel();
            throw failure;
          }
          if ((BEGINNINGS as readonly string[]).includes(name)) return request(...input);
          setRound((count) => count + 1);
          throw failure;
        }
      };
    }
    return wrapped as SecurityConfirmationClient;
  }, [client]);
  return (
    <>
      {ranOut ? <div data-confirmation-ran-out=""><Note kind="ask" role="status">{t(v4Catalog, "v4.signInAgain.confirmationRanOut")}</Note></div> : null}
      <SecurityConfirmation key={round} {...check} client={asking} onCancel={onCancel} />
    </>
  );
}
