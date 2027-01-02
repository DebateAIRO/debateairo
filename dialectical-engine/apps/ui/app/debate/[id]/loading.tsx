import { cookies } from "next/headers";
import { DebateLoadingView } from "./DebateLoadingView";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";

/* While the debate's page is read. It is the first thing every arrival sees, a finished debate's and an unknown id's
   too, so it says that a debate is being started only where the address says so (`?starting=1`); everywhere else it is
   the page's grey outline (DebateLoadingView). */
export default async function LoadingDebate() {
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "debateChrome");

  return (
    <DebateLoadingView
      accepted={t(catalog, "debateChrome.loading.accepted")}
      startingTitle={t(catalog, "debateChrome.loading.starting")}
      connecting={t(catalog, "debateChrome.loading.connecting")} />
  );
}
