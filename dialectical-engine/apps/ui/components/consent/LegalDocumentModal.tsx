"use client";

import * as React from "react";

import type { LegalDocument } from "../../lib/legalDocument";
import type { CatalogLocaleCode } from "@/lib/i18n/locales";
import { LegalDocBlocks, partsLine } from "../legal/LegalDocBlocks";
import { I, Tile } from "@/components/ui/kit";
import type { LegalLanguageSwitch } from "./canadaLegalLanguage";
import { backdropCloseHandler, prefersReducedMotion, useModalSurface } from "./modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { t } from "@/lib/i18n/translate";
import { useConsentCatalog } from "./useConsentCatalog";

/**
 * The ONE legal-document modal (build/app/screens/70-consent.js, LegalModal), shared by the Privacy Policy and the
 * Terms of Service. Standalone and prop-driven: it owns no consent state, reads and writes no storage,
 * and holds no legal prose of its own — every string it shows comes from the `document` it is
 * given, which `apps/ui/scripts/generate-legal-data.mjs` produces from the drafts under
 * `apps/ui/legal/`, and its chrome copy (close, questions, gate hint, acknowledge) from the
 * `consent` catalogue of the interface locale. Its modal semantics come from the ONE shared
 * helper `./modalSemantics`.
 *
 * `PrivacyPolicyModal` and `TermsOfServiceModal` are thin twins over this component: same
 * chrome, same scroll-to-end gate, same classes, different data and different DOM ids.
 */
export type LegalModalProps = {
  open: boolean;
  mode: "read" | "consent";
  onClose: () => void;
  onAcknowledge?: () => void;
  /** Sign-up in Canada: the document's own language, which the page's may not be. */
  locale?: CatalogLocaleCode;
  /** Sign-up in Canada: the French/English switch, shown at the top of the text in `mode="consent"` only. */
  languageSwitch?: LegalLanguageSwitch;
};

export type LegalDocumentModalProps = LegalModalProps & { document: LegalDocument };

/**
 * The scroll-to-end criterion's slack, in pixels (`SPEC.md` R15). DERIVED, not conventional: the
 * body text is 11.5px at `line-height: 1.65` ≈ 19px per line, so 8px is under half a line — the
 * end marker cannot count as reached while a line of text is still hidden — while still
 * absorbing the sub-pixel and browser-zoom rounding that exact equality does not.
 */
const SCROLL_SLACK = 8;

