import { clearPhoneCompletionDraft } from "./phoneCompletionDraftClear.js";
import { pageIsForSigningIn } from "./pageAccount.js";
import type { ASK_HISTORY_KEY, ASK_STEP_PARAM } from "./v4/askHistory.js";

/** Loads this page again for whoever is signed in now, without the "Leave site?" that would speak of the other person's words. */
export function loadPageAnew(): void {
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.reload();
}

/** The browser's own list of this tab's places (the Navigation API), as far as it is read here; a browser without it has none. */
type Places = Readonly<{ entries: () => readonly Readonly<{ sameDocument: boolean }>[]; currentEntry: Readonly<{ index: number }> | null }>;
/** A move to another place of the same page is heard within this long, or the page is loaded with what was emptied so far. */
const MOVE_LIMIT_MS = 500;

/** The ask page's own names, held to its file's by their types: this file goes with every page, and that one's own code need not. */
const ASK_ENTRY: typeof ASK_HISTORY_KEY = "v4ask";
const ASK_STEP: typeof ASK_STEP_PARAM = "step";
/** The home page's box hands its question to the ask page in the address under this name. */
const QUESTION_IN_ADDRESS = "topic";
/** Where a page goes on to (lib/returnPath.ts): that address may be the ask page's, with a question in it. */
const WAY_ON = "next";

/**
 * Empties the place this tab is at of a question's words, in its entry and in its address, and of the debate it became. The router's own part
 * of the entry stays, unless it has the question too (it names a page by its address): the router then loads that place in full.
 */
function emptyThisPlace(): void {
  const state: unknown = window.history.state;
  const { [ASK_ENTRY]: _theirs, ...rest } = (state ?? {}) as Readonly<Record<string, unknown>>;
  const address = new URL(window.location.href);
  address.searchParams.delete(ASK_STEP);
  address.searchParams.delete(QUESTION_IN_ADDRESS);
  if (address.searchParams.get(WAY_ON)?.includes(QUESTION_IN_ADDRESS) === true) address.searchParams.delete(WAY_ON);
  const kept = JSON.stringify(rest).includes(QUESTION_IN_ADDRESS) ? {} : rest;
  // The browser's own function: the page's is stopped, and the router's would draw the page again.
  History.prototype.replaceState.call(window.history, state === null ? null : kept, "", address);
}

/** What the page writes to the history with from then on: nothing. While it is there the tab is being emptied, or loads already. */
const writesNothing = (): void => undefined;
const alreadyLeaving = (): boolean => window.history.pushState === writesNothing;

/**
 * ANOTHER PERSON HAS THIS TAB NOW. A load keeps the tab's history entries, and the ask page opens on what its entry holds (askHistory.ts), so
 * they are emptied first: this place, then the ones Back and Forward reach without a load. A place from before an earlier full load cannot
 * be written from here, nor any but this one in a browser that does not list them. Nothing of the page may write or draw meanwhile. It is
 * done once: the places gone through may look to the page like moves of the person, which ask for it again.
 */
export async function loadPageForAnotherPerson(load: () => void = loadPageAnew): Promise<void> {
  if (alreadyLeaving()) return;
  clearPhoneCompletionDraft();
  const { history } = window;
  history.pushState = writesNothing;
  history.replaceState = writesNothing;
  let arrived = (): void => undefined;
  window.addEventListener("popstate", (event) => {
    event.stopImmediatePropagation();
    arrived();
  }, { capture: true });
  const moveBy = (delta: number): Promise<boolean> => new Promise((resolve) => {
    const limit = setTimeout(() => { resolve(false); }, MOVE_LIMIT_MS);
    arrived = () => {
      clearTimeout(limit);
      resolve(true);
    };
    history.go(delta);
  });
  emptyThisPlace();
  const places = (window as { navigation?: Places }).navigation;
  const here = places?.currentEntry?.index;
  if (places !== undefined && here !== undefined) {
    const listed = places.entries();
    const walk = async (way: number): Promise<void> => {
      let at: number = here;
      while (listed[at + way]?.sameDocument === true && await moveBy(way)) {
        at += way;
        emptyThisPlace();
      }
      if (at !== here) await moveBy(here - at);
    };
    await walk(-1);
    await walk(1);
  }
  load();
}

/** The person moved to a page of the site that must not go on with what the pages before it held. */
export function loadMovedPageAnew(): void {
  if (alreadyLeaving()) return;
  // Where one signs in it may be the same person who goes on; anywhere else another account is signed in.
  if (pageIsForSigningIn()) loadPageAnew();
  else void loadPageForAnotherPerson();
}
