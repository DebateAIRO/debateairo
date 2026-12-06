"use client";

import { createContext, type ReactElement, type ReactNode } from "react";
import type { LocaleCode } from "@/lib/i18n/locales";
import type { LegalDocumentSummary } from "@/lib/legal/summary";

/**
 * The two legal documents of the reader's language, as summaries only: their editions and headings, never their
 * text. Every page carries this; the text is fetched when a person opens a document (useLegalDocument.ts).
 */
export type LegalDocumentsContextValue = Readonly<{
  locale: LocaleCode;
  privacy: LegalDocumentSummary;
  terms: LegalDocumentSummary;
}>;

export const LegalDocumentsContext = createContext<LegalDocumentsContextValue | null>(null);

export function LegalDocumentsProvider(props: {
  locale: LocaleCode;
  privacy: LegalDocumentSummary;
  terms: LegalDocumentSummary;
  children: ReactNode;
}): ReactElement {
  const { children, ...value } = props;
  return <LegalDocumentsContext.Provider value={value}>{children}</LegalDocumentsContext.Provider>;
}
