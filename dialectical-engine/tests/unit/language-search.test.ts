import { describe, expect, it } from "vitest";
import { filterLocales, LOCALES, OFFERED_LOCALE_PREFERENCES, type LocaleCode } from "../../apps/ui/lib/i18n/locales.js";

const shown = (query: string, page: LocaleCode = "en") =>
  filterLocales(query, OFFERED_LOCALE_PREFERENCES, page).map(({ nativeName }) => nativeName);

/** Owner's word, 28 December 2026: the search finds "German" and "romana"; the list still says Deutsch and Română. */
describe("the language list's search", () => {
  it("finds a language by its English name on any page, and shows it by its own name", () => {
    for (const page of ["en", "en-US", "en-GB", "ro", "de", "ar", "zh"] as const) {
      expect(shown("German", page), page).toEqual(["Deutsch"]);
      expect(shown("romanian", page), page).toEqual(["Română"]);
      expect(shown("Greek", page), page).toEqual(["Ελληνικά"]);
      expect(shown("Chinese", page), page).toEqual(["中文"]);
    }
  });

  it("finds a language by its name in the page's language, with or without accents", () => {
    for (const query of ["Germană", "germana", "GERMANA"]) expect(shown(query, "ro"), query).toEqual(["Deutsch"]);
    expect(shown("engleza", "ro")).toEqual(["English (United Kingdom)", "English (United States)"]);
    expect(shown("Rumänisch", "de")).toEqual(["Română"]);
    expect(shown("lotewski", "pl")).toEqual(["Latviešu"]);
    expect(shown("ingilizce", "tr")).toEqual(["English (United Kingdom)", "English (United States)"]);
    expect(shown("德语", "zh")).toEqual(["Deutsch"]);
  });

  it("finds a language by its own name without its accents", () => {
    expect(shown("romana")).toEqual(["Română"]);
    expect(shown("cestina")).toEqual(["Čeština"]);
    expect(shown("Francais")).toEqual(["Français"]);
    expect(shown("turkce")).toEqual(["Türkçe"]);
    expect(shown("tieng viet")).toEqual(["Tiếng Việt"]);
  });

  it("one or two letters find a name only from the start of a word, so a code still finds its own language", () => {
    expect(shown("RO")).toEqual(["Română"]);
    expect(shown("id")).toEqual(["Bahasa Indonesia"]);
    expect(shown("ge")).toContain("Deutsch");
    expect(shown("ge")).not.toContain("Magyar");
  });

  it("on every page, every language is found by its own name, its page name, its English name and its code", () => {
    for (const { code: page } of LOCALES) {
      const inPage = new Intl.DisplayNames([page], { type: "language" });
      const inEnglish = new Intl.DisplayNames(["en"], { type: "language" });
      for (const { code, nativeName } of LOCALES) {
        if (code === "en") continue;
        for (const query of [nativeName, inPage.of(code)!, inEnglish.of(code)!, code]) {
          expect(shown(query, page), `${query} on a ${page} page`).toContain(nativeName);
        }
      }
      expect(shown(inPage.of("en")!, page), `English on a ${page} page`).toEqual(["English (United Kingdom)", "English (United States)"]);
    }
  });

  it("finds nothing for what names no language, and everything for an empty search", () => {
    expect(shown("Klingon", "ro")).toEqual([]);
    expect(shown("  ", "ro")).toHaveLength(36);
  });
});
