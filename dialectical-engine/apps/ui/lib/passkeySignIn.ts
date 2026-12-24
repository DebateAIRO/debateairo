import type { ContractClient } from "@debateai/contract";
import { clearStoredSupportConversation } from "../components/support/conversation.js";
import { announceSessionChange } from "../components/support/sessionChange.js";
import type { ConsumerWebAuthnBrowser } from "./consumerWebAuthn.js";
import { heldSessionCookie } from "./contractClient.js";
import { sessionNamed } from "./pageAccount.js";
import { namePasskeysForAccount } from "./passkeyNames.js";

export type PasskeySignInClient = Pick<ContractClient, "beginPasskeyLogin" | "completePasskeyLogin"> & Partial<Pick<ContractClient, "readAccountEmail">>;

/** The browser closes its own window after the time the site names; one that does not is called off here a moment later, so no press waits for ever. */
const DEVICE_LIMIT_MS = 300_000;
const DEVICE_LATE_MS = 5_000;

/**
 * Signs in with a passkey on the page the person is on, with the same two requests as the sign-in page. `sent` is called as the device's
 * answer leaves: from then on a failure may be a lost answer to a sign-in that was made. `made` is called before the sign-in is announced.
 *
 * `renews`: the account that is signed in already and goes on. Its new sign-in is no change of person, so nothing on any tab is cleared or told;
 * another tab finds the new session by itself (lib/pageAccount.ts). Any other account is announced as always. Answers whose sign-in it is.
 */
export async function signInWithPasskey({ client, browser, sent, made, renews }: Readonly<{
  client: PasskeySignInClient; browser: ConsumerWebAuthnBrowser; sent: () => void; made: () => void; renews?: string;
}>): Promise<string> {
  const options = await client.beginPasskeyLogin();
  const limit = setTimeout(() => { browser.cancel(); }, (options.options.timeout ?? DEVICE_LIMIT_MS) + DEVICE_LATE_MS);
  const credential = await browser.authenticate(options.options).finally(() => { clearTimeout(limit); });
  sent();
  const result = await client.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential });
  if (result.status !== "authenticated") throw new Error("PASSKEY_NOT_SIGNED_IN");
  made();
  const account = result.session.asker_id;
  // The server's word on who is signed in now, so the page knows it even when nothing more can be asked.
  if (heldSessionCookie() === result.csrf_token) sessionNamed(result.csrf_token, account);
  if (account !== renews) personChanged();
  // The browser is given the account's email as this passkey's name; nothing waits for it.
  void namePasskeysForAccount(client, credential.response.userHandle);
  return account;
}

/** Somebody signed in who may be another person: the helper's conversation goes from this tab, and every tab is told. */
export function personChanged(): void {
  clearStoredSupportConversation();
  announceSessionChange();
}
