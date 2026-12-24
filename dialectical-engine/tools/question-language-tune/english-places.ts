/** What an AI that reads web pages receives, in one sentence of both pages (tests/unit/page-reader-legal-words.test.ts). */
const PAGE_READER = "In debates that search the web it can also read the pages a search found: it then receives your question, the answer being examined, the text of those pages and, if the debate was asked for a particular thing, a line saying what that is.";

/**
 * Every approved English place that stands in the translated legal pages until it is translated, by its exact words. The
 * one copy: tests/support/legalText.ts reads it from here (a tool may not import a test file). Take a place off when its
 * translations are in. tests/unit/legal-english-places.test.ts fails on English that is not listed here.
 */
export const ENGLISH_PLACES = {
  PRIVACY: {
    firstTwoSentences: "When you press Next, one AI reads your question to ask what you mean. When you ask for the paths, several AIs, usually from several companies, read your question and your answers to suggest what to look into, even if you never start.",
    tenMinutes: "and our server also holds the AIs' reading in memory for 10 minutes, so that asking again with the same words and the same answers asks no AI again.",
    whoReads: "You, and the AIs that read your question when you press Next, when you ask for the paths, and when you join paths or add one of your own",
    callsBeforeADebate: "(when you press Next, when you ask for the paths, when you join paths or add one of your own, and when you have a report written on a public debate)",
    whatTheCheckReads: "we send the question and the text that goes with it — your answers and the answers we assumed for you, each with the question it answers, any paths or points you wrote or changed, any short note our AI wrote about what the result should contain or about the dig, and, for a dig, the question of the debate it digs into and the text it looks into — with nothing that identifies you or your account.",
    digMayGoUnchecked: "(a dig in which nothing was typed and no web page was read may go unchecked)",
    whatAPageReaderReceives: PAGE_READER
  },
  TERMS: {
    oneCaseMayHaveNoCheck: "In one case there may be no check: a dig in which you typed nothing of your own and which read no web pages.",
    whatAPageReaderReceives: PAGE_READER
  }
} as const;

/** The same places as one list. */
export const ENGLISH_PLACE_WORDS: readonly string[] = Object.values(ENGLISH_PLACES).flatMap((places) => Object.values<string>(places));

/**
 * `text` as a sample of `code`'s own language: the listed English places are left out of a page of another language,
 * since they say nothing about how that language reads. English is read whole.
 */
export const inItsOwnLanguage = (code: string, text: string): string =>
  code === "en" ? text : ENGLISH_PLACE_WORDS.reduce((left, place) => left.replaceAll(place, ""), text);
