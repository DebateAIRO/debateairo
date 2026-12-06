import type { BillingCurrency, BillingPlansPlace, BillingPlansResponse, BillingPlansTax } from "@debateai/contract";
import { formatDate, formatNumber, isEnglishLocale, t, type MessageCatalog } from "../i18n/translate.js";
import type { BillingPlanId } from "./plans.js";
import { debatesADay, debatesAMonth, workTimesFreeMonth } from "./planWork.js";

const DECIMAL_PRICE = /^\d{1,9}\.\d{2}$/;

/** Whether the plans list's place and account can buy (the contract's `purchase`). */
export type BillingPlansPurchase = NonNullable<BillingPlansResponse["purchase"]>;

/** The place the plans list prices for is closed for payment: no paid price is shown there, only that it is closed. */
export function placeClosedForPayment(purchase: BillingPlansPurchase | undefined): boolean {
  return purchase === "COUNTRY_CLOSED" || purchase === "REGION_CLOSED" || purchase === "REGION_TERMS_EXCLUDED";
}

/**
 * A decimal the API sends ("24.20") in the currency it is in (spec 2026-10-05 §2.16.5), in the reader's locale;
 * display only, never arithmetic. Anything else is shown as it came.
 */
export function formatMoney(locale: string, decimal: string, currency: BillingCurrency): string {
  return DECIMAL_PRICE.test(decimal)
    ? formatNumber(locale, Number(decimal), { style: "currency", currency })
    : decimal;
}

/**
 * The tax inside a price the API sent with its net ("24.20" and "20.00" give "4.20"), counted in whole cents so no
 * float rounding can show; null when either is not a plain decimal price or the total is below the net.
 */
export function taxInPrice(total: string, net: string): string | null {
  if (!DECIMAL_PRICE.test(total) || !DECIMAL_PRICE.test(net)) return null;
  const cents = (decimal: string): number => Number(decimal.replace(".", ""));
  const tax = cents(total) - cents(net);
  return tax < 0 ? null : `${Math.trunc(tax / 100)}.${String(tax % 100).padStart(2, "0")}`;
}

/** No cents when the price has none ("100.00" as 100), two when it has ("52.50"). */
const wholeDigits = (decimal: string): Intl.NumberFormatOptions => {
  const digits = decimal.endsWith(".00") ? 0 : 2;
  return { minimumFractionDigits: digits, maximumFractionDigits: digits };
};

/**
 * A price in a plan's tile (owner, 6 Dec 2026): as formatMoney, without the cents when there are none ("RON 100",
 * "RON 302.50"). Anything that is not a plain decimal price is shown as it came.
 */
export function formatPlanMoney(locale: string, decimal: string, currency: BillingCurrency): string {
  return DECIMAL_PRICE.test(decimal)
    ? formatNumber(locale, Number(decimal), { style: "currency", currency, ...wholeDigits(decimal) })
    : decimal;
}

/**
 * A paid size's figure where the place adds tax (owner, 6 Dec 2026: "RON 100 + 21 a month", the total in the line
 * under it): our price and the tax in one amount, the tax written as a bare number right after our price's own number,
 * so the currency stays where the reader's language puts it ("RON 100 + 21", "100 + 21 RON", "€20 + 3.80"). Null when
 * either is not a plain decimal price.
 */
export function formatNetPlusTax(locale: string, net: string, tax: string, currency: BillingCurrency): string | null {
  if (!DECIMAL_PRICE.test(net) || !DECIMAL_PRICE.test(tax)) return null;
  const options: Intl.NumberFormatOptions = { style: "currency", currency, ...wholeDigits(net) };
  let parts: Intl.NumberFormatPart[];
  try {
    parts = new Intl.NumberFormat(locale, options).formatToParts(Number(net));
  } catch {
    parts = new Intl.NumberFormat("en", options).formatToParts(Number(net));
  }
  const numeric = new Set<string>(["integer", "group", "decimal", "fraction"]);
  let last = -1;
  parts.forEach((part, index) => { if (numeric.has(part.type)) last = index; });
  if (last < 0) return null;
  const head = parts.slice(0, last + 1).map((part) => part.value).join("");
  const tail = parts.slice(last + 1).map((part) => part.value).join("");
  return `${head} + ${formatNumber(locale, Number(tax), wholeDigits(tax))}${tail}`;
}

/**
 * Terms §12: how a plans list's prices stand toward tax. INCLUDED: the place's tax is in the total (a card shows that
 * total, and under it our price and that tax apart); NONE: that place adds none, so they are final; UNPRICED: no place's
 * tax is known yet (no country, a US or Canadian postal code still needed, or the tax service not answering), so no
 * price is shown at all, never one before tax. `== null`: an answer without the fields (only a hand-made one: the
 * contract client requires them) is UNPRICED.
 */
export type PricedTax = "INCLUDED" | "NONE" | "UNPRICED";

export function pricedTax(
  answer: Readonly<{ place?: BillingPlansPlace | null; tax?: BillingPlansTax | null }> | null | undefined
): PricedTax {
  const tax = answer?.tax;
  if (answer?.place?.status !== "PRICED" || tax == null) return "UNPRICED";
  return tax.tax_status === "TAXABLE" && tax.tax_rate_bp > 0 ? "INCLUDED" : "NONE";
}

/** The sentence a card shows in place of a price its place cannot be given yet (Terms §12: never a price before tax). */
export function unpricedReason(status: BillingPlansPlace["status"] | undefined): string {
  switch (status) {
    case "COUNTRY_NEEDED": return "billing.pricing.chooseCountry";
    case "POSTAL_CODE_NEEDED": return "billing.pricing.enterPostalCode";
    case "POSTAL_CODE_INVALID": return "billing.checkout.postalCodeInvalid";
    default: return "billing.pricing.unavailable";
  }
}

