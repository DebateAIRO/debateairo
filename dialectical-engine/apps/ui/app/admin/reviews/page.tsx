import { cookies } from "next/headers";
import { PublicationReviewsPanel } from "../../../components/PublicationReviewsPanel";
import { isLocale, LOCALE_COOKIE } from "../../../lib/i18n/locales";
import staffEnglish from "../../../messages/en/staff.json";
import staffRomanian from "../../../messages/ro/staff.json";
import publicEnglish from "../../../messages/en/public.json";
import publicRomanian from "../../../messages/ro/public.json";
import miscEnglish from "../../../messages/en/misc.json";
import miscRomanian from "../../../messages/ro/misc.json";
import { staffWords } from "../../../components/staff/staffWords";

export default async function PublicationReviewsPage() {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requested) ? requested : "en";
  // The panel lays out its own column: the queue alone (narrow), or the queue beside the open review.
  return <PublicationReviewsPanel
    locale={locale} catalog={{ ...(locale === "ro" ? staffRomanian : staffEnglish), ...staffWords(locale === "ro" ? miscRomanian : miscEnglish) }}
    publicCatalog={locale === "ro" ? publicRomanian : publicEnglish}
  />;
}
