"use client";

import { Fragment, use, type ReactElement, type ReactNode } from "react";

/** How long React waits, at most, for the end of the page (a page whose last part is slow must not stay without its scripts). */
const PAGE_END_WAIT_MS = 1_000;

let pageEnd: Promise<void> | null = null;

/** The moment the browser has read the whole page, or the time above has passed. */
function wholePageRead(): Promise<void> {
  pageEnd ??= new Promise((done) => {
    document.addEventListener("DOMContentLoaded", () => done(), { once: true });
    setTimeout(done, PAGE_END_WAIT_MS);
  });
  return pageEnd;
}

/**
 * The page's root element, which the root layout fills (app/layout.tsx). Two things here keep React from drawing the whole
 * document again on a load (error #418), which threw away the theme and everything already on screen.
 *
 * The server sends a long page's data in pieces: a part of an element that is not in yet stands as a mark among its
 * children. When the scripts come from the browser's cache, React starts before all the pieces are in; it then waits at
 * the element whose part is missing, and begins that element again. The copy of React that Next 15 ships does not step back
 * in the server's page when it does so: it looked for the element among the element's own children and took the page for a
 * wrong one. (Waiting inside a component, which is no element of the page, loses no place.)
 *
 *  1. So React waits here, in a component, until the browser has read the whole page: every piece is in then, for this
 *     element and for everything inside it. Scripts that come over the network are later than that anyway.
 *  2. And where a slow page outlasts that wait, the parts of this element, the longest of all, are the children of a
 *     Fragment and not of the element. The Fragment needs its key: one without a key is taken apart and its children become
 *     the element's own again.
 */
export function AppShell({ children }: Readonly<{ children: ReactNode }>): ReactElement {
  if (typeof document !== "undefined" && (pageEnd !== null || document.readyState === "loading")) use(wholePageRead());
  return <div className="appShell page" data-app-root="1"><Fragment key="parts">{children}</Fragment></div>;
}
