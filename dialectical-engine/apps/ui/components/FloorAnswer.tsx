import type { JSX } from "react";
import type { FloorAnswerView } from "@/lib/v3/floorAnswer";

/**
 * The floor answer (spec 2026-09-26 §14.4.4, Task M6): what the reader sees
 * when no answer could be written but the engine kept its label. The label in
 * human words (where no pill already says it), "Our best answer:", the leading
 * position's own statement, and one plain line when the label rests on less
 * than usual. Every word is already in `view` (lib/v3/floorAnswer.ts); the
 * statement is the debate's own text, a React text child, never HTML. The
 * block carries the fixed words' language, and the statement its own.
 */
export function FloorAnswer({ view, showLabel }: { view: FloorAnswerView; showLabel: boolean }): JSX.Element {
  // The design draws no floor answer; it takes the answer's own look (build/app/screens/15-classic.js `story`): the label
  // as the outlined tag, the lead in bold, the statement in the answer's face, the thin-basis line quiet. The old class
  // names stay as hooks.
  return (
    <div className="floorAnswer stack g8" lang={view.locale} dir={view.direction} data-floor-answer="true">
      {showLabel ? (
        <span className="floorAnswerLabel tag line" data-verdict={view.verdictState}>{view.labelWords}</span>
      ) : null}
      <p className="floorAnswerLead b">{view.lead}</p>
      <p className="floorAnswerStatement q big" lang={view.statementLocale} dir={view.statementDirection} data-ai-generated="true">
        {view.statement}
      </p>
      {view.thinBasis === null ? null : <p className="floorAnswerNote sm mut">{view.thinBasis}</p>}
    </div>
  );
}
