import { randomUUID } from "node:crypto";
import { computeWindows, invoiceIssuerFor, type SubscriptionState, type TaxEngine } from "@debateai/billing-core";
import { e164Phone, isRomanianInvoiceLocality, postcodeOptional } from "@debateai/contract";
import type { BillingRepository, QuoteRow } from "@debateai/db";
import type { GeoLookup } from "@debateai/geo";
import { TypedDomainError } from "@debateai/kernel";
import {
  planById,
  planNetPrice,
  priceCurrencyFor,
  type BillingPlans,
  type BillingPolicy,
  type CountryPolicy,
  type PlanId
} from "@debateai/register";
import type { AccountCountryPort } from "./account-country.js";
import type { BillingAudit } from "./audit.js";
import { isThisPaymentSystem } from "./outbox.js";
import { decidePaymentPlace, decidePaymentRegion, placeRefusal, regionRefusal } from "./place.js";
import { sealQuoteLocation, taxLocationOf, type QuoteLocation } from "./records.js";
import { BillingRefusal } from "./refusal.js";

/** The statuses of a paid plan still running: the plan's features are on, paused, or kept while a payment is retried. */
export const LIVE_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set(["ACTIVE", "PAST_DUE", "SUSPENDED"]);

/**
 * Whether this plan stops its owner from buying a new one: a live plan of this payment system does (one live plan per
 * owner; it is changed in Settings instead). A live plan of another payment system does not: it can never be renewed,
 * upgraded or changed here, so a new purchase replaces it once its first payment is made (`createInitialSettlement`).
 */
export function blocksNewPurchase(
  state: Pick<SubscriptionState, "status" | "paymentProvider" | "paymentEnvironment">, environment: "sandbox" | "live"
): boolean {
  return LIVE_SUBSCRIPTION_STATUSES.has(state.status) && isThisPaymentSystem(state, environment);
}

export type QuoteInput = Readonly<{
  ownerRef: string;
  ip: string;
  planId: Exclude<PlanId, "FREE">;
  /** Null: the account's sign-up country, else the connection's. */
  country: string | null;
  /** Older pages' single name; ignored when both firstName and lastName are given. */
  name: string | null;
  /** Spec 2026-10-05 §2.6.1: NETOPIA's cardholder (names, phone as typed, street). */
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  street: string | null;
  region: string | null;
  postalCode: string | null;
  city: string | null;
  company: Readonly<{ name: string; vatId: string; address: string }> | null;
  now: Date;
}>;

export type QuoteResult = Readonly<{
  quote: QuoteRow;
  declaredCountry: string;
  countryConfirmNeeded: boolean;
  ipCountry: string;
  addressRequired: boolean;
  renewsOn: Date;
  withdrawalDays: number | null;
}>;

export interface QuoteServicePort {
  create(input: QuoteInput): Promise<QuoteResult>;
}

/**
 * For a ROUTE only (the quote here, D6b's P12 quotes through P11a's `quoteTax`): TAX_SERVICE_UNAVAILABLE / _REFUSED
 * (P4) become the one 503 "try again in a minute", the only answer a person can act on; anything else is a bug. The
 * renewal path never collapses them (P11a's `quoteTaxAt`): a refusal there is an operator alarm, not an outage.
 */
export function taxServiceRefusal(error: unknown): BillingRefusal | null {
  return error instanceof TypedDomainError
    && (error.code === "TAX_SERVICE_UNAVAILABLE" || error.code === "TAX_SERVICE_REFUSED")
    ? new BillingRefusal(503, "TAX_SERVICE_UNAVAILABLE") : null;
}

/**
 * The content-free detail of P4's TAX_SERVICE_REFUSED (Quaderno's status, as `QUADERNO_HTTP_401`), for an audit line;
 * anything else reads `UNKNOWN`.
 */
export function taxRefusalDetail(error: unknown): string {
  return error instanceof TypedDomainError && /^QUADERNO_[A-Z0-9_]{1,48}$/.test(error.message) ? error.message : "UNKNOWN";
}

/** A31 (h), R-15: the countries whose region the invoice and the tax need (state, province, county). */
const REGION_COUNTRIES: ReadonlySet<string> = new Set(["US", "CA", "RO"]);

