"use client";

import { useEffect, useRef } from "react";
import { ReportProblemLink } from "@/components/BetaNotice";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ModeToggle } from "@/components/ModeToggle";
import { BrandMark } from "@/components/TopBar";
import { Spot } from "@/components/ui/kit";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";

/**
 * The age-gate refusal — design document Turn 8 · 8j. One sentence and one way
 * home: no retry, no age hint, no reason. The same screen renders after a
 * reload, a back navigation or a second attempt while the lockout cookie is set.
 *
 * The redesign (build/app/screens/18-public-help.js, AgeRefused): a bare page (data-own-chrome: the bar and the one-line
 * footer step back) with the sign-in shell's own top row (the wordmark, the language, the theme) and its foot line; in
 * the middle the statement card (k.says) with the blue mark of what we tell, its sentence the page's title, and the one
 * way home. Its heading is the card's, written out here so it can take focus.
 */
export function AgeRefusal({ catalog, focusTitle = false }: Readonly<{
  catalog: MessageCatalog;
  /** The refusal replaced the form a submit was made from: focus lands on the heading (keyboard audit 2026-11-12). */
  focusTitle?: boolean;
}>) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { catalog: chrome } = useChromeI18n();
  useEffect(() => {
    if (focusTitle) heading.current?.focus();
  }, [focusTitle]);
  return (
    <div className="ag-page" data-own-chrome="">
      <div className="authTop">
        <BrandMark href="/" />
        <span className="row g8"><LanguageSwitcher /><ModeToggle /></span>
      </div>
      <div className="ag-main">
        <section className="says panel lg lit crest mid" aria-labelledby="age-refusal-title" data-screen="age-refusal">
          <Spot icon="user" kind="tell" />
          <div className="saysT">
            <h1 className="h-page" id="age-refusal-title" ref={heading} tabIndex={focusTitle ? -1 : undefined}>{t(catalog, "auth.ageRefusal.title")}</h1>
            <div className="saysA"><a className="btn out" href="/">{t(catalog, "auth.ageRefusal.home")}</a></div>
          </div>
        </section>
      </div>
      <div className="authFoot">
        <span>{`© ${new Date().getFullYear()} ${COMPANY.legalName}`}</span>
        <a href="/contact">{t(chrome, "chrome.footer.contact")}</a>
        <a href="/legal">{t(chrome, "chrome.legalPages")}</a>
        <ReportProblemLink />
      </div>
    </div>
  );
}
