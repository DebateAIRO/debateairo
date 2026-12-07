/*
 * The typed API client's script, fetched apart from the page (phone loading, 7 Dec 2026).
 *
 * The client checks every request and every answer against the contract's schemas. The schemas of all routes and the
 * library that runs them are about 86 kB compressed, and they used to be among the first scripts of every page: the
 * landing page, the pricing page and the legal pages read them before answering a tap, though they call nothing. Now
 * they are a script of their own (contractClientPart.ts), fetched:
 *   - at once, when the browser holds a session (the top bar reads it as soon as the page runs) or when a call is made;
 *   - else once the page has loaded, in the browser's idle time, so it is there before a person presses anything.
 *
 * Not "only at the first call": a new release replaces the scripts on the server, so a script fetched long after its
 * page would often no longer be there. Fetched right after the page, it comes from the same release as the page.
 *
 * The tests read tests/render/stubs/contract-client-late.ts in place of this file (vitest.config.ts): there the maker
 * is here from the start, so a client is the real one at once, as it was before this file.
 */
import { afterPageLoad } from "./afterPageLoad.js";

/** What the fetched file holds. */
export type ClientPart = Readonly<{ createContractClient: typeof import("@debateai/contract").createContractClient }>;
type FetchPart = () => Promise<ClientPart>;

const fetchThePart: FetchPart = () => import("./contractClientPart.js");

let here: ClientPart | null = null;
let onItsWay: Promise<ClientPart> | null = null;

/** The maker if its script has arrived, else null. Never fetches and never waits. */
export function clientPartNow(): ClientPart | null {
  return here;
}

/**
 * The maker, fetched if it is not here yet. Asked many times at once, it fetches once. A fetch that fails is not
 * remembered: the promise rejects, and the next ask fetches again. (`fetchPart` is given by tests.)
 */
export function fetchClientPart(fetchPart: FetchPart = fetchThePart): Promise<ClientPart> {
  if (here !== null) return Promise.resolve(here);
  if (onItsWay !== null) return onItsWay;
  const fetching: Promise<ClientPart> = fetchPart().then((part) => {
    here = part;
    return part;
  });
  onItsWay = fetching;
  void fetching.catch(() => {
    if (onItsWay === fetching) onItsWay = null;
  });
  return fetching;
}

/**
 * Starts the fetch for a page that has just been opened: at once when `soon` (the browser holds a session, so the page
 * is about to call), else once the page has loaded, in idle time (lib/afterPageLoad.ts). A failed fetch is left alone:
 * the next call tries again. Outside a browser it does nothing.
 */
export function fetchClientPartForPage(soon: boolean, fetchPart: FetchPart = fetchThePart): void {
  if (typeof window === "undefined") return;
  const begin = (): void => {
    if (here === null) void fetchClientPart(fetchPart).catch(() => {});
  };
  if (soon) begin();
  else afterPageLoad(begin);
}
