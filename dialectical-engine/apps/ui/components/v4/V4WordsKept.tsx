"use client";

import { useId, useRef } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { useDigUndo, type DigTypedWords } from "@/lib/v4/digUndo";

/** What each box of kept words is called: the names their fields had where they were typed. */
const LABELS: Readonly<Record<DigTypedWords["of"], string>> = Object.freeze({
  VIEW: "v4.suggest.ownViewLabel", QUESTION: "v4.digBrief.noneLabel", ANSWER: "v4.digBrief.otherLabel",
  REPORT_WHERE: "v4.public.flag.where", REPORT_CLAIM: "v4.public.flag.claim"
});

/** What the person typed in a box that went from the page, each text in a box to copy from (focus selects it). Nothing is kept anywhere else. */
export function V4TypedWordsKept({ typed, catalog }: Readonly<{ typed: readonly DigTypedWords[]; catalog: MessageCatalog }>) {
  const id = useId();
  return (
    <span className="stack g8 m4UndoTyped" data-dig-typed-kept="">
      <span className="sm">{t(catalog, "v4.wordsKept")}</span>
      {typed.map((words, at) => (
        <span className="stack g4" key={`${String(at)}:${words.of}`}>
          <label className="sm b" htmlFor={`${id}-${String(at)}`}>{t(catalog, LABELS[words.of])}</label>
          <textarea id={`${id}-${String(at)}`} className="textarea" rows={2} dir="auto" readOnly value={words.text}
            onFocus={(event) => event.currentTarget.select()} />
        </span>
      ))}
    </span>
  );
}

/**
 * The same in the page itself, for the words of boxes a new drawing took away. A text a dig's note holds is not said twice, nor once that
 * note was closed; kept again later, it is.
 */
export function V4WordsKept({ typed, onClose, catalog }: Readonly<{ typed: readonly DigTypedWords[]; onClose: () => void; catalog: MessageCatalog }>) {
  const inNotes = useRef(new WeakSet<DigTypedWords>());
  const noted = new Set(useDigUndo().flatMap((entry) => (entry.result?.kind === "REFUSED" ? entry.result.typed ?? [] : [])).map((words) => words.text.trim()));
  for (const words of typed) if (noted.has(words.text.trim())) inNotes.current.add(words);
  const here = typed.filter((words) => !inNotes.current.has(words));
  if (here.length === 0) return null;
  return (
    <section className="panel stack g8" role="status" data-words-kept="">
      <V4TypedWordsKept typed={here} catalog={catalog} />
      <span><button type="button" className="btn quiet sm" onClick={onClose}>{t(catalog, "v4.dig.close")}</button></span>
    </section>
  );
}
