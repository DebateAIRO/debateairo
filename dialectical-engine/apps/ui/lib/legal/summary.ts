import type { LegalDocument, LegalDocumentKey } from "@/lib/legalDocument";

/**
 * What a page needs to know about a legal document without showing it: which edition it is (`version` and
 * `sha256`, which an acceptance names) and the section headings (the Italy approval box names five Terms sections
 * by their own headings). Every page carries this for the reader's language; the full text is a separate file the
 * browser fetches only when a person opens the document.
 */
export type LegalDocumentSummary = Readonly<{
  key: LegalDocumentKey;
  version: string;
  sha256: string;
  sections: readonly Readonly<{ no: string; title: string }>[];
}>;

/** Cut from the full document itself, so a summary and the text it stands for can never disagree. */
export function summarizeLegalDocument(document: LegalDocument): LegalDocumentSummary {
  return Object.freeze({
    key: document.key,
    version: document.version,
    sha256: document.sha256,
    sections: Object.freeze(document.sections.map(({ no, title }) => Object.freeze({ no, title })))
  });
}

/** Whether a loaded text is the edition a summary names. */
export function sameEdition(
  a: Readonly<{ version: string; sha256: string }>,
  b: Readonly<{ version: string; sha256: string }>
): boolean {
  return a.version === b.version && a.sha256 === b.sha256;
}
