import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { awaitsTranslation } from "../support/mailKeysAwaitingTranslation.js";

const directory = join(process.cwd(), "packages/mail-templates/messages");
const locales = readdirSync(directory, { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const keys = [
  "mail.export.subject", "mail.export.headline", "mail.export.preheader", "mail.export.requested",
  "mail.export.download", "mail.export.validity", "mail.export.notYou"
] as const;
const expectedPlaceholders: Record<(typeof keys)[number], readonly string[]> = {
  "mail.export.subject": [],
  "mail.export.headline": [],
  "mail.export.preheader": ["{expires}"],
  "mail.export.requested": ["{requested}"],
  // The link is the button's; its label names no address.
  "mail.export.download": [],
  "mail.export.validity": ["{expires}"],
  "mail.export.notYou": []
};
const catalogues = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(join(directory, locale, "mail.json"), "utf8")) as Record<string, string>
]));
const placeholders = (value: string) => [...value.matchAll(/\{[A-Za-z][A-Za-z0-9_]*\}/g)]
  .map((match) => match[0]).sort();
// Entries may be added only with a DECISIONS.md line explaining the identical translation.
const SAME_AS_ENGLISH: readonly string[] = [];

describe("K-MAIL export copy", () => {
  it("KM-1 has seven non-empty export strings in all 35 mail catalogues", () => {
    expect(locales).toHaveLength(35);
    for (const locale of locales) for (const key of keys) {
      expect(catalogues[locale]?.[key]?.trim(), `${locale}:${key}`).toBeTruthy();
    }
  });

  it("KM-2 preserves each English placeholder set in every translation", () => {
    for (const key of keys) expect(placeholders(catalogues.en?.[key] ?? ""), `en:${key}`)
      .toEqual(expectedPlaceholders[key]);
    for (const locale of locales) for (const key of keys) {
      expect(placeholders(catalogues[locale]?.[key] ?? ""), `${locale}:${key}`)
        .toEqual(expectedPlaceholders[key]);
    }
  });

  // A sentence rewritten in English waits for its translation before a release and holds the English sentence in
  // every catalogue until then (tests/support/mailKeysAwaitingTranslation.ts); it is checked again once translated.
  it("KM-3 translates every non-English string unless DECISIONS records an exception or it awaits translation", () => {
    for (const locale of locales.filter((candidate) => candidate !== "en")) for (const key of keys) {
      if (SAME_AS_ENGLISH.includes(`${locale}:${key}`) || awaitsTranslation(key)) continue;
      expect(catalogues[locale]?.[key], `${locale}:${key}`).not.toBe(catalogues.en?.[key]);
    }
  });

  it("KM-4 contains exactly the seven named export keys per catalogue", () => {
    for (const locale of locales) {
      expect(Object.keys(catalogues[locale] ?? {}).filter((key) => key.startsWith("mail.export.")).sort(), locale)
        .toEqual([...keys].sort());
    }
  });

  it("KM-5 keeps the expiry and UTC label adjacent in each language", () => {
    for (const locale of locales) {
      expect(catalogues[locale]?.["mail.export.validity"], locale).toContain("{expires} UTC");
      expect(catalogues[locale]?.["mail.export.preheader"], locale).toContain("{expires} UTC");
    }
  });
});
