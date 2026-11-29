"use client";

import { useId, useRef, type RefObject } from "react";
import { LEGAL_INVENTORY } from "../../lib/legal/pages";
import { backdropCloseHandler, useModalSurface } from "./modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { InventoryName } from "@/components/legal/LegalDocBlocks";
import { Facts } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { CookieTile } from "./CookieTile";

/**
 * 10b — the storage card: a read-only list of every item Dialectical Engine stores (`LEGAL_INVENTORY`),
 * drawn as the design's CookieCard (build/app/screens/70-consent.js): a dialog with the crest, the two lights and a
 * blue cookie tile; its two sentences as two fact cards; the 21 rows as a plain scrolling list.
 *
 * One row per `LEGAL_INVENTORY` item, in INV order — the same list /cookies draws and the
 * R17 drift test guards (D-27) — each showing the name, its kind, its purpose and its
 * lifetime. The three strings come from the `legal` catalogue, merged into the consent
 * catalogue by the root layout (D-28), so the card and /cookies show one string per item.
 * Nothing here can be switched: no optional item exists (SPEC-v2 R02, R04).
 *
 * Presentational and prop-driven: it holds no state and reaches no storage, so `CookieConsent`
 * (the ONE state machine) stays the only reader and writer of `debateai.consent`. It opens
 * from five doors and behaves identically from each.
 *
 * **It writes no modal semantics of its own.** Focus trap, initial focus, focus return,
 * backdrop close and the dismiss-key stack all come from the ONE shared helper
 * `modalSemantics.ts`, consumed unchanged (R20). `onDismiss` is what the helper's key arm and
 * backdrop arm call, and what `Close` calls; `Close` is also the initial focus (D-31).
 */
export type CookiePreferencesCardProps = {
  catalog: MessageCatalog;
  /** Closing the card: `Close`, the backdrop and the helper's dismiss key all land here. */
  onDismiss: () => void;
  /** Opens the S02 policy modal in read-only mode, over the card. */
  onRequestPolicy: () => void;
  /**
   * Handed straight to the shared helper, which uses it when the opener it captured is not a
   * usable element AT CLOSE — because the commit that opened this card removed it (the bar's
   * card button), or because it left the page while the card was open. The caller owns it
   * because the bar's control is unmounted while this card is open and comes back as a fresh
   * node; nothing this component could capture would still be on the page at close.
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

export function CookiePreferencesCard({
  catalog,
  onDismiss,
  onRequestPolicy,
  returnFocusRef
}: CookiePreferencesCardProps) {
  const titleId = useId();
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  /**
   * The card is mounted only while it is open — `CookieConsent` renders it in the `card`
   * surface and nowhere else — so `open` is the constant `true` and the helper's
   * mount/unmount IS the open/close.
   */
  useHideOutside(cardRef);
  useModalSurface(true, {
    containerRef: cardRef,
    initialFocusRef: closeRef,
    onClose: onDismiss,
    returnFocusRef
  });

  return (
    <div
      className="scrim rise cc-in consentScrim"
      ref={scrimRef}
      // Resolved at CLICK time, never at render time: `scrimRef.current` is still null during
      // the first render. Only a click landing ON the scrim closes.
      onClick={(event) => backdropCloseHandler(scrimRef.current, onDismiss)(event)}
    >
      <div
        className="dlg wide cc-card crest lit consentCard"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={(node) => {
          cardRef.current = node;
        }}
      >
        <div className="cc-head">
          <CookieTile size="lg" />
          <h2 className="h-sec" id={titleId}>
            {t(catalog, "consent.preferences.title")}
          </h2>
        </div>
        <Facts
          cols="two"
          items={[
            { key: "count", icon: "tick", text: t(catalog, "consent.preferences.factCount") },
            { key: "nothing", icon: "lock", text: t(catalog, "consent.preferences.factNothing") }
          ]}
        />
        {/* The list scrolls and holds only text, so it is a Tab stop of its own: without one
            a keyboard user could never scroll to the items below the fold. */}
        <div className="cc-list" tabIndex={0} role="region" aria-labelledby={titleId}>
          <ul>
            {LEGAL_INVENTORY.map((item) => (
              <li className="cc-item" key={item.name}>
                <div className="cc-what">
                  <InventoryName name={item.name} className="cc-name" />
                  <span className="tag">{t(catalog, item.kindKey)}</span>
                </div>
                <div className="cc-why">
                  <p>{t(catalog, item.purposeKey)}</p>
                  <p className="cc-lasts">
                    <span className="mut">{t(catalog, "consent.preferences.lasts")}</span>
                    <span>{t(catalog, item.lifeKey)}</span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="cc-foot">
          <button type="button" className="btn quiet" onClick={onRequestPolicy}>
            {t(catalog, "consent.preferences.privacyNotice")}
          </button>
          <a className="link" href="/cookies">
            {t(catalog, "consent.link.cookiePolicy")}
          </a>
          <button type="button" className="btn" ref={closeRef} onClick={onDismiss}>
            {t(catalog, "consent.policy.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
