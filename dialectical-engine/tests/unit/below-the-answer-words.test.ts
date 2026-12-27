/*
 * The debate's count and the report's button moved from the top of the page to below the answer (24 December 2026), so the two sentences
 * that point at them moved with them, in the owner's words, in English and in Romanian, and in each other language's own.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { languagesOwed, PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH } from "../support/pageSentencesOlderThanEnglish.js";

const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
const valueOf = (language: string, key: string): string =>
  (JSON.parse(readFileSync(resolve(messages, language, "v4.json"), "utf8")) as Record<string, string>)[key] ?? "(missing)";
const KEYS = ["v4.paidBand.marks", "v4.rail.goodTimeHint"] as const;
/** How each language's sentence named the top of the page. No page may say it now. */
const NAMED_THE_TOP: Readonly<Record<(typeof KEYS)[number], Readonly<Record<string, string>>>> = {
  "v4.paidBand.marks": {
    ar: "في أعلى الصفحة", bg: "в горната част на страницата", cs: "nahoře na stránce", da: "øverst på siden", de: "oben auf der Seite",
    el: "στο επάνω μέρος της σελίδας", es: "de la parte superior de la página", et: "Lehe ülaosas", fi: "Sivun yläreunan", fr: "en haut de la page",
    ga: "ag barr an leathanaigh", he: "בראש הדף", hi: "पेज के ऊपर", hr: "na vrhu stranice", hu: "Az oldal tetején", id: "di bagian atas halaman",
    it: "in cima alla pagina", ja: "ページ上部", ko: "페이지 위쪽", lt: "puslapio viršuje", lv: "lapas augšā", mt: "fuq nett tal-paġna",
    nl: "bovenaan de pagina", pl: "u góry strony", pt: "no topo da página", ru: "вверху страницы", sk: "v hornej časti stránky", sl: "na vrhu strani",
    sv: "högst upp på sidan", tr: "Sayfanın üstündeki", uk: "вгорі сторінки", vi: "ở đầu trang", zh: "页面顶部"
  },
  "v4.rail.goodTimeHint": {
    ar: "في الأعلى", bg: "горе", cs: "nahoře", da: "øverst", de: "oben", el: "στο πάνω μέρος", es: "arriba", et: "ülal", fi: "ylhäällä olevaa",
    fr: "en haut", ga: "ag an mbarr", he: "למעלה", hi: "ऊपर", hr: "Na vrhu", hu: "fenti", id: "di bagian atas", it: "in alto", ja: "上の", ko: "위쪽의",
    lt: "Viršuje", lv: "augšpusē", mt: "hawn fuq", nl: "bovenaan", pl: "u góry", pt: "no topo", ru: "вверху", sk: "hore", sl: "Zgoraj", sv: "överst",
    tr: "Üstteki", uk: "угорі", vi: "ở trên cùng", zh: "顶部的"
  }
};
const placeholders = (text: string): string[] => (text.match(/\{[^}]*\}/gu) ?? []).sort();

describe("the two sentences that point at what stands below the answer", () => {
  it.each([["en", "below the answer", /at the top/iu], ["ro", "de sub răspuns", /din partea de sus/iu]] as const)("in %s they say \"%s\", and no longer the top of the page", (language, place, top) => {
    for (const key of KEYS) {
      expect(valueOf(language, key), key).toContain(place);
      expect(valueOf(language, key), key).not.toMatch(top);
      expect(placeholders(valueOf(language, key)), key).toEqual(key === "v4.paidBand.marks" ? ["{count}"] : []);
    }
  });

  it("in each of the other 33 languages they are its own words, and name the top of the page no longer", () => {
    const others = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).filter((name) => name !== "en" && name !== "ro").sort();
    expect(others).toHaveLength(33);
    for (const key of KEYS) {
      expect(Object.keys(NAMED_THE_TOP[key]).sort(), key).toEqual(others);
      for (const language of others) {
        expect(valueOf(language, key), `${language} ${key}`).not.toContain(NAMED_THE_TOP[key][language]!);
        expect(valueOf(language, key), `${language} ${key}`).not.toBe(valueOf("en", key));
        expect(placeholders(valueOf(language, key)), `${language} ${key}`).toEqual(placeholders(valueOf("en", key)));
      }
    }
  });

  it("in every language the report's sentence names the button by the words that are on it", () => {
    const languages = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(languages).toHaveLength(35);
    for (const language of languages) expect(valueOf(language, "v4.rail.goodTimeHint"), language).toContain(valueOf(language, "v4.rail.writeReport"));
  });

  it("a key on the record still has a language that is owed (when it has none, take it off here and off the release guide)", () => {
    for (const key of Object.keys(PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH)) expect(languagesOwed(key, (language) => valueOf(language, key)), key).not.toEqual([]);
  });
});
