import type { CSSProperties, JSX, ReactNode } from "react";
import type { BillingCurrency, BillingPlansPlace, BillingPlansTax, BillingPrices } from "@debateai/contract";
import { I, Tile } from "@/components/ui/kit";
import {
  countryName, debatesText, formatMoney, planName, pricedTax, purchaseNotice, sizeWorkText, taxInPrice, unpricedReason,
  type BillingPlansPurchase
} from "@/lib/billing/format";
import type { BillingPlanId } from "@/lib/billing/plans";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import billingEnglish from "@/messages/en/billing.json";

export type PricingPlan = Readonly<{
  plan_id: BillingPlanId; net_prices: BillingPrices; total_price: string | null; allowance_vs_plus: string;
}>;

/**
 * The small line under a priced paid plan's total a month. Where the place adds tax: our price and that tax apart, with
 * the rate and the country ("€20.00 + €3.80 MwSt. (19%, Germany)"). Where the place adds none: that no tax is added
 * there. null for a total that cannot be split (never one the API sends): the plan then shows the total alone, and
 * never a price before tax.
 */
function taxNote(
  catalog: MessageCatalog, locale: string, currency: BillingCurrency, tax: BillingPlansTax, included: boolean,
  total: string, net: string
): string | null {
  const country = countryName(locale, tax.country);
  if (!included) return t(catalog, "billing.pricing.noTaxAdded", { country });
  const taxAmount = taxInPrice(total, net);
  if (taxAmount === null) return null;
  // Basis points may carry a half (887.5 = 8.875 %), so three decimals are kept, as the checkout's tax label does.
  const rate = formatNumber(locale, tax.tax_rate_bp / 100, { maximumFractionDigits: 3 });
  return t(catalog, "billing.pricing.priceWithTax", {
    price: formatMoney(locale, net, currency), tax: formatMoney(locale, taxAmount, currency), taxName: tax.tax_name,
    rate, country
  });
}

/** A marker no catalogue sentence holds, to find where a sentence puts its amount. */
const AMOUNT = "";

/**
 * "{price} a month" taken apart around its amount, as the design sets them (the amount large, the words under it): the
 * amount, and the words the sentence says with it, in its own order ("a month", "havi", "月額").
 */
function perMonthParts(catalog: MessageCatalog, amount: string): Readonly<{ amount: string; words: string }> {
  const [before = "", after = ""] = t(catalog, "billing.pricing.perMonth", { price: AMOUNT }).split(AMOUNT);
  return { amount, words: `${before.trim()} ${after.trim()}`.trim() };
}

/** The design's tick (45-plans.js TICK): on the size picked and before the features line. */
function Tick(): JSX.Element {
  return (
    <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.5 6.4l2.3 2.3 4.7-5.2" />
    </svg>
  );
}

/** One quota bar is one Plus quota; the meter has fifteen, and a size fills as many as its multiple. */
const METER_BARS = 15;
const meterFill = (ratio: string): number => {
  const value = Number(ratio);
  return Number.isFinite(value) ? Math.max(0, Math.min(METER_BARS, value)) : 0;
};

/**
 * The plans (spec 2026-09-29 §2.10), as the design draws them (45-plans.js, the plans tray `.pl-plans`): the paid plan
 * is one thing in three sizes, so it is one dark slab with a size to pick (a real radio group: the styles read which
 * one is picked, so it works with no script), and Free is a quiet strip under it. The prices are in `currency`, the one
 * the place pays in (spec 2026-10-05 §2.16.1). A paid size of a PRICED place shows, large, its `total_price` a month:
 * the price the buyer pays, with the place's tax in it (Terms §12: "Prices include VAT, GST or sales tax, which depends
 * on where you live"). With the size picked: about how many debates fit in its month, how that month compares with a
 * Free month, and, smaller, our price and that tax apart, or that the place adds no tax.
 * Otherwise the slab says in one sentence what the price still needs (a country, a postal code, a moment) and shows no
 * figure, never a price before tax. Free costs nothing anywhere.
 * Where the plans list says they cannot be bought (`purchase`), one sentence says so before the checkout would: for a
 * place closed for payment it stands in place of the price, its tax note and the choose buttons; for an account not
 * invited to buy the prices stay and it stands in place of the buttons. No card then leads to the checkout. Free is
 * never affected.
 *
 * `placeForm` is the place row the tray opens with (the pricing page's and the landing's `PricingPlaceForm`).
 */