/**
 * Spec 2026-10-05 §2.6.1: NETOPIA needs the full cardholder on every payment: names, phone, street, city, the postal code
 * (optional only for `postcodeOptional`'s list) and the region in the US, Canada and Romania. R-15 / P2-M15 still hold
 * for a Romanian invoice. The checkout's 422 BILLING_ADDRESS_REQUIRED holds a crafted request to the same rule.
 */
export function addressRequired(location: QuoteLocation, taxCountry: string, policy: BillingPolicy): boolean {
  if (location.firstName === null || location.lastName === null || location.phone === null) return true;
  if (location.street === null || location.city === null) return true;
  if (location.postalCode === null && !postcodeOptional(location.country)) return true;
  if (REGION_COUNTRIES.has(location.country) && location.region === null) return true;
  if (invoiceIssuerFor(taxCountry, policy.invoiceIssuerRules) !== "SMARTBILL") return false;
  const name = location.company?.name ?? location.name;
  return name === null || location.region === null || !isRomanianInvoiceLocality(location.region, location.city);
}

export class QuoteService implements QuoteServicePort {
  constructor(private readonly deps: Readonly<{
    repository: Pick<BillingRepository, "withTransaction" | "insertQuote" | "subscriptionsForOwner" | "ownerErasurePending">;
    /** The NETOPIA environment this API pays in: only a live plan of this payment system refuses a new purchase. */
    paymentEnvironment: "sandbox" | "live";
    tax: Pick<TaxEngine, "quote" | "validateTaxId">;
    geo: GeoLookup;
    countryPolicy: CountryPolicy;
    policy: BillingPolicy;
    plans: BillingPlans;
    recordsKey: Buffer;
    audit: BillingAudit;
    /** The sign-up country of the request's account; absent: the connection's. */
    accountCountry?: AccountCountryPort;
  }>) {}

  private refused(refusal: BillingRefusal): BillingRefusal {
    this.deps.audit("billing.quote.refused", { code: refusal.code });
    return refusal;
  }

  /**
   * The person always gets the one 503 (`taxServiceRefusal`). P2-M27: the audit line names what really happened, so a
   * wrong or revoked Quaderno key (TAX_SERVICE_REFUSED, with P4's detail) is never read as an outage, as the
   * renewal's `billing.renewal.tax_refused` line does.
   */
  private taxCall<T>(call: Promise<T>): Promise<T> {
    return call.catch((error: unknown) => {
      const refusal = taxServiceRefusal(error);
      if (refusal === null) throw error;
      if (error instanceof TypedDomainError && error.code === "TAX_SERVICE_REFUSED") {
        this.deps.audit("billing.quote.refused", { code: "TAX_SERVICE_REFUSED", reason: taxRefusalDetail(error) });
        throw refusal;
      }
      throw this.refused(refusal);
    });
  }

