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
  const growing = ".foldB, .m4TzBody";
  for (let body = item.closest<HTMLElement>(growing); body !== null; body = body.parentElement?.closest<HTMLElement>(growing) ?? null) bodies.push(body);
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
 * Opens the closed point it sits in (V4PointTeasers: a `.m4Tz` whose `.m4TzGo` ring opens it) and every closed fold (kit.fold: a `.fold`
 * whose `.foldH` button opens it) around it, then moves focus to the item. The point is opened first, and the folds on the next turn: a
 * closed point's inside is inert until the page has drawn it open. Once all have finished opening, the item is scrolled into view
 * (scrolled earlier, it would end below the screen while they still grow) and gets the app's one soft highlight (lib/v4/highlight), for a
 * mouse as for the keyboard: two cards can carry the same title. Without script the "#" link still goes to the item.
 */
export function goToSourceItem(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  const item = document.getElementById(id);
  if (item === null) return;
  event.preventDefault();
  let pointOpened = false;
  for (let point = item.closest(".m4Tz"); point !== null; point = point.parentElement?.closest(".m4Tz") ?? null) {
    const ring = point.classList.contains("m4TzOpen") ? null : point.querySelector<HTMLButtonElement>(":scope > .m4TzHead > .m4TzGo");
    if (ring === null || ring === undefined) continue;
    ring.click();
    pointOpened = true;
  }
  const openAndLand = (): void => {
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
  };
  if (pointOpened) setTimeout(openAndLand, 0);
  else openAndLand();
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
