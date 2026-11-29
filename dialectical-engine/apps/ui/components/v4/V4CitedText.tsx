"use client";

import { Fragment, type MouseEvent } from "react";
import { citedParts } from "@/lib/v4/sourceCodes";

/**
 * Opens every closed fold (kit.fold: a `.fold` whose `.foldH` button opens it) the item sits in, then moves focus to the item once the folds
 * have opened. Without script the "#" link still goes to the item.
 */
export function goToSourceItem(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  const item = document.getElementById(id);
  if (item === null) return;
  event.preventDefault();
  for (let fold = item.closest(".fold"); fold !== null; fold = fold.parentElement?.closest(".fold") ?? null) {
    if (!fold.classList.contains("open")) fold.querySelector<HTMLButtonElement>(":scope > .foldH")?.click();
  }
  setTimeout(() => {
    item.focus();
    item.scrollIntoView?.({ block: "nearest" });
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
