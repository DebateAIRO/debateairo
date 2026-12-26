import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OWN_ABBREVIATIONS, TEXT_NOT_IN_QUESTION_LANGUAGE, replyLanguageIssues, replyTextHasForeignQuote, replyTextLanguageVerdict, type ReplyLanguageExpectation
} from "@debateai/kernel";

/**
 * A language's own abbreviation for AI, the EU, the USA and the like may be another language's small word: Lithuanian "DI"
 * is Italian "di", Latvian "MI" is Turkish "mi". Good Lithuanian and Latvian paragraphs of the legal pages were refused for
 * it. The first half shows that such texts pass; the second that every reply in another language is still refused, however
 * it uses capitals.
 */
const LEGAL = JSON.parse(readFileSync(new URL("../support/fixtures/reply-language/own-abbreviations.json", import.meta.url), "utf8")) as {
  readonly paragraphs: readonly { readonly tag: string; readonly page: string; readonly text: string }[];
};
const latin = (tag: string): ReplyLanguageExpectation => ({ tag, script: "Latin" });
const opening = (text: string): string => text.split(/\s+/u).slice(0, 12).join(" ");

describe("which abbreviations are listed", () => {
  it("each proven by good texts that were refused; another entry must first show that no reply in another language gets through", () => {
    // Another word of the language (Italian "il", "si", "e" for Lithuanian) is no abbreviation, and a language without a letter
    // table cannot tell its own text from another's: neither may be listed. The counts are held in reply-language-letters.test.ts.
    expect(OWN_ABBREVIATIONS).toEqual({ de: ["KI"], et: ["EL"], hu: ["MI"], lt: ["DI", "ES"], lv: ["MI", "ES"], pl: ["SI"], ro: ["SUA"] });
  });
});

describe("a text in the expected language that repeats its own abbreviation", () => {
  it.each(LEGAL.paragraphs.map((entry) => [entry.tag, entry.page, entry.text] as const))(
    "%s %s: the paragraph on the AI providers and its first twelve words pass", (tag, _page, text) => {
      expect(replyTextLanguageVerdict(latin(tag), text)).toBe("EXPECTED");
      expect(replyTextLanguageVerdict(latin(tag), opening(text))).not.toBe("OTHER");
      expect(replyLanguageIssues(latin(tag), [{ path: ["statement"], text: opening(text) }])).toEqual([]);
    });

  it.each([
    ["lt", "DI", "Reikia nepriklausomų DI auditų, viešų DI registrų, bendrų DI standartų."],
    ["lt", "DI", "Mokyklose DI įrankiai padeda mokytojams, tačiau DI vertinimai kelia abejonių dėl DI šališkumo."],
    ["lt", "DI", "Įmonių išlaidos žmonėms: DI šalis, DI pažadas, DI mažas"],
    ["lv", "MI", "Stingrāka MI uzraudzība, skaidrāka MI atbildība, atklātāka MI apmācība."],
    ["lv", "MI", "Vajadzīgi neatkarīgi MI auditi, publiski MI reģistri, kopīgi MI standarti."]
  ])("%s: %s is not read as another language's word; the same word in small letters still is", (tag, abbreviation, text) => {
    expect(replyTextLanguageVerdict(latin(tag), text)).not.toBe("OTHER");
    const small = text.replace(new RegExp(`(?<!\\p{L})${abbreviation}(?!\\p{L})`, "gu"), abbreviation.toLowerCase());
    expect(replyTextLanguageVerdict(latin(tag), small)).toBe("OTHER");
  });

  it.each([
    ["Lithuanian in a Latvian", "lv", "ES standartinės sutarčių sąlygos. Su paskyra susijusius el."],
    ["Lithuanian in an Estonian", "et", "| EL. pašto adresas ir atkūrimo EL. pašto adresas (saugomi užšifruoti, su"],
    ["Hungarian in a German", "de", "szolgáltatáshoz, és ne gyűjtse KI, ne"],
    ["Slovak in a Czech", "cs", "Nariadenie (ES) 593/2008, Smernica (ES) 45/2001, Rozhodnutie (ES) 12/2004: výnimky, žiadosti, účinky, štáty."]
  ])("a third language is refused as before: %s debate", (_case, tag, text) => {
    expect(replyTextLanguageVerdict(latin(tag), text)).toBe("OTHER");
  });

  it("another language's abbreviation is not excused: Latvian for AI in a Lithuanian text counts as before", () => {
    const text = "Reikia nepriklausomų MI auditų, viešų MI registrų, bendrų MI standartų.";
    expect(replyTextLanguageVerdict(latin("lt"), text)).toBe("OTHER");
    expect(replyTextLanguageVerdict(latin("lt"), text.replaceAll("MI", "DI"))).not.toBe("OTHER");
  });
});

