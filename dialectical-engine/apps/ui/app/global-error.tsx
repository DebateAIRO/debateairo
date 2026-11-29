"use client";

import { useSyncExternalStore } from "react";
import chromeEnglish from "@/messages/en/chrome.json";
import chromeRomanian from "@/messages/ro/chrome.json";
import { LOCALE_COOKIE } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { Says } from "@/components/ui/kit";
import "./design/tokens.css";
import "./design/app.css";
import "./design/base.css";

/*
 * The page for an error in the root layout itself. It replaces that layout, so it draws its own <html> and <body> and has
 * no catalogue from the server: it reads the reader's language from the same cookie the server reads. The site offers
 * English and Romanian, so those two catalogues are bundled here; any other language reads English, which is what its
 * chrome.error lines hold. The server's first draw (no cookie to read there) is English; the browser then shows the
 * reader's language. What went wrong is never shown.
 */
function cookieLocale(): "en" | "ro" {
  const prefix = `${LOCALE_COOKIE}=`;
  const values = document.cookie.split(";").map((part) => part.trim()).filter((part) => part.startsWith(prefix));
  // Of two same-named cookies the last wins, as the server reads them.
  return values.at(-1)?.slice(prefix.length) === "ro" ? "ro" : "en";
}

const noChanges = (): (() => void) => () => undefined;
const englishOnServer = (): "en" => "en";

export default function GlobalError({ reset }: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  const locale = useSyncExternalStore(noChanges, cookieLocale, englishOnServer);
  const catalog: MessageCatalog = locale === "ro" ? chromeRomanian : chromeEnglish;
  return (
    <html lang={locale}>
      <body>
        <main id="main-content" className="appMain">
          <div className="main narrow">
            <div className="rise gt-msg">
              <Says icon="warn" kind="bad" tag="h1" title={t(catalog, "chrome.error.title")}
                text={<span role="alert">{t(catalog, "chrome.error.body")}</span>}
                acts={<>
                  {/* The layout itself failed, so the whole page is loaded again from the server. */}
                  <button type="button" className="btn" onClick={() => { reset(); window.location.reload(); }}>{t(catalog, "chrome.error.retry")}</button>
                  {/* A full load, not a client move: the layout that failed is built again from the server. */}
                  <a className="btn quiet" href="/">{t(catalog, "chrome.footer.home")}</a>
                </>} />
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
