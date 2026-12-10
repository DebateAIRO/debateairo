/*
 * The address of "All my questions" (the ask page's `?maps=all` view, so no new page route is needed).
 *
 * In a file of its own (phone loading, 7 Dec 2026): the top bar is on every page and needs this one address. Read from
 * the map shelf's file, the address brought the shelf, its cards and the map's reading code to every page.
 */
import type { ReadingLevel } from "./types.js";

export const ALL_MAPS_PARAM = "maps";

/** A level handed in is accepted and unused (the 5 Nov reading-level ruling). */
export function allMapsHref(_level?: ReadingLevel | null): string {
  return `/debates?${ALL_MAPS_PARAM}=all`;
}

/**
 * The list's one-line news after a private debate (DONE, PENDING) or a dig that kept a page of its own (DIG_DONE, DIG_PENDING) was
 * deleted from its page: deleted, or still being deleted.
 */
export const ALL_MAPS_DELETED_PARAM = "deleted";
export type DeletedNews = "DONE" | "PENDING" | "DIG_DONE" | "DIG_PENDING";

/** The sentence (a `v4` key) each news is said with. */
export const DELETED_NEWS_KEY: Readonly<Record<DeletedNews, string>> = {
  DONE: "v4.deletePrivate.deleted", PENDING: "v4.deletePrivate.pending", DIG_DONE: "v4.deleteDig.deleted", DIG_PENDING: "v4.deleteDig.pending"
};

/** The `deleted` value each news is written as. */
const DELETED_VALUE: Readonly<Record<DeletedNews, string>> = { DONE: "1", PENDING: "pending", DIG_DONE: "dig", DIG_PENDING: "dig-pending" };

/** "My questions" with the sentence that the debate or dig the person just deleted is gone (or still going). It names neither. */
export function allMapsDeletedHref(news: DeletedNews): string {
  return `${allMapsHref()}&${ALL_MAPS_DELETED_PARAM}=${DELETED_VALUE[news]}`;
}

/** The news an address's `deleted` value carries; anything else carries none. */
export function deletedNewsOf(value: string | undefined): DeletedNews | null {
  return (Object.keys(DELETED_VALUE) as DeletedNews[]).find((news) => DELETED_VALUE[news] === value) ?? null;
}
