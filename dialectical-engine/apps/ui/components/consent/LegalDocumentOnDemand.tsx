"use client";

import * as React from "react";

import type { LegalDocumentKey } from "@/lib/legalDocument";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t } from "@/lib/i18n/translate";
import { LegalDocumentModal, type LegalModalProps } from "./LegalDocumentModal";
import { useLegalDocumentText } from "./useLegalDocument";

/**
 * Opens one legal document whose text is fetched only now. While the text is on its way the dialog shows a spinner
 * and says "Loading…" to screen readers; if the fetch fails it says so and offers to try again. It is one dialog
 * from the press to the text (LegalDocumentModal draws the wait too): the backdrop comes once and stays.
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
  const { catalog } = useChromeI18n();
  const nameId = React.useId();
  const refused = props.open && props.mode === "consent" && text.state === "ready" && text.stale;
  const close = React.useRef(props.onClose);
  close.current = props.onClose;
  React.useEffect(() => {
    if (refused) close.current();
  }, [refused]);

  if (!props.open || refused) return null;
  if (text.state === "ready") return <LegalDocumentModal document={text.document} {...props} />;
  return (
    <LegalDocumentModal
      document={null}
      waiting={{
        nameId,
        loading: t(catalog, "v4.common.loading"),
        failed: text.state === "failed"
          ? { title: t(catalog, "chrome.error.title"), retryLabel: t(catalog, "chrome.error.retry"), retry: text.retry }
          : undefined
      }}
      {...props}
    />
  );
}
