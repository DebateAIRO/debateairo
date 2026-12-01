import type { JSX } from "react";
import type { BillingCurrency, BillingPlansPlace, BillingPlansTax } from "@debateai/contract";
import { SERVED_REGION_COUNTRY_CODES, regionCountryName } from "@debateai/kernel";
import type { PricingPlan } from "@/components/billing/PricingCards";
import { countryName, debatesText, formatMoney, planName, pricedTax, sizeWorkText, taxInPrice, unpricedReason, type PricedTax } from "@/lib/billing/format";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import { LandingPlaceForm } from "./LandingPlaceForm";

/*
 * The plans (build/landing/gen.js, Plans): the paid plan is one thing in three sizes, so it is one slab with a
 * size to pick; Free sits under it; the country the prices are for opens the tray. The prices are the plans list's own,
 * in the currency the place pays in (spec 2026-10-05 §2.16.1), and Terms §12 holds here as on the pricing page: a paid
 * price only as the total with the place's tax in it, with our price and that tax apart under it, never one before tax.
 * With no priced place the sizes show no figure and say what the price still needs. Shown only while billing is on and
 * the plans can be read.
 */
const PRICING_COPY: Readonly<Record<Exclude<PricedTax, "UNPRICED">, string>> = Object.freeze({
  INCLUDED: "home.pricingCopyTaxIncluded", NONE: "home.pricingCopyNoTax"
});

/** What the landing's plans need: the plans list's answer, read without a session, and the billing words. */
export type LandingPlanCards = Readonly<{
  catalog: MessageCatalog; locale: string; currency: BillingCurrency; place: BillingPlansPlace;
  tax: BillingPlansTax | null; plans: readonly PricingPlan[];
  /** The postal code as the visitor typed it, given back when it did not fit so they can correct it. */
  typedPostalCode?: string | undefined;
}>;

/** Where the place form sends the place, and where the nav's "Pricing" leads: these plans. */
export const PLANS_ID = "pricing";

/** One quota bar is one Plus quota; the meter has fifteen, and a size fills as many as its multiple. */
const METER_BARS = 15;
const meterFill = (ratio: string): number => {
  const value = Number(ratio);
  return Number.isFinite(value) ? Math.max(0, Math.min(METER_BARS, Math.round(value))) : 0;
};

/** A marker no catalogue sentence holds, to find where a sentence puts its amount. */
const AMOUNT = "\u0000";
/** "{price} a month" taken apart around its amount, as the design sets them: the amount large, the words under it. */
function perMonthWords(catalog: MessageCatalog): string {
  const [before = "", after = ""] = t(catalog, "billing.pricing.perMonth", { price: AMOUNT }).split(AMOUNT);
  return `${before.trim()} ${after.trim()}`.trim();
}

/**
 * The small line under a priced paid size (PricingCards' own rule): where the place adds tax, our price and that tax
 * apart, with the rate and the country; where it adds none, that no tax is added there; null for a total that cannot be
 * split (never one the API sends).
 */
function taxNote(
  catalog: MessageCatalog, locale: string, currency: BillingCurrency, tax: BillingPlansTax, included: boolean,
  total: string, net: string
): string | null {
  const country = countryName(locale, tax.country);
  if (!included) return t(catalog, "billing.pricing.noTaxAdded", { country });
  const taxAmount = taxInPrice(total, net);
  if (taxAmount === null) return null;
  const rate = formatNumber(locale, tax.tax_rate_bp / 100, { maximumFractionDigits: 3 });
  return t(catalog, "billing.pricing.priceWithTax", {
    price: formatMoney(locale, net, currency), tax: formatMoney(locale, taxAmount, currency), taxName: tax.tax_name,
    rate, country
  });
}

const TICK = (
  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6.4l2.3 2.3 4.7-5.2" pathLength={1} />
  </svg>
);

/** One amount in the design's roll box (the box rolls when the amount changes). */
const Roll = ({ text }: { text: string }): JSX.Element => <span className="roll"><span className="rollS"><span>{text}</span></span></span>;

