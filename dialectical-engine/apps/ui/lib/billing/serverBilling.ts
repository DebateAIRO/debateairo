import { headers } from "next/headers";
import {
  ContractHttpError, type BillingCardDetailsResponse, type BillingChargeStatusResponse, type BillingSubscriptionResponse,
  type ContractClient
} from "@debateai/contract";
import { lateIsNull } from "../lateIsNull.js";
import { createServerContractClient, readTrustedClientIp } from "../serverApi.js";
import { COUNTRY_CODES } from "./countries.js";

/** What one plans read tells a billing page: whether billing is on, and whether card payments are test-only. */
export type BillingState = Readonly<{ on: boolean; testMode: boolean }>;

/**
 * P8a's public plans route answers 404 when billing is off or in local mode (spec §2.2 rule 1), and so does every
 * billing page that reads it. Any other failure keeps the page: its own calls then say "try again in a minute".
 * `testMode` is true only when the answer names the sandbox: it is read from the running server at every request,
 * so the test-mode note goes away by itself when the server is switched to live payments. A failed read or an answer
 * that names no environment shows no note.
 */
export async function billingState(): Promise<BillingState> {
  const headerStore = await headers();
  try {
    const answer = await createServerContractClient(
      fetch, undefined, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).getBillingPlans();
    return { on: true, testMode: answer.environment === "sandbox" };
  } catch (failure) {
    return { on: !(failure instanceof ContractHttpError && failure.status === 404), testMode: false };
  }
}

export async function billingIsOn(): Promise<boolean> {
  return (await billingState()).on;
}

/**
 * Spec §2.10: a card page requires sign-in, and a cookie alone is not a session. The page reads it with the person's
 * own session exactly as apps/ui/app/login/page.tsx does. Only a 401 means "not signed in" (an expired or revoked
 * session); any other failure keeps the page, whose own calls then say "try again", just as billingIsOn treats only
 * a 404 as "off". /login shows its form whenever this read fails, so the redirect a page makes on false cannot loop.
 */
export async function sessionConfirmed(sessionToken: string): Promise<boolean> {
  const headerStore = await headers();
  try {
    await createServerContractClient(
      fetch, sessionToken, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).readSession();
    return true;
  } catch (failure) {
    return !(failure instanceof ContractHttpError && failure.status === 401);
  }
}

/**
 * The age gate: an account created before sign-up asked about age owes a one-time check, which the home page, AuthGate and LoginFlow show before anything else. A card page uses no AuthGate,
 * so it asks here, with the person's own session, exactly as apps/ui/app/page.tsx does: a failed read owes nothing
 * (the page has already checked the session itself through sessionConfirmed, and the interstitial re-reads on arrival).
 */
export async function ageConfirmationOwed(sessionToken: string): Promise<boolean> {
  const headerStore = await headers();
  try {
    return (await createServerContractClient(
      fetch, sessionToken, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).readAgeConfirmation()).status === "required";
  } catch {
    return false;
  }
}

/**
 * How long a page waits for the facts below (ms), as the account pages do (lib/accountFirstScreen.ts). Later than that the browser
 * asks, as it did: back from the bank, a slow payment read held the whole page back, with nothing on the screen.
 */
const FACTS_WAIT_MS = 600;

/** The person's own client for one page read, as the checks above make it. */
async function personsClient(sessionToken: string): Promise<ContractClient> {
  const headerStore = await headers();
  return createServerContractClient(
    fetch, sessionToken, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
  );
}

/**
 * The country the visitor's connection is in, so the checkout's first paint already has it picked, with the county or
 * region that country needs; the first quote answers the same country a moment later. Asked as the sign-up page asks it
 * (GET /v1/geo/availability), not read from the plans list: for a connection it cannot place the list prices the
 * seller's own country, and the checkout must then start with no country, never with Romania. A failed read or a
 * country the checkout's list does not hold: null, and the form waits for the quote as it did.
 */
export async function connectionCountry(): Promise<string | null> {
  return lateIsNull(readConnectionCountry(await headers()), FACTS_WAIT_MS);
}

async function readConnectionCountry(headerStore: Headers): Promise<string | null> {
  try {
    const { country } = await createServerContractClient(
      fetch, undefined, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).getGeoAvailability();
    return country !== undefined && COUNTRY_CODES.includes(country) ? country : null;
  } catch {
    return null;
  }
}

/**
 * A payment's state as it stands when its page is asked for, so a payment already settled is settled in the first
 * paint. Any failure is null: the page then shows the wait and asks from the browser, as it did.
 */
export async function chargeNow(sessionToken: string, chargeRef: string): Promise<BillingChargeStatusResponse | null> {
  return lateIsNull(personsClient(sessionToken).then((client) => client.getBillingCharge(chargeRef)).catch(() => null), FACTS_WAIT_MS);
}

/** What the two reads behind "Update your card" said: the form's facts, or that the account has no plan to pay for. */
export type CardPageRead =
  | Readonly<{ kind: "DETAILS"; details: BillingCardDetailsResponse; subscription: BillingSubscriptionResponse["subscription"] }>
  | Readonly<{ kind: "NOT_SUBSCRIBED" }>;

/**
 * The card page's two reads, made with the page, so the form is in the first paint. Only NOT_SUBSCRIBED is an answer;
 * any other failure is null, and the browser then makes the reads itself and says what went wrong, as it did.
 */
export async function readCardPage(sessionToken: string): Promise<CardPageRead | null> {
  return lateIsNull(cardPageOf(sessionToken), FACTS_WAIT_MS);
}

async function cardPageOf(sessionToken: string): Promise<CardPageRead | null> {
  try {
    const client = await personsClient(sessionToken);
    const [details, subscribed] = await Promise.all([client.getBillingCardDetails(), client.getBillingSubscription()]);
    return { kind: "DETAILS", details, subscription: subscribed.subscription };
  } catch (failure) {
    return failure instanceof ContractHttpError && failure.serverCode === "NOT_SUBSCRIBED" ? { kind: "NOT_SUBSCRIBED" } : null;
  }
}
