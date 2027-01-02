import { cookies } from "next/headers";
import { ModerationNoticesPageClient } from "@/components/ModerationNotices";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { readNoticesFirstScreen } from "@/lib/accountFirstScreen";
import { settingsCardLinkShown, settingsNavLabels } from "@/lib/settingsNav";

/** 0157 (D1): the statements of reasons, signed in. The mails link here, to one statement by its id. */
export default async function ModerationNoticesPage() {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requested) ? requested : "en";
  // The design's list at the side names the account's other pages; "Update your card" only for a plan whose card can change.
  // The sign-in gate's checks and the statements are read here too, with the session cookie, so the page the server sends
  // is the list itself: not "One moment…", then an outline, then the list.
  const [catalog, newDebateCatalog, nav, card, first] = await Promise.all([
    loadNamespace(locale, "public"), loadNamespace(locale, "newDebate"), settingsNavLabels(locale), settingsCardLinkShown(), readNoticesFirstScreen()
  ]);
  return <ModerationNoticesPageClient catalog={catalog} newDebateCatalog={newDebateCatalog} locale={locale} nav={nav} card={card} first={first} />;
}
