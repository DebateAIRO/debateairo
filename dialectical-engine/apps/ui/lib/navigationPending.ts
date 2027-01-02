"use client";

/*
 * Whether the site is on its way to another of its pages, so a press shows at once that it was received. One small store
 * for the whole page: a press on a same-site link and a page's own navigation (useGo) mark it, and it ends when the
 * address the page shows changes (NavigationPendingSign, in the top bar), when the browser moves through its history,
 * or after a limit, so the sign can never turn for ever.
 */
import { useRouter } from "next/navigation";
import { startTransition, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/** The longest the sign stays on: a navigation that never arrives (a failed request, a page that kept the press) ends here. */
export const NAVIGATION_PENDING_LIMIT_MS = 20_000;

let pending = false;
let limit: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) listener();
}

/** A navigation has started: the sign shows, and goes again by itself after the limit. */
export function markNavigationPending(): void {
  if (limit !== null) clearTimeout(limit);
  limit = setTimeout(endNavigationPending, NAVIGATION_PENDING_LIMIT_MS);
  if (pending) return;
  pending = true;
  tell();
}

/** The navigation arrived, or will not: the sign goes. */
export function endNavigationPending(): void {
  if (limit !== null) {
    clearTimeout(limit);
    limit = null;
  }
  if (!pending) return;
  pending = false;
  tell();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether a navigation inside the site is on its way (false on the server, where nothing is pressed). */
export function useNavigationPending(): boolean {
  return useSyncExternalStore(subscribe, () => pending, () => false);
}

/** The path and query of an address; the fragment is left out, as moving to it opens no other page. */
function placeOf(url: URL | Location): string {
  return `${url.pathname}${url.search}`;
}

/**
 * Whether a press on this link leaves for another page of the site, read the way the browser would follow it: only a plain
 * press of the main button, on a link that opens here, is not a download, stays on this site and goes somewhere else than
 * where the page already is (a `#part` of the same page is not another page).
 */
export function pressLeavesForSitePage(event: MouseEvent, anchor: Element): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const target = anchor.getAttribute("target");
  if (target !== null && target !== "" && target.toLowerCase() !== "_self") return false;
  if (anchor.hasAttribute("download")) return false;
  const href = anchor.getAttribute("href");
  if (href === null) return false;
  let url: URL;
  try {
    url = new URL(href, document.baseURI);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;
  return placeOf(url) !== placeOf(window.location);
}

/**
 * Link presses seen on their way down that may still leave for another page, each with the place its link leads to;
 * settled once the press has gone through the page.
 */
const presses = new WeakMap<Event, string>();

/**
 * The page is already at the place the pressed link leads to: a handler of the page's own wrote the address itself (a tab
 * that shows its panel and replaces the address in the history) and nothing is on its way. A site link never is at this
 * moment: its page and its address come later, together. Without this the sign turned until the limit, as the address the
 * router reports never changed.
 */
function alreadyAt(place: string): boolean {
  return placeOf(window.location) === place;
}

/**
 * A page's own handler kept this link press (it asks first, and the person may stay): no sign for it. A handler that holds a
 * press and also stops it on its way needs nothing, as a stopped press that was held never shows the sign.
 */
export function keepPress(event: Event): void {
  presses.delete(event);
}

/**
 * The one listener pair that sees every link pressed on the page, so no link needs wiring of its own. Going down (capture)
 * it notes a plain press on a link to another page of the site, unless something already held it; once the press has gone
 * through the page's own handlers and comes back up to the window, the sign shows, in the same moment. A site link
 * (next/link) holds every press itself and opens the page without loading it, so a held press that comes back up still
 * counts; one that a page stopped on its way (a leave question) and held does not. A press stopped but not held loads the
 * page the plain way, so it counts too, settled right after the press. Installed once by the top bar's sign; returns its
 * removal.
 */
export function watchLinkPresses(): () => void {
  const down = (event: MouseEvent): void => {
    const start = event.target instanceof Element ? event.target : null;
    const anchor = start?.closest("a[href]") ?? null;
    if (anchor === null || !pressLeavesForSitePage(event, anchor)) return;
    const place = placeOf(new URL(anchor.getAttribute("href") ?? "", document.baseURI));
    presses.set(event, place);
    setTimeout(() => {
      if (!presses.has(event)) return;
      presses.delete(event);
      if (!event.defaultPrevented && !alreadyAt(place)) markNavigationPending();
    }, 0);
  };
  const up = (event: MouseEvent): void => {
    const place = presses.get(event);
    if (place === undefined) return;
    presses.delete(event);
    if (!alreadyAt(place)) markNavigationPending();
  };
  // Back and forward move the page through its history: whatever was on its way is not any more. A page brought back
  // whole from the browser's memory (after a link that loaded another page) must not come back with the sign on.
  const moved = (): void => endNavigationPending();
  document.addEventListener("click", down, true);
  window.addEventListener("click", up);
  window.addEventListener("popstate", moved);
  window.addEventListener("pageshow", moved);
  return () => {
    document.removeEventListener("click", down, true);
    window.removeEventListener("click", up);
    window.removeEventListener("popstate", moved);
    window.removeEventListener("pageshow", moved);
  };
}

export type Go = Readonly<{
  /** Opens the address as a new step in the history. */
  push: (href: string) => void;
  /** Opens the address in place of this one. */
  replace: (href: string) => void;
  /** Whether a navigation this hook started is still on its way: its control shows the spinner and is aria-busy. */
  pending: boolean;
}>;

/**
 * The page's own navigations (a button that opens another page): the top bar's sign shows at once, the router moves inside
 * a transition, and a second press while the first is on its way does nothing.
 */
export function useGo(): Go {
  const router = useRouter();
  const anyPending = useNavigationPending();
  const going = useRef(false);
  const [mine, setMine] = useState(false);
  // The sign ended (the address changed, or the limit passed): this hook's control is free again.
  useEffect(() => {
    if (anyPending) return;
    going.current = false;
    setMine(false);
  }, [anyPending]);
  const go = useCallback((href: string, how: "push" | "replace") => {
    if (going.current) return;
    let leaves = true;
    try {
      leaves = placeOf(new URL(href, window.location.href)) !== placeOf(window.location);
    } catch {
      leaves = true;
    }
    // An address the page already shows changes nothing the sign could wait for, so it is opened without the sign.
    if (leaves) {
      going.current = true;
      setMine(true);
      markNavigationPending();
    }
    startTransition(() => {
      if (how === "replace") router.replace(href);
      else router.push(href);
    });
  }, [router]);
  const push = useCallback((href: string) => go(href, "push"), [go]);
  const replace = useCallback((href: string) => go(href, "replace"), [go]);
  return { push, replace, pending: mine && anyPending };
}
