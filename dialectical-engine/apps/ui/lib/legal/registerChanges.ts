/**
 * The changes to the Provider Register, each with its day: the list at the bottom of `/providers`, which the Privacy Policy promises. The
 * first line is the day the list starts, with every company on the Register that day; each later line is one company, or
 * several on the same day, added or removed. Oldest first here, as they happened.
 *
 * A company joins or leaves the Register only with a release, so the lines are written here and not kept in a database.
 * The first line carries the day the legal texts that promise the list take effect, and `pnpm legal:redate` moves both together. A company may
 * join or leave with no new legal text, so every later line carries its own day, the day its release goes live, written by hand: not earlier
 * than the line before it, and never a day still to come.
 * tests/render/register-changes.test.tsx replays the list and compares it with the companies the page shows, so a release that adds or
 * removes a company without its line is refused, as is a line with a day that breaks these rules.
 */
export type RegisterChange = Readonly<{
  /** The day the change went live (YYYY-MM-DD). */
  date: string;
  kind: "started" | "added" | "removed";
  /** The companies, as the headings of their entries write them. */
  companies: readonly string[];
}>;

export const REGISTER_CHANGES: readonly RegisterChange[] = Object.freeze([
  { date: "2026-12-25", kind: "started", companies: Object.freeze(["Anthropic", "DeepInfra", "OpenAI", "Perplexity", "NETOPIA Payments"]) }
]);
