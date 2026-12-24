/**
 * Every approved English place that stands in the translated legal pages until it is translated, by its exact words: none
 * now. While an English sentence waits for its translations and its page may show it in English meanwhile, it is listed here
 * under a name of its own; take it off when its translations are in. tests/unit/legal-english-places.test.ts fails on English
 * in a translated page that is not listed here.
 */
export const ENGLISH_PLACES: Readonly<Record<"PRIVACY" | "TERMS", Readonly<Record<string, string>>>> = { PRIVACY: {}, TERMS: {} };

/** The same places as one list. */
export const ENGLISH_PLACE_WORDS: readonly string[] = Object.values(ENGLISH_PLACES).flatMap((places) => Object.values(places));

/**
 * `text` as a sample of `code`'s own language: the listed English places are left out of a page of another language,
 * since they say nothing about how that language reads. English is read whole.
 */
export const inItsOwnLanguage = (code: string, text: string): string =>
  code === "en" ? text : ENGLISH_PLACE_WORDS.reduce((left, place) => left.replaceAll(place, ""), text);
