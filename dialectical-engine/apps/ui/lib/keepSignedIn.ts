import type { ContractClient, Session } from "@debateai/contract";
import type { ConsumerWebAuthnBrowser } from "./consumerWebAuthn.js";
import { heldSessionCookie } from "./contractClient.js";
import { accountOfPage } from "./pageAccount.js";
import { personChanged, signInWithPasskey, type PasskeySignInClient } from "./passkeySignIn.js";
import { askSignInAgain, pressNow } from "./signInAgain.js";
import { knownSignIn, readSignInEnd, REMINDS_FROM_MS } from "./signInEnd.js";

export type KeepSignedInClient = PasskeySignInClient & Pick<ContractClient, "readSession" | "revokeSession">;

/**
 * "Keep me signed in": a new sign-in with the device's own check, which begins another 30 days, and then the end of the one before it, so that
 * whoever holds the old one gains nothing. The end of a sign-in itself never moves.
 *
 * The old sign-in is ended only once the server says that this browser holds another one. A new cookie alone does not say it: a security check
 * in another tab gives the sign-in that goes on a new cookie, and ending that one would sign the person out.
 *
 * A passkey of another account signs that account in instead: the dialog then says that the page is not theirs (lib/signInAgain.ts), and the
 * old sign-in is ended if its own person comes back. Answers whether the person has a new sign-in; false: it can be pressed again.
 */
export async function keepSignedIn({ client, browser }: Readonly<{ client: KeepSignedInClient; browser: ConsumerWebAuthnBrowser }>): Promise<boolean> {
  const pressedAtMs = Date.now();
  const press = pressNow();
  // Renewed in another tab meanwhile: there is nothing to ask the device.
  if (knownSignIn() === null) await readSignInEnd();
  const old = knownSignIn();
  if (old !== null && old.endsAtMs - Date.now() > REMINDS_FROM_MS) return true;
  const account = accountOfPage();
  if (account === null) return false;
  const cookie = heldSessionCookie();
  const whoNow = (): Promise<Session | null> => client.readSession().catch(() => null);
  let signedIn: string | undefined;
  try {
    signedIn = await signInWithPasskey({ client, browser, sent: () => undefined, made: () => undefined, renews: account });
  } catch {
    if (heldSessionCookie() === cookie) return false;
    // The answer was lost, or another tab got a new cookie meanwhile: the server says whose sign-in this browser holds.
    signedIn = (await whoNow())?.asker_id;
    if (signedIn !== account) personChanged();
  }
  if (signedIn !== account && await askSignInAgain({ pressedAtMs, press }) !== "GO_ON") return false;
  const now = await whoNow();
  const goesOn = old !== null && now?.session_id === old.sessionId;
  // Refused or not reached: the old sign-in then ends by itself, within the days it had left.
  if (old !== null && now !== null && !goesOn) await client.revokeSession(old.sessionId).catch(() => undefined);
  await readSignInEnd();
  return !goesOn;
}
