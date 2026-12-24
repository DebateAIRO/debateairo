/*
 * The one item this site keeps in a tab's sessionStorage, and its two parts: what tabKept.ts keeps of the person's question and dig boxes, and,
 * while the tab is at Google for a sign-in, `trip`: what the person was about to send (lib/signInTrip.ts). Each part is written and emptied by
 * its own keeper alone, and neither touches the other's. Here is only the storage: this file reads nothing of the site.
 */
type Json = Record<string, unknown>;

/** The one item, in this tab's sessionStorage. */
export const TAB_KEPT_ITEM = "debateai.v4.kept";

const store = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};
/** The whole item, or null when there is none that can be read. */
function whole(): Json | null {
  try {
    const held = JSON.parse(store()?.getItem(TAB_KEPT_ITEM) ?? "null") as unknown;
    return held !== null && typeof held === "object" && !Array.isArray(held) ? held as Json : null;
  } catch {
    return null;
  }
}
/** Writes both parts as one; may throw. */
function putWhole(text: string | null, trip: unknown): void {
  if (text === null && trip === undefined) store()?.removeItem(TAB_KEPT_ITEM);
  else store()?.setItem(TAB_KEPT_ITEM, trip === undefined ? text! : JSON.stringify({ ...(text === null ? { v: 1 } : JSON.parse(text) as Json), trip }));
}

/** The words and boxes, as the text of an item without a trip; null: none. */
export function keptPart(): string | null {
  const { trip, ...rest } = whole() ?? {};
  if (trip !== undefined) return typeof rest.owner === "string" ? JSON.stringify(rest) : null;
  try {
    return store()?.getItem(TAB_KEPT_ITEM) ?? null;
  } catch {
    return null;
  }
}
export function putKeptPart(text: string | null): void {
  try {
    putWhole(text, whole()?.trip);
  } catch {
    // No storage, or no room in it: the page goes on from memory, and only a reload loses it.
  }
}

/** The trip's part, whatever it holds; null: none. */
export function tripPart(): unknown {
  return whole()?.trip ?? null;
}
/** Writes that part, or takes it out (null); false when the tab could not keep it. Taking it out never fails for want of room. */
export function putTripPart(trip: object | null): boolean {
  try {
    putWhole(keptPart(), trip ?? undefined);
    return trip === null || JSON.stringify(tripPart()) === JSON.stringify(trip);
  } catch {
    if (trip === null) try { store()?.removeItem(TAB_KEPT_ITEM); } catch { /* No storage: nothing is in it. */ }
    return false;
  }
}

/** What happens to the words and boxes as the tab leaves for a sign-in and comes back. */
export type KeptOnTrip = Readonly<{
  /** They go along, out of their own part, and the page writes nothing more. Null: nothing kept. */
  takeAlong: () => string | null;
  /** The tab did not leave after all, or its page is here again as it was. */
  stay: (text: string | null) => void;
  /** The sign-in was made, and this page is about to be left for the one before, which finds them; null: another person came, so nothing. */
  comeBack: (text: string | null) => void;
}>;
let kept: KeptOnTrip = {
  takeAlong: () => {
    const text = keptPart();
    putKeptPart(null);
    return text;
  },
  stay: putKeptPart,
  comeBack: putKeptPart
};
/** tabKept.ts says it, as what is on the page is newer than the item; on a page without it, only the item counts. */
export function keptOnTripIs(theirs: KeptOnTrip): void {
  kept = theirs;
}
export const keptOnTrip = (): KeptOnTrip => kept;
