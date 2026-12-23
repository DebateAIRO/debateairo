"use client";

import type { DigResult } from "@debateai/contract";
import { I, type IconName } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { resultWordKey, settledByReasoning, type V4DigResultView } from "@/lib/v4/digResult";

/*
 * What a dig gave back, on both debate pages (lib/v4/digResult.ts): the result word on a path's card, and in a path's (or a dig's) panel the
 * word with its note, what the dig settled, what is still open with what would settle it, and, when nothing moved, one plain sentence saying
 * so (the dig's "what changed" text, shown beside it, says why). Everything here is the server's: the word is code's, the sentences are the
 * AIs' and are marked as AI text. A dig with no result draws nothing.
 */

/** A result is a shape and a word, never colour alone: each word's icon. */
const RESULT_ICONS: Readonly<Record<DigResult, IconName>> = Object.freeze({ SETTLED: "tick", NARROWED: "search", UNMOVED: "info" });

/** The AI marks on a sentence of the dig's, with the debate's language when the page knows it. */
function aiMarks(lang: string | undefined): Readonly<{ "data-ai-generated": "true"; lang?: string; dir?: "auto" }> {
  return lang === undefined ? { "data-ai-generated": "true" } : { "data-ai-generated": "true", lang, dir: "auto" };
}

/** The result word on a card ("Settled", "Settled by reasoning", "Narrowed", "Nothing moved"): a quiet tag, the word itself. */
export function DigResultWord(props: Readonly<{ view: V4DigResultView; catalog: MessageCatalog;
  /** One company wrote the debate: a word that calls the path sure is withheld (nothing is drawn). */
  oneCompany: boolean }>) {
  const { view } = props;
  const key = resultWordKey(view, props.oneCompany);
  return key === null ? null : (
    <span className="tag" data-dig-result={view.result}>
      {t(props.catalog, key)}
    </span>
  );
}

/**
 * The panel's lines. `word`: the word's own box first (a path's or a dig's panel); false where the page already says the word on its line
 * (the public page's "After the dig:"). `oneCompany`: one company wrote the debate; where its word is withheld, the box says only that the
 * path did not change, and there is no box when the dig did change it (the line on its rewriting says so).
 */
export function V4DigGaveBack(props: Readonly<{ view: V4DigResultView; catalog: MessageCatalog; oneCompany: boolean; word?: boolean; lang?: string | undefined }>) {
  const { view, catalog } = props;
  const wordKey = resultWordKey(view, props.oneCompany);
  const said = wordKey ?? (view.unchanged === true ? "v4.rewrite.state.NO_CHANGE" : null);
  const Glyph = I[wordKey === null ? "info" : RESULT_ICONS[view.result]];
  const reasoning = settledByReasoning(view);
  const still = view.stillOpen;
  return (
    <section className="mp-sec" data-dig-gave-back={view.result}>
      {props.word === false || said === null ? (
        reasoning ? <p className="sm t2" data-dig-result-reasoning="">{t(catalog, "v4.digResult.reasoningNote")}</p> : null
      ) : (
        <div className="note mp-pResult" role="status">
          <Glyph />
          <div className="stack g4">
            <p className="b" {...(wordKey === null ? {} : { "data-dig-result-word": view.result })}>{t(catalog, said)}</p>
            {reasoning ? <p className="sm t2" data-dig-result-reasoning="">{t(catalog, "v4.digResult.reasoningNote")}</p> : null}
          </div>
        </div>
      )}
      {view.result === "UNMOVED" ? <p className="m4PanelText" data-dig-result-unmoved="">{t(catalog, "v4.digResult.unmoved")}</p> : null}
      {view.settled === null ? null : (
        <div className="stack g4" data-dig-result-settled="">
          <h3 className="h-sec m4PanelH3">{t(catalog, "v4.digResult.settled")}</h3>
          <p className="m4PanelText" {...aiMarks(props.lang)}>{view.settled}</p>
        </div>
      )}
      {still === null ? null : (
        <div className="stack g4" data-dig-result-still-open="">
          <h3 className="h-sec m4PanelH3">{t(catalog, "v4.digResult.stillOpen")}</h3>
          <p className="m4PanelText" {...aiMarks(props.lang)}>{still.text}</p>
          <p className="sm t2 m4PanelText">
            <span className="b">{t(catalog, "v4.digResult.wouldSettle")}</span>{" "}
            <span {...aiMarks(props.lang)}>{still.would_settle}</span>
          </p>
        </div>
      )}
    </section>
  );
}
