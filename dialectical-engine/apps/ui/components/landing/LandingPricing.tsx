import type { CSSProperties, JSX, ReactNode } from "react";
import type { BillingCurrency, BillingPlansPlace, BillingPlansTax } from "@debateai/contract";
import { SERVED_REGION_COUNTRY_CODES } from "@debateai/kernel";
import type { PricingPlan } from "@/components/billing/PricingCards";
import {
  countryName, debatesText, formatMoney, formatPlanMoney, formatTaxAdded, planName, pricedTax, purchaseNotice, sizeWorkText,
  taxInPrice, unpricedReason, type BillingPlansPurchase, type PricedTax
} from "@/lib/billing/format";
import { byCountryName } from "@/lib/i18n/languageBook";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import { regionCountryName } from "@/lib/regionSearch";
import { LandingPlaceForm } from "./LandingPlaceForm";
import { PlansMotion } from "./PlansMotion";

/*
 * The plans (build/landing/gen.js, Plans): the paid plan is one thing in three sizes, so it is one slab with a
 * size to pick; Free sits under it; the country the prices are for opens the tray. The prices are the plans list's own,
 * in the currency the place pays in (spec 2026-10-05 §2.16.1), and Terms §12 holds here as on the pricing page: a paid
 * price as our price with the place's tax after it ("RON 100 (+21 VAT)"), with the total under it. In the US and Canada
 * (owner, 8 Dec 2026, as Stripe, Paddle, OpenAI and Anthropic do it) our price before tax, with "plus tax, added at
 * checkout" under it: the tax there depends on the billing address, which the checkout prices before the buyer pays.
 * With no priced place the sizes show no figure and say what the price still needs. Where the plans list says they
 * cannot be bought (`purchase`), as on the pricing page: a place closed for payment shows no figure and says so in place
 * of the price and the choose links; an account not invited to buy keeps the prices and the sentence takes the links'
 * place. Shown only while billing is on and the plans can be read.
 */
const PRICING_COPY: Readonly<Record<Exclude<PricedTax, "UNPRICED">, string>> = Object.freeze({
  INCLUDED: "home.pricingCopyTaxIncluded", NONE: "home.pricingCopyNoTax", AT_PAYMENT: "home.pricingCopyTaxAtPayment"
});

/** What the landing's plans need: the plans list's answer, read without a session, and the billing words. */
export type LandingPlanCards = Readonly<{
  catalog: MessageCatalog; locale: string; currency: BillingCurrency; place: BillingPlansPlace;
  tax: BillingPlansTax | null; plans: readonly PricingPlan[];
  /** The plans list's `purchase`; absent or OPEN, the plans are as before. */
  purchase?: BillingPlansPurchase | undefined;
}>;

/** Where the place form sends the place, and where the nav's "Pricing" leads: these plans. */
export const PLANS_ID = "pricing";

/**
 * The quota ring (owner, 2 Dec 2026: no bars): one turn is fifteen Plus quotas, and a size fills as much of it as its
 * multiple, so Plus fills a fifteenth, Pro three and Max the whole ring.
 */
const RING_PARTS = 15;
const ringFill = (ratio: string): number => {
  const value = Number(ratio);
  return Number.isFinite(value) ? Math.max(0, Math.min(RING_PARTS, Math.round(value))) : 0;
};
/** The sparks the ring throws when Max is picked, one every 30 degrees. */
const SPARKS = 12;

/** A marker no catalogue sentence holds, to find where a sentence puts its amount. */
const AMOUNT = "\u0000";

/**
 * What the ring's middle says for a size: the multiple large ("15×") and the words under it ("the Plus quota"), both
 * taken from the catalogue's "{ratio}× the Plus quota". A language that does not open that sentence with the multiple
 * (Hebrew, Hindi, Hungarian, Japanese, Korean, Turkish, Chinese) keeps the figure and takes its words from "The Plus
 * quota". `spoken` is the whole sentence, for a screen reader.
 */
