"use client";

import { useId, type MouseEvent } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { Tile } from "@/components/ui/kit";
import { cardLabel } from "@/lib/v4/mapLooks";
import { answerHolds, type NewsHeadline, type PathResult } from "@/lib/v4/readyMoment";
import { readyText, ReadyWords, type ReadyNoteText } from "./V4ReadyNote";
import { shortText } from "./V4MapTree";

/*
 * V4 initial (2026-10-28), D4: one quiet bar when something changed, with a tour that walks the news one question at a
 * time. N7 (2026-10-29) adds "since your last visit", from the last visit the account kept.
 * V4 screen review (owner picks 3 Nov 2026):
 * - journey-f10: the notice above the map has one name, "What your digs did", and map-d5's "What this round did for you"
 *   list folds into it: one plain line per path a dig settled, with the three result tags (Corrected, Added to,
 *   Confirmed; journey-f11), and the win sentence "Confirmed: the answer holds." when every dig confirmed its path. A path a dig
 *   left as it was, and that may not be called confirmed, says only that it did not change.
 * - dig-f3: the news bar is the finished-dig notice and speaks as a result: "Done: “Mostly renewables” changed." with
 *   [See it], or with several "Done: your digs finished." with [Show me]. No count of news.
 * - wait-f15 / map-f21: the first arrival of the answer is never news (the page decides that, lib/v4/readyMoment.ts).
 */

const SHORT_LINE = 80;

/** A path as these lines name it: its short label (map-f25, r2-20 A), so no outcome words ("held up") reach the notice. */
function pathName(line: string): string {
  return shortText(cardLabel(line), SHORT_LINE);
}

/** The finished-dig notice's sentence, as the notice and the ready note both say it. */
export function newsHeadlineText(catalog: MessageCatalog, headline: NewsHeadline): ReadyNoteText {
  if (headline.kind === "CHANGED" || headline.kind === "HOLDS") {
    return readyText(catalog, `v4.digsDid.news.${headline.kind}`, pathName(headline.path.line));
  }
  if (headline.kind === "FAILED") {
    return headline.path === null
      ? readyText(catalog, "v4.digsDid.news.FAILED.noLine")
      : readyText(catalog, "v4.digsDid.news.FAILED", pathName(headline.path.line));
  }
  return readyText(catalog, `v4.digsDid.news.${headline.kind}`);
}

export function V4ChangesBar(props: Readonly<{
  /** The news the notice shows (since the last "Hide this"); null when there is none. */
  headline: NewsHeadline | null;
  /** N7: some of that news is since the person's last visit (not only from this one). */
  sinceLastVisit: boolean;
  /** How many places the news is at: one opens with "See it", several with the tour ("Show me"). */
  stops: number;
  onSee: (event: MouseEvent<HTMLButtonElement>) => void;
  onDismiss: () => void;
  /**
   * Keyboard audit 2026-11-12 (V4B-F1): where focus goes when "Hide this" takes the whole section away with focus in it (no
   * results under the news); the map's question card, which comes right after. Absent: the site's focus guard decides.
   */
  focusAfter?: () => HTMLElement | null;
  /** journey-f10: every path a dig settled on this map, with its result. */
  results: readonly PathResult[];
  /** One company's AIs wrote the main answer as it stands (the map's `answerOneCompany`): nothing says that it holds. */
  answerOneCompany?: boolean | undefined;
  catalog: MessageCatalog;
}>) {
  const { headline, sinceLastVisit, stops, onSee, onDismiss, results, catalog } = props;
  const titleId = useId();
  if (headline === null && results.length === 0) return null;
  // The redesign's soft surface with a head (as the map's legend): the ink tile says this is done, the news under it, then
  // one line per path a dig settled.
  return (
    <section className="mp-sNews m4DebChanges m4DigsDid" aria-labelledby={titleId}>
      <div className="mp-tHead">
        <Tile icon="tick" kind="done" size="sm" />
        <h2 id={titleId} className="sm b m4DigsDidTitle">{t(catalog, "v4.digsDid.title")}</h2>
      </div>
      {headline === null ? null : (
        <div className="mp-sNewsRow m4DigsDidNews">
          <p className="m4DebChangesText">
            {sinceLastVisit ? <><strong className="b">{t(catalog, "v4.changes.sinceLastVisit")}</strong>{" "}</> : null}
            <ReadyWords text={newsHeadlineText(catalog, headline)} />
          </p>
          <div className="row g8 m4DebChangesActions">
            {stops > 0 ? (
              <button type="button" className="btn sm m4Btn m4DebChangesSee" onClick={onSee}>
                {t(catalog, stops === 1 ? "v4.ready.seeIt" : "v4.ready.showMe")}
              </button>
            ) : null}
            <button
              type="button"
              className="btn quiet sm m4Link m4DebChangesDismiss"
              onClick={(event) => {
                const gone = results.length === 0 && event.currentTarget.closest("section")?.contains(document.activeElement) === true;
                onDismiss();
                if (gone) props.focusAfter?.()?.focus();
              }}
            >{t(catalog, "v4.changes.dismiss")}</button>
          </div>
        </div>
      )}
      {results.length === 0 ? null : (
        <>
          {props.answerOneCompany !== true && answerHolds(results) ? <p className="sm b m4DigsDidHolds">{t(catalog, "v4.digsDid.holds")}</p> : null}
          <ul className="stack g4 m4DigsDidList">
            {results.map((entry) => (
              <li key={entry.path.id} className={`sm t2 m4DigsDidLine m4DigsDid-${entry.result}`}>
                {entry.result === "UNCHANGED"
                  ? <><span data-ai-generated="true">{pathName(entry.path.line)}</span>{" · "}{t(catalog, "v4.rewrite.state.NO_CHANGE")}</>
                  : <ReadyWords text={readyText(catalog, `v4.digsDid.line.${entry.result}`, pathName(entry.path.line))} />}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
