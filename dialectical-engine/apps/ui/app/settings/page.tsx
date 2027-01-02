import { cookies } from "next/headers";
import { currentDocument } from "@debateai/legal-manifest";
import { SettingsPageClient } from "@/components/SettingsPageClient";
import { readSettingsFirstScreen } from "@/lib/accountFirstScreen";
import { settingsNavLines, settingsPlans } from "@/lib/settingsNav";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";

export default async function SettingsPage() {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  // The same plans read the checkout makes: it says whether card payments are test-only, for the upgrade's note.
  // The same read also gives each plan's quota as a multiple of Plus, for the plan's one line in Subscription.
  // The lines under the doors to the other account pages are put together here, from the catalogues those pages read.
  // With the session cookie the server also answers the sign-in gate's checks and reads what the top of the page shows
  // (the plan, "Help us improve", the email address), so the page is the first thing drawn and its parts do not fill in late.
  const [catalog, newDebateCatalog, billingCatalog, plans, navLines, first] = await Promise.all([
    loadNamespace(locale, "settings"),
    loadNamespace(locale, "newDebate"),
    loadNamespace(locale, "billing"),
    settingsPlans(),
    settingsNavLines(locale),
    readSettingsFirstScreen()
  ]);
  return (
    <SettingsPageClient catalog={catalog} locale={locale} newDebateCatalog={newDebateCatalog} billingCatalog={billingCatalog}
      renewalConsent={currentDocument("CONSENT_RENEWAL", locale)} testMode={plans.testMode} allowances={plans.allowances} navLines={navLines} first={first} />
  );
}