export function ringWords(catalog: MessageCatalog, locale: string, ratio: string): { figure: string; words: string; spoken: string } {
  const value = Number(ratio);
  const shown = formatNumber(locale, Number.isFinite(value) ? value : 0, { maximumFractionDigits: 1 });
  const sentence = t(catalog, "billing.pricing.allowance", { ratio: AMOUNT });
  const lead = `${AMOUNT}×`;
  const words = sentence.startsWith(lead) ? sentence.slice(lead.length).trim() : t(catalog, "billing.pricing.allowancePlus");
  const spoken = value === 1 ? t(catalog, "billing.pricing.allowancePlus") : sentence.split(AMOUNT).join(shown);
  return { figure: `${shown}×`, words, spoken };
}
/** "{price} a month" taken apart around its amount, as the design sets them: the amount large, the words under it. */
function perMonthWords(catalog: MessageCatalog): string {
  const [before = "", after = ""] = t(catalog, "billing.pricing.perMonth", { price: AMOUNT }).split(AMOUNT);
  return `${before.trim()} ${after.trim()}`.trim();
}

/**
 * A priced paid size's figure and the small line under it (owner, 7 Dec 2026: "RON 100 (+21 VAT) a month", the tax in
 * brackets at half the price's size and fainter). Where the place adds tax: our price, the tax after it with its name,
 * and the total with the tax named under it, so the price the buyer pays is still written out (Terms §12). Where it adds
 * none: the price, and that no tax is added there. A total that cannot be split (never one the API sends) shows alone.
 */
function sizePrice(
  catalog: MessageCatalog, locale: string, currency: BillingCurrency, tax: BillingPlansTax, included: boolean,
  total: string, net: string
): { amount: string; vat: string | null; line: string | null } {
  const whole = { amount: formatPlanMoney(locale, total, currency), vat: null };
  if (!included) return { ...whole, line: t(catalog, "billing.pricing.noTaxAdded", { country: countryName(locale, tax.country) }) };
  const taxAmount = taxInPrice(total, net);
  const taxName = locale === "ro" && tax.tax_name === "VAT" ? "TVA" : tax.tax_name;
  // Distinguish the VAT amount from the rate, especially on Plus where both happen to be 21.
  const taxLabel = locale === "ro" && taxName === "TVA" ? `${currency} ${taxName}` : taxName;
  const vat = taxAmount === null ? null : formatTaxAdded(locale, taxAmount, taxLabel);
  if (vat === null) return { ...whole, line: null };
  return {
    amount: formatPlanMoney(locale, net, currency), vat,
    line: t(catalog, "billing.pricing.totalWithTax", { total: formatPlanMoney(locale, total, currency), taxName })
  };
}

/**
 * A paid size where the tax is added at checkout (the US and Canada): our price, and under it that the tax is added
 * when they pay, from the billing address. A net price that is not a price (never one the API sends) shows nothing.
 */
function beforeTax(
  catalog: MessageCatalog, locale: string, currency: BillingCurrency, net: string | undefined
): { amount: string; vat: null; line: string } | null {
  if (net === undefined) return null;
  return { amount: formatPlanMoney(locale, net, currency), vat: null, line: t(catalog, "billing.pricing.taxAtPayment") };
}

/**
 * How many full-size characters a figure takes, for the shared size the three tiles fit (landing.css, --amt-len): the
 * bracketed tax is set at half size, so it counts half, with its space.
 */
const figureLength = (amount: string, vat: string | null): number => amount.length + (vat === null ? 0 : (vat.length + 1) / 2);

const TICK = (
  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6.4l2.3 2.3 4.7-5.2" pathLength={1} />
  </svg>
);

/** One amount in the design's roll box (the box rolls when the amount changes). */
const Roll = ({ text, children }: { text: string; children?: ReactNode }): JSX.Element => (
  <span className="roll"><span className="rollS"><span>{children ?? text}</span></span></span>
);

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
  const first = shown === null ? undefined : firstSize(shown) || undefined;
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

/**
 * The plans as the pricing page shows them (owner, 4 Dec 2026: the landing's plans there too): the same tray, ring and
 * Max celebration, kept to the landing's styles by their root (.de) and played by the same motion. `placeForm` is the
 * page's own place row (sign-up's region picker, PricingPlaceForm); `id` is where the page's links to the plans lead.
 */
