import type { ContractClient } from "@debateai/contract";
import { clearStoredSupportConversation } from "../components/support/conversation.js";
import { announceSessionChange } from "../components/support/sessionChange.js";
import type { ConsumerWebAuthnBrowser } from "./consumerWebAuthn.js";
import { namePasskeysForAccount } from "./passkeyNames.js";

export type PasskeySignInClient = Pick<ContractClient, "beginPasskeyLogin" | "completePasskeyLogin"> & Partial<Pick<ContractClient, "readAccountEmail">>;

/**
 * Signs in with a passkey on the page the person is on, with the same two requests as the sign-in page. `sent` is called as the device's
 * answer leaves: from then on a failure may be a lost answer to a sign-in that was made. `made` is called before the sign-in is announced.
 */
export async function signInWithPasskey({ client, browser, sent, made }: Readonly<{
  client: PasskeySignInClient; browser: ConsumerWebAuthnBrowser; sent: () => void; made: () => void;
}>): Promise<void> {
  const options = await client.beginPasskeyLogin();
  const credential = await browser.authenticate(options.options);
  sent();
  const result = await client.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential });
  if (result.status !== "authenticated") throw new Error("PASSKEY_NOT_SIGNED_IN");
  made();
  clearStoredSupportConversation();
  announceSessionChange();
  // The browser is given the account's email as this passkey's name; nothing waits for it.
  void namePasskeysForAccount(client, credential.response.userHandle);
}
