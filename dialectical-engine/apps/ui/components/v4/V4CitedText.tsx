"use client";

import { Fragment, type MouseEvent } from "react";
import { replayHighlight } from "@/lib/v4/highlight";
import { citedParts } from "@/lib/v4/sourceCodes";

/** The most a fold's opening is waited for before the item is scrolled to anyway. */
const SETTLE_MOST_MS = 1000;
/** How many frames in a row the item must stand still before the opening counts as done. */
const STILL_FRAMES = 3;

/**
 * Calls `done` once `item` and the folds around it stand still on screen (they have finished opening: kit.fold grows its body over 0.4 s,
 * at once under reduced motion), or after SETTLE_MOST_MS. Without frames (a test's document) it calls on the next turn.
 */
function whenSettled(item: HTMLElement, done: () => void): void {
  if (typeof requestAnimationFrame !== "function") {
    setTimeout(done, 0);
    return;
  }
  const started = Date.now();
  // The item's own box does not move while a fold above it grows (it is cut off, not pushed): the folds' bodies are measured too.
  const bodies: HTMLElement[] = [];
  for (let body = item.closest<HTMLElement>(".foldB"); body !== null; body = body.parentElement?.closest<HTMLElement>(".foldB") ?? null) bodies.push(body);
  let last: string | null = null;
  let still = 0;
  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    clearTimeout(latest);
    done();
  };
  // Frames stop in a page that is not shown: the timer ends the wait all the same.
  const latest = setTimeout(finish, SETTLE_MOST_MS);
  const look = (): void => {
    if (finished) return;
    const now = [item, ...bodies].map((box) => { const rect = box.getBoundingClientRect(); return `${rect.top}:${rect.height}`; }).join("|");
    still = now === last ? still + 1 : 0;
    last = now;
    if (still >= STILL_FRAMES || Date.now() - started > SETTLE_MOST_MS) finish();
    else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/**
 * Opens every closed fold (kit.fold: a `.fold` whose `.foldH` button opens it) the item sits in, then moves focus to the item. Once the folds
 * have finished opening, the item is scrolled into view (scrolled earlier, it would end below the screen while the folds still grow) and
 * gets the app's one soft highlight (lib/v4/highlight), for a mouse as for the keyboard: two cards can carry the same title. Without script
 * the "#" link still goes to the item.
 */
export function goToSourceItem(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  const item = document.getElementById(id);
  if (item === null) return;
  event.preventDefault();
  for (let fold = item.closest(".fold"); fold !== null; fold = fold.parentElement?.closest(".fold") ?? null) {
    if (!fold.classList.contains("open")) fold.querySelector<HTMLButtonElement>(":scope > .foldH")?.click();
  }
  setTimeout(() => {
    item.focus({ preventScroll: true });
    whenSettled(item, () => {
      item.scrollIntoView?.({ block: "nearest" });
      replayHighlight(item);
    });
  }, 0);
}

/**
 * A point's words with each code whose source is listed (`targets`: code → its item's id) as a link to that item; any other code stays plain
 * text. The words are split into parts, never set as markup.
 */
export function CitedText({ text, targets }: Readonly<{ text: string; targets: ReadonlyMap<string, string> }>) {
  if (targets.size === 0) return <>{text}</>;
  return (
    <>
      {citedParts(text, targets).map((part, at) => part.kind === "text" ? <Fragment key={at}>{part.text}</Fragment> : (
        <a key={at} className="link" href={`#${part.target}`} data-source-code-link={part.code} onClick={(event) => goToSourceItem(event, part.target)}>
          {part.code}
        </a>
      ))}
    </>
  );
}
