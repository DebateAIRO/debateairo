import type { JSX } from "react";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { ContractHttpError, type BillingCurrency, type BillingPlansPlace, type BillingPlansTax } from "@debateai/contract";
import type { PricingPlan } from "@/components/billing/PricingCards";
import { PlanComparison } from "@/components/billing/PlanComparison";
import { PricingPlaceForm } from "@/components/billing/PricingPlaceForm";
import { PlansPanel } from "@/components/landing/LandingPricing";
import { SiteFooter } from "@/components/SiteFooter";
import { Note, Tile } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { billingPageFooter } from "@/lib/billing/footerBilling";
import { pricedTax, type BillingPlansPurchase } from "@/lib/billing/format";
import { isBillingPlanId } from "@/lib/billing/plans";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { createServerContractClient, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import "@/app/design/screens/landing.css";

type PlaceParams = Readonly<{ country?: string | string[]; postal_code?: string | string[] }>;

/**
 * The place of an answer without one: only a hand-made answer (a test's, a mock's) lacks it, since the contract client
 * requires it; such an answer is priced nowhere, so it shows no price.
 */
const NO_PLACE: BillingPlansPlace = Object.freeze({ country: null, postal_code: null, status: "TAX_UNAVAILABLE" });

/** One value of a search parameter, or nothing: a repeated or empty one is no choice. */
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * The plans for a place (Terms §12: the prices include its tax): the country the visitor chose on this page, and in
 * the US and Canada the postal code, else the signed-in account's sign-up country, else the connection's country; with the currency that place pays in (spec
 * 2026-10-05 §2.16.1). `testMode`: the answer says card payments run on NETOPIA's sandbox; an answer that names no
 * environment shows no note. `purchase`: whether that place and account can buy, as the answer says; absent, nothing
 * is said.
 */
async function readPlans(params: PlaceParams): Promise<Readonly<{
  currency: BillingCurrency; place: BillingPlansPlace; tax: BillingPlansTax | null; plans: readonly PricingPlan[];
  testMode: boolean; purchase: BillingPlansPurchase | undefined;
}> | null> {
  const headerStore = await headers();
  // The session cookie this page already has, so the API can price for a signed-in account's country; none when
  // signed out or when the cookie is not a session.
  const sessionCookie = readSessionCookie(await cookies()) ?? undefined;
  const country = single(params.country);
  const postalCode = single(params.postal_code);
  try {
    const answer = await createServerContractClient(
      fetch, sessionCookie, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore)
    ).getBillingPlans({
      ...(country === undefined ? {} : { country }), ...(postalCode === undefined ? {} : { postalCode })
    });
    return {
      currency: answer.currency,
      place: answer.place ?? NO_PLACE,
      tax: answer.place == null ? null : answer.tax,
      plans: answer.plans.filter((plan): plan is PricingPlan => isBillingPlanId(plan.plan_id)),
      testMode: answer.environment === "sandbox",
      purchase: answer.purchase
    };
  } catch (failure) {
    // Billing off, or local mode: the route answers 404, and so does this page (spec §2.2 rule 1).
    if (failure instanceof ContractHttpError && failure.status === 404) notFound();
    return null;
  }
}

const FAQ_TAX_ANSWER = Object.freeze({
  INCLUDED: "billing.pricing.faqTaxAnswerIncluded",
  NONE: "billing.pricing.faqTaxAnswerNoTax",
  UNPRICED: "billing.pricing.faqTaxAnswerChoose"
});

