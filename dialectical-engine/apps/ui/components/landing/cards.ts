import type { PublicDebateSummary } from "@debateai/contract";

/**
 * The closing section's five public debates with the most upvotes, from the public list the library shows (the same
 * read, without a session). Only rows that carry a count take part (an API from before the upvotes sends none), the
 * order among equal counts is the list's own, and the section is shown only when five such rows exist, so "Top 5" is
 * never a shorter list.
 */
export const TOP_COUNT = 5;
export function topDebates(items: readonly PublicDebateSummary[]): readonly (PublicDebateSummary & { vote_count: number })[] {
  const counted = items.filter((item): item is PublicDebateSummary & { vote_count: number } => typeof item.vote_count === "number");
  if (counted.length < TOP_COUNT) return [];
  return counted
    .map((item, index) => ({ item, index }))
    .sort((left, right) => right.item.vote_count - left.item.vote_count || left.index - right.index)
    .slice(0, TOP_COUNT)
    .map(({ item }) => item);
}

/** The trust chip a public debate's verdict wears in the top five: the library's verdict word, in the map's shades. */
export const VERDICT_CHIP: Readonly<Record<NonNullable<PublicDebateSummary["verdict"]>, Readonly<{ key: string; cls: string }>>> = {
  SUPPORTED: { key: "home.verdict.supported", cls: "t-sure" },
  CONTESTED: { key: "home.verdict.contested", cls: "t-argued" },
  SPLIT: { key: "home.verdict.split", cls: "t-argued" },
  UNSUPPORTED: { key: "home.verdict.unsupported", cls: "t-failed" }
};
