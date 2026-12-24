import type { SettledItem } from "@debateai/contract";
import type { V4Decides } from "./types.js";

/**
 * What a path settled for the thing the person asked for, as its card and its panel draw it, on the own page, the public page and the paths
 * of a debate whose answer could not be written. With the server's items (`settled_items`, the end game's stage 2): the settled ones, and
 * the disputed ones apart, whether a dig rewrote the path or not (the server sends the newest writing's). Without them, stage 1's rule: the
 * text's lines, and none once a dig rewrote the path, whose old lines they are. An empty list says that the path settled nothing, and is
 * treated as no list: an undug path then shows its text, the server's "nothing settled" sentence, and a dug path whose newest writing settled
 * nothing shows nothing, as in stage 1.
 */
export function pathSettledOf(items: readonly SettledItem[] | undefined, text: string | undefined, rewritten: boolean): Pick<V4Decides, "settled" | "stillOpen"> {
  if (items === undefined || items.length === 0) {
    return { settled: rewritten ? [] : (text ?? "").split("\n").map((item) => item.trim()).filter((item) => item.length > 0) };
  }
  const open = items.filter((item) => item.open).map((item) => ({ text: item.text, other: item.other }));
  return { settled: items.filter((item) => !item.open).map((item) => item.text), ...(open.length === 0 ? {} : { stillOpen: open }) };
}