export function LandingPricing({
  catalog,
  lowestPaidPrice,
  tax = "UNPRICED",
  billingOn = lowestPaidPrice !== null,
  testModeNote = null,
  plans = null
}: {
  /** The home words (the lede and the link under the plans) and the billing words the section prints. */
  catalog: MessageCatalog; lowestPaidPrice: string | null; tax?: PricedTax; billingOn?: boolean;
  /** The billing catalogue's test-mode note, translated by the page, while card payments run on NETOPIA's sandbox. */
  testModeNote?: string | null;
  /** The plans list's answer; none while the plans cannot be read (the section then names no price and links the page). */
  plans?: LandingPlanCards | null;
}): JSX.Element | null {
  // Nothing to sell while billing is off: no plans section (the closing says "Start free. No card needed.").
  if (!billingOn) return null;
  const lede = lowestPaidPrice === null || tax === "UNPRICED"
    ? t(catalog, "home.pricingCopyChoose")
    : t(catalog, PRICING_COPY[tax], { price: lowestPaidPrice });
  const shown = plans !== null && plans.plans.length > 0 ? plans : null;
  const paid = shown?.plans.filter((plan) => plan.plan_id !== "FREE") ?? [];
  // The size picked when the page arrives: the middle one, as the design draws it.
  const first = (paid.find((plan) => plan.plan_id === "PRO") ?? paid[0])?.plan_id.toLowerCase();
  return (
    <section className="sec plans" id={PLANS_ID} data-plan={first} data-landing-section="pricing" aria-labelledby="plans-title">
      <div className="inr">
        <header className="secHead" data-rv="1">
          <h2 id="plans-title">{t(catalog, "billing.pricing.title")}</h2>
          <p className="secLede plansLede"><span>{lede}</span></p>
        </header>
        {shown === null ? null : <PlansTray plans={shown} first={first ?? ""} />}
        <p className="curNote">{t(catalog, "billing.pricing.currencyNote")} <a href="/pricing">{t(catalog, "home.pricingLink")}</a></p>
        {testModeNote === null ? null : <p className="curNote" role="note">{testModeNote}</p>}
      </div>
    </section>
  );
}