export default async function PricingPage({
  searchParams = Promise.resolve({})
}: {
  searchParams?: Promise<PlaceParams>;
}) {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const params = await searchParams;
  const [billingCatalog, authCatalog, plans] = await Promise.all([
    loadNamespace(locale, "billing"), loadNamespace(locale, "auth"), readPlans(params)
  ]);
  // Terms §12: the FAQ says what the cards say.
  const priced = pricedTax(plans);
  const answer = (key: string): JSX.Element => <p className="t2">{t(billingCatalog, key)}</p>;
  // The design (45-plans.js Pricing, PricingTaxUnknown): the title and the lede, one question on Free and on a paid
  // plan side by side, the plans tray as the landing draws it (the place row, the slab of the three paid sizes with the
  // quota ring, Free under it), the currency note, then the questions as folds beside their title.
  return (
    <>
      <div className="main wide">
        <div className="pageHead pl-head">
          <h1 className="h-big">{t(billingCatalog, "billing.pricing.title")}</h1>
          <p className="lead read">{t(billingCatalog, "billing.pricing.lede")}</p>
          {plans?.testMode === true
            ? <Note kind="tell" role="note" className="pl-test">{t(billingCatalog, "billing.testMode.notice")}</Note> : null}
        </div>
        {plans === null
          ? <Note kind="bad" icon="warn" role="status">{t(billingCatalog, "billing.pricing.unavailable")}</Note>
          : (
            <>
              <PlanComparison
                catalog={billingCatalog} locale={locale} sizesHref="#pl-plans"
                freeRatio={plans.plans.find((plan) => plan.plan_id === "FREE")?.allowance_vs_plus ?? null}
              />
              {/* Owner, 4 Dec 2026: the landing's plans here too (the ring, Max in gold), with this page's place row. */}
              <PlansPanel
                id="pl-plans"
                plans={{
                  catalog: billingCatalog, locale, currency: plans.currency, place: plans.place, tax: plans.tax,
                  plans: plans.plans, purchase: plans.purchase
                }}
                placeForm={(
                  <PricingPlaceForm
                    // A new answer is a new place: the picker starts from it, never from the last page's pick.
                    key={`${plans.place.country ?? ""} ${plans.place.postal_code ?? ""} ${plans.place.status}`}
                    catalog={billingCatalog} regionCatalog={authCatalog} locale={locale} place={plans.place}
                    typedPostalCode={single(params.postal_code)}
                  />
                )}
              />
              <p className="sm mut pl-cur">{t(billingCatalog, "billing.pricing.currencyNote")}</p>
              <p className="sm mut pl-cur">{t(billingCatalog, "billing.pricing.countsNote")}</p>
            </>
          )}
        <section className="pl-faq pricingFaq" aria-labelledby="pricing-faq">
          <div className="pl-faqH">
            <Tile icon="help" kind="tell" size="lg" />
            <h2 className="h-page" id="pricing-faq">{t(billingCatalog, "billing.pricing.faqTitle")}</h2>
          </div>
          <div>
            <div>
              <Fold head={t(billingCatalog, "billing.pricing.faqLimitsQuestion")} defaultOpen>
                {answer("billing.pricing.faqLimitsAnswer")}
              </Fold>
              <Fold head={t(billingCatalog, "billing.pricing.faqCancelQuestion")}>
                {answer("billing.pricing.faqCancelAnswer")}
              </Fold>
              {/* OUG 34/2014 art. 6(1)(h): where the withdrawal function is, before anyone subscribes, also while no
                  country can pay; the link carries the page's one name. Open, so it is read without a press. */}
              <Fold head={t(billingCatalog, "billing.pricing.faqWithdrawQuestion")} defaultOpen>
                {answer("billing.pricing.faqWithdrawAnswer")}
                <p><a className="link" href="/withdraw">{t(billingCatalog, "billing.withdrawPage.title")}</a></p>
              </Fold>
              <Fold head={t(billingCatalog, "billing.pricing.faqTaxQuestionIncluded")}>
                {answer(FAQ_TAX_ANSWER[priced])}
              </Fold>
            </div>
            <p className="pl-legal">
              <a className="link" href="/terms">{t(billingCatalog, "billing.pricing.termsLink")}</a>
              <a className="link" href="/privacy">{t(billingCatalog, "billing.pricing.privacyLink")}</a>
            </p>
          </div>
        </section>
      </div>
      <SiteFooter variant="full" billing={billingPageFooter()} />
    </>
  );
}
