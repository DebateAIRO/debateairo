/*
 * The Team page opens in one step: after the key is verified it waits, for a short while at most, until the groups' first
 * reads have answered, so its tabs are listed once and the tab the address names is the first one shown. The event that
 * tells the groups access is open carries the page's list of those reads; a group hands its own in with `countRead`.
 */

/** How long the page waits for the groups' first reads. One that takes longer adds its tab when it answers. */
export const FIRST_READS_LIMIT_MS = 3_000;

/** A read of a group that only the Team page's first step waits for; it settles by itself, whatever the answer. */
export type CountRead = (read: Promise<unknown>) => void;

/** Hands a group's read to the page that said access is open. An event sent without the page's list needs nothing. */
export function countRead(event: Event, read: Promise<unknown>): void {
  (event as CustomEvent<{ reading?: CountRead } | null>).detail?.reading?.(read);
}
