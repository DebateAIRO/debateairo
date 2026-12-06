"use client";

import * as React from "react";

import type { LegalDocumentKey } from "@/lib/legalDocument";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { I, Spinner } from "@/components/ui/kit";
import { useHideOutside } from "@/components/dialogSurface";
import { LegalDocumentModal, type LegalModalProps } from "./LegalDocumentModal";
import { backdropCloseHandler, useModalSurface } from "./modalSemantics";
import { useConsentCatalog } from "./useConsentCatalog";
import { useLegalDocumentText, type LegalDocumentText } from "./useLegalDocument";

/**
 * Opens one legal document whose text is fetched only now. While the text is on its way the dialog shows a spinner
 * and says "Loading…" to screen readers; if the fetch fails it says so and offers to try again.
 *
 * A text that is not the edition the page was rendered with (a release went out in between) is never offered for
 * consent: in `mode="consent"` the dialog closes, and the screen that asked for the acceptance sees the same fact
 * (useLegalDocumentSummary's `stale`) and asks for a reload, as it does when the server refuses a stale pair. In
 * `mode="read"` nothing is accepted, so the text is simply shown.
 */
export function LegalDocumentOnDemand({
  documentKey,
  ...props
}: LegalModalProps & { documentKey: LegalDocumentKey }): React.ReactElement | null {
  const text = useLegalDocumentText(documentKey, props.locale);
  const refused = props.open && props.mode === "consent" && text.state === "ready" && text.stale;
  const close = React.useRef(props.onClose);
  close.current = props.onClose;
  React.useEffect(() => {
    if (refused) close.current();
  }, [refused]);

  if (!props.open || refused) return null;
  if (text.state === "ready") return <LegalDocumentModal document={text.document} {...props} />;
  return <LegalDocumentPending text={text} onClose={props.onClose} />;
}

function LegalDocumentPending({
  text,
  onClose
}: Readonly<{ text: Exclude<LegalDocumentText, { state: "ready" }>; onClose: () => void }>): React.ReactElement {
  const scrimRef = React.useRef<HTMLDivElement | null>(null);
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const closeRef = React.useRef<HTMLElement | null>(null);
  const consent = useConsentCatalog();
  const { catalog } = useChromeI18n();
  const nameId = React.useId();
  // The same modal behaviour as the document itself: focus inside, Esc and the backdrop close, the page behind hidden.
  useHideOutside(dialogRef, true);
  useModalSurface(true, { containerRef: dialogRef, initialFocusRef: closeRef, onClose });

  return (
    <div className="scrim rise cc-in" ref={scrimRef} onClick={(event) => backdropCloseHandler(scrimRef.current, onClose)(event)}>
      <div
        className="dlg lm crest lit"
        role="dialog"
        aria-modal="true"
        aria-labelledby={nameId}
        aria-busy={text.state === "loading"}
        ref={(node) => {
          dialogRef.current = node;
        }}
      >
        <div className="lm-head">
          {text.state === "loading" ? (
            <div className="row g8">
              <Spinner />
              <p className="sr" role="status" id={nameId}>{t(catalog, "v4.common.loading")}</p>
            </div>
          ) : (
            <h2 className="h-page" id={nameId}>{t(catalog, "chrome.error.title")}</h2>
          )}
          <button
            type="button"
            className="ibtn"
            aria-label={t(consent, "consent.policy.close")}
            onClick={onClose}
            ref={(node) => {
              closeRef.current = node;
            }}
          >
            <I.x />
          </button>
        </div>
        {text.state === "failed" ? (
          <div className="lm-foot">
            <button type="button" className="btn" onClick={text.retry}>
              {t(catalog, "chrome.error.retry")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
