/**
 * WHEN THE AUTHOR'S OWN PAGE STANDS STILL (the owner's rule of 24 December 2026, repair OWN-PAGE). Pure, and shared by the page's reads here and
 * by the runner, so both always cut in the same place.
 *
 * Once a public debate holds a private dig of its author, what public digs wrote after that dig joined is no part of the author's own page: the
 * page goes on from what they dug on and from their own private digs, and the public page alone follows the public digs. A public dig is
 * anybody's, the author's own too. What public digs wrote before stays: it is the page the author dug on. With no private dig, nothing is cut.
 */
export type OwnPageDig = Readonly<{
  /** When the dig joined the debate. */
  joinedAt: string;
  /** The dig belongs to the public page. */
  publicSide: boolean;
  /** SERVED: it has an answer, also one that found nothing. ENDED_WITHOUT_ANSWER: it failed. RUNNING: neither yet. */
  standing: "RUNNING" | "SERVED" | "ENDED_WITHOUT_ANSWER";
}>;

/** Since when the page stands still: the joining of its first private dig that runs or has an answer; null: it follows the public page. */
export function ownPageStandsSince(digs: readonly OwnPageDig[]): string | null {
  const holding = digs.filter((dig) => !dig.publicSide && dig.standing !== "ENDED_WITHOUT_ANSWER").map((dig) => dig.joinedAt);
  return holding.reduce<string | null>((first, at) => (first === null || Date.parse(at) < Date.parse(first) ? at : first), null);
}

/**
 * Whether a row a dig wrote (a version of the answer, a path's text, an added path) is on the author's own page. `at`: when it was recorded;
 * null: it is still being written, so it would come after. In the same millisecond as `since`, a public row is not on the page.
 */
export function isOnOwnPage(row: Readonly<{ publicSide: boolean; at: string | null }>, since: string | null): boolean {
  if (since === null || !row.publicSide) return true;
  return row.at !== null && Date.parse(row.at) < Date.parse(since);
}
