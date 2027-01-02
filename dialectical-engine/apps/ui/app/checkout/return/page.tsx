import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { CheckoutReturnStatus } from "@/components/billing/ChargeOutcome";
import { Says } from "@/components/ui/kit";
import { SiteFooter } from "@/components/SiteFooter";
import { billingPageFooter } from "@/lib/billing/footerBilling";
import { billingIsOn, chargeNow, sessionConfirmed } from "@/lib/billing/serverBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { readSessionCookie } from "@/lib/serverApi";

const CHARGE_REF = /^[0-9a-f]{32}$/;

/** NETOPIA's return address (spec §2.6.5). It shows the charge state our server reports, never a browser verdict. */
export default async function CheckoutReturnPage({
  searchParams = Promise.resolve({})
}: {
  searchParams?: Promise<{ charge?: string | string[] }>;
}) {
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const charge = (await searchParams).charge;
  const chargeRef = typeof charge === "string" && CHARGE_REF.test(charge) ? charge : null;
  // Like /pricing: billing off (or local mode) is "not found" for everyone, signed in or not, before any redirect.
  if (!(await billingIsOn())) notFound();
  const sessionToken = readSessionCookie(cookieStore);
  const signIn = `/login?next=${encodeURIComponent(chargeRef === null ? "/settings" : `/checkout/return?charge=${chargeRef}`)}`;
  if (sessionToken === null) redirect(signIn);
  // Spec §2.10: an expired or revoked session is no sign-in either (only the API's 401 says so).
  if (!(await sessionConfirmed(sessionToken))) redirect(signIn);
  const [billingCatalog, chargeRead] = await Promise.all([
    loadNamespace(locale, "billing"), chargeRef === null ? null : chargeNow(sessionToken, chargeRef)
  ]);
  // The design (45-plans.js ReturnWaiting, ReturnPaid, ReturnDeclined, ReturnRefund, ReturnLater): one statement card,
  // "Payment status" as its small line, the outcome as the sentence, "Go to Settings" as the way on.
  return (
    <>
      <div className="main narrow">
        {chargeRef === null
          ? (
            <div className="rise" role="alert">
              <Says icon="warn" kind="bad" label={t(billingCatalog, "billing.checkout.returnTitle")} tag="h1"
                title={t(billingCatalog, "billing.checkout.genericError")}
                acts={<a className="btn" href="/settings">{t(billingCatalog, "billing.checkout.goToSettings")}</a>} />
            </div>
          )
          : <CheckoutReturnStatus chargeRef={chargeRef} catalog={billingCatalog} initial={chargeRead} />}
      </div>
      <SiteFooter variant="full" billing={billingPageFooter()} />
    </>
  );
}
