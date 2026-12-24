import type { PublicDebate } from "@debateai/contract";
import type { PublicPageForDig } from "../../apps/api/src/public-tree.js";
import type { PublicPageView } from "../../apps/api/src/publications.js";

type PageReads = Readonly<{
  readPublicDebate?: (publicationRef: string) => Promise<PublicDebate | null>;
  readPublicDebateAsOf?: (publicationRef: string, asOf: PublicPageView["asOf"], added: PublicPageView["added"]) => Promise<PublicDebate | null>;
}>;

/** A test's page read as a dig reads it, over the test's own two reads of the page: a debate that never had an end game. */
export const pageForDigOver = (reads: () => PageReads) => async (publicationRef: string, view?: PublicPageView): Promise<PublicPageForDig | null> => {
  const { readPublicDebate, readPublicDebateAsOf } = reads();
  const debate = view === undefined ? await readPublicDebate!(publicationRef) : await readPublicDebateAsOf!(publicationRef, view.asOf, view.added);
  return debate === null ? null : { debate, endGameBase: null };
};
