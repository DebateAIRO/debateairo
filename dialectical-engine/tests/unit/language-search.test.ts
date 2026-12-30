import { describe, expect, it } from "vitest";
import { filterLocales, LOCALES, OFFERED_LOCALE_PREFERENCES } from "../../apps/ui/lib/i18n/locales.js";

const shown = (query: string) => filterLocales(query, OFFERED_LOCALE_PREFERENCES).map(({ nativeName }) => nativeName);

/** Owner's word, 28 December 2026: a language is found by its own name or its English name; the list still says Deutsch. */
describe("the language list's search", () => {
  it("finds a language by its English name, and shows it by its own name", () => {
    expect(shown("German")).toEqual(["Deutsch"]);
    expect(shown("romanian")).toEqual(["Română"]);
    expect(shown("Greek")).toEqual(["Ελληνικά"]);
    expect(shown("Chinese")).toEqual(["中文"]);
    expect(shown("english")).toEqual(["English (United Kingdom)", "English (United States)"]);
  });

  it("does not find a language by another language's word for it", () => {
    for (const query of ["germana", "Germană", "engleza", "franceza", "Rumänisch", "allemand"]) expect(shown(query), query).toEqual([]);
  });

  it("finds a language by its own name, with or without its accents", () => {
    for (const query of ["Română", "romana", "ROMANA"]) expect(shown(query), query).toEqual(["Română"]);
    expect(shown("cestina")).toEqual(["Čeština"]);
    expect(shown("Francais")).toEqual(["Français"]);
    expect(shown("tieng viet")).toEqual(["Tiếng Việt"]);
  });

  it("one or two letters find an English name only from the start of a word, so a code still finds its own language", () => {
    expect(shown("RO")).toEqual(["Română"]);
    expect(shown("id")).toEqual(["Bahasa Indonesia"]);
    expect(shown("ge")).toContain("Deutsch");
  });

  it("finds every language by its own name, its English name and its code", () => {
    const english = new Intl.DisplayNames(["en"], { type: "language" });
    for (const { code, nativeName } of LOCALES) {
      if (code === "en") continue;
      for (const query of [nativeName, english.of(code)!, code]) expect(shown(query), query).toContain(nativeName);
    }
  });

  it("keeps what it finds in the list's alphabetical order", () => {
    expect(shown("sl")).toEqual(["Slovenčina", "Slovenščina"]);
    expect(shown("an")).toEqual(OFFERED_LOCALE_PREFERENCES.map(({ nativeName }) => nativeName).filter((name) => shown("an").includes(name)));
  });

  it("finds nothing for what names no language, and everything for an empty search", () => {
    expect(shown("Klingon")).toEqual([]);
    expect(shown("  ")).toHaveLength(36);
  });
});
