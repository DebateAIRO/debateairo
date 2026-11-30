import { describe, expect, it } from "vitest";
import { JUDGE_ARTIFACT_PROSE } from "@debateai/judgement";
import {
  TEXT_NOT_IN_QUESTION_LANGUAGE, matrixClause, quotedSpans, replyLanguageCheckFor, replyLanguageIssues, replyTextHasForeignQuote,
  replyTextHasMixedScriptWord, type ReplyLanguageExpectation
} from "@debateai/kernel";
import { schemaFailureLocator } from "@debateai/providers";
import { PATH_REWRITE_PROSE } from "@debateai/story";

/**
 * Two slips a Romanian dig served to readers (public debate "Ce se va întâmpla daca Rusia va pierde războiul?", 29 Nov):
 * a Romanian word written partly in Cyrillic letters, and whole English sentences of a source quoted inside Romanian points.
 * The language reading passed both: three Cyrillic letters never outweigh a sentence, and quoted spans were not read.
 */
const RO: ReplyLanguageExpectation = { tag: "ro", script: "Latin" };
const EN: ReplyLanguageExpectation = { tag: "en", script: "Latin" };
const RU: ReplyLanguageExpectation = { tag: "ru", script: "Cyrillic" };
const RO_LOCK = { code: "ro", name: "Romanian" } as const;
const QUESTION = "Ce se va întâmpla daca Rusia va pierde războiul?";

/** Served text, word for word. */
const CYRILLIC_SLIP = "Contra-pозиția cea mai puternică: chiar și în primele luni de tulburări, șeful local de poliție ascultă ministerul de la centru, nu pe primar.";
const ENGLISH_QUOTES = "În evaluarea pe cinci ecosisteme, „EWIs do not provide reliable and consistent signals” (S1-10), iar „In 44% of the 64 cases, the EWI failed” (S1-22).";
const ENGLISH_GUILLEMETS = "Dar în cazul irlandez, nici vechea administrație nu funcționa: «No police force was functioning through the country, no system of justice was operating, the wheels of administration hung idle» (S2-19).";

describe("a word with Latin and Cyrillic or Greek letters", () => {
  it("is refused: the served Romanian word with Cyrillic letters", () => {
    expect(replyTextHasMixedScriptWord(CYRILLIC_SLIP)).toBe(true);
    expect(replyLanguageIssues(RO, [{ path: ["statement"], text: CYRILLIC_SLIP }]))
      .toEqual([{ code: TEXT_NOT_IN_QUESTION_LANGUAGE, path: ["statement"], message: TEXT_NOT_IN_QUESTION_LANGUAGE }]);
  });

  it("one look-alike letter is enough, in a Latin or a Cyrillic debate", () => {
    // "Cоntra" with a Cyrillic о; "Россия" with a Latin o.
    expect(replyTextHasMixedScriptWord("Cоntra argumentul principal rămâne valabil.")).toBe(true);
    expect(replyTextHasMixedScriptWord("Pоссия проиграет войну, если поддержка Запада сохранится.")).toBe(true);
    expect(replyLanguageIssues(RU, [{ path: ["statement"], text: "Pоссия проиграет войну, если поддержка Запада сохранится." }])).toHaveLength(1);
  });

  it("false alarms considered: names and words wholly in another script, symbols, units, formulas and hyphenated words stay fine", () => {
    for (const text of [
      "Autoritatea a amendat Газпром pentru contractele pe termen lung impuse cumpărătorilor mici.",
      "O abatere de σ = 0,4 în jurul estimării de 5 °C nu schimbă clasamentul.",
      "Particulele de 2,5 μm și rezistența de 10 kΩ sunt măsurate la Δx = 3 mm.",
      "Formula E = mc² și ecuația ΔG = ΔH − TΔS rămân la fel în orice limbă.",
      "Partidul Единая Россия a pierdut sprijinul în regiunile din est.",
      "Raportul NATO-ului și analiza Carnegie-Russia arată aceeași direcție."
    ]) expect(replyTextHasMixedScriptWord(text), text).toBe(false);
    expect(replyLanguageIssues(RO, [{ path: ["statement"], text: "Autoritatea a amendat Газпром pentru contractele pe termen lung impuse cumpărătorilor mici." }]))
      .toEqual([]);
  });

  it("a Greek letter inside a longer Latin word is a slip; inside a short symbol it is not", () => {
    expect(replyTextHasMixedScriptWord("Indicatorul αlpha nu are sens aici.")).toBe(true);
    expect(replyTextHasMixedScriptWord("Valoarea αi este mică.")).toBe(false);
  });
});

