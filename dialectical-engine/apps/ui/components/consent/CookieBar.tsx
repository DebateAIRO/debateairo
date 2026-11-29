"use client";

/**
 * 10a — the first-visit cookie notice (build/app/screens/70-consent.js, CookieBar).
 *
 * Presentational and prop-driven: it is handed its two callbacks and reaches no storage of
 * its own, so `CookieConsent` (the ONE state machine) stays the only reader and writer of
 * `debateai.consent`.
 *
 * Dialectical Engine stores only strictly necessary items, so the notice offers no choice and asks for
 * no consent (SPEC-v2 R01, R05): a link to the cookie policy, a button that opens the storage
 * card, and an acknowledgement — in that DOM order, the tab order DONE.md draws.
 *
 * It is a labelled REGION, not a dialog: it never pulls focus and never traps it (R20), so the
 * page behind it stays operable. Copy comes from the consent catalogue; its look is the design's
 * (`.cc-bar` in app/design/screens/70-consent.css): a surface over the foot of the window with the
 * crest, the two lights and a blue tile with a cookie. It keeps the `consentBar` class: the shell
 * keeps room for it at the page's end (`.appShell:has(> .consentBar)`, app/design/base.css).
 */
import type { RefObject } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { CookieTile } from "./CookieTile";

export type CookieBarProps = {
  catalog: MessageCatalog;
  /** Records the acknowledgement and closes the bar. */
  onAcknowledge: () => void;
  /**
   * Opens the storage card. `opener` is carried only so focus can be returned to this button
   * on close; it is never a discriminator of behaviour. Same shape as `requestPreferences` in
   * `apps/ui/lib/consent.ts`, which every other door uses.
   */
  onOpenCard: (opener: HTMLElement | null) => void;
  /**
   * Attached to the card button, so the ONE shared modal helper can put focus back on THIS
   * bar's control when the card closes. The bar is unmounted while the card is open, so the
   * reference is re-attached to the fresh button when the bar returns — which is why it is the
   * caller's ref and not the card's capture. The bar moves no focus itself: it only lends the node.
   */
  cardButtonRef?: RefObject<HTMLButtonElement | null>;
  /**
   * Attached to the bar itself, so the caller can measure how much of the window's foot it covers and keep focused
   * controls clear of it (`useConsentBarRoom`, keyboard audit 12 Nov 2026). Lent, like the button: the bar measures nothing.
   */
  barRef?: RefObject<HTMLElement | null>;
};

export function CookieBar({ catalog, onAcknowledge, onOpenCard, cardButtonRef, barRef }: CookieBarProps) {
  return (
    <section className="consentBar cc-bar crest lit" role="region" aria-label={t(catalog, "consent.bar.label")} ref={barRef}>
      <div className="cc-barSay">
        <CookieTile />
        <div className="cc-barText">
          <p className="b">{t(catalog, "consent.bar.title")}</p>
          <p className="sm t2">{t(catalog, "consent.bar.body")}</p>
        </div>
      </div>
      <div className="cc-barActs">
        <a className="link" href="/cookies">
          {t(catalog, "consent.link.cookiePolicy")}
        </a>
        <button type="button" className="btn out" ref={cardButtonRef} onClick={(event) => onOpenCard(event.currentTarget)}>
          {t(catalog, "consent.bar.whatWeStore")}
        </button>
        <button type="button" className="btn" onClick={onAcknowledge}>
          {t(catalog, "consent.bar.acknowledge")}
        </button>
      </div>
    </section>
  );
}
