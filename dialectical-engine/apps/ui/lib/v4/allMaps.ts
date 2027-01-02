/*
 * The address of "All my questions" (the ask page's `?maps=all` view, so no new page route is needed).
 *
 * In a file of its own (phone loading, 7 Dec 2026): the top bar is on every page and needs this one address. Read from
 * the map shelf's file, the address brought the shelf, its cards and the map's reading code to every page.
 */
import type { SavedQuestionSummary } from "@debateai/contract";
import type { KeptOff } from "./keptOffDigs.js";
import type { ShelfRead } from "./mapShelf.js";
import type { PrivateCopyListRead } from "./privateCopy.js";
import type { ReadingLevel } from "./types.js";

export const ALL_MAPS_PARAM = "maps";

/** This many questions on the page's first screen, and this many more per "Show more". */
export const ALL_MAPS_STEP = 20;

/**
 * What the page's server read for "My questions" with the session cookie, so that the list is in the page it sends and the
 * browser does not ask for it first, one request after another (as the debate's page hands over its first read). Only the
 * types are named here: this file stays as small as the top bar needs it.
 */
export type AllMapsFirstScreen = Readonly<{
  /** Another one each time the server draws, so the browser can tell a drawing the router kept from a new one (lib/v4/pageKept.ts). */
  name: string;
  /** Which session it was drawn for (lib/v4/homeList.ts homeSessionMark); null when the browser sent no readable session cookie. */
  session: string | null;
  /** The browser sent a session cookie: a person who was signed in, so the page waits in the list's own shape. */
  cookie: boolean;
  /** The page gates' checks (lib/serverApi.ts readSessionChecks); null: the gates check in the browser, and nothing below is handed over. */
  checks: Readonly<{ legalClear: boolean }> | null;
  /** The list's first page; null when it could not be read: the browser reads it, as before. */
  shelf: ShelfRead | null;
  /** The digs of that page kept off a public page, by run, so their cards stand apart from the first look; null with no list, or when the browser is to ask. */
  keptOff: Readonly<Record<string, KeptOff>> | null;
  /** The questions not started yet; null when they could not be read. */
  saved: readonly SavedQuestionSummary[] | null;
  /** The person's private copies; null while the website does not offer them, or when they could not be read. */
  copies: PrivateCopyListRead | null;
}>;

/** A level handed in is accepted and unused (the 5 Nov reading-level ruling). */
export function allMapsHref(_level?: ReadingLevel | null): string {
  return `/debates?${ALL_MAPS_PARAM}=all`;
}

/**
 * The list's one-line news after a private debate (DONE, PENDING) or a dig that kept a page of its own (DIG_DONE) was
 * deleted from its page: deleted, or still being deleted.
 */
export const ALL_MAPS_DELETED_PARAM = "deleted";
export type DeletedNews = "DONE" | "PENDING" | "DIG_DONE";

/** The sentence (a `v4` key) each news is said with. */
export const DELETED_NEWS_KEY: Readonly<Record<DeletedNews, string>> = {
  DONE: "v4.deletePrivate.deleted", PENDING: "v4.deletePrivate.marked", DIG_DONE: "v4.deleteDig.deleted"
};

/** The `deleted` value each news is written as. */
const DELETED_VALUE: Readonly<Record<DeletedNews, string>> = { DONE: "1", PENDING: "pending", DIG_DONE: "dig" };

/** "My questions" with the sentence that the debate or dig the person just deleted is gone (or still going). It names neither. */
export function allMapsDeletedHref(news: DeletedNews): string {
  return `${allMapsHref()}&${ALL_MAPS_DELETED_PARAM}=${DELETED_VALUE[news]}`;
}

/** The news an address's `deleted` value carries; anything else carries none. */
export function deletedNewsOf(value: string | undefined): DeletedNews | null {
  return (Object.keys(DELETED_VALUE) as DeletedNews[]).find((news) => DELETED_VALUE[news] === value) ?? null;
}
