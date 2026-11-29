"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import type { MessageCatalog } from "@/lib/i18n/translate";
import authEnglish from "@/messages/en/auth.json";
import { BrandMark } from "@/components/TopBar";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ModeToggle } from "@/components/ModeToggle";
import { ReportProblemLink } from "@/components/BetaNotice";
import { Tile, type IconName } from "@/components/ui/kit";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";

/**
 * The reader's `auth` catalogue for the client-only auth routes (/enroll-mfa and
 * its /verify-email entry), SERVED WITH THE SERVER RENDER by those routes'
 * layouts (FIX-DEBATE-CATALOGS follow-up 4, review F5). It replaces 35 client
 * `import()` chunks behind an English first state, so the enrolment page paints
 * in the reader's locale on its first render and never falls back to English
 * when a chunk fails.
 */
const AuthCatalogContext = createContext<MessageCatalog | null>(null);

export function AuthCatalogProvider({ catalog, children }: { catalog: MessageCatalog; children: ReactNode }) {
  return <AuthCatalogContext.Provider value={catalog}>{children}</AuthCatalogContext.Provider>;
}

export function useSelectedAuthCatalog(locale: LocaleCode): MessageCatalog {
  const served = useContext(AuthCatalogContext);
  if (served !== null) return served;
  // English catalog aliases can render isolated components without a served provider.
  if (catalogLocale(locale) === "en") return authEnglish;
  throw new Error(
    `useSelectedAuthCatalog: no auth catalogue was served for "${locale}"; mount AuthCatalogProvider with the locale's auth namespace`
  );
}

/*
 * The sign-in shell of the redesign (build/app/kit.js shells.auth, build/app/screens/30-auth.js): the form on the left,
 * the threads on the right. The bar and the one-line footer step back (data-own-chrome): the shell has its own top row
 * (the wordmark, the language and the theme) and its own foot line. The right-hand side is hidden on a phone and from
 * screen readers, so nothing a person needs is put there; it carries one large sentence (`say`, by default the screen's
 * eyebrow, which the design moved there). The screen's head is the design's (k.head in 30-auth.js): a tile of both colours
 * when `icon` is given, the title, and the lede.
 */
export function AuthShell({
  eyebrow,
  lang,
  title,
  description,
  children,
  footer,
  focusTitle = false,
  icon,
  say
}: Readonly<{
  eyebrow: string;
  lang?: string;
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
  /** Moves focus to the headline when the screen opens (it replaced a form whose control had focus). */
  focusTitle?: boolean;
  /** The head's tile (both colours: the engine itself, which claims nothing). */
  icon?: IconName;
  /** The large sentence on the threads' side; absent: the eyebrow. */
  say?: string;
}>) {
  const headline = useRef<HTMLHeadingElement>(null);
  const { catalog } = useChromeI18n();
  useEffect(() => {
    if (focusTitle) headline.current?.focus();
  }, [focusTitle]);
  return (
    <div className="auth" data-own-chrome="">
      <div className="authMain">
        <div className="authTop">
          <BrandMark href="/" />
          <span className="row g8"><LanguageSwitcher /><ModeToggle /></span>
        </div>
        <section lang={lang} className="authBody" aria-labelledby="auth-title">
          <div className="au-flow rise">
            <div className="stack g12 au-head">
              {icon === undefined ? null : <Tile icon={icon} kind="pair" size="lg" />}
              <h1 className="h-page" id="auth-title" ref={headline} tabIndex={focusTitle ? -1 : undefined}>{title}</h1>
              {description ? <p className="lead">{description}</p> : null}
            </div>
            {children}
            {footer === null ? null : <div className="au-foot">{footer}</div>}
          </div>
        </section>
        <div className="authFoot">
          <span>{`© ${new Date().getFullYear()} ${COMPANY.legalName}`}</span>
          <a href="/contact">{t(catalog, "chrome.footer.contact")}</a>
          <a href="/legal">{t(catalog, "chrome.legalPages")}</a>
          <ReportProblemLink />
        </div>
      </div>
      <ThreadsHost as="aside" className="authSide" density={0.5} aria-hidden="true">
        <p className="h-big authSay" data-quiet="" data-flow-focus="">{say ?? eyebrow}</p>
      </ThreadsHost>
    </div>
  );
}
