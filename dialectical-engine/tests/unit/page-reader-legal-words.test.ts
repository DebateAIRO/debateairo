import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * What an AI that reads web pages for a debate receives, in the owner's words of 24 December 2026: the question, the
 * answer being examined, the text of the pages and, when the debate was asked for a particular thing, a line saying what
 * that is. Three places say it: the Privacy Policy (section 5) and the Terms (section 8), in the paragraph on OpenAI and
 * in one and the same sentence, and the providers page, beside each company that reads pages. English and Romanian are
 * pinned letter for letter. In the 33 other languages each place says it in the approved English until it is translated
 * (the owner, 24 December 2026: "Yes, in English for now"). The release guide's list of lines still in English names the
 * providers page's one, point (f) of "Before the first upload with results". Change this test, and that list, with the
 * translations.
 */

const ENGLISH = "In debates that search the web it can also read the pages a search found: it then receives your question, the answer being examined, the text of those pages and, if the debate was asked for a particular thing, a line saying what that is.";
const ROMANIAN = "În dezbaterile care caută pe web, poate citi și paginile găsite de o căutare: primește atunci întrebarea dumneavoastră, răspunsul examinat, textul acelor pagini și, dacă dezbaterii i s-a cerut ceva anume, un rând care spune ce s-a cerut.";

const PROVIDERS_LINE = {
  en: "The text of the web pages a search found, with the question, the answer being examined and, if a particular thing was asked for, a line saying what that is: to read them for evidence",
  ro: "Textul paginilor web găsite de o căutare, împreună cu întrebarea, răspunsul examinat și, dacă s-a cerut ceva anume, un rând care spune ce s-a cerut: pentru citirea lor în căutarea de dovezi"
} as const;

const PLACES = LOCALES.flatMap(({ code }) => [["PRIVACY", 5, code], ["TERMS", 8, code]] as const);

describe("the three places that say what an AI reading web pages receives", () => {
  it.each(PLACES)("%s, section %i, %s: the paragraph on OpenAI says it, once", (kind, section, code) => {
    const sentence = code === "ro" ? ROMANIAN : ENGLISH;
    expect(legalText(kind, code).split(sentence), "the approved sentence, letter for letter").toHaveLength(2);
    const paragraph = sectionBody(legalText(kind, code), section).split("\n").find((line) => line.includes("OpenAI Ireland Limited"));
    expect(paragraph).toContain(sentence);
  });

  it.each(LOCALES.map(({ code }) => [code]))("the providers page, %s", (code) => {
    const messages = JSON.parse(readFileSync(resolve(process.cwd(), "apps/ui/messages", code, "legal.json"), "utf8")) as Record<string, string>;
    expect(messages["legal.providers.purpose.readPages"]).toBe(code === "ro" ? PROVIDERS_LINE.ro : PROVIDERS_LINE.en);
  });

  it("the release guide names the providers page's line among those still in English", () => {
    const guide = readFileSync(resolve(process.cwd(), "deploy/preview-release/v1/README.md"), "utf8");
    const point = guide.split("\n- **(f) ")[1]?.split("\n- **(g) ")[0];
    expect(point).toContain("`legal.providers.purpose.readPages`");
  });
});