export function LegalDocumentModal({
  document,
  open,
  mode,
  onClose,
  onAcknowledge,
  locale,
  languageSwitch
}: LegalDocumentModalProps): React.ReactElement | null {
  const scrimRef = React.useRef<HTMLDivElement | null>(null);
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const closeRef = React.useRef<HTMLElement | null>(null);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const endRef = React.useRef<HTMLParagraphElement | null>(null);
  const [reachedEnd, setReachedEnd] = React.useState(false);
  // A different document (the Canadian French/English switch swaps it in place) has not been read
  // to its end yet, so the latch starts over for it.
  const [gatedDocument, setGatedDocument] = React.useState(document.sha256);
  if (gatedDocument !== document.sha256) {
    setGatedDocument(document.sha256);
    setReachedEnd(false);
  }
  // Counts presses of the still-locked button; each one re-says the hint (focus stays put: this
  // directory's only focus handling is the shared helper's).
  const [lockedPresses, setLockedPresses] = React.useState(0);
  const catalog = useConsentCatalog();

  // The trap, initial placement on the close control, return on close, backdrop close and the
  // Esc STACK — all of it from the ONE shared helper. This component installs no keydown
  // listener of its own.
  useHideOutside(dialogRef, open);
  useModalSurface(open, { containerRef: dialogRef, initialFocusRef: closeRef, onClose });

  React.useEffect(() => {
    // `mode="read"` applies no scroll-to-end gate at all (R14), so the listeners are not even
    // attached there.
    if (!open || mode !== "consent") return undefined;
    const region = bodyRef.current;
    if (region === null) return undefined;
    const evaluate = (): void => {
      // The latch lives in the updater: once true it is never recomputed to false, so scrolling
      // back up to re-read a section cannot take the button away again.
      setReachedEnd(
        (latched) =>
          latched || region.scrollTop + region.clientHeight >= region.scrollHeight - SCROLL_SLACK
      );
    };
    evaluate();
    region.addEventListener("scroll", evaluate);
    // A screen reader reads with its own cursor and scrolls each line it reads into view; it
    // does not page this region. The end marker coming into view is the same "reached the end"
    // the scroll criterion measures, so it latches the gate too.
    const end = endRef.current;
    const observer =
      end !== null && typeof IntersectionObserver === "function"
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) setReachedEnd(true);
            },
            { root: region }
          )
        : null;
    if (observer !== null && end !== null) observer.observe(end);
    // On `resize` too, and on `window`: a taller viewport can show the end of the document
    // without the reader scrolling at all, and a criterion bound only to `scroll` would leave
    // the button disabled with the end marker in plain sight.
    window.addEventListener("resize", evaluate);
    return () => {
      observer?.disconnect();
      region.removeEventListener("scroll", evaluate);
      window.removeEventListener("resize", evaluate);
    };
  }, [open, mode, document.sha256]);

  if (!open) return null;

  const gateOpen = reachedEnd;

  const acknowledge = (): void => {
    // The ONLY route that ticks the box, and it exists only in `mode="consent"`. `×`, Esc and
    // the backdrop reach `onClose` and nothing else, so no dismissal can consent on the
    // reader's behalf. Acknowledge first, then close, so the consumer sees the acknowledgement
    // before the surface goes away.
    onAcknowledge?.();
    onClose();
  };

  const jumpTo = (target: string): void => {
    const section = dialogRef.current?.querySelector<HTMLElement>(`[id="${target}"]`) ?? null;
    // Guarded on both hops: jsdom 30.0.1 has no `Element.prototype.scrollIntoView` at all, so an
    // unguarded call throws a TypeError naming a DOM API and the failure reads as an environment
    // bug rather than as this component's. A reader who asked for no animation gets none.
    section?.scrollIntoView?.({
      block: "start",
      behavior: prefersReducedMotion() ? "auto" : "smooth"
    });
    // Focus follows the jump, without a second scroll: left on the pill, it scrolled out of view and the next Tab
    // brought the text back to the top (keyboard audit 2026-11-12).
    section?.focus({ preventScroll: true });
  };

  return (
    <div
      className="scrim rise cc-in"
      ref={scrimRef}
      // Resolved at CLICK time, never at render time: `scrimRef.current` is still null during
      // the first render, and a handler built then would close on nothing.
      onClick={(event) => backdropCloseHandler(scrimRef.current, onClose)(event)}
    >
      <div
        className="dlg lm crest lit"
        role="dialog"
        aria-modal="true"
        aria-labelledby={document.titleId}
        data-legal-document={document.key}
        ref={(node) => {
          dialogRef.current = node;
        }}
      >
        <div className="lm-head">
          <Tile icon={document.key === "terms" ? "doc" : "shield"} kind="tell" size="lg" />
          <div className="stack g8" lang={locale}>
            <h2 id={document.titleId} className="h-page">
              {document.title}
            </h2>
            <p className="sm t2">{partsLine(document.eyebrow)}</p>
            <p className="t2 read">{document.lede}</p>
          </div>
          <button
            type="button"
            className="ibtn"
            aria-label={t(catalog, "consent.policy.close")}
            onClick={onClose}
            ref={(node) => {
              closeRef.current = node;
            }}
          >
            <I.x />
          </button>
        </div>
        {/* `tabindex="0"` plus a name of its own: paging this region is the ONLY way a
            keyboard-only reader can satisfy the scroll gate, and the name says what is inside
            it rather than repeating the dialog's title. */}
        <div className="lm-body" role="region" tabIndex={0} aria-label={document.bodyLabel} lang={locale} ref={bodyRef}>
          {/* The one switch, above the text. Its name is in the language it leads to, and it stays
              the same button across the swap, so focus stays on it. */}
          {languageSwitch !== undefined && mode === "consent" ? (
            <p className="lm-lang">
              <button type="button" className="link" lang={languageSwitch.lang} onClick={languageSwitch.onSwitch}>
                {languageSwitch.name}
              </button>
            </p>
          ) : null}
          <div className="lm-jumps">
            {document.jumps.map((jump) => (
              <button key={jump.target} type="button" className="tag" data-jump={jump.target} onClick={() => jumpTo(jump.target)}>
                {jump.label}
              </button>
            ))}
          </div>
          <div className="doc">
            {document.sections.map((section) => (
              <section key={section.no} id={`${document.sectionIdPrefix}${section.no}`} className="sec" tabIndex={-1}>
                <span className="secNo" aria-hidden="true">
                  {section.no}
                </span>
                <div>
                  <h3>{section.title}</h3>
                  <LegalDocBlocks docKey={document.key} sectionNo={section.no} blocks={section.blocks} />
                </div>
              </section>
            ))}
          </div>
          <p className="lm-end" ref={endRef}>
            <Tile icon="tick" kind="done" size="sm" />
            <span>{partsLine(document.endMarker)}</span>
          </p>
        </div>
        <div className="lm-foot">
          <p className="t2 lm-ask">
            {t(catalog, "consent.policy.questions")} <span className="lm-mail">{document.contact}</span>
          </p>
          {mode === "consent" ? (
            <div className="lm-go">
              <button
                type="button"
                className={gateOpen ? "btn" : "btn off"}
                aria-disabled={!gateOpen ? "true" : undefined}
                aria-describedby={document.gateHintId}
                onClick={gateOpen ? acknowledge : () => setLockedPresses((count) => count + 1)}
              >
                {gateOpen ? null : <I.lock />}
                {t(catalog, "consent.policy.acknowledge")}
              </button>
              {/* Why the button is locked, or that it no longer is: a visible line under it (never a tooltip,
                  which a keyboard user and a screen reader cannot reach), and the button's description. It is
                  orange while it asks the reader to scroll and blue once it tells them they may go on. */}
              <p id={document.gateHintId} className={gateOpen ? "lm-why tell" : "lm-why ask"}>
                {gateOpen ? <I.tick /> : <I.chev />}
                <span>{t(catalog, gateOpen ? "consent.policy.gateOpened" : "consent.policy.gateHint")}</span>
              </p>
              {/* What a screen reader is told when the gate opens, and again on each press of the locked button. */}
              <span className="srOnly" role="status">
                {gateOpen ? (
                  t(catalog, "consent.policy.gateOpened")
                ) : lockedPresses > 0 ? (
                  <span key={lockedPresses}>{t(catalog, "consent.policy.gateHint")}</span>
                ) : null}
              </span>
            </div>
          ) : (
            <button type="button" className="btn" onClick={onClose}>
              {t(catalog, "consent.policy.close")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
