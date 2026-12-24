/**
 * Page sentences whose English changed after they were translated: until a language is translated again, its readers meet the old
 * sentence. Per key and language, the words of the old sentence that are no longer true, as that catalogue writes them. While a
 * catalogue still holds them, that translation is owed, and the release guide names the key (deploy/preview-release/v1/README.md,
 * "Before the first upload with results", point (f)). When no language of a key is owed any more, take the key off here and off the guide.
 *
 * Mail sentences have their own list (mailKeysAwaitingTranslation.ts); a page line that is still in English everywhere needs none: the
 * guide's test finds it by itself.
 */
export const PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  // 24 December 2026: the count stands below the answer, no longer at the top of the page (owner's words in English and Romanian).
  "v4.paidBand.marks": {
    ar: "في أعلى الصفحة", bg: "в горната част на страницата", cs: "nahoře na stránce", da: "øverst på siden", de: "oben auf der Seite",
    el: "στο επάνω μέρος της σελίδας", es: "de la parte superior de la página", et: "Lehe ülaosas", fi: "Sivun yläreunan", fr: "en haut de la page",
    ga: "ag barr an leathanaigh", he: "בראש הדף", hi: "पेज के ऊपर", hr: "na vrhu stranice", hu: "Az oldal tetején", id: "di bagian atas halaman",
    it: "in cima alla pagina", ja: "ページ上部", ko: "페이지 위쪽", lt: "puslapio viršuje", lv: "lapas augšā", mt: "fuq nett tal-paġna",
    nl: "bovenaan de pagina", pl: "u góry strony", pt: "no topo da página", ru: "вверху страницы", sk: "v hornej časti stránky", sl: "na vrhu strani",
    sv: "högst upp på sidan", tr: "Sayfanın üstündeki", uk: "вгорі сторінки", vi: "ở đầu trang", zh: "页面顶部"
  },
  // 24 December 2026: the report's button stands below the answer, no longer at the top (owner's words in English and Romanian).
  "v4.rail.goodTimeHint": {
    ar: "في الأعلى", bg: "горе", cs: "nahoře", da: "øverst", de: "oben", el: "στο πάνω μέρος", es: "arriba", et: "ülal", fi: "ylhäällä olevaa",
    fr: "en haut", ga: "ag an mbarr", he: "למעלה", hi: "ऊपर", hr: "Na vrhu", hu: "fenti", id: "di bagian atas", it: "in alto", ja: "上の", ko: "위쪽의",
    lt: "Viršuje", lv: "augšpusē", mt: "hawn fuq", nl: "bovenaan", pl: "u góry", pt: "no topo", ru: "вверху", sk: "hore", sl: "Zgoraj", sv: "överst",
    tr: "Üstteki", uk: "угорі", vi: "ở trên cùng", zh: "顶部的"
  }
});

/** The languages of one listed key whose catalogue still holds the old words. */
export const languagesOwed = (key: string, valueOf: (language: string) => string | undefined): string[] =>
  Object.entries(PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH[key] ?? {}).filter(([language, words]) => valueOf(language)?.includes(words) === true).map(([language]) => language);
