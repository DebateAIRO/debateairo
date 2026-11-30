import { isIP } from "node:net";
import { decidePayment, UNKNOWN_COUNTRY, type GeoLookup, type GeoRefusalCode } from "@debateai/geo";
import { exhaustive, paymentRegionsOf, type PaymentRegionId } from "@debateai/kernel";
import type { BillingCurrency } from "@debateai/contract";
import { priceCurrencyFor, regionRule, type BillingPlans, type CountryPolicy } from "@debateai/register";
import type { BillingAudit } from "./audit.js";
import { BillingRefusal, type BillingRefusalCode } from "./refusal.js";

export type PaymentPlace =
  | Readonly<{ kind: "ALLOW" | "CONFIRM_COUNTRY"; declaredCountry: string; ipCountry: string }>
  | Readonly<{ kind: "REFUSE"; code: GeoRefusalCode; declaredCountry: string; ipCountry: string }>;

/**
 * Spec §2.3.3: the quote and the checkout apply `decidePayment` to the caller's address and declared country.
 * With no declared country (P19's first quote), the connection's country is the declared one; an unknown
 * connection then has nothing to pay from, so it is COUNTRY_UNKNOWN (or TOR_REFUSED over Tor).
 */
export function decidePaymentPlace(input: Readonly<{
  geo: GeoLookup; policy: CountryPolicy; ip: string; declaredCountry: string | null;
}>): PaymentPlace {
  const located = isIP(input.ip) === 0 ? { country: UNKNOWN_COUNTRY, tor: false } : input.geo.lookup(input.ip);
  const declaredCountry = input.declaredCountry ?? located.country;
  if (input.declaredCountry === null && located.country === UNKNOWN_COUNTRY) {
    return Object.freeze({
      kind: "REFUSE" as const, code: located.tor ? "TOR_REFUSED" as const : "COUNTRY_UNKNOWN" as const,
      declaredCountry, ipCountry: located.country
    });
  }
  const decision = decidePayment(input.policy, { ipCountry: located.country, tor: located.tor, declaredCountry });
  switch (decision.kind) {
    case "ALLOW":
    case "CONFIRM_COUNTRY":
      return Object.freeze({ kind: decision.kind, declaredCountry, ipCountry: located.country });
    case "REFUSE":
      return Object.freeze({ kind: "REFUSE" as const, code: decision.code, declaredCountry, ipCountry: located.country });
    default:
      return exhaustive(decision);
  }
}

/**
 * The country a visitor's connection is in, from the same lookup the quote uses when no country is declared. An
 * address that is not an IP, the lookup's "XX" and a Tor exit say nothing about where the person is billed: null.
 */
export function connectionCountry(input: Readonly<{ geo: GeoLookup | undefined; ip: string }>): string | null {
  if (input.geo === undefined || isIP(input.ip) === 0) return null;
  const located = input.geo.lookup(input.ip);
  return located.tor || located.country === UNKNOWN_COUNTRY ? null : located.country;
}

/** C-8: where Quaderno prices a sale by a region it reads from the postal code (P2-M29). */
export const PRICED_REGION_COUNTRIES: ReadonlySet<string> = new Set(["US", "CA"]);

export type PricingPlace = Readonly<{
  country: string | null;
  /** The postal code as the tax engine is sent it (US: the five-digit ZIP; Canada: "A1A 1A1"); null elsewhere. */
  postalCode: string | null;
  status: "READY" | "COUNTRY_NEEDED" | "POSTAL_CODE_NEEDED" | "POSTAL_CODE_INVALID";
}>;

/**
 * The country the plans list prices for when nothing else names one (owner's decision of 29 November 2026): a visitor
 * the GeoIP lookup cannot place (a VPN, a Tor exit, an address the country file lacks) sees the seller's own country's
 * prices on load, in its currency and with its tax, instead of an empty picker. They can still pick their own country,
 * and the checkout still asks for it before any payment: this only chooses what the pages show first.
 */
export const PRICING_DEFAULT_COUNTRY = "RO";

/**
 * Terms §12: the place the plans list prices for. Four sources in order: the country the visitor chose (the checkout's
 * declared country), else the signed-in account's sign-up country, else the connection's, else the default country the
 * route is given; none of them is COUNTRY_NEEDED.
 * In the US and Canada the state's or province's tax comes from the postal code, so a price there waits for one that
 * fits the country's format (the kernel's own check, as the checkout's); elsewhere a postal code is not used.
 */
export function pricingPlace(input: Readonly<{
  geo: GeoLookup | undefined; ip: string; country: string | undefined;
  /** The signed-in account's sign-up country; null or absent when there is none. */
  accountCountry?: string | null;
  /** The country priced when no other source names one; null or absent asks for a country instead. */
  defaultCountry?: string | null;
  postalCode: string | undefined;
}>): PricingPlace {
  const country = input.country ?? input.accountCountry ?? connectionCountry({ geo: input.geo, ip: input.ip })
    ?? input.defaultCountry ?? null;
  if (country === null) return Object.freeze({ country: null, postalCode: null, status: "COUNTRY_NEEDED" as const });
  if (!PRICED_REGION_COUNTRIES.has(country)) return Object.freeze({ country, postalCode: null, status: "READY" as const });
  if (input.postalCode === undefined) return Object.freeze({ country, postalCode: null, status: "POSTAL_CODE_NEEDED" as const });
  const typed = input.postalCode.toUpperCase().replace(/[\s-]+/gu, "");
  if (paymentRegionsOf({ country, postalCode: typed, region: null }).kind === "POSTCODE_INVALID") {
    return Object.freeze({ country, postalCode: null, status: "POSTAL_CODE_INVALID" as const });
  }
  const postalCode = country === "US" ? typed.slice(0, 5) : `${typed.slice(0, 3)} ${typed.slice(3)}`;
  return Object.freeze({ country, postalCode, status: "READY" as const });
}