/** The tray: the place the prices are for, the paid plan's three sizes on the slab, and Free under it. */
function PlansTray({ plans, first }: { plans: LandingPlanCards; first: string }): JSX.Element {
  const { catalog: billing, locale, currency, place } = plans;
  const priced = pricedTax({ place, tax: plans.tax });
  const free = plans.plans.find((plan) => plan.plan_id === "FREE") ?? null;
  const sizes = plans.plans.filter((plan) => plan.plan_id !== "FREE").map((plan) => {
    const name = planName(billing, plan.plan_id);
    const total = priced === "UNPRICED" || plans.tax == null ? null : plan.total_price ?? null;
    return {
      id: plan.plan_id.toLowerCase(), planId: plan.plan_id, name, bars: meterFill(plan.allowance_vs_plus),
      amount: total === null ? null : formatMoney(locale, total, currency),
      // With no priced place every size says what the price still needs; never a figure before tax.
      note: total === null || plans.tax == null
        ? (priced === "UNPRICED" ? t(billing, unpricedReason(place.status)) : null)
        : taxNote(billing, locale, currency, plans.tax, priced === "INCLUDED", total, plan.net_prices[currency]),
      quota: debatesText(billing, locale, plan.plan_id, plan.allowance_vs_plus),
      work: sizeWorkText(billing, locale, plan.allowance_vs_plus, free?.allowance_vs_plus)
    };
  });
  const perMonth = perMonthWords(billing);
  // The countries we serve, in the reader's language; the priced country too when it is not among them (a connection's).
  const listed: readonly string[] = SERVED_REGION_COUNTRY_CODES;
  const countries = (place.country === null || listed.includes(place.country) ? listed : [...listed, place.country])
    .map((code) => ({ code, label: regionCountryName(code, locale) }))
    .sort((left, right) => left.label.localeCompare(right.label, locale));
  const postalInvalid = place.status === "POSTAL_CODE_INVALID";
  return (
    <div className="tray" data-rv="1" data-landing-plans>
      <LandingPlaceForm
        // A new answer is a new place: the form starts from it, never from the last page's pick.
        key={`${place.country ?? ""} ${place.postal_code ?? ""} ${place.status}`}
        words={{
          country: t(billing, "billing.checkout.country"), postalCode: t(billing, "billing.checkout.postalCode"),
          postalCodeInvalid: t(billing, "billing.checkout.postalCodeInvalid"), showPrices: t(billing, "billing.pricing.showPrices")
        }}
        countries={countries} country={place.country}
        postalCode={place.postal_code ?? (postalInvalid ? plans.typedPostalCode ?? "" : "")} postalInvalid={postalInvalid}
        action={`/#${PLANS_ID}`}
      />
      {sizes.length === 0 ? null : (
        <div className="slab" data-pricing-cards>
          <div className="tiles" role="radiogroup" aria-label={t(billing, "billing.pricing.paidPlans")}>
            <span className="thumb" aria-hidden="true" />
            {sizes.map((size) => (
              <label key={size.id} className={`tile tile-${size.id}${size.amount === null ? " bare" : ""}`} data-plan={size.planId}>
                <input className="tileIn" type="radio" name="plan" id={`plan-${size.id}`} value={size.id} defaultChecked={size.id === first} />
                <span className="tName">{size.name}</span>
                <span className="tDot" aria-hidden="true">{TICK}</span>
                {size.amount === null ? null : (
                  <>
                    <span className="tAmt"><Roll text={size.amount} /></span>
                    <span className="tPer">{perMonth}</span>
                  </>
                )}
              </label>
            ))}
          </div>
          <div className="pStage">
            <div className="pSize">
              <div className="pvs">
                {sizes.map((size) => <p key={size.id} className={`pv pv-${size.id} pQ`}>{size.quota}</p>)}
              </div>
              <div className="pvs">
                {sizes.map((size) => <p key={size.id} className={`pv pv-${size.id} pWork`}>{size.work}</p>)}
              </div>
              <div className="pvs">
                {sizes.map((size) => (
                  <p key={size.id} className={`pv pv-${size.id} pNote`}>{size.note === null ? null : <span>{size.note}</span>}</p>
                ))}
              </div>
            </div>
            <div className="meter" aria-hidden="true">
              {Array.from({ length: METER_BARS }, (_, index) => (
                <span key={index} className="qc" data-fill={sizes.filter((size) => index < size.bars).map((size) => size.id).join(" ")}><i /></span>
              ))}
            </div>
          </div>
          <div className="pFoot">
            <p className="pFeat">{TICK}<span>{t(billing, "billing.pricing.paidFeatures")}</span></p>
            <div className="pvs pGo">
              {sizes.map((size) => (
                <a key={size.id} className={`go pv pv-${size.id}`} href={`/checkout?plan=${size.planId}`}>
                  {t(billing, "billing.pricing.choose", { plan: size.name })}
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
      {free === null ? null : (
        <article className="pFree" aria-labelledby="plan-free-name" data-plan="FREE">
          <div className="frHead">
            <h3 className="pName" id="plan-free-name">{planName(billing, "FREE")}</h3>
            <p className="frAmt">
              <Roll text={t(billing, "billing.pricing.perMonth", { price: formatMoney(locale, free.net_prices[currency], currency) })} />
            </p>
          </div>
          <div className="frBody">
            <p className="frQ">{debatesText(billing, locale, "FREE", free.allowance_vs_plus)}</p>
            <p className="frFeat">{t(billing, "billing.pricing.freeFeatures")}</p>
          </div>
          <a className="btn2" href="/sign-up">{t(billing, "billing.pricing.startFree")}</a>
        </article>
      )}
    </div>
  );
}
