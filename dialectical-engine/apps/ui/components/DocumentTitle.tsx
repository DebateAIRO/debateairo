"use client";

import * as React from "react";
import { HIDDEN_BY_DIALOG_ATTRIBUTE } from "@/components/dialogSurface";
import { OTHER_ACCOUNT_ATTRIBUTE } from "@/lib/otherAccountSign";

const PAGE_HEADING = "#main-content h1, #main-content [role='heading'][aria-level='1']";
// An open dialog hides the page from screen readers, but the tab is still that page.
/** On a part of a page that may not be seen yet (a kept public debate, until it has been read again): the tab does not name it either. */
export const UNSEEN_ATTRIBUTE = "data-unseen";
/** On an empty element: all that stands after it beside it is out of sight (app/design/screens/12-map.css), as an own debate is until it is known whose page it is. */
export const UNSEEN_AFTER_ATTRIBUTE = "data-page-unseen";
const UNSEEN = `[${UNSEEN_ATTRIBUTE}], [${UNSEEN_AFTER_ATTRIBUTE}] ~ *`;
const NOT_THE_PAGE_HEADING = `[hidden], ${UNSEEN}, [inert], [aria-hidden='true']:not([${HIDDEN_BY_DIALOG_ATTRIBUTE}])`;

/** A page's state word for its tab (V4 wait-f4: "Looking into it", "Ready", "(1) changed"), already in the reader's language. */
export const TAB_PREFIX_ATTRIBUTE = "data-tab-prefix";

/**
 * The heading's words as a screen reader hears them: a part inside it marked aria-hidden is drawn, not said (the
 * landing's headline holds the sentence once for screen readers and twice more letter by letter for its animation).
 */
function spokenText(heading: HTMLElement): string {
  if (heading.querySelector("[aria-hidden='true']") === null) return heading.textContent ?? "";
  const copy = heading.cloneNode(true) as HTMLElement;
  for (const drawn of copy.querySelectorAll("[aria-hidden='true']")) drawn.remove();
  return copy.textContent ?? "";
}

function pageHeadingText(): string {
  for (const heading of document.querySelectorAll<HTMLElement>(PAGE_HEADING)) {
    if (heading.closest(NOT_THE_PAGE_HEADING) !== null) continue;
    const text = spokenText(heading).replace(/\s+/g, " ").trim();
    if (text !== "") return text;
  }
  return "";
}

function pagePrefixText(main: HTMLElement | null): string {
  if (main === null) return "";
  for (const element of main.querySelectorAll<HTMLElement>(`[${TAB_PREFIX_ATTRIBUTE}]`)) {
    if (element.closest(`[hidden], ${UNSEEN}, [inert]`) !== null) continue;
    const text = (element.getAttribute(TAB_PREFIX_ATTRIBUTE) ?? "").replace(/\s+/g, " ").trim();
    if (text !== "") return text;
  }
  return "";
}

/** Whether this change may put a part of the page out of sight. */
const hidesAPart = (change: MutationRecord): boolean => change.attributeName === UNSEEN_ATTRIBUTE
  || [...change.addedNodes].some((node) => node instanceof Element && node.hasAttribute(UNSEEN_AFTER_ATTRIBUTE));

/**
 * Gives every page its own tab title, "<the page's h1> — <brand>", so a screen reader says where
 * the reader landed and the tab list tells pages apart. It needs no string of its own: the h1 is
 * already in the reader's language. It follows the h1 as it changes (a sign-up step, a debate
 * loading in) and re-applies itself when the router writes the layout's brand title back.
 * V4 wait-f4 (owner, 3 Nov 2026): a page may put its state word first with `data-tab-prefix`
 * ("Ready · <h1> — <brand>"), so a person in another tab sees when their answer is ready.
 */
export function DocumentTitle({ brand }: { brand: string }): null {
  React.useEffect(() => {
    // A timer, not an animation frame: frames do not run in a background tab, and a page
    // opened there must still carry its own title in the tab list.
    let pending = 0;
    const main = document.getElementById("main-content");
    const apply = (): void => {
      pending = 0;
      // The page is another account's than the one signed in now: what it is about is not said in the tab either.
      const kept = document.body.hasAttribute(OTHER_ACCOUNT_ATTRIBUTE);
      const heading = kept ? "" : pageHeadingText();
      const titled = heading !== "" && heading !== brand ? `${heading} — ${brand}` : brand;
      const prefix = kept ? "" : pagePrefixText(main);
      const desired = prefix === "" ? titled : `${prefix} · ${titled}`;
      if (document.title !== desired) document.title = desired;
    };
    const schedule = (): void => {
      if (pending === 0) pending = window.setTimeout(apply, 0);
    };
    apply();
    // What may not be seen is out of the title before anything else runs: a page that is put away runs no timer.
    const observer = new MutationObserver((changes) => (changes.some(hidesAPart) ? apply() : schedule()));
    if (main !== null) {
      observer.observe(main, {
        childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [TAB_PREFIX_ATTRIBUTE, UNSEEN_ATTRIBUTE]
      });
    }
    observer.observe(document.body, { attributes: true, attributeFilter: [OTHER_ACCOUNT_ATTRIBUTE] });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (pending !== 0) window.clearTimeout(pending);
    };
  }, [brand]);
  return null;
}
