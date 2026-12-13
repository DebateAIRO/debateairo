import type { AnswerIndex } from "@debateai/contract";
import type { MessageCatalog } from "../i18n/translate.js";
import type { DebateSummary } from "../types.js";
import { isPrivateCopyDigRow } from "./digIndex.js";
import { shelfCardHref, shelfOfIndex } from "./mapShelf.js";

/*
 * The home page's "Your debates", laid out as "My questions" is (./mapShelf.ts shelfOfIndex, the one rule for both lists): a dig of
 * the person's own debate is no row of its own, it hangs under its question's card and opens that question's map at the dig; a dig on
 * someone else's public page is a card of its own, marked with that page's question, and opens the page at the dig while it is on it.
 * Each card keeps what the home row already says (its state, its flag line, what a waiting or failed debate has to say). A dig whose
 * question is not on this page hangs nowhere and is left out, as "My questions" leaves it out until its question is read. A row the
 * list's page does not hold stays as it is.
 */
export function homeListOf(summaries: readonly DebateSummary[], index: Pick<AnswerIndex, "items" | "open_runs">, catalog: MessageCatalog): DebateSummary[] {
  const cards = new Map(shelfOfIndex(index, catalog).map((map) => [map.runId, map] as const));
  const listed = new Set([...index.items, ...index.open_runs].map((row) => row.run_ref));
  return summaries.flatMap((summary) => {
    const runRef = summary.run_ref ?? summary.id;
    if (!listed.has(runRef)) return [summary];
    const map = cards.get(runRef);
    if (map === undefined) return [];
    return [{ ...summary, shelf: Object.freeze({
      kind: map.kind, runRef, title: map.question, href: shelfCardHref(map), mainQuestion: map.mainQuestion, totals: map.totals, digs: map.digs
    }) }];
  });
}

/**
 * Whether the home list shows no card only because every row it read is a dig of the person's private copies (no card of its own: the copy
 * is listed in My questions); then its empty sentence says so, not that the person has no questions.
 */
export function onlyPrivateCopyDigs(cards: readonly DebateSummary[], index: Pick<AnswerIndex, "items" | "open_runs"> | undefined): boolean {
  return cards.length === 0 && index !== undefined && [...index.items, ...index.open_runs].some(isPrivateCopyDigRow);
}
