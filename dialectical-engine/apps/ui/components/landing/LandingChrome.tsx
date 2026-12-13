import { AccountMenu } from "@/components/AccountMenu";
import { BetaBadge } from "@/components/BetaNotice";
import type { JSX } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { I } from "@/components/ui/kit";
import { LandingThemeToggle } from "./LandingThemeToggle";
import { replayCopy } from "./replayCopy";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * The landing's own top bar (build/landing/gen.js, the nav): the wordmark and its Beta mark, Method, Pricing, the
 * language and the theme, Log in, and "Ask a question". It sticks to the top of the window: clear over the hero, the
 * page's ground once the page has scrolled (motion.mjs startNav). On phones the links move to the bottom dock.
 * Owner, 28 Nov 2026: the language and the theme are this bar's at every width (the footers no longer hold them); on a
 * phone they draw as their marks alone and the button says "Ask".
 * `pricingHref`: the pricing page while billing is on; while it is off (the pricing page is "not found"), the
 * closing's "Start free" line, which then carries the landing's plans id.
 */
export function LandingChrome({ catalog, pricingHref = "#pricing" }: { catalog: MessageCatalog; pricingHref?: string }): JSX.Element {
  return (
    <header className="navBar" id="navBar" data-landing-section="chrome">
      <div className="wrap nav">
        <a className="brand" href="#top">
          <span className="wm">Dialectical Engine</span>
          {/* A visitor learns before signing up that the site is in Beta; "Report a problem" is under the hero and in the footer. */}
          <BetaBadge />
        </a>
        <nav className="links" aria-label={t(catalog, "chrome.landingNavigation")}>
          <a className="hideS" href="#method">{t(catalog, "chrome.method")}</a>
          <a className="hideS" href={pricingHref}>{t(catalog, "chrome.pricing")}</a>
          {/* The app's language list, in the landing's look (app/design/screens/landing.css names the language). */}
          <span className="landingLang"><LanguageSwitcher /></span>
          <LandingThemeToggle
            toDark={t(catalog, "chrome.switchToDark")} toLight={t(catalog, "chrome.switchToLight")}
          />
          {/* The landing renders only without a session cookie, so the visitor is signed out. */}
          <AccountMenu catalog={catalog} authenticated={false} signInHref="/login" signInClassName="hideS" />
          {/* On a phone "Ask", as the app's top bar says it (kit.top), so the bar keeps the language and the theme. */}
          <a className="navCta" href="/sign-up?next=%2Fdebates">
            <span className="hideS">{t(catalog, "chrome.startRound")}</span><span className="showS">{t(catalog, "chrome.askShort")}</span>
          </a>
        </nav>
      </div>
    </header>
  );
}

// Keep the replay mounted when visitors compare plans. The desktop pricing link still opens /pricing.
export function LandingDock({ catalog, locale, plansHref }: {
  catalog: MessageCatalog; locale: string; plansHref: string;
}): JSX.Element {
  const copy = replayCopy(locale);
  return (
    <nav className="landingDock" aria-label={t(catalog, "chrome.landingNavigation")}>
      <a href={copy ? "#example" : "#map"} aria-current="location">
        <span>
          <svg className="ic" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
            <path d="M4 2.5 13 8 4 13.5Z"/>
          </svg>
          {copy && <small aria-hidden="true" />}
        </span>
        {copy?.demoLabel ?? t(catalog, "home.exampleLabel")}
      </a>
      <a href="#method"><span><I.map /></span>{t(catalog, "chrome.method")}</a>
      <a href={plansHref}><span><I.card /></span>{t(catalog, "chrome.footer.pricing")}</a>
      <a href="/login" data-passkey-first=""><span><I.user /></span>{copy?.loginLabel ?? t(catalog, "chrome.logIn")}</a>
    </nav>
  );
}
