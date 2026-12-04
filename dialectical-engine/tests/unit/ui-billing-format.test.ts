import { describe, expect, it } from "vitest";
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import {
  allowanceText,
  countryName,
  debatesText,
  formatLongDate,
  formatMoney,
  placeClosedForPayment,
  planName,
  purchaseNotice,
  renewDayLabel,
  sizeWorkText,
  taxInPrice,
  taxLabel
} from "../../apps/ui/lib/billing/format.js";
import { isBillingPlanId, isPaidPlanId } from "../../apps/ui/lib/billing/plans.js";

describe("P18 billing formatting helpers", () => {
  it("shows a decimal price in its currency in the reader's locale and leaves anything else untouched", () => {
    expect(formatMoney("en", "20.00", "USD")).toBe("$20.00");
    expect(formatMoney("de", "20.00", "USD")).toMatch(/^20,00\s\$$/u);
    expect(formatMoney("en", "20", "USD")).toBe("20");
  });

  it("takes the tax out of a total in whole cents, and gives nothing for a price it cannot split", () => {
    expect(taxInPrice("24.20", "20.00")).toBe("4.20");
    expect(taxInPrice("121.00", "100.00")).toBe("21.00");
    // 53.13 - 50.00 is 3.1300000000000026 in floats; whole cents keep it exact.
    expect(taxInPrice("53.13", "50.00")).toBe("3.13");
    expect(taxInPrice("20.05", "20.00")).toBe("0.05");
    expect(taxInPrice("20.00", "20.00")).toBe("0.00");
    expect(taxInPrice("19.99", "20.00")).toBeNull();
    expect(taxInPrice("24.2", "20.00")).toBeNull();
    expect(taxInPrice("24.20", "twenty")).toBeNull();
  });

  it("names plans from the catalogue and words the quota as a multiple, never as credit", () => {
    expect(planName(billingEnglish, "PRO")).toBe("Pro");
    expect(allowanceText(billingEnglish, "en", "FREE", "0.04")).toBe("A small monthly quota");
    expect(allowanceText(billingEnglish, "en", "PLUS", "1")).toBe("The Plus quota");
    expect(allowanceText(billingEnglish, "en", "PRO", "3")).toBe("3× the Plus quota");
    expect(allowanceText(billingEnglish, "en", "MAX", "15")).toBe("15× the Plus quota");
  });

  it("words a plan's size on the plans page as the debates that fit in a month, a larger size by its multiple of Plus", () => {
    expect(debatesText(billingEnglish, "en", "FREE", "0.04")).toBe("About 5 quick debates a month");
    expect(debatesText(billingEnglish, "en", "PLUS", "1")).toBe("About 12 researched debates a month");
    expect(debatesText(billingEnglish, "en", "PRO", "3")).toBe("About 36 researched debates a month");
    expect(debatesText(billingEnglish, "en", "MAX", "15")).toBe("About 180 researched debates a month");
    // A size the page cannot read keeps the multiple's words, never a made-up count.
    expect(debatesText(billingEnglish, "en", "PRO", "many")).toBe(allowanceText(billingEnglish, "en", "PRO", "many"));
  });

  it("compares a paid month with a Free month by a multiple it surely exceeds, and says how many debates fit in a day", () => {
    // Free is written rounded down to a hundredth of Plus: 0.04 may be nearly 0.05, so Plus is more than 20 times it.
    expect(sizeWorkText(billingEnglish, "en", "1", "0.04")).toBe("More than 20 times the AI work of a Free month. About 2 on any one day.");
    expect(sizeWorkText(billingEnglish, "en", "3", "0.04")).toBe("More than 60 times the AI work of a Free month. About 6 on any one day.");
    expect(sizeWorkText(billingEnglish, "en", "15", "0.04")).toBe("More than 300 times the AI work of a Free month. About 30 on any one day.");
    // With no Free plan in the answer there is nothing to compare with; a size under half of Plus fits no whole debate a day.
    expect(sizeWorkText(billingEnglish, "en", "1", null)).toBe("About 2 on any one day.");
    expect(sizeWorkText(billingEnglish, "en", "0.4", null)).toBeNull();
  });

  it("builds the tax label from its parts, the amount first as spec §1.3 shows it, and handles the untaxed cases", () => {
    expect(taxLabel(billingEnglish, "en", { status: "TAXABLE", taxAmount: "4.20", currency: "USD", taxName: "VAT", rateBasisPoints: 2100, country: "RO" }))
      .toBe("$4.20 VAT (21%, Romania)");
    expect(taxLabel(billingEnglish, "en", { status: "TAXABLE", taxAmount: "1.77", currency: "USD", taxName: "Sales tax", rateBasisPoints: 887, country: "US" }))
      .toBe("$1.77 Sales tax (8.87%, United States)");
    // P8b's tax_rate_bp may be fractional: New York's 8.875 % is 887.5 basis points.
    expect(taxLabel(billingEnglish, "en", { status: "TAXABLE", taxAmount: "1.78", currency: "USD", taxName: "Sales tax", rateBasisPoints: 887.5, country: "US" }))
      .toBe("$1.78 Sales tax (8.875%, United States)");
    expect(taxLabel(billingEnglish, "en", { status: "REVERSE_CHARGE", taxAmount: "0.00", currency: "USD", taxName: "VAT", rateBasisPoints: 0, country: "DE" }))
      .toBe("VAT reverse charge");
    expect(taxLabel(billingEnglish, "en", { status: "NOT_REGISTERED", taxAmount: "0.00", currency: "USD", taxName: "", rateBasisPoints: 0, country: "AU" }))
      .toBe("no tax");
  });

  it("says the renewal day as an English ordinal and as a number elsewhere", () => {
    expect(renewDayLabel("en", "2026-10-01T00:00:00.000Z")).toBe("1st");
    expect(renewDayLabel("en", "2026-10-22T00:00:00.000Z")).toBe("22nd");
    expect(renewDayLabel("en", "2026-10-23T00:00:00.000Z")).toBe("23rd");
    expect(renewDayLabel("en", "2026-10-29T00:00:00.000Z")).toBe("29th");
    expect(renewDayLabel("de", "2026-10-29T00:00:00.000Z")).toBe("29");
  });

  it("keeps the English ordinal for a reader who chose United States or United Kingdom English", () => {
    // The checkout's "Renews on the 29th of each month" read "the 29 of each month" for these readers.
    for (const english of ["en-US", "en-GB"]) {
      expect(renewDayLabel(english, "2026-10-01T00:00:00.000Z")).toBe("1st");
      expect(renewDayLabel(english, "2026-10-22T00:00:00.000Z")).toBe("22nd");
      expect(renewDayLabel(english, "2026-10-29T00:00:00.000Z")).toBe("29th");
    }
  });

  it("names countries and long dates in the reader's language", () => {
    expect(countryName("en", "RO")).toBe("Romania");
    expect(countryName("de", "RO")).toBe("Rumänien");
    // Day first for every English reader (owner's answer to question 5, 5 Nov 2026).
    for (const english of ["en", "en-US", "en-GB"]) expect(formatLongDate(english, "2026-10-29T23:30:00.000Z")).toBe("29 October 2026");
  });

  it("knows the four plan ids and which are paid", () => {
    expect(["FREE", "PLUS", "PRO", "MAX", "GOLD"].map(isBillingPlanId)).toEqual([true, true, true, true, false]);
    expect(["FREE", "PLUS", "PRO", "MAX"].map(isPaidPlanId)).toEqual([false, true, true, true]);
  });

  it("says in one sentence why the paid plans cannot be bought, and whether it stands in place of the price or only of the button", () => {
    const place = (country: string | null) => ({ country, postal_code: null, status: "PRICED" as const });
    expect(purchaseNotice(billingEnglish, "en", { purchase: "COUNTRY_CLOSED", place: place("KR") })).toEqual({
      closed: true, text: "Paid plans aren't available in South Korea yet. You can keep using the Free plan."
    });
    expect(purchaseNotice(billingEnglish, "de", { purchase: "COUNTRY_CLOSED", place: place("MD") })?.text).toContain("Moldau");
    // Only a hand-made answer names no country: the checkout's own sentence, with no country in it.
    expect(purchaseNotice(billingEnglish, "en", { purchase: "COUNTRY_CLOSED", place: place(null) }))
      .toEqual({ closed: true, text: billingEnglish["billing.checkout.countryUnavailable"] });
    expect(purchaseNotice(billingEnglish, "en", { purchase: "REGION_CLOSED", place: place("US") }))
      .toEqual({ closed: true, text: billingEnglish["billing.checkout.regionUnavailable"] });
    expect(purchaseNotice(billingEnglish, "en", { purchase: "REGION_TERMS_EXCLUDED", place: place("US") }))
      .toEqual({ closed: true, text: billingEnglish["billing.checkout.regionTermsExcluded"] });
    expect(purchaseNotice(billingEnglish, "en", { purchase: "INVITED_ONLY", place: place("DE") }))
      .toEqual({ closed: false, text: billingEnglish["billing.checkout.invitedBuyersOnly"] });
    // OPEN, and an answer that says nothing, change nothing.
    expect(purchaseNotice(billingEnglish, "en", { purchase: "OPEN", place: place("DE") })).toBeNull();
    expect(purchaseNotice(billingEnglish, "en", { place: place("DE") })).toBeNull();
    expect([undefined, "OPEN", "INVITED_ONLY", "COUNTRY_CLOSED", "REGION_CLOSED", "REGION_TERMS_EXCLUDED"].map((purchase) =>
      placeClosedForPayment(purchase as Parameters<typeof placeClosedForPayment>[0]))).toEqual([false, false, false, true, true, true]);
  });
});
