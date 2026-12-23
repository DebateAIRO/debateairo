import type { ContractClient } from "@debateai/contract";
import type { ConsumerWebAuthnBrowser } from "./consumerWebAuthn.js";
import { heldSessionCookie } from "./contractClient.js";
import { accountOfPage } from "./pageAccount.js";
import { personChanged, signInWithPasskey, type PasskeySignInClient } from "./passkeySignIn.js";
import { askSignInAgain, whoIsSignedIn } from "./signInAgain.js";
import { knownSignIn, readSignInEnd, REMINDS_FROM_MS } from "./signInEnd.js";

export type KeepSignedInClient = PasskeySignInClient & Pick<ContractClient, "readSession" | "revokeSession">;

/**
 * "Keep me signed in": a new sign-in with the device's own check, which begins another 30 days, and then the end of the one before it, so that
 * whoever holds the old one gains nothing. The end of a sign-in itself never moves.
 *
 * The old sign-in is ended only once the server named the page's own account for the new one. A passkey of another account signs that account
 * in instead: the dialog then says that the page is not theirs (lib/signInAgain.ts), and the old sign-in is ended if its own person comes back.
 * Answers whether the page's person goes on; false: nothing changed, and it can be pressed again.
 */
export async function keepSignedIn({ client, browser }: Readonly<{ client: KeepSignedInClient; browser: ConsumerWebAuthnBrowser }>): Promise<boolean> {
  const pressedAtMs = Date.now();
  // Renewed in another tab meanwhile: there is nothing to ask the device.
  if (knownSignIn() === null) await readSignInEnd();
  const old = knownSignIn();
  if (old !== null && old.endsAtMs - Date.now() > REMINDS_FROM_MS) return true;
  const account = accountOfPage();
  if (account === null) return false;
  const cookie = heldSessionCookie();
  let same = false;
  try {
    same = await signInWithPasskey({ client, browser, sent: () => undefined, made: () => undefined, renews: account }) === account;
  } catch {
    if (heldSessionCookie() === cookie) return false;
    // The answer was lost, or another tab signed in meanwhile: the browser holds a new session, and the server says whose it is.
    same = await whoIsSignedIn(() => client.readSession(), account) === "SAME";
    if (!same) personChanged();
  }
  if (!same && await askSignInAgain({ pressedAtMs }) !== "GO_ON") return false;
  // Refused or not reached: the old sign-in then ends by itself, within the days it had left.
  if (old !== null && heldSessionCookie() !== old.cookie) await client.revokeSession(old.sessionId).catch(() => undefined);
  await readSignInEnd();
  return true;
}
