/*
 * In a file of its own, with no schema beside it (phone loading, 7 Dec 2026): a public debate's page needs only this
 * list for its public mark, and reading it from ./index.ts sent a signed-out reader's phone that whole file. ./index.ts
 * exports it as before and builds the visibility read's schema from it.
 */

/**
 * The stages beside PRIVATE that the website's public mark names (apps/ui/lib/v4/publicState.ts): before the check (WILL_BE_PUBLIC,
 * BEING_CHECKED) and after it (KEPT_PRIVATE). Exactly the website's list, because the visibility read in ./index.ts is strict.
 */
export const RUN_VISIBILITY_PUBLIC_STAGES = ["WILL_BE_PUBLIC", "BEING_CHECKED", "KEPT_PRIVATE"] as const;