export function PricingCards({
  catalog = billingEnglish,
  locale,
  currency,
  place,
  tax,
  plans,
  headingLevel = 2,
  placeForm = null,
  purchase
}: Readonly<{
  catalog?: MessageCatalog; locale: string; currency: BillingCurrency; place: BillingPlansPlace;
  tax: BillingPlansTax | null; plans: readonly PricingPlan[];
  /** The plans list's `purchase`; absent or OPEN, the cards are as before. */
  purchase?: BillingPlansPurchase | undefined;
  /** The level of Free's plan name: 2 on the pricing page, 3 on the landing, whose closing title is the level 2. */
  headingLevel?: 2 | 3;
  /** The place row at the top of the tray. */
  placeForm?: ReactNode;
}>): JSX.Element {
  const priced = pricedTax({ place, tax });
  // The sentence in place of the price (a place closed for payment), or in place of the buttons (not invited to buy).
  const notice = purchaseNotice(catalog, locale, { purchase, place });
  const closed = notice !== null && notice.closed ? notice.text : null;
  const invited = notice !== null && !notice.closed ? notice.text : null;
  const PlanHeading = headingLevel === 3 ? "h3" : "h2";
  const free = plans.find((plan) => plan.plan_id === "FREE") ?? null;
  const sizes = plans.filter((plan) => plan.plan_id !== "FREE").map((plan) => {
    const name = planName(catalog, plan.plan_id);
    const total = closed !== null || priced === "UNPRICED" || tax == null ? null : plan.total_price ?? null;
    const split = total === null || tax == null ? null
      : taxNote(catalog, locale, currency, tax, priced === "INCLUDED", total, plan.net_prices[currency]);
    return {
      id: plan.plan_id, name, split, bars: meterFill(plan.allowance_vs_plus),
      price: total === null ? null : perMonthParts(catalog, formatMoney(locale, total, currency)),
      quota: debatesText(catalog, locale, plan.plan_id, plan.allowance_vs_plus),
      work: sizeWorkText(catalog, locale, plan.allowance_vs_plus, free?.allowance_vs_plus)
    };
  });
  // The size picked when the page arrives: the middle one, as the design draws it.
  const first = sizes.find((size) => size.id === "PRO") ?? sizes[0];
  // Each size's number of quota bars, for the meter (one bar is one Plus quota).
  const meter = Object.fromEntries(sizes.map((size) => [`--pl-n-${size.id}`, size.bars])) as CSSProperties;
  return (
    <div className="tray pl-plans rise" id="pl-plans" style={meter} data-pricing-cards>
      {placeForm}
      {sizes.length === 0 ? null : (
        <div className="slab">
          <div className="pl-tiles" role="radiogroup" aria-label={t(catalog, "billing.pricing.paidPlans")}>
            <span className="pl-thumb" aria-hidden="true" />
            {sizes.map((size) => (
              <label
                key={size.id}
                className={`pl-tile${size === first ? " on" : ""}${size.price === null ? " bare" : ""}`}
                htmlFor={`pl-size-${size.id}`}
                data-light="1"
                data-plan={size.id}
              >
                <input className="pl-tIn" type="radio" name="pl-size" id={`pl-size-${size.id}`} value={size.id} defaultChecked={size === first} />
                <span className="pl-tName">{size.name}</span>
                <span className="pl-tDot" aria-hidden="true"><Tick /></span>
                {size.price === null ? null : (
                  <>
                    <span className="pl-tAmt">{size.price.amount}</span>
                    <span className="pl-tPer">{size.price.words}</span>
                  </>
                )}
              </label>
            ))}
          </div>
          {closed !== null ? (
            <p className="pl-need"><I.info /><span>{closed}</span></p>
          ) : priced === "UNPRICED" ? (
            <p className="pl-need"><I.info /><span>{t(catalog, unpricedReason(place.status))}</span></p>
          ) : null}
          <div className="pl-stage">
            <div className="pl-vs">
              {sizes.map((size) => (
                <div key={size.id} className={`pl-v pl-v-${size.id}`} data-plan-detail={size.id}>
                  <p className="pl-q">{size.quota}</p>
                  {size.work === null ? null : <p className="pl-work">{size.work}</p>}
                  {size.split === null ? null : <p className="pl-split">{size.split}</p>}
                </div>
              ))}
            </div>
            <div className="pl-meter" aria-hidden="true">
              {Array.from({ length: METER_BARS }, (_, index) => <i key={index} style={{ "--i": index } as CSSProperties}><b /></i>)}
            </div>
          </div>
          <div className="pl-foot">
            <p className="pl-feat"><Tick /><span>{t(catalog, "billing.pricing.paidFeatures")}</span></p>
            {notice === null ? (
              <div className="pl-gos">
                {sizes.map((size) => (
                  <div key={size.id} className={`pl-v pl-v-${size.id}`}>
                    <a className="btn cta lg pl-go" href={`/checkout?plan=${size.id}`} data-plan-go={size.id}>
                      {t(catalog, "billing.pricing.choose", { plan: size.name })}
                    </a>
                  </div>
                ))}
              </div>
            ) : invited === null ? null : (
              // The same sentence for every size, so it is said once, where the buttons would be.
              <p className="pl-need"><I.info /><span>{invited}</span></p>
            )}
          </div>
        </div>
      )}
      {free === null ? null : (
        <article className="panel live pl-free" aria-labelledby="pricing-plan-FREE" data-plan="FREE">
          <div className="pl-frHead">
            <Tile icon="globe" kind="tell" size="lg" />
            <div>
              <PlanHeading className="pl-name" id="pricing-plan-FREE">{planName(catalog, "FREE")}</PlanHeading>
              <p className="pl-frAmt">
                {t(catalog, "billing.pricing.perMonth", { price: formatMoney(locale, free.net_prices[currency], currency) })}
              </p>
            </div>
          </div>
          <div>
            <p className="b">{debatesText(catalog, locale, "FREE", free.allowance_vs_plus)}</p>
            <p className="t2 pl-frFeat">{t(catalog, "billing.pricing.freeFeatures")}</p>
          </div>
          <a className="btn out" href="/sign-up">{t(catalog, "billing.pricing.startFree")}</a>
        </article>
      )}
    </div>
  );
}