describe("a reply in another language is refused as before, whatever it writes in capitals", () => {
  it.each([
    // Spanish in an English debate.
    ["en", "LA CIUDAD DEBE PAGAR EL TRANSPORTE PORQUE LOS BILLETES NO CUBREN EL COSTE DE LA RED (iPhone)"],
    ["en", "LA CIUDAD DEBE PAGAR EL TRANSPORTE PORQUE LOS BILLETES NO CUBREN EL COSTE.\nCoste total estimado."],
    ["en", "El billete gratis NO reduce el tráfico, PERO ayuda."],
    // Italian in a Lithuanian debate, down to sentences that only "DI" gives away.
    ["lt", "La città deve finanziare le linee centrali perché il biglietto non copre il costo della rete."],
    ["lt", "La città deve ridurre il costo DI gestione e il numero DI corse, non la qualità DI servizio."],
    ["lt", "Di solito il biglietto non copre il costo. Di conseguenza la città deve pagare."],
    ["lt", "IL COSTO DI UNA CITTÀ DI PROVINCIA AUMENTA"],
    ["lt", "Il costo DI una città DI provincia aumenta"],
    ["lt", "COSTO DI GESTIONE, COSTO DI PERSONALE, COSTO DI ENERGIA"],
    ["lt", "COSTO DI GESTIONE, COSTO DI PERSONALE, COSTO DI ENERGIA (savivaldybių)"],
    ["lt", "COSTO DI GESTIONE DI RETE DI TRASPORTO.\nCosto totale stimato."],
    ["lt", "Biaya DI kota, biaya DI desa, biaya DI daerah"],
    ["lt", "ES CARO, ES LENTO, ES INÚTIL HOY"],
    // Spanish and Turkish in a Latvian debate.
    ["lv", "La ciudad debe pagar el transporte porque los billetes no cubren el coste de la red."],
    ["lv", "En MI opinión, la ciudad debe pagar el transporte y MI barrio lo necesita."],
    ["lv", "Mi opinión es que la ciudad debe pagar. Mi barrio lo necesita porque el metro no llega."],
    ["lv", "BU DOĞRU MI, GEREKLI MI, YETERLI MI"],
    ["lv", "Bu doğru MI, gerekli MI, yeterli MI"],
    // Turkish in a Hungarian debate, Hungarian in a German one, French in a Portuguese one.
    ["hu", "BU DOĞRU MI, GEREKLI MI, YETERLI MI"],
    ["de", "KI FIZET, KI DÖNT, KI FELEL ÉRTE"],
    ["pt", "CE PROJET, CE BUDGET, CE CALENDRIER RESTENT FLOUS"]
  ])("%s expected: %s", (tag, text) => {
    expect(replyTextLanguageVerdict(latin(tag), text)).toBe("OTHER");
    expect(replyLanguageIssues(latin(tag), [{ path: ["statement"], text }]))
      .toEqual([{ code: TEXT_NOT_IN_QUESTION_LANGUAGE, path: ["statement"], message: TEXT_NOT_IN_QUESTION_LANGUAGE }]);
  });

  const GOOD = "Tokia tvarka padėtų mažoms įmonėms greičiau prisitaikyti.";
  const GOOD_WITH_DI = "Nepriklausomų DI auditų ir viešų DI registrų reikėtų daugiau.";
  const ITALIAN = "COSTO DI GESTIONE, COSTO DI PERSONALE, COSTO DI ENERGIA, COSTO DI TRASPORTO, COSTO DI PULIZIA";
  const LONG_ITALIAN = "IL COMUNE DEVE FINANZIARE LE LINEE CENTRALI DI SERA E DI NOTTE CON UNA QUOTA DI BILANCIO CHE COPRE IL COSTO DI GESTIONE DELLA RETE";
  it.each([
    ["a good sentence, then Italian in capitals", `${GOOD} ${ITALIAN}`],
    ["Italian in capitals, then a good sentence", `${ITALIAN}. ${GOOD}`],
    ["a good sentence, then a long Italian passage in capitals", `${GOOD} ${LONG_ITALIAN}. ${LONG_ITALIAN}. ${LONG_ITALIAN}. ${LONG_ITALIAN}.`],
    ["Italian in capitals with a Lithuanian phrase in brackets", `${ITALIAN} (įmonių išlaidos žmonėms)`],
    ["Italian in capitals after a Lithuanian phrase", `Įmonių išlaidos žmonėms: ${ITALIAN}`],
    ["Italian that stresses DI, with a Lithuanian phrase in brackets", "Costo DI gestione, costo DI personale, costo DI energia (įmonių išlaidos žmonėms)"],
    ["a good sentence that uses DI, then Italian in capitals", `${GOOD_WITH_DI} ${ITALIAN}`],
    ["a good sentence that uses DI, then one small Italian word", "Nepriklausomų DI auditų, viešų DI registrų. SI PAGA SUBITO"],
    ["a good sentence that uses DI, then an Italian phrase that stresses it", "Nepriklausomų DI auditų, viešų DI registrų. Costi DI gestione"],
    ["the same inside one sentence", "Nepriklausomų DI auditų, viešų DI registrų, costi DI gestione, costi DI personale"],
    ["a Lithuanian phrase running into Italian that stresses DI", "Įmonių įrankių išlaidos costi DI gestione costi DI personale costi DI energia"],
    ["Italian that stresses DI between Lithuanian words", "Įmonių costi DI gestione įmonių costi DI personale įmonių costi DI energia žmonių"],
    ["one Lithuanian use of DI running into two Italian ones", "Nepriklausomų DI auditų costi DI gestione costi DI personale"],
    ["two Lithuanian uses of DI, then an Italian one after a Lithuanian word", "Nepriklausomų DI auditų, viešų DI registrų, didelių įmonių costi DI gestione"],
    ["a good sentence that uses DI, then Italian words with an Italian letter", "Nepriklausomų DI auditų, viešų DI registrų, bendrų DI standartų. Novità, novità"],
    ["Italian words in capitals before DI, Lithuanian ones after it", "COSTO DI įmonių, COSTO DI žmonių, COSTO DI išlaidų"],
    ["Italian names before DI, Lithuanian words after it", "Città DI įmonių, Città DI žmonių, Città DI išlaidų"]
  ])("a reply part Lithuanian, part Italian: %s", (_case, text) => {
    expect(replyTextLanguageVerdict(latin("lt"), text)).toBe("OTHER");
  });

  it.each([
    ["Latvian in a Lithuanian", "lt", "Mūsu DI risks, dažas DI bažas, mūsu DI darbs, dažas DI sekas"],
    ["Latvian in a Lithuanian", "lt", "DI mūsu darbs, DI dažas sekas, DI bažas, DI maksas"],
    ["Latvian whose only Lithuanian word stands three words before DI in a Lithuanian", "lt", "Žmonėms, žmonių mazs darbs DI šalis, žmonių mazs darbs DI pažadas, žmonių mazs darbs DI bažas"],
    ["a Lithuanian phrase running into Slovenian in a Lithuanian", "lt", "Nenaudojame jūsų DI hranijo DI ločeno DI od DI ključev"],
    ["a Latvian phrase running into Lithuanian in a Latvian", "lv", "konta dzēšana noņem jūsu MI žmogaus MI žodžius MI kuriame"],
    ["Lithuanian running into a Latvian phrase in a Latvian", "lv", "MI viešas puslapis, MI pažadas, MI šalis jebkāda veida naida"],
    ["Lithuanian in a Latvian", "lv", "MI prašymas, mažas MI biudžetas, MI pažadas, MI šalis"],
    ["Lithuanian before a Latvian phrase in a Latvian", "lv", "MI šalis, MI pažadas, MI mažas biudžetas (uzņēmumu izdevumi)"],
    ["Lithuanian in a Latvian", "lv", "ES biudžetas, ES šalis, ES prašymas, ES mažas kiekis, ES teismas"],
    ["Lithuanian in a Latvian", "lv", "ES šalis nusprendžia, ES biudžetas mažas, ES taisykles reikia keisti, ES pažadas"],
    ["Latvian in a Lithuanian", "lt", "ES budžets, ES tiesa, ES mazs budžets, ES prasa daudz, ES šis pats"]
  ])("a close language that shares most letters is refused as before: %s debate, %s, %s", (_case, tag, text) => {
    expect(replyTextLanguageVerdict(latin(tag), text)).toBe("OTHER");
  });

  it("an Italian sentence quoted in a Lithuanian text is refused, with its \"DI\" in capitals too", () => {
    const quoting = (quote: string): string => `Ataskaitoje rašoma: „${quote}“, todėl savivaldybė turėtų ieškoti kitų pajamų.`;
    expect(replyTextHasForeignQuote(latin("lt"), quoting("aumenta il costo DI gestione DI ogni linea urbana"))).toBe(true);
    expect(replyTextHasForeignQuote(latin("lt"), quoting("aumenta costo DI gestione DI ogni linea"))).toBe(true);
  });
});
