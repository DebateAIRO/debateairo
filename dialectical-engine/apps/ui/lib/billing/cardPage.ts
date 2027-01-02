import type { BillingCardDetailsResponse, BillingSubscriptionResponse } from "@debateai/contract";
import { countryName, formatMoney } from "./format.js";

/** What "Update your card" shows of the two reads behind it: the stored payer and the plan's monthly total. */
export type CardPageFacts = Readonly<{
  stored: BillingCardDetailsResponse;
  /** The fixed country's name in the reader's language. */
  country: string;
  /** The plan's monthly total, written out in the subscription's own currency (spec 2026-10-05 §2.16.3); null when there is none. */
  total: string | null;
  cancelRequested: boolean;
}>;

/**
 * The names and the amounts are written once, where the reads were made (the server, or the browser when the server's
 * read failed), and never again: the server and a browser can write the same country or amount differently, and the
 * page would then be drawn a second time.
 */
export function cardPageFacts(
  locale: string, stored: BillingCardDetailsResponse, subscription: BillingSubscriptionResponse["subscription"]
): CardPageFacts {
  const total = subscription?.renewal_total ?? null;
  const currency = subscription?.currency ?? null;
  return Object.freeze({
    stored, country: countryName(locale, stored.country),
    total: total === null || currency === null ? null : formatMoney(locale, total, currency),
    cancelRequested: subscription?.cancel_requested ?? false
  });
}
