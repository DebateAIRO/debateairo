import Link from "next/link";
import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { EntersWithPage } from "@/components/EntersWithPage";
import { Says } from "@/components/ui/kit";

/* The app's 404 (an unknown debate id, a mistyped path), in the reader's
   locale. Next's built-in page printed "This page could not be found." in
   English for every reader (FIX-DEBATE-CATALOGS follow-up 4, review F6); the
   English sentence is kept byte for byte as `chrome.notFound`. */
export default async function NotFound() {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "chrome");
  // The design's 404 (25-gates NotFound): the statement card with a blue mark, "404" set large, the sentence, Library.
  return (
    <div className="main narrow">
      <EntersWithPage className="gt-msg">
        <Says icon="search" kind="tell" tag="h1" h="h-huge" title="404" role="status"
          text={t(catalog, "chrome.notFound")}
          acts={<Link className="btn out" href="/">{t(catalog, "chrome.library")}</Link>} />
      </EntersWithPage>
    </div>
  );
}
