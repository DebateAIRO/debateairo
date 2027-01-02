import type { AnswerContribution } from "@debateai/contract";
import type { ShelfMap } from "./mapShelf.js";

/*
 * A dig the person made on someone else's public debate that its check, or a review, kept private: "My questions" shows it
 * apart, after the list, with why. In a file of its own so the page's server can tell such a dig as the page itself does
 * (lib/v4/allMapsFirstScreen.ts reads them for the page it sends; components/v4/V4AllMaps.tsx for every later look).
 */

/** Such a dig's contribution, as its own page reads it. */
export type KeptOff = AnswerContribution & Readonly<{ state: "KEPT_PRIVATE" | "KEPT_PRIVATE_BY_REVIEW" }>;

export function isKeptOff(contribution: AnswerContribution | undefined): contribution is KeptOff {
  return contribution?.state === "KEPT_PRIVATE" || contribution?.state === "KEPT_PRIVATE_BY_REVIEW";
}

/** A card whose dig may have been kept off its public page: a finished dig on someone else's public debate that is not on a page. */
export function mayBeKeptOff(map: ShelfMap): boolean {
  return map.kind === "PUBLIC_DIG" && map.publicPage === null && map.state === "READY";
}
