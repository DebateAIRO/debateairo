import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { CookiePreferencesButton } from "@/components/legal/CookiePreferencesButton";
import type { SiteFooterBilling } from "@/lib/billing/footerBilling";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { LEGAL_PAGES, type LegalPageKey } from "@/lib/legal/pages";

/**
 * The one layout the seven legal pages share (design 15a): side navigation, a numbered text
 * column, and the full footer. It holds no legal prose — every page hands it the heading block
 * and the body — and it is a server component, so the text is in the first HTML response.
 */
export function LegalPageLayout({
  current,
  chromeCatalog,
  legalCatalog,
  eyebrow,
  title,
  meta,
  billing = null,
  locale,
  children
}: {
  current: LegalPageKey;
  chromeCatalog: MessageCatalog;
  legalCatalog: MessageCatalog;
  eyebrow: string;
  title: string;
  meta: string;
  /** Paid plans (P21, R3-4): what the full footer shows of billing; left out, nothing about paying shows. */
  billing?: SiteFooterBilling | null;
  /**
   * The language the navigation and the text are in, when the page loaded them for `?lang=` rather than for the
   * reader's cookie: `<html lang>` follows the cookie, so without this a screen reader reads, say, Arabic text with
   * an English voice (WCAG 3.1.2). The footer is outside it and stays in the cookie's language.
   */
  locale?: string;
  children: ReactNode;
}) {
  return (
    <div className="screen scroll legalPage">
      <div className="legalGrid" lang={locale}>
        <nav className="legalNav" aria-label={t(legalCatalog, "legal.navLabel")}>
          <span className="legalNavHead" aria-hidden>
            {t(chromeCatalog, "chrome.legalPages")}
          </span>
          <ul>
            {LEGAL_PAGES.map(({ key, href, labelKey }) => (
              <li key={key}>
                <a className="legalNavLink" href={href} aria-current={key === current ? "page" : undefined}>
                  {t(chromeCatalog, labelKey)}
                </a>
              </li>
            ))}
            {/* The cookie preferences live here, with the Legal pages, rather than in the site footer. */}
            <li>
              <CookiePreferencesButton className="legalNavLink" label={t(chromeCatalog, "chrome.footer.cookiePreferences")} />
            </li>
          </ul>
        </nav>
        <article className="legalMain">
          <p className="legalEyebrow">{eyebrow}</p>
          <h1 className="legalTitle">{title}</h1>
          <p className="legalMeta">{meta}</p>
          {children}
        </article>
      </div>
      <SiteFooter variant="full" billing={billing} />
    </div>
  );
}
