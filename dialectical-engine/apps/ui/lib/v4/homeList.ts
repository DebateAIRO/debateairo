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

/** How many further pages the home list reads at most, past pages that held only private-copy digs, before it stops looking. */
export const HOME_COPY_DIG_PAGES_MAX = 10;

/** One page of the person's runs as the home page reads it (lib/serverApi.ts listDebatesPageServer). */
type HomePage = Readonly<{ summaries: readonly DebateSummary[]; index?: AnswerIndex | undefined }>;

/** The home list's cards, and whether it shows none only because the rows read were digs of the person's private copies. */
export type HomeCards = Readonly<{ cards: DebateSummary[]; onlyCopyDigs: boolean }>;

/**
 * Whether a page held no row although the list goes on past it: the API leaves a dig a review hid out of its page after paging, while the
 * list's `total` still counts it, so such a page arrives empty and is not the list's end.
 */
const emptiedPage = (index: AnswerIndex): boolean =>
  index.items.length + index.open_runs.length === 0 && index.offset + index.limit < index.total;

/**
 * The home list's cards from its first page. A page whose rows give no card because each is a dig of a private copy (they belong with their
 * copy in My questions), or that arrives with no row at all while the list goes on, is not the end of the list: the next page is read, at
 * most HOME_COPY_DIG_PAGES_MAX more, until a page gives a card or the list ends. The list ends by its count (`offset + limit >= total`), never
 * by what a page held. A later page that cannot be read, or that does not start past the one before (a read that would go round for ever),
 * ends the look with what was found. `onlyCopyDigs`: no card and copy digs were read, so the empty sentence says where those digs are, not
 * that the person has no questions.
 */
export async function homeCardsOf(first: HomePage, readPage: (offset: number) => Promise<HomePage>, catalog: MessageCatalog): Promise<HomeCards> {
  if (first.index === undefined) return { cards: [...first.summaries], onlyCopyDigs: false };
  let page: HomePage & Readonly<{ index: AnswerIndex }> = { ...first, index: first.index };
  let cards = homeListOf(page.summaries, page.index, catalog);
  let copyDigs = onlyPrivateCopyDigs(cards, page.index);
  for (let further = 0; further < HOME_COPY_DIG_PAGES_MAX && cards.length === 0 && (copyDigs || emptiedPage(page.index)); further += 1) {
    const { offset, limit, total, items, open_runs: open } = page.index;
    const step = Math.max(limit, items.length + open.length);
    if (step <= 0 || offset + step >= total) break;
    let next: HomePage;
    try {
      next = await readPage(offset + step);
    } catch {
      break;
    }
    if (next.index === undefined || next.index.offset <= offset) break;
    page = { ...next, index: next.index };
    cards = homeListOf(page.summaries, page.index, catalog);
    copyDigs = copyDigs || onlyPrivateCopyDigs(cards, page.index);
  }
  return { cards, onlyCopyDigs: cards.length === 0 && copyDigs };
}

/** How many rows the home list's first page asks for: the server as it draws the page, and the browser as it looks whether the list changed. */
export const HOME_INDEX_ROWS = 50;

/**
 * What a read of the home list's first page said, as a short text that differs once any of it does. Null when the drawn list shows more than
 * that read says, so that only a new drawing tells: a waiting debate's expected start, and cards that come from a later page.
 */
export function homeIndexMark(index: AnswerIndex): string | null {
  if (index.open_runs.some((run) => run.state === "WAITING") || (index.total > 0 && [...index.items, ...index.open_runs].every(isPrivateCopyDigRow))) return null;
  return shortMark(JSON.stringify(index));
}

/** What the server says with each drawing of the home page, so that the browser can tell it from every other. */
export type HomeDrawing = Readonly<{
  /** Another one each time the server draws. */
  name: string;
  /** Which session it was drawn for (`homeSessionMark`); null when that is not known. */
  session: string | null;
  /** False: the server could not confirm the session, and the page says so. */
  confirmed: boolean;
}>;

/** A session's readable cookie as a mark to compare with: the cookie cannot be told from it. */
export const homeSessionMark = (readableCookie: string | null): string | null => (readableCookie === null ? null : shortMark(readableCookie));

/** A short text that differs once anything in `said` does. */
function shortMark(said: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let at = 0; at < said.length; at += 1) {
    const unit = said.charCodeAt(at);
    a = Math.imul(a ^ unit, 2654435761);
    b = Math.imul(b ^ unit, 1597334677);
  }
  return `${said.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}