/**
 * The one sentence a paid plan card shows when the plans cannot be bought, as the plans list's `purchase` says. `closed`
 * (placeClosedForPayment): the sentence stands in place of the price, its tax note and the choose button;
 * otherwise (the account is not invited to buy) the price stays and the sentence stands in place of the button only.
 * null for OPEN and for an answer that says nothing: the cards show as before.
 */
export function purchaseNotice(
  catalog: MessageCatalog, locale: string,
  answer: Readonly<{ purchase?: BillingPlansPurchase | undefined; place?: BillingPlansPlace | null }>
): Readonly<{ closed: boolean; text: string }> | null {
  switch (answer.purchase) {
    case "COUNTRY_CLOSED": {
      const country = answer.place?.country;
      // The API says this only with a country; a hand-made answer without one still names no price.
      return {
        closed: true,
        text: country == null ? t(catalog, "billing.checkout.countryUnavailable")
          : t(catalog, "billing.pricing.countryClosed", { country: countryName(locale, country) })
      };
    }
    case "REGION_CLOSED": return { closed: true, text: t(catalog, "billing.checkout.regionUnavailable") };
    case "REGION_TERMS_EXCLUDED": return { closed: true, text: t(catalog, "billing.checkout.regionTermsExcluded") };
    case "INVITED_ONLY": return { closed: false, text: t(catalog, "billing.checkout.invitedBuyersOnly") };
    default: return null;
  }
}

export function planName(catalog: MessageCatalog, planId: BillingPlanId): string {
  return t(catalog, `billing.plans.${planId}.name`);
}

/**
 * A plan's size as the plans page says it: about how many debates fit in a month ("About 12 researched debates a
 * month"; Free's are "quick": no web search). Falls back to the multiple of Plus when the plan's size cannot be read.
 */
export function debatesText(catalog: MessageCatalog, locale: string, planId: BillingPlanId, ratio: string): string {
  const count = debatesAMonth(planId, ratio);
  if (count === null) return allowanceText(catalog, locale, planId, ratio);
  return t(catalog, planId === "FREE" ? "billing.pricing.debatesFree" : "billing.pricing.debatesPaid", { count: formatNumber(locale, count) });
}

/**
 * The small line under a paid size's debates: how its month compares with a Free month, and how many debates fit in one
 * day. Either part is left out when it cannot be worked out; null when both are.
 */
export function sizeWorkText(catalog: MessageCatalog, locale: string, ratio: string, freeRatio: string | null | undefined): string | null {
  const times = workTimesFreeMonth(ratio, freeRatio);
  const aDay = debatesADay(ratio);
  const parts = [
    times === null ? null : t(catalog, "billing.pricing.workVsFree", { times: formatNumber(locale, times) }),
    aDay === null ? null : t(catalog, "billing.pricing.debatesADay", { count: formatNumber(locale, aDay) })
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(" ");
}

/** "3× the Plus allowance": the allowance as a multiple, never as dollars of credit (spec §1.2, §2.5.3). */
export function allowanceText(catalog: MessageCatalog, locale: string, planId: BillingPlanId, ratio: string): string {
  if (planId === "FREE") return t(catalog, "billing.pricing.allowanceFree");
  if (ratio === "1") return t(catalog, "billing.pricing.allowancePlus");
  return t(catalog, "billing.pricing.allowance", { ratio: formatNumber(locale, Number(ratio)) });
}

export function countryName(locale: string, iso2: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(iso2) ?? iso2;
  } catch {
    return iso2;
  }
}

export function formatLongDate(locale: string, iso: string): string {
  return formatDate(locale, iso, { dateStyle: "long", timeZone: "UTC" });
}

const ENGLISH_ORDINAL_SUFFIX: Readonly<Record<Intl.LDMLPluralRule, string>> = Object.freeze({
  zero: "th", one: "st", two: "nd", few: "rd", many: "th", other: "th"
});

/** B1's {day}: "29th" in every English (plain, United States, United Kingdom), the bare number elsewhere (the translations word around it). */
export function renewDayLabel(locale: string, iso: string): string {
  const day = new Date(iso).getUTCDate();
  if (!isEnglishLocale(locale)) return formatNumber(locale, day);
  return `${day}${ENGLISH_ORDINAL_SUFFIX[new Intl.PluralRules("en", { type: "ordinal" }).select(day)]}`;
}

export type TaxLabelParts = Readonly<{
  status: "TAXABLE" | "NON_TAXABLE" | "NOT_REGISTERED" | "REVERSE_CHARGE";
  /** The quote's `tax`, a decimal ("4.20"): the amount, shown before the rate as spec §1.3 does. */
  taxAmount: string;
  /** The quote's currency. */
  currency: BillingCurrency;
  taxName: string;
  rateBasisPoints: number;
  country: string;
}>;

/** "€3.80 VAT (19%, Germany)", built in the reader's locale from the quote's parts (spec §1.3, §2.5.3). */
export function taxLabel(catalog: MessageCatalog, locale: string, parts: TaxLabelParts): string {
  if (parts.status === "REVERSE_CHARGE") return t(catalog, "billing.checkout.taxReverseCharge");
  if (parts.status !== "TAXABLE" || parts.rateBasisPoints === 0) return t(catalog, "billing.checkout.noTax");
  return t(catalog, "billing.checkout.taxLabel", {
    tax: formatMoney(locale, parts.taxAmount, parts.currency),
    taxName: parts.taxName,
    // P8b/P12c: basis points may carry a half (887.5 = 8.875 %), so three decimals are kept.
    rate: formatNumber(locale, parts.rateBasisPoints / 100, { maximumFractionDigits: 3 }),
    country: countryName(locale, parts.country)
  });
}
