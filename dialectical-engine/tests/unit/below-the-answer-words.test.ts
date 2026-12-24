/*
 * The debate's count and the report's button moved from the top of the page to below the answer (24 December 2026), so the two sentences
 * that point at them moved with them, in the owner's words, in English and in Romanian. The other languages still name the top: they are
 * owed a translation, which tests/support/pageSentencesOlderThanEnglish.ts records and the release guide names.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { languagesOwed, PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH } from "../support/pageSentencesOlderThanEnglish.js";

const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
const valueOf = (language: string, key: string): string =>
  (JSON.parse(readFileSync(resolve(messages, language, "v4.json"), "utf8")) as Record<string, string>)[key] ?? "(missing)";
const KEYS = ["v4.paidBand.marks", "v4.rail.goodTimeHint"] as const;
const placeholders = (text: string): string[] => (text.match(/\{[^}]*\}/gu) ?? []).sort();

describe("the two sentences that point at what stands below the answer", () => {
  it.each([["en", "below the answer", /at the top/iu], ["ro", "de sub răspuns", /din partea de sus/iu]] as const)("in %s they say \"%s\", and no longer the top of the page", (language, place, top) => {
    for (const key of KEYS) {
      expect(valueOf(language, key), key).toContain(place);
      expect(valueOf(language, key), key).not.toMatch(top);
      expect(placeholders(valueOf(language, key)), key).toEqual(key === "v4.paidBand.marks" ? ["{count}"] : []);
    }
  });

  it("each of the other 33 languages is on the record of translations owed, for both", () => {
    const others = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).filter((name) => name !== "en" && name !== "ro").sort();
    expect(others).toHaveLength(33);
    for (const key of KEYS) expect(Object.keys(PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH[key] ?? {}).sort(), key).toEqual(others);
  });

  it("a key on the record still has a language that is owed (when it has none, take it off here and off the release guide)", () => {
    for (const key of Object.keys(PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH)) expect(languagesOwed(key, (language) => valueOf(language, key)), key).not.toEqual([]);
  });
});
