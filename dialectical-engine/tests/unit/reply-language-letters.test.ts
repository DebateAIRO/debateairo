import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ENOUGH_EVIDENCE, OWN_ABBREVIATIONS, REPLY_LETTER_PATTERNS, SISTER_MARGIN, letterPatternScore, replyLanguageIssues,
  replyTextHasForeignQuote, replyTextLanguageVerdict, type ReplyLanguageExpectation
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
/** Sixty-five everyday words in each Latin-script language, in the same order: forty-five nouns, then twenty describing words. */
const WORDS = read("everyday-words") as unknown as Record<string, string>;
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
    // Building the table again is a change of the rule, not routine: one sentence more in the site's texts moves most weights, and
    // with them verdicts and the limits in reply-language.ts. Do it only on purpose, measure the good and the wrong-language
    // sets again, live against new, and only then change this line.
    expect(createHash("sha256").update(JSON.stringify(REPLY_LETTER_PATTERNS)).digest("hex")).toBe("63c88039abb271f641315fb3227dd41da81887376fa62206f6612a2e7732da3f");
  });

  it("are trusted from exactly the limits the counts were measured with", () => {
    // Lower lets lists in a close language through, higher refuses more good replies, and the texts in this file show it only for
    // some languages. Change a limit only with the good and the wrong-language sets measured again.
    expect(ENOUGH_EVIDENCE).toEqual({ de: 15.5, et: 15.5, hu: 11, lt: 12, lv: 15, pl: 12, ro: 11 });
    expect(SISTER_MARGIN).toEqual({ lv: { sister: "lt", margin: 22 } });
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
  /**
   * Good lines still refused: a chance word among few ("kita"), two words in a row the table does not know, or, for most, too few
   * different words to tell the language from a close one, which is why a list of headings in that one is refused too.
   */
  const STILL_REFUSED = [
    "Pagrindinė prielaida: DI pažanga tęsis. Kita prielaida: DI kaina kris. Trečia: DI priežiūra veiks.",
    "DI vairuotojas nepavargsta. DI vairuotojas negeria. DI vairuotojas klysta rūke.",
    "DI kaina kris. DI poveikis liks. DI klaidos brangs.",
    "DI menas pigus, DI muzika vienoda, DI romanai nuobodūs.",
    "MI tērzēšanas boti, MI tulki, MI redaktori maina žurnālistiku.",
    "Trūkst MI auditoru, MI standartu, MI tiesu prakses.",
    "ES tarifi sadārdzina preces, ES sankcijas darbojas lēni, ES vienotība trausla.",
    "KI-Kunst, KI-Musik, KI-Texte: Wem gehören Urheberrechte?",
    "KI braucht Strom, KI braucht Wasser, KI braucht Daten.",
    "EL turg suur, EL tööstus nõrk, EL kaitse kallis.",
    "EL laienemine, EL eelarve, EL julgeolek: kolm vaidlust.",
    "SUA investesc mult. SUA exportă tehnologie. SUA impun taxe vamale."
  ];

  it.each(Object.entries(GOOD))("%s: none is refused, but for the lines named above", (tag, lines) => {
    expect(lines.filter((line) => refused(tag, line) && !STILL_REFUSED.includes(line))).toEqual([]);
  });

  it("most of them would be refused if the abbreviations were not excused", () => {
    const without = Object.entries(GOOD).flatMap(([tag, lines]) => lines.filter((line) => refused(tag, turned(line, OWN_ABBREVIATIONS[tag]!, small))));
    expect(without.length).toBeGreaterThan(90);
  });

  it("nor is one refused as a quotation in another language inside a good text", () => {
    const quoting = "Ataskaitoje rašoma: „DI sistemos klysta, DI modeliai brangiai kainuoja, DI pagalba gydytojams naudinga“, todėl savivaldybė turėtų ieškoti kitų pajamų.";
    expect(replyTextHasForeignQuote(latin("lt"), quoting)).toBe(false);
    expect(replyTextHasForeignQuote(latin("lt"), quoting.replaceAll("DI", "di"))).toBe(true);
    expect(replyLanguageIssues(latin("lt"), [{ path: ["statement"], text: quoting }])).toEqual([]);
    // With too little to go by a quotation is read as before, whatever stands beside the abbreviation.
    expect(replyTextHasForeignQuote(latin("lt"), "Ataskaitoje rašoma: „DI kaina krenta, DI kaina kris, DI kaina auga“.")).toBe(true);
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

describe("headings, lists and table rows of a few words", () => {
  const heading = (tag: string, abbreviation: string) => (word: string): string => tag === "de" ? `${abbreviation}-${word}` : `${abbreviation} ${word}`;

  it.each([
    ["lv", "ES rizika | ES nauda | ES kaina"],
    ["de", "KI-benefit | KI-budget | KI-debt"],
    ["ro", "SUA price | SUA law | SUA control"],
    ["pl", "SI korist | SI zakon | SI obrana"],
    ["lt", "DI risiko | DI pris | DI forsvar"],
    ["lt", "ES riziko | ES škoda | ES škola"],
    ["et", "EL familja | EL tabib | EL kontroll"]
  ])("wholly in another language they are refused, although no word looks foreign: %s expected, %s", (tag, text) => {
    expect(refused(tag, text)).toBe(true);
    expect(refused(tag, text.replaceAll(" | ", "\n- "))).toBe(true);
  });

  it.each(LISTED)("%s: no list of two to twenty everyday words of another language passes, drawn or picked for looking right", (tag, abbreviations) => {
    let seed = 7;
    const draw = (limit: number): number => {
      seed = Math.imul(seed, 1_103_515_245) + 12_345 & 0x7fffffff;
      return (seed >>> 8) % limit;
    };
    const through: string[] = [];
    let compared = 0;
    for (const [language, line] of Object.entries(WORDS)) {
      if (language === tag) continue;
      const words = line.split(" ");
      const likest = [...words].sort((left, right) => letterPatternScore(tag, right.toLowerCase()) - letterPatternScore(tag, left.toLowerCase()));
      const lists = Array.from({ length: 19 }, (_, index) => index + 2).flatMap((length) => [
        likest.slice(0, length),
        ...Array.from({ length: 25 }, () => Array.from({ length }, () => words[draw(words.length)]!))
      ]);
      for (const abbreviation of abbreviations) {
        for (const list of lists) {
          const text = list.map(heading(tag, abbreviation)).join(" | ");
          if (!refused(tag, turned(text, abbreviations, small))) continue;
          compared += 1;
          if (!refused(tag, text)) through.push(`${language}: ${text}`);
        }
      }
    }
    expect(compared).toBeGreaterThan(5000);
    expect(through).toEqual([]);
  });

  it("a good list with too little to go by gets the verdict it always had; a little more, and it passes", () => {
    expect(refused("lt", "DI rizika | DI nauda | DI kaina")).toBe(true);
    expect(refused("lt", "DI rizika | DI nauda | DI kaina | DI klaidų žala įmonėms")).toBe(false);
  });

  it("a word repeated is evidence once", () => {
    expect(refused("de", "KI-schuld, KI-klein, KI-schuld, KI-klein, KI-schuld, KI-klein, KI-schuld, KI-klein")).toBe(true);
    expect(refused("et", "EL vaali, EL suuri, EL lapsi, EL vaali, EL suuri, EL lapsi, EL vaali, EL suuri, EL lapsi")).toBe(true);
  });

  it("the Lithuanian list that comes nearest to passing for Latvian against Lithuanian is refused", () => {
    expect(refused("lv", "MI stiprus | MI vaikas | MI jaunas | MI vargšas | MI blogas | MI ateitis | MI parama | MI skola | MI klaida | MI partija")).toBe(true);
  });

  it("below the evidence, letters that only the expected language writes beside each use still excuse its word for AI", () => {
    expect(refused("lt", "DI etiketė ant vaizdo, DI etiketė ant garso, DI etiketė ant teksto.")).toBe(false);
    expect(refused("lt", "DI etiketė ant vaizdo, DI etiketė ant garso, DI etiketė ant teksto.".replaceAll("DI", "ES"))).toBe(true);
    // The three "ES" have no such neighbours; the three "DI" beside them excuse nothing but themselves.
    expect(refused("lt", "DI etiketė ant vaizdo, DI etiketė ant garso, DI etiketė ant teksto. ES, ES, ES")).toBe(true);
    // One use in such a clause may stand without those letters; with two, half a clause of Italian would pass.
    expect(refused("lt", "DI etiketė ant vaizdo, DI etiketė ant DI modelio")).toBe(false);
    expect(refused("lt", "Mūsų DI etiketė ant DI modello ant DI lavoro")).toBe(true);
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
