import { cookies } from "next/headers";
import { Says } from "@/components/ui/kit";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";

/* While a new debate's page is fetched: the statement card of a page that only says one thing (design kit.says), its
   ring turning because the debate is really being started. */
export default async function LoadingDebate() {
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "debateChrome");

  return (
    <div className="main narrow" aria-live="polite" aria-busy="true">
      <div className="cl-nf">
        <Says icon="chat" run tag="h1" cls="mid"
          label={t(catalog, "debateChrome.loading.accepted")}
          title={t(catalog, "debateChrome.loading.starting")}
          text={t(catalog, "debateChrome.loading.connecting")} />
      </div>
    </div>
  );
}
