import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { LinkArrivalScript } from "@/components/auth/linkArrival";
import { CancelFlow } from "@/components/billing/CancelFlow";
import { SiteFooter } from "@/components/SiteFooter";
import { billingPageFooter } from "@/lib/billing/footerBilling";
import { billingIsOn } from "@/lib/billing/serverBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";

export default async function CancelPage() {
  if (!(await billingIsOn())) notFound();
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const billingCatalog = await loadNamespace(locale, "billing");
  const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
  // The design (45-plans.js Cancel): the narrow column, then the full footer.
  return (
    <>
      {/* Ahead of the form, which it may have to hold back: a page opened from the emailed link waits for its own step. */}
      <LinkArrivalScript nonce={nonce} />
      <div className="main narrow">
        <CancelFlow catalog={billingCatalog} />
      </div>
      <SiteFooter variant="full" billing={billingPageFooter()} />
    </>
  );
}
