import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { currentDocument } from "@debateai/legal-manifest";
import { CardChangeFlow } from "@/components/billing/CardChangeFlow";
import { cardPageFacts } from "@/lib/billing/cardPage";
import { billingState, chargeNow, readCardPage, sessionConfirmed } from "@/lib/billing/serverBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { readSessionCookie } from "@/lib/serverApi";

/** P8c's charge ref: 32 lower-case hex (A24). Anything else in `?charge=` is ignored. */
const CHARGE_REF = /^[0-9a-f]{32}$/;

export default async function CardChangePage({
  searchParams = Promise.resolve({})
}: {
  searchParams?: Promise<{ charge?: string | string[] }>;
}) {
  const cookieStore = await cookies();
  // N13's return address is /settings/card?charge=<ref>: after NETOPIA's check that left the page, poll that charge.
  // It is read BEFORE the sign-in redirect, so a person who comes back signed out still lands on the waiting screen,
  // never on the check button (which would start a second check).
  const charge = (await searchParams).charge;
  const returnedChargeRef = typeof charge === "string" && CHARGE_REF.test(charge) ? charge : null;
  // Like /pricing and /checkout: billing off (or local mode) is "not found" for everyone, signed in or not, before
  // any redirect.
  const billing = await billingState();
  if (!billing.on) notFound();
  const sessionToken = readSessionCookie(cookieStore);
  const signIn = `/login?next=${encodeURIComponent(returnedChargeRef === null ? "/settings/card" : `/settings/card?charge=${returnedChargeRef}`)}`;
  if (sessionToken === null) redirect(signIn);
  // Spec §2.10: an expired or revoked session is no sign-in either (only the API's 401 says so).
  if (!(await sessionConfirmed(sessionToken))) redirect(signIn);
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  // What the page is about, read with the page so its first paint holds it: the charge a person comes back with, or the
  // form's stored details. A read that fails is made again in the browser.
  const [billingCatalog, charged, card] = await Promise.all([
    loadNamespace(locale, "billing"),
    returnedChargeRef === null ? null : chargeNow(sessionToken, returnedChargeRef),
    returnedChargeRef === null ? readCardPage(sessionToken) : null
  ]);
  return (
    // The design's Update your card (40-settings.js): one slim column, no list at the side.
    <div className="main slim">
      <CardChangeFlow catalog={billingCatalog} locale={locale}
        renewalConsent={currentDocument("CONSENT_RENEWAL", locale)} returnedChargeRef={returnedChargeRef}
        initialCharge={charged}
        initial={card === null ? null : card.kind === "DETAILS" ? cardPageFacts(locale, card.details, card.subscription) : "NOT_SUBSCRIBED"}
        testMode={billing.testMode} />
    </div>
  );
}
