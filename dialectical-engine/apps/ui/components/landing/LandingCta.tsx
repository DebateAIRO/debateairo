import type { JSX } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * "Ask a question" (build/landing/gen.js ctaHtml, Kokonut Particle button): a link to sign-up that returns to the ask
 * page (owner, 11 Dec 2026: the ask buttons lead to register, not to sign in). Its three labels are in the markup (ready
 * to ask, opening sign-up, ready); motion.mjs startCtas shows the second while the browser opens sign-up, and the polite
 * line beside it says so.
 */
export function LandingCta({ id, catalog, label }: { id: string; catalog: MessageCatalog; label?: string }): JSX.Element {
  return (
    <>
      <a className="cta" id={id} href="/sign-up?next=%2Fdebates">
        <canvas className="burst" aria-hidden="true" />
        <span className="clip">
          <span className="lbl" data-s="idle">{label ?? t(catalog, "chrome.startRound")}</span>
          <span className="lbl gone" data-s="pending">
            <svg className="spin" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" opacity=".25" />
              <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>{t(catalog, "home.landing.openingSignUp")}</span>
          </span>
          <span className="lbl gone" data-s="success">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M3.5 8.5 6.5 11.5 12.5 4.5" pathLength={1} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="1" strokeDashoffset="1" />
            </svg>
            <span>{t(catalog, "v4.state.READY")}</span>
          </span>
        </span>
      </a>
      <span className="sr ctaLive" aria-live="polite" />
    </>
  );
}
