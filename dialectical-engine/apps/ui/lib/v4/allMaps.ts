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

/** The list's one-line news after a private debate was deleted from its page: deleted, or still being deleted. */
export const ALL_MAPS_DELETED_PARAM = "deleted";
export type DeletedNews = "DONE" | "PENDING";

/** "My questions" with the sentence that the debate the person just deleted is gone (or still going). It names no debate. */
export function allMapsDeletedHref(news: DeletedNews): string {
  return `${allMapsHref()}&${ALL_MAPS_DELETED_PARAM}=${news === "DONE" ? "1" : "pending"}`;
}

/** The news an address's `deleted` value carries; anything else carries none. */
export function deletedNewsOf(value: string | undefined): DeletedNews | null {
  return value === "1" ? "DONE" : value === "pending" ? "PENDING" : null;
}
