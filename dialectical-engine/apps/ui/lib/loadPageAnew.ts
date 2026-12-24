import { clearPhoneCompletionDraft } from "./phoneCompletionDraftClear.js";
import { pageIsForSigningIn } from "./pageAccount.js";
import { askHistoryOf, stepOneAddress, withoutAskHistory } from "./v4/askHistory.js";

/** Loads this page again for whoever is signed in now, without the "Leave site?" that would speak of the other person's words. */
export function loadPageAnew(): void {
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.reload();
}

/** The browser's own list of this tab's places (the Navigation API), as far as it is read here; a browser without it has none. */
type Places = Readonly<{ entries: () => readonly Readonly<{ sameDocument: boolean }>[]; currentEntry: Readonly<{ index: number }> | null }>;
/** A move to another place of the same page is heard within this long, or the page is loaded with what was emptied so far. */
const MOVE_LIMIT_MS = 500;

/** Empties the place this tab is at of a question's words and of the debate it became; the router's own part of it stays. */
function emptyThisPlace(): void {
  const { state } = window.history;
  const held = askHistoryOf(state);
  const address = held?.step === "read" ? stepOneAddress(window.location.pathname, window.location.search) : null;
  // The browser's own function: the page's is stopped, and the router's would draw the page again.
  History.prototype.replaceState.call(window.history, withoutAskHistory(state), "", address);
}

/**
 * ANOTHER PERSON HAS THIS TAB NOW. A load keeps the tab's history entries, and the ask page opens on what its entry holds (askHistory.ts), so
 * they are emptied first: this place, then the ones Back and Forward reach without a load. A place from before an earlier full load cannot
 * be written from here, nor any but this one in a browser that does not list them. Nothing of the page may write or draw meanwhile.
 */
export async function loadPageForAnotherPerson(load: () => void = loadPageAnew): Promise<void> {
  clearPhoneCompletionDraft();
  const { history } = window;
  history.pushState = () => undefined;
  history.replaceState = () => undefined;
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
    for (const way of [-1, 1]) {
      let at: number = here;
      while (listed[at + way]?.sameDocument === true && await moveBy(way)) {
        at += way;
        emptyThisPlace();
      }
      if (at !== here) await moveBy(here - at);
    }
  }
  load();
}

/** The person moved to a page of the site that must not go on with what the pages before it held. */
export function loadMovedPageAnew(): void {
  // Where one signs in it may be the same person who goes on; anywhere else another account is signed in.
  if (pageIsForSigningIn()) loadPageAnew();
  else void loadPageForAnotherPerson();
}
