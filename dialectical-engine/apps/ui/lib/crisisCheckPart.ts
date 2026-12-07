/*
 * The self-harm check, as the browser fetches it (phone loading, 7 Dec 2026): the contract's check and its warm-up, and
 * with them the phrase lists in 35 languages, about 700 kB of script before compression.
 *
 * This is the only file of the website that reads them, and it is reached only through the `import()` in crisisCheck.ts,
 * so the lists are a script of their own, fetched after the page has loaded, never one of a page's first scripts. A plain
 * import of this file, or of these two functions, anywhere else would put the lists back with the page
 * (tests/render/crisis-check-loader.test.tsx).
 */
export { detectCrisis, warmCrisisCheck } from "@debateai/contract";
