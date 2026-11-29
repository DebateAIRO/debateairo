"use client";

import * as React from "react";
import type { QuestionLanguageOffer } from "@debateai/contract";
import { backdropCloseHandler, useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { Tile } from "@/components/ui/kit";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** The person's answer to a real-mix offer. Esc, the backdrop and [Edit] are all "EDIT": nothing is sent. */
export type QuestionLanguageAnswer = "USE" | "KEEP" | "EDIT";

type NamedLanguage = QuestionLanguageOffer["main_language"];

/**
 * A language's name in the page's language (`Intl.DisplayNames`), or the server's English name when
 * the browser cannot name it. Greek running text writes language names in lower case, while CLDR
 * gives them capitalised ("Αγγλικά"), so for `el` the filled names are lowered (P2L Task 18).
 */
function languageName(language: NamedLanguage, locale: LocaleCode): string {
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(language.code);
  } catch {
    name = undefined;
  }
  if (name === undefined || name.trim().length === 0 || name.toLowerCase() === language.code.toLowerCase()) {
    return language.name;
  }
  return catalogLocale(locale) === "el" ? name.toLocaleLowerCase("el") : name;
}

function languageList(names: readonly string[], locale: LocaleCode): string {
  try {
    return new Intl.ListFormat([locale], { type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/**
 * Question language (spec 2026-10-13, D1). When the server finds a real mix in the question, /new
 * shows this pop-up once per press of "Start debate": the languages it saw, named in the page's
 * language, and the server's one-language version, which the person can use, refuse, or go back
 * and edit. `ensureChoice` resolves with the person's answer; `dialog` is rendered by the caller.
 * V4 start step, Task 76 (ask-f7): `backLabel` names the way back when the pop-up opens before the question's page step is
 * done (V4's step 2: "Edit my question"); without it, today's label for every other caller.
 */
export function useQuestionLanguageChoice({
  catalog,
  locale,
  backLabel
}: Readonly<{ catalog: MessageCatalog; locale: LocaleCode; backLabel?: string }>): Readonly<{
  ensureChoice: (offer: QuestionLanguageOffer) => Promise<QuestionLanguageAnswer>;
  dialog: React.ReactNode;
}> {
  const pending = React.useRef<((answer: QuestionLanguageAnswer) => void) | null>(null);
  const [offer, setOffer] = React.useState<QuestionLanguageOffer | null>(null);

  const settle = (answer: QuestionLanguageAnswer): void => {
    setOffer(null);
    const resolve = pending.current;
    pending.current = null;
    resolve?.(answer);
  };

  const ensureChoice = (next: QuestionLanguageOffer): Promise<QuestionLanguageAnswer> => {
    // One pop-up at a time: an unanswered earlier one counts as "Edit".
    pending.current?.("EDIT");
    setOffer(next);
    return new Promise<QuestionLanguageAnswer>((resolve) => { pending.current = resolve; });
  };

  const dialog = offer === null
    ? null
    : <QuestionLanguageChoiceDialog catalog={catalog} locale={locale} offer={offer} onAnswer={settle} backLabel={backLabel} />;
  return { ensureChoice, dialog };
}

function QuestionLanguageChoiceDialog({
  catalog,
  locale,
  offer,
  onAnswer,
  backLabel
}: Readonly<{
  catalog: MessageCatalog;
  locale: LocaleCode;
  offer: QuestionLanguageOffer;
  onAnswer: (answer: QuestionLanguageAnswer) => void;
  /** The [Edit] button's words (absent: today's "Edit"). */
  backLabel?: string | undefined;
}>): React.ReactElement {
  const scrimRef = React.useRef<HTMLDivElement | null>(null);
  const dialogRef = React.useRef<HTMLElement | null>(null);
  const primaryRef = React.useRef<HTMLElement | null>(null);
  const edit = (): void => onAnswer("EDIT");
  // Esc, the backdrop and [Edit] all go back to the question: no dismissal sends anything.
  useHideOutside(dialogRef);
  useModalSurface(true, { containerRef: dialogRef, initialFocusRef: primaryRef, onClose: edit });

  const body = t(catalog, "newDebate.languageCheck.body", {
    languages: languageList(offer.languages_seen.map((language) => languageName(language, locale)), locale),
    language: languageName(offer.main_language, locale)
  });

  // The design's QuestionLanguage (25-gates): orange, the person is asked to choose; the version offered is the sentence
  // they would accept, so it sits on the orange tint, in its own language and direction, marked as AI text.
  return (
    <div className="scrim gt-scrim rise gt-in" ref={scrimRef} onClick={(event) => backdropCloseHandler(scrimRef.current, edit)(event)}>
      <div
        className="dlg gt-dlg gt-w crest lit"
        role="dialog"
        aria-modal="true"
        aria-labelledby="question-language-title"
        aria-describedby="question-language-body"
        data-dialog="question-language"
        ref={(node) => { dialogRef.current = node; }}
      >
        <div className="gt-head">
          <Tile icon="globe" kind="ask" size="lg" />
          <div className="stack g4">
            <h2 id="question-language-title" className="h-sec">{t(catalog, "newDebate.languageCheck.title")}</h2>
          </div>
        </div>
        <p id="question-language-body" className="t2">{body}</p>
        {/* The label keeps the page's language; only the rewrite is in its own (and lines up by its own direction). */}
        <blockquote className="say q" aria-label={t(catalog, "newDebate.languageCheck.proposalLabel")}>
          <bdi lang={offer.main_language.code} dir="auto" data-ai-generated="true">{offer.proposed_question}</bdi>
        </blockquote>
        <div className="gt-acts">
          <button
            type="button"
            className="btn"
            data-part="use"
            onClick={() => onAnswer("USE")}
            ref={(node) => { primaryRef.current = node; }}
          >
            {t(catalog, "newDebate.languageCheck.use")}
          </button>
          <button type="button" className="btn out" data-part="keep" onClick={() => onAnswer("KEEP")}>
            {t(catalog, "newDebate.languageCheck.keep")}
          </button>
          <button type="button" className="btn quiet" data-part="edit" onClick={edit}>
            {backLabel ?? t(catalog, "newDebate.languageCheck.edit")}
          </button>
        </div>
      </div>
    </div>
  );
}
