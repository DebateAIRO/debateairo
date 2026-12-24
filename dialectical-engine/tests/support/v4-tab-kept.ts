/**
 * What a browser tab keeps of a person's question over a reload, for the tests of the ask page: the history entry names the words and this
 * tab's one storage item holds them (apps/ui/lib/v4/askHistory.ts, tabKept.ts).
 */
import { askHistoryOf, type AskHistoryState } from "../../apps/ui/lib/v4/askHistory.js";
import { resetTabKept, TAB_KEPT_ITEM } from "../../apps/ui/lib/v4/tabKept.js";

/** Who the signed-in person of these tests is (contractClient.readSession). */
export const TAB_PERSON = "maria";

/** The entry on screen as the page reads it: its words, not their key. */
export const askEntry = (): AskHistoryState | null => askHistoryOf(window.history.state);
/** The whole state of the entry on screen, the page's own part read the same way. */
export const stateAsRead = (): Record<string, unknown> => ({ ...(window.history.state as Record<string, unknown>), v4ask: askEntry() });

/** The tab as a reload finds it: this entry on screen, its words in the tab's item, and a page that remembers nothing yet. */
export function tabLeftOn(ask: Readonly<{ step: "ask" | "read"; words: string; savedId?: string }>, address: string, router: object = { __NA: true }, owner = TAB_PERSON): void {
  const { words, ...rest } = ask;
  resetTabKept();
  window.sessionStorage.setItem(TAB_KEPT_ITEM, JSON.stringify({ v: 1, owner, words: { w1: words } }));
  window.history.replaceState({ ...router, v4ask: { ...rest, line: "w1" } }, "", address);
}
/** A tab that has kept nothing. */
export function freshTab(): void {
  resetTabKept();
  if (typeof window !== "undefined") window.sessionStorage.clear();
}