export function PlansPanel({
  plans, placeForm, id, freeHeading = "h2"
}: { plans: LandingPlanCards; placeForm: ReactNode; id: string; freeHeading?: "h2" | "h3" }): JSX.Element | null {
  if (plans.plans.length === 0) return null;
  const first = firstSize(plans);
  return (
    <div className="de plansPanel" data-plans-root>
      <div className="plans" id={id} data-plan={first}>
        <PlansTray plans={plans} first={first} placeForm={placeForm} freeHeading={freeHeading} />
      </div>
      <PlansMotion />
    </div>
  );
}

/** The size picked when the page arrives: the middle one, as the design draws it. */
function firstSize(plans: LandingPlanCards): string {
  const paid = plans.plans.filter((plan) => plan.plan_id !== "FREE");
  return (paid.find((plan) => plan.plan_id === "PRO") ?? paid[0])?.plan_id.toLowerCase() ?? "";
}

/**
 * The tray: the place the prices are for, the paid plan's three sizes on the slab, and Free under it. `placeForm`, when
 * given, stands in place of the landing's own place row.
 */
function PlansTray({
  plans, first, placeForm, freeHeading = "h3"
}: { plans: LandingPlanCards; first: string; placeForm?: ReactNode; freeHeading?: "h2" | "h3" }): JSX.Element {
  const FreeHeading = freeHeading;
  const { catalog: billing, locale, currency, place } = plans;
  const priced = pricedTax({ place, tax: plans.tax });
  // The sentence in place of the price (a place closed for payment), or in place of the links (not invited to buy).
  const notice = purchaseNotice(billing, locale, { purchase: plans.purchase, place });
  const closed = notice !== null && notice.closed ? notice.text : null;
  const invited = notice !== null && !notice.closed ? notice.text : null;
  const free = plans.plans.find((plan) => plan.plan_id === "FREE") ?? null;
  const sizes = plans.plans.filter((plan) => plan.plan_id !== "FREE").map((plan) => {
    const name = planName(billing, plan.plan_id);
    const total = closed !== null || priced === "UNPRICED" || priced === "AT_PAYMENT" || plans.tax == null
      ? null : plan.total_price ?? null;
    const shown = closed === null && priced === "AT_PAYMENT"
      ? beforeTax(billing, locale, currency, plan.net_prices[currency])
      : total === null || plans.tax == null
        ? null : sizePrice(billing, locale, currency, plans.tax, priced === "INCLUDED", total, plan.net_prices[currency]);
    return {
      id: plan.plan_id.toLowerCase(), planId: plan.plan_id, name, fill: ringFill(plan.allowance_vs_plus),
      ring: ringWords(billing, locale, plan.allowance_vs_plus),
      amount: shown === null ? null : shown.amount, vat: shown?.vat ?? null,
      // Under the figure in the size's own tile: the total with the tax named, or that the place adds none.
      tax: shown === null ? null : shown.line,
      // With no priced place every size says what the price still needs; never a figure before tax.
      note: closed !== null ? closed : priced === "UNPRICED" ? t(billing, unpricedReason(place.status)) : null,
      quota: debatesText(billing, locale, plan.plan_id, plan.allowance_vs_plus),
      work: sizeWorkText(billing, locale, plan.allowance_vs_plus, free?.allowance_vs_plus)
    };
  });
  const perMonth = perMonthWords(billing);
  // The three figures share one size, the longest's, so none leaves its tile (landing.css, .tAmt).
  const amountLength = Math.max(0, ...sizes.map((size) => size.amount === null ? 0 : figureLength(size.amount, size.vat)));
  // The countries we serve, in the reader's language; the priced country too when it is not among them (a connection's).
  const listed: readonly string[] = SERVED_REGION_COUNTRY_CODES;
  const countries = (place.country === null || listed.includes(place.country) ? listed : [...listed, place.country])
    .map((code) => ({ code, label: regionCountryName(code, locale) }))
    .sort(byCountryName(locale));
  return (
    <div className="tray" data-rv="1" data-landing-plans>
      {placeForm ?? <LandingPlaceForm
        // A new answer is a new place: the form starts from it, never from the last page's pick.
        key={`${place.country ?? ""} ${place.status}`}
        words={{ country: t(billing, "billing.checkout.country"), showPrices: t(billing, "billing.pricing.showPrices") }}
        countries={countries} country={place.country}
        action={`/#${PLANS_ID}`}
      />}
      {sizes.length === 0 ? null : (
        // Each size hands the ring its multiple (--qr-plus, --qr-pro, --qr-max), as the plans list gives it.
        <div className="slab" data-pricing-cards style={{
          ...Object.fromEntries(sizes.map((size) => [`--qr-${size.id}`, String(size.fill)])), "--amt-len": String(amountLength)
        } as CSSProperties}>
          <div className="tiles" role="radiogroup" aria-label={t(billing, "billing.pricing.paidPlans")}>
            <span className="thumb" aria-hidden="true" />
            {sizes.map((size) => (
              <label key={size.id} className={`tile tile-${size.id}${size.amount === null ? " bare" : ""}`} data-plan={size.planId}>
                {/* the gold ripple when Max is picked (components/landing/motion.mjs plays it) */}
                {size.id === "max" ? <span className="tileRip" aria-hidden="true" /> : null}
                <input className="tileIn" type="radio" name="plan" id={`plan-${size.id}`} value={size.id} defaultChecked={size.id === first} />
                <span className="tName">{size.name}</span>
                <span className="tDot" aria-hidden="true">{TICK}</span>
                {size.amount === null ? null : (
                  <>
                    <span className="tAmt"><Roll text={size.amount}>
                      {size.amount}{size.vat === null ? null : <span className="tVat"> {size.vat}</span>}
                    </Roll></span>
                    <span className="tPer">{perMonth}</span>
                    {size.tax === null ? null : <span className="tTax">{size.tax}</span>}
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
            <div className="qRing" data-quota-ring>
              <svg className="qrSvg" viewBox="0 0 100 100" aria-hidden="true">
                {/* the ring is turned a quarter left, so this runs from the light gold at the top left to the deep gold */}
                <defs>
                  <linearGradient id="plans-ring-gold" x1="1" y1="0" x2="0" y2="1">
                    <stop className="qrG1" offset="0" /><stop className="qrG2" offset=".45" /><stop className="qrG3" offset=".82" /><stop className="qrG2" offset="1" />
                  </linearGradient>
                </defs>
                <circle className="qrTrack" cx="50" cy="50" r="44" pathLength={RING_PARTS} />
                <circle className="qrArc" cx="50" cy="50" r="44" pathLength={RING_PARTS} />
                <circle className="qrArc qrGold" cx="50" cy="50" r="44" pathLength={RING_PARTS} />
              </svg>
              <span className="qrShine" aria-hidden="true" />
              <span className="qrSparks" aria-hidden="true">{Array.from({ length: SPARKS }, (_, index) => <i key={index} />)}</span>
              <div className="qrIn">
                <div className="pvs qrX">
                  {sizes.map((size) => (
                    <span key={size.id} className={`pv pv-${size.id}`}>
                      <span aria-hidden="true">{size.ring.figure}</span><span className="srOnly">{size.ring.spoken}</span>
                    </span>
                  ))}
                </div>
                {/* the words are the same for every size; a language whose sentence starts elsewhere has them from "The Plus quota" */}
                <p className="qrOf" aria-hidden="true">{sizes[0]?.ring.words}</p>
              </div>
            </div>
          </div>
          <div className="pFoot">
            <p className="pFeat">{TICK}<span>{t(billing, "billing.pricing.paidFeatures")}</span></p>
            {notice === null ? (
              <div className="pvs pGo">
                {sizes.map((size) => (
                  <a key={size.id} className={`go pv pv-${size.id}`} href={`/checkout?plan=${size.planId}`}>
                    {t(billing, "billing.pricing.choose", { plan: size.name })}
                  </a>
                ))}
              </div>
            ) : invited === null ? null : <p className="pNote"><span>{invited}</span></p>}
          </div>
        </div>
      )}
      {free === null ? null : (
        <article className="pFree" aria-labelledby="plan-free-name" data-plan="FREE">
          <div className="frHead">
            <FreeHeading className="pName" id="plan-free-name">{planName(billing, "FREE")}</FreeHeading>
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
