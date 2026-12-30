import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PublicDebateLanguagesSchema } from "../../packages/contract/src/index.js";
import {
  DEBATE_LANGUAGES_COOKIE, debateLanguageChoices, debateLanguageDirection, debateLanguageName, mayAddDebateLanguage,
  parseDebateLanguageTakenOff, parseDebateLanguages, readerDebateLanguages, writeDebateLanguagesCookie
} from "../../apps/ui/lib/i18n/debateLanguages.js";
import { LEGAL_COOKIES } from "../../apps/ui/lib/legal/pages.js";

/*
 * The Debates library's languages (V's design of 11 Dec 2026, draft B): each reader sees the public debates in their own site
 * language and in the languages they add, kept in the `debateai.debateLanguages` cookie. These are the cookie's rules and the
 * reader's choices; the list itself is filtered by the language saved with each debate (migration 0249).
 */

const twelve = ["aa", "ab", "ac", "ad", "ae", "af", "ag", "ah", "ai", "aj", "ak", "al"];

describe("the debate languages cookie", () => {
  const written: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  afterEach(() => {
    written.length = 0;
    if (original === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", original);
  });
  const fakeDocument = () => Object.defineProperty(globalThis, "document", {
    configurable: true, value: { set cookie(value: string) { written.push(value); } }
  });

  it("reads the added languages in the order they were added, each once, and drops anything that is not a code", () => {
    expect(parseDebateLanguages(undefined)).toEqual([]);
    expect(parseDebateLanguages("")).toEqual([]);
    expect(parseDebateLanguages("ro.de.ro")).toEqual(["ro", "de"]);
    expect(parseDebateLanguages("ro.DE.de-AT.x.fil.und.<b>")).toEqual(["ro", "fil", "und"]);
    // Never more than the list may be asked for besides the reader's own language.
    expect(parseDebateLanguages(twelve.join("."))).toEqual(twelve.slice(0, 11));
    expect(parseDebateLanguages("a".repeat(65))).toEqual([]);
  });

  it("asks for the reader's own language first, then the added ones, never the own one twice", () => {
    expect(readerDebateLanguages("en", ["ro", "en", "de"])).toEqual(["en", "ro", "de"]);
    expect(readerDebateLanguages("ro", [])).toEqual(["ro"]);
    expect(PublicDebateLanguagesSchema.safeParse(readerDebateLanguages("en", parseDebateLanguages(twelve.join(".")))).success).toBe(true);
    expect(mayAddDebateLanguage(twelve.slice(0, 10))).toBe(true);
    expect(mayAddDebateLanguage(twelve.slice(0, 11))).toBe(false);
  });

  it("reads the reader's own language as taken off only from its mark, and then asks for the added languages alone, or none", () => {
    expect(parseDebateLanguageTakenOff(undefined)).toBeNull();
    expect(parseDebateLanguageTakenOff("")).toBeNull();
    expect(parseDebateLanguageTakenOff("ro.de")).toBeNull();
    expect(parseDebateLanguageTakenOff("-en")).toBe("en");
    expect(parseDebateLanguageTakenOff("-en.ro.de")).toBe("en");
    expect(parseDebateLanguageTakenOff("ro.-fil")).toBe("fil");
    for (const refused of ["-EN", "-e", "-engl", "--en", "-en-GB", "en-", "-", `-en.${"a".repeat(64)}`]) {
      expect(parseDebateLanguageTakenOff(refused), refused).toBeNull();
    }
    // The mark is never one of the added languages.
    expect(parseDebateLanguages("-en.ro.de")).toEqual(["ro", "de"]);
    expect(parseDebateLanguages("-en")).toEqual([]);
    expect(readerDebateLanguages("en", ["ro", "en", "de"], false)).toEqual(["ro", "de"]);
    expect(readerDebateLanguages("en", [], false)).toEqual([]);
    expect(readerDebateLanguages("en", ["ro"], true)).toEqual(["en", "ro"]);
    // The longest cookie the browser can write is one the server reads whole.
    const longest = `-fil.${twelve.slice(0, 11).map((code) => `${code}x`).join(".")}`;
    expect(longest.length).toBeLessThanOrEqual(64);
    expect(parseDebateLanguageTakenOff(longest)).toBe("fil");
    expect(parseDebateLanguages(longest)).toHaveLength(11);
  });

  it("the contract admits one to twelve codes, each once, each a language's first part or und", () => {
    expect(PublicDebateLanguagesSchema.safeParse(twelve).success).toBe(true);
    expect(PublicDebateLanguagesSchema.safeParse(["und"]).success).toBe(true);
    for (const refused of [[], [...twelve, "am"], ["ro", "ro"], ["RO"], ["ro-RO"], ["r"], ["roma"]]) {
      expect(PublicDebateLanguagesSchema.safeParse(refused).success, JSON.stringify(refused)).toBe(false);
    }
  });

  it("writes the cookie for a year on the whole site, and takes it away when no language is added", () => {
    fakeDocument();
    writeDebateLanguagesCookie(["ro", "de", "RO", "x"]);
    writeDebateLanguagesCookie([]);
    expect(written).toEqual([
      `${DEBATE_LANGUAGES_COOKIE}=ro.de; Path=/; SameSite=Lax; Max-Age=31536000`,
      `${DEBATE_LANGUAGES_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`
    ]);
  });

  it("writes the reader's own language, taken off, first and after a hyphen; alone when no other language is on", () => {
    fakeDocument();
    writeDebateLanguagesCookie(["ro", "de"], "en");
    writeDebateLanguagesCookie([], "en");
    writeDebateLanguagesCookie(["ro"], "EN");
    writeDebateLanguagesCookie(["ro"], null);
    expect(written).toEqual([
      `${DEBATE_LANGUAGES_COOKIE}=-en.ro.de; Path=/; SameSite=Lax; Max-Age=31536000`,
      `${DEBATE_LANGUAGES_COOKIE}=-en; Path=/; SameSite=Lax; Max-Age=31536000`,
      `${DEBATE_LANGUAGES_COOKIE}=ro; Path=/; SameSite=Lax; Max-Age=31536000`,
      `${DEBATE_LANGUAGES_COOKIE}=ro; Path=/; SameSite=Lax; Max-Age=31536000`
    ]);
  });

  it("is listed among the cookies the site sets, after the remembered device, with the language cookie's kind and lifetime", () => {
    const listed = LEGAL_COOKIES.at(-1)!;
    expect(listed).toEqual({ name: "debateai.debateLanguages", kindKey: "legal.cookies.locale.kind",
      purposeKey: "legal.cookies.debateLanguages.purpose", lifeKey: "legal.cookies.locale.life", recipientKey: "legal.cookies.recipient.server" });
    expect(LEGAL_COOKIES.at(-2)!.name).toBe("__Host-debateai-device");
    const english = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/legal.json"), "utf8")) as Record<string, string>;
    expect(english["legal.cookies.debateLanguages.purpose"]).toBe(
      "Remembers the other languages you added to the list of public debates, so it keeps showing the debates asked in them.");
  });
});

describe("the languages the reader can add", () => {
  it("names a language in its own language, und in the reader's words, and writes Arabic and Hebrew right to left", () => {
    expect(debateLanguageName("de", "Not recognised")).toBe("Deutsch");
    expect(debateLanguageName("ro", "Not recognised")).toBe("Română");
    expect(debateLanguageName("und", "Not recognised")).toBe("Not recognised");
    expect(debateLanguageName("zz", "Not recognised")).toBe("ZZ");
    expect(debateLanguageDirection("ar")).toBe("rtl");
    expect(debateLanguageDirection("he")).toBe("rtl");
    expect(debateLanguageDirection("ro")).toBe("ltr");
  });

  it("offers the languages with debates first, most first, then every other site language by name, never one already on", () => {
    const counts = [{ code: "en", total: 5 }, { code: "ro", total: 2 }, { code: "und", total: 1 }, { code: "de", total: 1 }];
    const choices = debateLanguageChoices(["en", "de"], counts, "Not recognised", new Intl.Collator("en"));
    expect(choices.withDebates.map(({ code, total }) => [code, total])).toEqual([["ro", 2], ["und", 1]]);
    expect(choices.withDebates[1]!.name).toBe("Not recognised");
    const without = choices.withoutDebates.map(({ code }) => code);
    expect(without).toHaveLength(35 - 3);
    for (const shown of ["en", "de", "ro"]) expect(without).not.toContain(shown);
    expect(without).not.toContain("und");
    const names = choices.withoutDebates.map(({ name }) => name);
    expect(names).toEqual([...names].sort(new Intl.Collator("en").compare));
  });
});
