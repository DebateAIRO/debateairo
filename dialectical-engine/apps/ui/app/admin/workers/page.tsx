import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { Says } from "@/components/ui/kit";

/* Turn 7 · 7c "Fleet". The refusal is the screen: no deployment request is
   issued and no worker state is inferred from a refused operator response. */
export default async function WorkersPage() {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "settings");
  return (
    <div className="main narrow">
      <div className="pageHead"><h1 className="h-page">{t(catalog, "settings.workers.title")}</h1></div>
      <Says icon="lock" kind="tell" title={t(catalog, "settings.workers.operatorOnly")} h="h-sec" tag="p" text={t(catalog, "settings.workers.body")} />
    </div>
  );
}
