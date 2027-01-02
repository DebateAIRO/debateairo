"use client";

import { requestPreferences } from "../../lib/consent";

/**
 * Reopens the cookie preferences card from the cookie policy page (the Legal pages' menu links to /cookies instead). The card and its
 * state machine are `CookieConsent`'s, mounted once by the root layout; this control only asks,
 * through the same request channel Settings → Privacy uses, and lends itself as the opener so
 * focus returns here when the card closes.
 */
export function CookiePreferencesButton({ label, className }: { label: string; className: string }) {
  return (
    <button type="button" className={className} onClick={(event) => {
      // Safari does not focus a button that is pressed, and the card gives the focus back to what had it.
      event.currentTarget.focus({ preventScroll: true });
      requestPreferences(event.currentTarget);
    }}>
      {label}
    </button>
  );
}
