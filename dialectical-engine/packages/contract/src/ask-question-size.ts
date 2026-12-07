/*
 * In a file of its own, with no schema beside it (phone loading, 7 Dec 2026): a public debate's page needs this one
 * number for its question box, and reading it from ./index.ts sent a signed-out reader's phone that whole file, every
 * route's schemas and the staff-access rules with it. ./index.ts exports it as before.
 */

/**
 * The largest question an ask may carry, in UTF-8 bytes: the API refuses a
 * larger one, and the boot check (B9, budget spec §2.10) prices the first
 * position's own call at it. A function, not an exported number: numbers live
 * in register rows or inside functions.
 */
export function askQuestionMaxBytes(): number {
  return 8_192;
}