/**
 * Spec 2026-10-05 §2.16.1: the currency a visitor's connection pays in; a connection in no known country pays in the
 * rule's default.
 */
export function connectionCurrency(input: Readonly<{ geo: GeoLookup | undefined; plans: BillingPlans; ip: string }>): BillingCurrency {
  return priceCurrencyFor(input.plans, connectionCountry(input));
}

function paymentRefusalCode(code: GeoRefusalCode): BillingRefusalCode {
  switch (code) {
    case "COUNTRY_PAYMENT_UNAVAILABLE":
    case "COUNTRY_UNKNOWN":
    case "TOR_REFUSED":
    case "COUNTRY_BLOCKED":
      return code;
    case "COUNTRY_SIGNUP_UNAVAILABLE":
    case "COUNTRY_ASK_BLOCKED":
      return "COUNTRY_PAYMENT_UNAVAILABLE";
    default:
      return exhaustive(code);
  }
}

/** One content-free audit line (the code and two country codes; never the address), then the 403. */
export function placeRefusal(place: Extract<PaymentPlace, { kind: "REFUSE" }>, audit: BillingAudit): BillingRefusal {
  audit("billing.country.refused", { code: place.code, country: place.declaredCountry, ipCountry: place.ipCountry });
  return new BillingRefusal(403, paymentRefusalCode(place.code));
}

export type PaymentRegionDecision =
  | Readonly<{ kind: "ALLOW" }>
  | Readonly<{ kind: "REFUSE"; code: "REGION_PAYMENT_UNAVAILABLE" | "REGION_TERMS_EXCLUDED"; region: PaymentRegionId }>
  | Readonly<{ kind: "POSTCODE_INVALID" }>;

const REGION_ALLOW: PaymentRegionDecision = Object.freeze({ kind: "ALLOW" });
const REGION_POSTCODE_INVALID: PaymentRegionDecision = Object.freeze({ kind: "POSTCODE_INVALID" });

/**
 * Payment region blocks (spec 2026-10-20 §6, §8): may a buyer at this billing address pay? A region refuses when its
 * rule says `pay: false` for all buyers, or for business buyers and the location has a company; `pay: true` is open,
 * like no rule. Preflight ruling R1's order: a refusing region among the address's regions refuses, even when the
 * postal code doesn't fit (several: one the Terms exclude first, then the first in sorted order); else a postal code
 * that doesn't fit is sent back for correction when `postcodeMustFit`, and only in a country the policy closes
 * somewhere (where it could hide a closed region); else ALLOW. A region whose rule's reason is TERMS_EXCLUDED
 * (Tennessee and Mississippi, Terms §2 and Annex A.2) refuses with its own code, REGION_TERMS_EXCLUDED (the owner's choice of
 * 3 November 2026); every other closed region with REGION_PAYMENT_UNAVAILABLE.
 */
export function decidePaymentRegion(input: Readonly<{
  policy: CountryPolicy;
  location: Readonly<{ country: string; postalCode: string | null; region: string | null; company: unknown | null }>;
  postcodeMustFit: boolean;
}>): PaymentRegionDecision {
  const { policy, location } = input;
  const geography = paymentRegionsOf(location);
  const refusing = [...geography.regions].sort().flatMap((region) => {
    const rule = regionRule(policy, region);
    return rule !== null && !rule.pay && (rule.buyers === "all" || location.company !== null) ? [{ region, rule }] : [];
  });
  const refused = refusing.find(({ rule }) => rule.reason === "TERMS_EXCLUDED") ?? refusing[0];
  if (refused !== undefined) {
    const code = refused.rule.reason === "TERMS_EXCLUDED" ? "REGION_TERMS_EXCLUDED" : "REGION_PAYMENT_UNAVAILABLE";
    return Object.freeze({ kind: "REFUSE", code, region: refused.region });
  }
  const prefix = `${location.country.trim().toUpperCase()}-`;
  const closesInCountry = Object.entries(policy.regions).some(([region, rule]) => !rule.pay && region.startsWith(prefix));
  return geography.kind === "POSTCODE_INVALID" && input.postcodeMustFit && closesInCountry
    ? REGION_POSTCODE_INVALID : REGION_ALLOW;
}

/**
 * One content-free audit line (the code, the country and the region id; never the postal code, the address or the
 * typed region), then the 403.
 */
export function regionRefusal(
  decision: Extract<PaymentRegionDecision, { kind: "REFUSE" }>, country: string, audit: BillingAudit
): BillingRefusal {
  audit("billing.region.refused", { code: decision.code, country, region: decision.region });
  return new BillingRefusal(403, decision.code);
}
