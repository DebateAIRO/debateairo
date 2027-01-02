"use client";

import * as React from "react";

import type { LegalDocument } from "../../lib/legalDocument";
import type { CatalogLocaleCode } from "@/lib/i18n/locales";
import { LegalDocBlocks, partsLine } from "../legal/LegalDocBlocks";
import { I, Spinner, Tile } from "@/components/ui/kit";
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
 * chrome, same classes, different data and different DOM ids.
 *
 * In `mode="consent"` the acknowledge button is enabled from the moment the modal opens: the
 * reader may read as far as they like, but is never made to scroll to the end before accepting.
 *
 * A text that is still on its way (`document` null, LegalDocumentOnDemand) is waited for in this same dialog: one
 * backdrop and one box, which holds the spinner and then the text. Two dialogs, one after the other, made the backdrop
 * go and come back and the box fade in a second time. The waiting box keeps the room of the text and of the foot, so
 * only its head grows when the text arrives, and the close button stays the same button, so focus stays on it.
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

/** What the dialog says while it has no text: that it is loading, or (with `failed`) that the fetch failed, and the way to try again. */
export type LegalDocumentWaiting = Readonly<{
  /** The id of the line that names the dialog meanwhile. */
  nameId: string;
  loading: string;
  failed?: Readonly<{ title: string; retryLabel: string; retry: () => void }>;
}>;

export type LegalDocumentModalProps = LegalModalProps & {
  /** Null while the text is on its way or could not be fetched; `waiting` then says which. */
  document: LegalDocument | null;
  waiting?: LegalDocumentWaiting;
};

export function LegalDocumentModal({
  document,
  open,
  mode,
  onClose,
  onAcknowledge,
  locale,
  languageSwitch,
  waiting
}: LegalDocumentModalProps): React.ReactElement | null {
  const scrimRef = React.useRef<HTMLDivElement | null>(null);
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const closeRef = React.useRef<HTMLElement | null>(null);
  const catalog = useConsentCatalog();

  // The trap, initial placement on the close control, return on close, backdrop close and the
  // Esc STACK — all of it from the ONE shared helper. This component installs no keydown
  // listener of its own.
  useHideOutside(dialogRef, open);
  useModalSurface(open, { containerRef: dialogRef, initialFocusRef: closeRef, onClose });

  if (!open) return null;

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

  const failed = document === null ? waiting?.failed : undefined;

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
        aria-labelledby={document?.titleId ?? waiting?.nameId}
        aria-busy={document === null ? failed === undefined : undefined}
        data-legal-document={document?.key}
        ref={(node) => {
          dialogRef.current = node;
        }}
      >
        <div className="lm-head">
          {document === null ? null : <Tile icon={document.key === "terms" ? "doc" : "shield"} kind="tell" size="lg" />}
          {document !== null ? (
            <div className="stack g8" lang={locale}>
              <h2 id={document.titleId} className="h-page">
                {document.title}
              </h2>
              <p className="sm t2">{partsLine(document.eyebrow)}</p>
              <p className="t2 read">{document.lede}</p>
            </div>
          ) : failed !== undefined ? (
            <div className="stack g8">
              <h2 className="h-page" id={waiting?.nameId}>{failed.title}</h2>
            </div>
          ) : (
            // In the title's own place, so the close button is where it will be once the text is here.
            <div className="stack g8">
              <div className="row g8">
                <Spinner />
                <p className="sr" role="status" id={waiting?.nameId}>{waiting?.loading}</p>
              </div>
            </div>
          )}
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
        {document === null ? (
          // The text's room, kept empty until it arrives.
          <div className="lm-body" aria-hidden="true" />
        ) : (
        /* `tabindex="0"` plus a name of its own: a keyboard-only reader can focus and page this
            region, and the name says what is inside it rather than repeating the dialog's title. */
        <div className="lm-body" role="region" tabIndex={0} aria-label={document.bodyLabel} lang={locale}>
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
          <p className="lm-end">
            <Tile icon="tick" kind="done" size="sm" />
            <span>{partsLine(document.endMarker)}</span>
          </p>
        </div>
        )}
        {document !== null ? (
          <div className="lm-foot">
            <p className="t2 lm-ask">
              {t(catalog, "consent.policy.questions")} <span className="lm-mail">{document.contact}</span>
            </p>
            {mode === "consent" ? (
              <div className="lm-go">
                <button type="button" className="btn" onClick={acknowledge}>
                  {t(catalog, "consent.policy.acknowledge")}
                </button>
              </div>
            ) : (
              <button type="button" className="btn" onClick={onClose}>
                {t(catalog, "consent.policy.close")}
              </button>
            )}
          </div>
        ) : failed !== undefined ? (
          <div className="lm-foot">
            <button type="button" className="btn" onClick={failed.retry}>
              {failed.retryLabel}
            </button>
          </div>
        ) : (
          // The foot's room while the text is on its way: its own line and a button's height, not drawn and not read.
          <div className="lm-foot" aria-hidden="true" style={{ visibility: "hidden" }}>
            <p className="t2 lm-ask">{t(catalog, "consent.policy.questions")}</p>
            <span className="btn" />
          </div>
        )}
      </div>
    </div>
  );
}
