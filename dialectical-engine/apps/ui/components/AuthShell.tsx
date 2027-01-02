"use client";

import { useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import type { MessageCatalog } from "@/lib/i18n/translate";
import authEnglish from "@/messages/en/auth.json";
import { AuthCatalogContext } from "@/components/AuthCatalogProvider";
import { BrandMark } from "@/components/TopBar";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ModeToggle } from "@/components/ModeToggle";
import { ReportProblemLink } from "@/components/BetaNotice";
import { Tile, type IconName } from "@/components/ui/kit";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import { linkShown } from "@/components/auth/linkArrival";
import { useArrivedMark, useSteadyCentre } from "@/components/auth/screenSteady";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";

/*
 * The provider of the reader's `auth` catalogue lives in components/AuthCatalogProvider.tsx, so the root layout can mount
 * it without bringing this screen to every page; it is still exported from here for the auth routes' own layouts.
 */
export { AuthCatalogProvider } from "@/components/AuthCatalogProvider";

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
 *
 * The form is centred in the window's height once per step (a step is known by its title and tile, or by `step`) and then
 * held by its top, and a part that comes after the screen has arrived comes in quickly: components/auth/screenSteady.ts.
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
  say,
  arriving = false,
  step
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
  /** The flow is still choosing its first step from an emailed link's address (components/auth/linkArrival.tsx). */
  arriving?: boolean;
  /**
   * Names the step where the title and the tile cannot: steps of different heights under one title are then each centred
   * for themselves, and a check and its result, whose title changes, keep one top (as AuthParts.tsx's AuthScreen).
   */
  step?: string;
}>) {
  const headline = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const { catalog } = useChromeI18n();
  useLayoutEffect(() => { if (!arriving) linkShown(); }, [arriving]);
  useSteadyCentre(body, `${arriving ? "arriving" : ""}|${step !== undefined ? `step|${step}` : `${icon ?? ""}|${title}`}`);
  useArrivedMark(flow);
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
        <section ref={body} lang={lang} className="authBody" aria-labelledby="auth-title">
          <div ref={flow} className="au-flow rise">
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