describe("a quoted sentence in another language", () => {
  it("finds the quoted spans matrixClause blanks, in the same pass", () => {
    expect(quotedSpans(ENGLISH_QUOTES)).toEqual(["EWIs do not provide reliable and consistent signals", "In 44% of the 64 cases, the EWI failed"]);
    expect(matrixClause("a „b” c «d» e")).toBe("a   c   e");
  });

  it("is refused: the served English quotes inside Romanian points (both quote styles)", () => {
    expect(replyTextHasForeignQuote(RO, ENGLISH_QUOTES)).toBe(true);
    expect(replyTextHasForeignQuote(RO, ENGLISH_GUILLEMETS)).toBe(true);
    expect(replyLanguageIssues(RO, [{ path: ["statement"], text: ENGLISH_GUILLEMETS }]).map((issue) => issue.path)).toEqual([["statement"]]);
  });

  it("the same point quoting the translated source passes", () => {
    const translated = "În evaluarea pe cinci ecosisteme, „indicatorii de avertizare timpurie nu oferă semnale fiabile și consecvente” (S1-10), iar „în 44% din cele 64 de cazuri, indicatorul a eșuat” (S1-22).";
    expect(replyTextHasForeignQuote(RO, translated)).toBe(false);
    expect(replyLanguageIssues(RO, [{ path: ["statement"], text: translated }])).toEqual([]);
  });

  it("false alarms considered: a short term, a title in title case, a name, figures and a quote in the debate's own language stay fine", () => {
    for (const text of [
      "Autorii numesc fenomenul „critical slowing down” și îl leagă de pragurile ecologice.",
      "Cartea „The Structure of Scientific Revolutions and the Making of Modern Science” descrie schimbarea de paradigmă.",
      "Organizația „International Institute for Strategic Studies of London” a publicat raportul.",
      "Datele „2022: 4,1%; 2023: 3,6%; 2024: 2,9% (Rosstat, tabelul 3)” arată o scădere.",
      "Ministrul a spus: „nu vom accepta nicio negociere fără garanții de securitate”."
    ]) expect(replyTextHasForeignQuote(RO, text), text).toBe(false);
  });

  it("a whole quoted sentence in another writing system is refused too, in either direction", () => {
    expect(replyTextHasForeignQuote(RO, "Purtătorul de cuvânt a spus „мы не будем вести переговоры без гарантий безопасности для нас” după întâlnire.")).toBe(true);
    expect(replyTextHasForeignQuote(RU, "Аналитики пишут: «the security apparatus fragmented and the country slid into civil war» (S5-2).")).toBe(true);
  });

  it("an English debate quoting English is fine", () => {
    expect(replyTextHasForeignQuote(EN, "The authors conclude that „EWIs do not provide reliable and consistent signals” (S1-10).")).toBe(false);
  });
});

describe("both rules reach the existing follow-up, on the debate's points and on every writer that uses the check", () => {
  it("the judge's points: refused at the member under the language code, which the short follow-up re-asks", () => {
    const check = replyLanguageCheckFor(QUESTION, RO_LOCK, JUDGE_ARTIFACT_PROSE);
    for (const statement of [CYRILLIC_SLIP, ENGLISH_QUOTES]) {
      const issues = check({ statement, steelman: { summary: "Poziția rămâne susținută de surse istorice." } });
      expect(issues.map((issue) => issue.path)).toEqual([["statement"]]);
      expect(schemaFailureLocator({ parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) }))
        .toEqual({ code: TEXT_NOT_IN_QUESTION_LANGUAGE, path: "statement" });
    }
  });

  it("a dig's rewrite (the dig paths' lines served to readers) is checked the same way", () => {
    const check = replyLanguageCheckFor(QUESTION, RO_LOCK, PATH_REWRITE_PROSE);
    expect(check({ line: "Semnalele concrete arată direcția.", summary: ENGLISH_QUOTES, dig_paths: [{ line: CYRILLIC_SLIP }] })
      .map((issue) => issue.path)).toEqual([["summary"], ["dig_paths", 0, "line"]]);
  });
});
