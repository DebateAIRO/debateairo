import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { currentDocument } from "@debateai/legal-manifest";
import { CheckoutFlow, type CheckoutConsents } from "@/components/billing/CheckoutFlow";
import { SiteFooter } from "@/components/SiteFooter";
import { Says } from "@/components/ui/kit";
import { ageConfirmationHref } from "@/lib/ageConfirmation";
import { billingPageFooter } from "@/lib/billing/footerBilling";
import { countryChoices } from "@/lib/billing/countries";
import { availablePaymentMarks, netopiaLogoAddress } from "@/lib/billing/paymentMarks";
import { isPaidPlanId } from "@/lib/billing/plans";
import { ageConfirmationOwed, billingState, connectionCountry, sessionConfirmed } from "@/lib/billing/serverBilling";
import { isLocale, LOCALE_COOKIE, type LocaleCode } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { readSessionCookie } from "@/lib/serverApi";

/**
 * The consent sentences' manifest pairs for the locale the page shows them in (spec §2.5.3, L2). Never another
 * locale's: P8c checks the pair against `input.locale`'s entry, so an English pair sent with `de` is always refused
 * (LEGAL_DOCUMENT_STALE). Without the reader's own pair the flow shows its error and offers no card step.
 */
function consentPairs(locale: LocaleCode): CheckoutConsents | null {
  const renewal = currentDocument("CONSENT_RENEWAL", locale);
  const immediateStart = currentDocument("CONSENT_IMMEDIATE_START", locale);
  return renewal === null || immediateStart === null ? null : { renewal, immediateStart };
}

export default async function CheckoutPage({
  searchParams = Promise.resolve({})
}: {
  searchParams?: Promise<{ plan?: string | string[] }>;
}) {
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const requestedPlan = (await searchParams).plan;
  const planId = isPaidPlanId(requestedPlan) ? requestedPlan : null;
  // Like /pricing: billing off (or local mode) is "not found" for everyone, signed in or not, before any redirect.
  const billing = await billingState();
  if (!billing.on) notFound();
  const sessionToken = readSessionCookie(cookieStore);
  // An unknown or absent plan comes back to plain /checkout, so sign-in and the age gate lead to the same
  // "That plan doesn't exist" sentence the signed-in path shows, never to a plan the person did not pick.
  const here = planId === null ? "/checkout" : `/checkout?plan=${planId}`;
  const signIn = `/login?next=${encodeURIComponent(here)}`;
  if (sessionToken === null) redirect(signIn);
  // Spec §2.10: an expired or revoked session is no sign-in either (only the API's 401 says so).
  if (!(await sessionConfirmed(sessionToken))) redirect(signIn);
  // R3-2: the age gate's interstitial comes first, and its own return path brings the person back to this plan.
  // The connection's country is read beside it, so the page waits no longer for it.
  const [ageOwed, fromConnection] = await Promise.all([
    ageConfirmationOwed(sessionToken), planId === null ? null : connectionCountry()
  ]);
  if (ageOwed) redirect(ageConfirmationHref(here));
  const billingCatalog = await loadNamespace(locale, "billing");
  // The design (45-plans.js Checkout): the narrow column. The design draws the app's one-line footer under it; the full
  // footer stays here because NETOPIA's shop approval asks for its logo and the card marks in the footer of the page
  // that takes the payment too, not only under the button (the one-line footer never shows a mark).
  const footer = <SiteFooter variant="full" billing={billingPageFooter()} />;
  if (planId === null) {
    return (
      <>
        <div className="main narrow">
          <div className="rise" role="alert">
            <Says icon="warn" kind="bad" tag="h1" title={t(billingCatalog, "billing.checkout.unknownPlan")}
              acts={<a className="btn" href="/pricing">{t(billingCatalog, "billing.checkout.pricingLink")}</a>} />
          </div>
        </div>
        {footer}
      </>
    );
  }
  return (
    <>
      <div className="main narrow">
        <CheckoutFlow
          planId={planId}
          locale={locale}
          catalog={billingCatalog}
          consents={consentPairs(locale)}
          countries={countryChoices(locale)}
          connectionCountry={fromConnection}
          paymentMarks={availablePaymentMarks()}
          netopiaLogo={netopiaLogoAddress()}
          testMode={billing.testMode}
        />
      </div>
      {footer}
    </>
  );
}