  async create(input: QuoteInput): Promise<QuoteResult> {
    // P15: an account being erased takes no new money (the person stays signed in for the 7-day grace).
    if (await this.deps.repository.ownerErasurePending(input.ownerRef)) {
      throw this.refused(new BillingRefusal(409, "ACCOUNT_ERASURE_PENDING"));
    }
    const subscriptions = await this.deps.repository.subscriptionsForOwner(input.ownerRef);
    if (subscriptions.some((state) => blocksNewPurchase(state, this.deps.paymentEnvironment))) {
      throw this.refused(new BillingRefusal(409, "ALREADY_SUBSCRIBED"));
    }
    const plan = planById(this.deps.plans, input.planId);
    // The pricing page's first quote names no country: it starts from the one the account chose at sign-up. A read that
    // fails is the same 503 "try again in a minute" as the tax service's, never a guess from the connection (no quote
    // is stored); only a clean "no sign-up country" falls back to the connection.
    let declaredCountry = input.country;
    if (declaredCountry === null && this.deps.accountCountry !== undefined) {
      try {
        declaredCountry = await this.deps.accountCountry.read(input.ownerRef);
      } catch {
        this.deps.audit("billing.quote.refused", { code: "TAX_SERVICE_UNAVAILABLE", reason: "ACCOUNT_COUNTRY_UNREADABLE" });
        throw new BillingRefusal(503, "TAX_SERVICE_UNAVAILABLE");
      }
    }
    const place = decidePaymentPlace({
      geo: this.deps.geo, policy: this.deps.countryPolicy, ip: input.ip, declaredCountry
    });
    if (place.kind === "REFUSE") throw this.refused(placeRefusal(place, this.deps.audit));
    // Payment region blocks (spec 2026-10-20 §8): the pricing page's first quote has no address, so nothing to check;
    // checkout start checks the full address again.
    if (input.postalCode !== null || input.region !== null) {
      const region = decidePaymentRegion({
        policy: this.deps.countryPolicy, postcodeMustFit: true, location: {
          country: place.declaredCountry, postalCode: input.postalCode, region: input.region, company: input.company
        }
      });
      if (region.kind === "REFUSE") throw this.refused(regionRefusal(region, place.declaredCountry, this.deps.audit));
      if (region.kind === "POSTCODE_INVALID") throw this.refused(new BillingRefusal(422, "BILLING_POSTCODE_INVALID"));
    }
    // Spec 2026-10-05 §2.6.1: the server keeps the phone as E.164; a number it cannot read is refused, never guessed.
    const phone = input.phone === null ? null : e164Phone(input.phone);
    if (input.phone !== null && phone === null) throw this.refused(new BillingRefusal(422, "BILLING_PHONE_INVALID"));
    let taxId: string | null = null;
    let company: QuoteLocation["company"] = null;
    if (input.company !== null) {
      const check = await this.taxCall(this.deps.tax.validateTaxId(place.declaredCountry, input.company.vatId));
      if (!check.valid) throw this.refused(new BillingRefusal(422, "TAX_ID_INVALID"));
      taxId = input.company.vatId;
      company = Object.freeze({ ...input.company, vatValidated: true });
    }
    // Spec §2.5.3: `name` is "first + last" for the invoice issuers (R-15 reads it unchanged).
    const name = input.firstName !== null && input.lastName !== null ? `${input.firstName} ${input.lastName}` : input.name;
    const validated: QuoteLocation = Object.freeze({
      name, firstName: input.firstName, lastName: input.lastName, phone, country: place.declaredCountry,
      region: input.region, postalCode: input.postalCode, city: input.city, street: input.street,
      ip: input.ip === "unknown" ? null : input.ip, ipCountry: place.ipCountry, company
    });
    // Spec 2026-10-05 §2.16.1: the tax location's country picks the currency, and the plan's price in it.
    const currency = priceCurrencyFor(this.deps.plans, validated.country);
    const netMicros = planNetPrice(plan, currency);
    const taxQuote = await this.taxCall(this.deps.tax.quote({
      netMicros, currency, location: taxLocationOf(validated), taxId, taxCode: this.deps.policy.taxCode, date: input.now
    }));
    // The tax is the plan's net in that currency, for a country of that currency, or the quote is not ours to sell.
    if (taxQuote.netMicros !== netMicros || priceCurrencyFor(this.deps.plans, taxQuote.taxCountry) !== currency) {
      throw this.refused(new BillingRefusal(503, "TAX_SERVICE_UNAVAILABLE"));
    }
    const quoteId = randomUUID();
    const sealed = sealQuoteLocation(this.deps.recordsKey, quoteId, validated);
    const quote: QuoteRow = Object.freeze({
      quoteId, ownerRef: input.ownerRef, planId: input.planId, kind: "SUBSCRIBE",
      netMicros: taxQuote.netMicros, taxMicros: taxQuote.taxMicros, totalMicros: taxQuote.totalMicros,
      taxCountry: taxQuote.taxCountry, taxRegion: taxQuote.taxRegion, taxRateBasisPoints: taxQuote.taxRateBasisPoints,
      taxStatus: taxQuote.status, taxName: taxQuote.taxName, quadernoRef: taxQuote.reference,
      expiresAt: new Date(input.now.getTime() + this.deps.policy.quoteTtlSeconds * 1_000), createdAt: input.now,
      locationCiphertext: sealed.ciphertext, keyId: sealed.keyId,
      // R-31: only an UPGRADE quote carries a recurring total different from its amount due (P12c).
      recurringTotalMicros: null, currency
    });
    await this.deps.repository.withTransaction((client) => this.deps.repository.insertQuote(client, quote));
    return Object.freeze({
      quote,
      declaredCountry: place.declaredCountry,
      countryConfirmNeeded: place.kind === "CONFIRM_COUNTRY",
      ipCountry: place.ipCountry,
      addressRequired: addressRequired(validated, taxQuote.taxCountry, this.deps.policy),
      renewsOn: computeWindows(input.now, input.now).month.end,
      withdrawalDays: this.deps.policy.withdrawalCountries.includes(taxQuote.taxCountry) ? this.deps.policy.withdrawalDays : null
    });
  }
}
