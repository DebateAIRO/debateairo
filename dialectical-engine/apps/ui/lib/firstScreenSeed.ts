import { useState, useSyncExternalStore } from "react";

/**
 * A fact an account page's server read with the session cookie (lib/accountFirstScreen.ts), handed to the part of the
 * page that shows it, so the part is drawn with it in the page the server sends and does not fill in late and push what
 * is under it. `stamp` names the one visit the read was made for.
 */
export type Seed<T> = Readonly<{ value: T; stamp: string }>;

/** The seeds already used as a first read, by stamp and part. Only the browser keeps it. */
const used = new Set<string>();

/**
 * The seed a part starts from, and whether it is also the part's first read (`fresh`). It is fresh once: for the first
 * part that mounts with it. A part that mounts again with the same seed (Back or Forward to the page, which the browser
 * draws from the page it kept, or a part taken away and put back) still starts from it, so nothing jumps, but reads
 * again in the browser as it always did, because the fact may have changed since.
 */
export function useSeed<T>(seed: Seed<T> | undefined, part: string): Readonly<{ value: T | undefined; fresh: boolean }> {
  const [taken] = useState(() => {
    if (seed === undefined) return { value: undefined, fresh: false };
    // The server draws every page once, so every seed is fresh there; it keeps no list.
    if (typeof window === "undefined") return { value: seed.value, fresh: true };
    const key = `${seed.stamp} ${part}`;
    const fresh = !used.has(key);
    used.add(key);
    return { value: seed.value, fresh };
  });
  return taken;
}

/** The reader's zone never changes while the page is open, so there is nothing to listen to. */
const NOTHING_TO_HEAR = (): (() => void) => () => undefined;

/**
 * False for the page the server drew and the browser's first render of it, true from then on. A day or a time written in
 * the reader's own time zone is written in UTC until then: the server does not know the reader's zone, and the two
 * renders must write the same words. Where the browser draws the part by itself (a link within the site, a part that
 * reads for itself) it is true from the first render, so no other time is ever shown there.
 */
export function useOwnTimeZone(): boolean {
  return useSyncExternalStore(NOTHING_TO_HEAR, () => true, () => false);
}
