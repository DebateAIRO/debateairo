import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OWN_ABBREVIATIONS, REPLY_LETTER_PATTERNS, letterPatternScore, replyLanguageIssues, replyTextHasForeignQuote, replyTextLanguageVerdict,
  type ReplyLanguageExpectation
} from "@debateai/kernel";

/**
 * A good reply that repeats its language's own abbreviation ("DI nauda didelė, DI rizika valdoma, DI kaina krenta.") is told from
 * a reply in another language by how its other words are spelled. Both halves are held here on many texts: the good ones pass,
 * and what is refused with the abbreviations in small letters, where no abbreviation is ever excused, is refused in capitals too.
 */
const read = (name: string): Record<string, readonly string[]> =>
  JSON.parse(readFileSync(new URL(`../support/fixtures/reply-language/${name}.json`, import.meta.url), "utf8")) as Record<string, readonly string[]>;
/** Good debate lines that use the abbreviations as densely as people do, by language. */
const GOOD = read("dense-abbreviations");
/** Forty sentences of the website in each Latin-script language, drawn once. */
const SITE = read("site-sentences");
const LISTED = Object.entries(OWN_ABBREVIATIONS);
const latin = (tag: string): ReplyLanguageExpectation => ({ tag, script: "Latin" });
const refused = (tag: string, text: string): boolean => replyTextLanguageVerdict(latin(tag), text) === "OTHER";
/** The text with each of these words, where it stands alone, turned by `turn`. */
const turned = (text: string, words: readonly string[], turn: (word: string) => string): string =>
  text.replace(/(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}]+(?![\p{L}\p{M}\p{N}])/gu, (word) => words.includes(word.toUpperCase()) ? turn(word) : word);
const small = (word: string): string => word.toLowerCase();
const capital = (word: string): string => word.toUpperCase();

describe("the letter tables", () => {
  it("are exactly the ones the counts were measured with, one for each language with a listed abbreviation", () => {
    expect(Object.keys(REPLY_LETTER_PATTERNS).sort()).toEqual(Object.keys(OWN_ABBREVIATIONS).sort());
    // A table built again (tools/reply-language-letters/build.ts) changes this line, and every other test here must stay green.
    expect(createHash("sha256").update(JSON.stringify(REPLY_LETTER_PATTERNS)).digest("hex")).toBe("63c88039abb271f641315fb3227dd41da81887376fa62206f6612a2e7732da3f");
  });

  it("score a word by its spelling, and a language without a table scores nothing", () => {
    expect(letterPatternScore("lt", "įmonių")).toBeGreaterThan(3);
    expect(letterPatternScore("lt", "gestione")).toBeLessThan(0);
    expect(letterPatternScore("lv", "uzņēmumu")).toBeGreaterThan(3);
    expect(letterPatternScore("fr", "entreprise")).toBe(0);
    expect(letterPatternScore("constructor", "word")).toBe(0);
  });
});

describe("good replies that repeat their own abbreviation", () => {
  /** Good lines still refused: too short for one chance word ("kita"), or two words that follow each other are spelled like no other. */
  const STILL_REFUSED = [
    "Pagrindinė prielaida: DI pažanga tęsis. Kita prielaida: DI kaina kris. Trečia: DI priežiūra veiks.",
    "MI tērzēšanas boti, MI tulki, MI redaktori maina žurnālistiku.",
    "ES tarifi sadārdzina preces, ES sankcijas darbojas lēni, ES vienotība trausla."
  ];

  it.each(Object.entries(GOOD))("%s: none is refused, but for the lines named above", (tag, lines) => {
    expect(lines.filter((line) => refused(tag, line) && !STILL_REFUSED.includes(line))).toEqual([]);
  });

  it("most of them would be refused if the abbreviations were not excused", () => {
    const without = Object.entries(GOOD).flatMap(([tag, lines]) => lines.filter((line) => refused(tag, turned(line, OWN_ABBREVIATIONS[tag]!, small))));
    expect(without.length).toBeGreaterThan(90);
  });

  it("nor is one refused as a quotation in another language inside a good text", () => {
    const quoting = "Ataskaitoje rašoma: „DI modelis brangus, DI rizika valdoma, DI kaina krenta“, todėl savivaldybė turėtų ieškoti kitų pajamų.";
    expect(replyTextHasForeignQuote(latin("lt"), quoting)).toBe(false);
    expect(replyTextHasForeignQuote(latin("lt"), quoting.replaceAll("DI", "di"))).toBe(true);
    expect(replyLanguageIssues(latin("lt"), [{ path: ["statement"], text: quoting }])).toEqual([]);
  });

  it("one name in another spelling does not refuse a good reply; words that follow each other in another language do", () => {
    expect(refused("lt", "DI nauda didelė, DI rizika valdoma, Google DI kaina krenta sparčiai.")).toBe(false);
    expect(refused("lt", "DI nauda didelė, DI rizika valdoma, the whole thing DI kaina krenta sparčiai.")).toBe(true);
  });
});

