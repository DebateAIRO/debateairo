"use client";

import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** One note under something the person typed: the check's proposed rewrite of it, when it gave one. */
export type TypedNote = Readonly<{ rewrite: string | null }>;

/**
 * The note under one thing the person typed for a dig on a public debate, refused for details that could identify a person: why, in
 * plain words; then the check's proposed rewrite, marked as written by AI, with "Use this wording", or, with none, what to do. Nothing is
 * sent. The public page's dig box and the owner's own map show the same note.
 */
export function V4TypedTextNote({ of, note, found, catalog, onUse, disabled }: Readonly<{ of: "view" | "question"; note: TypedNote; found: string;
  catalog: MessageCatalog; onUse: (text: string) => void; disabled: boolean }>) {
  return (
    <div className="stack g4" data-typed-text-note={of}>
      <p className="sm err" data-typed-text-found=""><I.warn /><span>{found}</span></p>
      {note.rewrite === null ? <p className="sm t2" data-typed-text-take-out="">{t(catalog, "v4.dig.personalDetails.boxTakeOut")}</p> : (
        <>
          <p className="sm t2">{t(catalog, "v4.dig.personalDetails.alternativeIntro")}</p>
          <p className="sm" dir="auto" data-ai-generated="true" data-typed-text-rewrite="">{note.rewrite}</p>
          <p className="sm t2">{t(catalog, "v4.ask.personalDetails.alternativeMark")}</p>
          <p>
            <button type="button" className="btn quiet sm" disabled={disabled} data-typed-text-use="" onClick={() => onUse(note.rewrite!)}>
              {t(catalog, "v4.ask.personalDetails.useAlternative")}
            </button>
          </p>
        </>
      )}
    </div>
  );
}
