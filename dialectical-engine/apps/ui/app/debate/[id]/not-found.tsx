import Link from "next/link";
import { cookies, headers } from "next/headers";
import { RemovalNoticeTake } from "@/components/CheckRemovalNotice";
import { SupportWidget } from "@/components/support/SupportWidget";
import { Says } from "@/components/ui/kit";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { readSessionCookie } from "@/lib/serverApi";

/* A debate address that answers "not found": the design's page for a debate that is not there, or not yours to open
   (build/app/screens/15-classic.js ClassicNotFound): the statement card, centred in the narrow column, "404" as its small
   label, the app's sentence, and the way back to the Library. S01-R39: when the end check deleted one of this reader's
   debates, its notice shows here once. The notice is the account's and names no debate, so this page takes it for any
   debate address it answers; it is taken from the browser, which sends the CSRF pair a signed-in POST needs. The
   support chat stays reachable beside it, as on the debate page. */
export default async function DebateNotFound() {
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const chrome = await loadNamespace(locale, "chrome");
  const page = (
    <div className="main narrow">
      <div className="cl-nf">
        <Says icon="search" tag="h1" cls="mid" role="status" label="404"
          title={t(chrome, "chrome.notFound")}
          acts={<Link className="btn out" href="/">{t(chrome, "chrome.library")}</Link>} />
      </div>
    </div>
  );
  if (readSessionCookie(cookieStore) === null) return page;
  return <>
    {page}
    <RemovalNoticeTake catalog={await loadNamespace(locale, "home")} locale={locale}
      countryHint={readCrisisCountryHint(await headers())} closeTo="/?tab=yours" />
    <SupportWidget />
  </>;
}