describe("the evidence against a text is counted wherever it stands", () => {
  const GOOD_WORDS = "Nepriklausomų auditų, viešų registrų, bendrų standartų, didelių įmonių išlaidų, žmonių sveikatos, mokyklų biudžetų, žemės ūkio, "
    + "įrankių kainų, klaidų rizikos, teismų sprendimų";

  it("one other small word among many good ones is chance; the same among few is not", () => {
    const line = "Naujų ES įrankių kaina, didelių ES įmonių išlaidos: das žmonių";
    expect(refused("lt", line)).toBe(true);
    expect(refused("lt", `${line}. ${GOOD_WORDS}`)).toBe(false);
  });

  it("an abbreviation excuses only the language whose small word it is", () => {
    // "ES" is German too, "DI" is not: the two German words beside "ES" have no excuse.
    expect(refused("lt", "viešų DI registrų • nepriklausomų DI auditų • AUF DAS ES")).toBe(true);
  });

  it("small letters are never excused, however long and good the text is", () => {
    expect(refused("lt", `${GOOD_WORDS} DI; ${GOOD_WORDS} DI; ${GOOD_WORDS} DI`)).toBe(false);
    expect(refused("lt", `${GOOD_WORDS} di; ${GOOD_WORDS} di; ${GOOD_WORDS} di`)).toBe(true);
  });

  it("a passage of plainly spelled foreign words is refused, though no two of them in a row are clearly foreign", () => {
    expect(refused("lt", "bendrų DI standartų | bendrų DI standartų (frame: the next 5 years. Time; bendrų DI standartų")).toBe(true);
  });
});

describe("replies in another language, on the website's own sentences", () => {
  const others = (tag: string): readonly (readonly [string, readonly string[]])[] => Object.entries(SITE).filter(([language]) => language !== tag);
  /** The ways another language's text can carry the abbreviation: its own small word stressed, the whole in capitals, or set in between. */
  const forms = (text: string, abbreviation: string): readonly string[] => [
    turned(text, [abbreviation], capital),
    text.toUpperCase(),
    text.split(" ").map((word, index) => index % 3 === 2 ? `${abbreviation} ${word}` : word).join(" ")
  ];

  it.each(LISTED)("%s: a text wholly in another language is refused in capitals whenever it is in small letters", (tag, abbreviations) => {
    let compared = 0;
    const through: string[] = [];
    for (const [language, texts] of others(tag)) {
      for (const text of texts) {
        for (const form of abbreviations.flatMap((abbreviation) => forms(text, abbreviation))) {
          if (!refused(tag, turned(form, abbreviations, small))) continue;
          compared += 1;
          if (!refused(tag, form)) through.push(`${language}: ${form}`);
        }
      }
    }
    expect(compared).toBeGreaterThan(1500);
    expect(through).toEqual([]);
  });

  it.each(LISTED)("%s: a passage in another language beside a good sentence is refused whenever it would be without the excuse", (tag, abbreviations) => {
    let compared = 0;
    const through: string[] = [];
    for (const [at, [language, texts]] of others(tag).entries()) {
      for (const [index, text] of texts.entries()) {
        const good = GOOD[tag]![(at + index) % GOOD[tag]!.length]!;
        for (const form of forms(text.split(" ").slice(0, 12).join(" "), abbreviations[0]!)) {
          for (const mixed of [`${good} ${form}`, `${form}. ${good}`]) {
            if (!refused(tag, turned(mixed, abbreviations, small))) continue;
            compared += 1;
            if (!refused(tag, mixed)) through.push(`${language}: ${mixed}`);
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(2500);
    expect(through).toEqual([]);
  });
});
