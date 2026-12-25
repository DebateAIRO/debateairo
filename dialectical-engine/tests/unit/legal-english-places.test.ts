import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { ENGLISH_PLACES, ENGLISH_PLACE_WORDS, inItsOwnLanguage } from "../../tools/question-language-tune/english-places.js";
import { LEGAL_LOCALES, legalSentences } from "../../tools/question-language-tune/legal-sentences.js";
import { legalText, type LegalKind } from "../support/legalText.js";

/**
 * The translated Terms and Privacy pages are also the samples of each language that argument-language,
 * question-language-eld-tuning and reply-language measure. Approved English that stands in them until it is translated is
 * listed in ENGLISH_PLACES, so that the samples leave it out; the list is empty while every page is translated. English that
 * is not on that list fails here.
 */

const KINDS: readonly LegalKind[] = ["PRIVACY", "TERMS"];
const TRANSLATED = LOCALES.map(({ code }) => code).filter((code) => code !== "en");
/** Six words is the shortest sentence the samples read. */
const RUN = 6;
/** A web address or a cookie's name is no prose: "digital-strategy.ec.europa.eu/en/policies", "__Host-debateai-mfa-recovery-csrf". */
const ADDRESS = /[A-Za-z0-9_-]+(?:[./][A-Za-z0-9_-]+)+|__Host-[A-Za-z0-9-]+/gu;
const wordsOf = (text: string): string[] => text.replace(ADDRESS, " ").match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
/** Runs of six words that are prose: more than half begin in lower case, so a name such as "Act on the Protection of Personal Information" is none. */
const runsOf = (text: string): string[] => {
  const words = wordsOf(text);
  return words.slice(RUN - 1).map((_, start) => words.slice(start, start + RUN))
    .filter((run) => run.filter((word) => /^[a-z]/u.test(word)).length * 2 > RUN).map((run) => run.join(" "));
};
const ENGLISH = new Set(KINDS.flatMap((kind) => legalText(kind, "en").split("\n").flatMap(runsOf)));
/** The runs of six words of a text that the English pages hold too. */
const englishIn = (text: string): string[] => text.split("\n").flatMap(runsOf).filter((run) => ENGLISH.has(run));

const UNLISTED = "This English stands in a translated page and is not in ENGLISH_PLACES (tools/question-language-tune/english-places.ts). Translate it, or, when the owner approved the English there for now, add its exact words to that list.";

describe("the English that stands in the translated legal pages", () => {
  it("reads 35 languages", () => {
    expect(TRANSLATED).toHaveLength(34);
    expect(ENGLISH.size).toBeGreaterThan(5_000);
  });

  it.each(TRANSLATED.map((code) => [code]))("%s: holds no English but the listed places", (code) => {
    for (const kind of KINDS) expect(englishIn(inItsOwnLanguage(code, legalText(kind, code))), `${code} ${kind}: ${UNLISTED}`).toEqual([]);
  });

  it.each(KINDS.flatMap((kind) => Object.values<string>(ENGLISH_PLACES[kind]).map((place) => [kind, place] as const)))("%s: a listed place is the English page's own, stands in every page that still holds it as often as there, and is found there when it is not listed: %s", (kind, place) => {
    const inEnglish = legalText(kind, "en").split(place).length;
    expect(inEnglish).toBeGreaterThan(1);
    const pages = TRANSLATED.filter((code) => legalText(kind, code).includes(place));
    expect(pages.length, "Translated everywhere by now: take it off ENGLISH_PLACES.").toBeGreaterThan(0);
    for (const code of pages) {
      expect(legalText(kind, code).split(place), code).toHaveLength(inEnglish);
      const others = ENGLISH_PLACE_WORDS.filter((other) => other !== place);
      const page = others.reduce((left, other) => left.replaceAll(other, ""), legalText(kind, code));
      expect(englishIn(page).length, code).toBeGreaterThan(0);
    }
  });

  it.each(["de", "ja", "ar"].map((code) => [code]))("%s: any other English sentence put into the page is found", (code) => {
    const sentence = "It holds only what the AIs wrote from the public page.";
    expect(legalText("TERMS", "en")).toContain(sentence);
    expect(englishIn(inItsOwnLanguage(code, `${legalText("TERMS", code)}${sentence}`))).not.toEqual([]);
  });

  it("a sentence of the English pages is found in every language's page when it is put there", () => {
    const sentence = "When you press Next, an AI checks your question and an AI suggests a few questions back to you.";
    expect(legalText("PRIVACY", "en")).toContain(sentence);
    for (const code of TRANSLATED) expect(englishIn(inItsOwnLanguage(code, `${legalText("PRIVACY", code)}${sentence}`)), code).not.toEqual([]);
  });

  it("the samples leave the listed places out of every other language, and read English whole", () => {
    for (const locale of LEGAL_LOCALES.filter((code) => code !== "en")) expect(englishIn(legalSentences(locale).join("\n")), locale).toEqual([]);
    for (const kind of KINDS) expect(inItsOwnLanguage("en", legalText(kind, "en"))).toBe(legalText(kind, "en"));
    const english = legalSentences("en");
    expect(english).toContain("When you press Next, an AI checks your question and an AI suggests a few questions back to you.");
    expect(english).toContain("a dig in which you typed nothing of your own and which read no web pages.");
  });
});
