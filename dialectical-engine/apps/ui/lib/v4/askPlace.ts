import type { ASK_HISTORY_KEY } from "./askHistory.js";

/*
 * THE ASK PAGE'S PLACE, KEPT FROM THE ROUTER. The router writes an entry of the tab's history anew whenever it had to ask the server for the
 * page at it: without the page's own part (askHistory.ts), and at the address it had asked for. It asks when it has no page under the entry's
 * address: once the question left the address, and when the browser moves to an entry after a reload at another one. The words would then be
 * in the tab's item with nothing that names them, and a reload would lose them. So the page's part is noted before, and put back after.
 */

/** askHistory.ts's own name, held to it by its type: this file goes with every page, and that one's code need not. */
const KEY: typeof ASK_HISTORY_KEY = "v4ask";

/** What the page has in an entry, whatever step it names, and the address it stands at. */
export type AskPlace = Readonly<{ own: unknown; address: string }>;

const addressHere = (): string => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** The place on screen, with what `state` has of the page; null when that is nothing. */
export function askPlaceHere(state: unknown = window.history.state): AskPlace | null {
  const own = (state as Readonly<Record<string, unknown>> | null | undefined)?.[KEY];
  return own === undefined ? null : { own, address: addressHere() };
}

/** The router hears of the address. An entry that has the page's part is newer, and stays. */
function putBack(was: AskPlace): void {
  if (askPlaceHere() === null) window.history.replaceState({ [KEY]: was.own }, "", was.address);
}

/** What the entry the browser last moved to had, until the router wrote it, the ask page opened on it, or another page is on screen. */
let movedTo: AskPlace | null = null;

/** The browser moved to an entry (popstate); heard on every page, as the ask page may not be there yet. */
export function noteAskPlace(state: unknown): void {
  movedTo = askPlaceHere(state);
}

/** `pathname` is on screen: a place on another page is not the one the ask page may open on next. */
export function dropAskPlaceElsewhere(pathname: string): void {
  if (movedTo !== null && movedTo.address.split(/[?#]/u, 1)[0] !== pathname) movedTo = null;
}

/** The ask page opens: on the entry the browser moved to, as it was before the router wrote it. */
export function openOnAskPlace(): void {
  const was = movedTo;
  movedTo = null;
  if (was !== null && was.address === addressHere()) putBack(was);
}

/**
 * The page was drawn anew, and just before it stood at `was`. When its server's answer came in that change (`answered`: the page without the
 * question in its address; or the entry on screen is the one the browser had moved to), the router wrote the entry: what the person had by
 * then is put back, step 2 opened meanwhile too.
 */
export function stayAtAskPlace(was: AskPlace, answered: boolean): void {
  if (askPlaceHere() !== null || !(answered || movedTo?.address === addressHere())) return;
  movedTo = null;
  putBack(was);
}
