import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import type { IconName } from "@/components/ui/kit";
import type { SiteFooterBilling } from "@/lib/billing/footerBilling";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { LEGAL_PAGES, type LegalPageKey } from "@/lib/legal/pages";
import { LegalHead, partsLine } from "./LegalDocBlocks";
import { LegalNav } from "./LegalNav";

/** The blue tile at the head of each legal page (build/app/screens/50-legal.js). */
const PAGE_ICON: Readonly<Record<LegalPageKey, IconName>> = {
  notice: "users",
  terms: "doc",
  versions: "clock",
  privacy: "lock",
  cookies: "key",
  providers: "send",
  health: "shield"
};

/**
 * The one layout the legal pages share (the design's `legal` shell): the menu of the seven legal pages beside the text,
 * the text column with its head (a surface with the crest, the two lights and a blue tile), and the full footer. It
 * holds no legal prose — every page hands it the head's three strings and the body — and it is a server component, so
 * the text is in the first HTML response.
 */
export function LegalPageLayout({
  current,
  chromeCatalog,
  legalCatalog,
  eyebrow,
  title,
  meta,
  icon,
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
  /** The head's tile; left out, the page's own (a list of versions and an archived text pass the clock). */
  icon?: IconName;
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
    <>
      <div className="main legalGrid" lang={locale}>
        <LegalNav
          label={t(legalCatalog, "legal.navLabel")}
          head={t(chromeCatalog, "chrome.legalPages")}
          links={LEGAL_PAGES.map(({ key, href, labelKey }) => ({ key, href, text: t(chromeCatalog, labelKey), on: key === current }))}
          cookies={t(chromeCatalog, "chrome.footer.cookiePreferences")}
        />
        <article className="doc">
          <LegalHead icon={icon ?? PAGE_ICON[current]} eyebrow={partsLine(eyebrow)} title={title} meta={partsLine(meta)} />
          {children}
        </article>
      </div>
      <SiteFooter variant="full" billing={billing} />
    </>
  );
}
