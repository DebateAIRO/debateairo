"use client";

import { Fira_Sans, Piazzolla } from "next/font/google";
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
 *
 * The chosen theme and the two faces were on the layout's <html>, so this one carries them too; without them the dark page
 * turned light and its text fell back to the browser's own face.
 */

/* The layout's two faces, with the same settings (app/layout.tsx), so their class names and files are the same. */
const display = Piazzolla({
  subsets: ["latin", "latin-ext"],
  axes: ["opsz"],
  style: ["normal"],
  variable: "--font-piazzolla",
  preload: false,
  display: "swap"
});

const sans = Fira_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700"],
  style: ["normal"],
  variable: "--font-fira",
  preload: false,
  display: "swap"
});

function cookieLocale(): "en" | "ro" {
  const prefix = `${LOCALE_COOKIE}=`;
  const values = document.cookie.split(";").map((part) => part.trim()).filter((part) => part.startsWith(prefix));
  // Of two same-named cookies the last wins, as the server reads them.
  return values.at(-1)?.slice(prefix.length) === "ro" ? "ro" : "en";
}

const noChanges = (): (() => void) => () => undefined;
const englishOnServer = (): "en" => "en";

/** The theme the reader chose, by the rule of the layout's inline script; none chosen: the page follows the system's. */
function chosenMode(): "chamber" | "terracotta" | undefined {
  try {
    const mode = localStorage.getItem("debateai.mode");
    return mode === "chamber" || mode === "terracotta" ? mode : undefined;
  } catch {
    return undefined;
  }
}
const noModeOnServer = (): undefined => undefined;

export default function GlobalError() {
  const locale = useSyncExternalStore(noChanges, cookieLocale, englishOnServer);
  const mode = useSyncExternalStore(noChanges, chosenMode, noModeOnServer);
  const catalog: MessageCatalog = locale === "ro" ? chromeRomanian : chromeEnglish;
  return (
    <html lang={locale} className={`${display.variable} ${sans.variable}`} data-mode={mode}>
      <body>
        <main id="main-content" className="appMain">
          <div className="main narrow">
            <div className="rise gt-msg">
              <Says icon="warn" kind="bad" tag="h1" title={t(catalog, "chrome.error.title")}
                text={<span role="alert">{t(catalog, "chrome.error.body")}</span>}
                acts={<>
                  {/* The layout itself failed, so the whole page is loaded again from the server. The error is not cleared
                      first: that drew the whole site once, for a moment, before the load took it away. */}
                  <button type="button" className="btn" onClick={() => window.location.reload()}>{t(catalog, "chrome.error.retry")}</button>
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
