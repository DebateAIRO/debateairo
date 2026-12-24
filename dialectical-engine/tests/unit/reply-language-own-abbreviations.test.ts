import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TEXT_NOT_IN_QUESTION_LANGUAGE, replyLanguageIssues, replyTextHasForeignQuote, replyTextLanguageVerdict, type ReplyLanguageExpectation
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

describe("a text in the expected language that repeats its own abbreviation", () => {
  it.each(LEGAL.paragraphs.map((entry) => [entry.tag, entry.page, entry.text] as const))(
    "%s %s: the paragraph on the AI providers and its first twelve words pass", (tag, _page, text) => {
      expect(replyTextLanguageVerdict(latin(tag), text)).toBe("EXPECTED");
      expect(replyTextLanguageVerdict(latin(tag), opening(text))).not.toBe("OTHER");
      expect(replyLanguageIssues(latin(tag), [{ path: ["statement"], text: opening(text) }])).toEqual([]);
    });

  it.each([
    ["de", "KI", "KI-Anbieter, KI-Modelle, KI-Prüfer: größere Verlässlichkeit, spätere Abschlüsse, nächste Maßstäbe, mäßige Qualität."],
    ["et", "EL", "Määrus (EL) 2021/784, määrus (EL) 2022/2065, direktiiv (EL) 2019/770: võrdõiguslikkus, põhimõtted, lõpptähtajad."],
    ["hu", "MI", "MI-szolgáltatók, MI-modellek, MI-hívások: megbízhatóság, ellenőrzés, átláthatóság, költségek."],
    ["it", "SEE", "Paesi SEE, fornitori SEE, garanzie SEE: qualità, validità, libertà, attività, però, così."],
    ["lt", "ES", "ES reglamentas, ES direktyva, ES biudžetas, ES institucijų pažadai valstybėms."],
    ["lv", "ES", "ES regula, ES direktīva, ES budžets, ES iestāžu solījumi dalībvalstīm."],
    ["ro", "SEE", "Furnizori SEE, garanții SEE, state SEE: protecția, obligații, măsuri, răspundere."],
    ["ro", "SUA", "Companii SUA, legislația SUA, instanțe SUA: protecția, obligații, măsuri, răspundere."],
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
    const text = "MI modeliai, MI teikėjai, MI užklausos, MI patikros, MI išvados, MI klaidų sąrašas.";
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

  it("an Italian sentence quoted in a Lithuanian text is refused, with its \"DI\" in capitals too", () => {
    const quoting = (quote: string): string => `Ataskaitoje rašoma: „${quote}“, todėl savivaldybė turėtų ieškoti kitų pajamų.`;
    expect(replyTextHasForeignQuote(latin("lt"), quoting("aumenta il costo DI gestione DI ogni linea urbana"))).toBe(true);
    expect(replyTextHasForeignQuote(latin("lt"), quoting("aumenta costo DI gestione DI ogni linea"))).toBe(true);
  });
});
