import { describe, expect, it } from "vitest";
import * as pages from "../../apps/ui/lib/legal/pages.js";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, type LegalKind } from "../support/legalText.js";

/**
 * The Privacy Policy and the Terms name no AI company and no AI model: they speak of "the AI providers in our Register" and
 * of "the web search provider", so a change of provider or of model changes the Register alone. The names searched for are
 * read from the Register's own rows, so a company added there is searched for here at once.
 */

type Row = pages.ProviderRegisterEntry;
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && "entity" in value && "models" in value && "retentionKey" in value;
const ROWS: readonly Row[] = Object.values(pages).flatMap((value: unknown): Row[] =>
  isRow(value) ? [value] : Array.isArray(value) ? (value as unknown[]).filter(isRow) : []);

/** Companies the texts name for a job that is not an AI job: account emails, signing in, payments, and the site's own company. */
const NAMED_FOR_ANOTHER_JOB: ReadonlySet<string> = new Set([
  pages.AMAZON_BEDROCK_PROVIDER.entity, pages.GOOGLE_PREVIEW_PROVIDER.entity, pages.NETOPIA_PROVIDER.entity, pages.COMPANY.legalName
]);
/** A company's name without what only says its legal form or its country's branch. */
const plain = (name: string): string => name.replace(/ \(.*\)$/u, "").replace(/,? (Inc\.|LLC|Ltd|Limited)$/u, "").replace(/ Ireland$/u, "");
const companyNames = ROWS.filter((row) => !NAMED_FOR_ANOTHER_JOB.has(row.entity))
  .flatMap((row) => [plain(String(row.provider ?? row.entity)), plain(row.entity)]);
/** Words of a model's name that are no name of their own: "Pro" is also one of our plans. */
const VARIANTS: ReadonlySet<string> = new Set(["Flash", "Pro"]);
/** The names in a model's name and, in brackets, its maker: "GPT-6 Luna (OpenAI)" gives GPT, Luna and OpenAI. */
const modelNames = ROWS.flatMap((row) => row.models.split(", ")).flatMap((model) => [
  ...(model.replace(/\(.*\)/u, "").match(/\p{Lu}\p{L}{2,}/gu) ?? []).filter((word) => !VARIANTS.has(word)),
  ...[...model.matchAll(/\(([^)]+)\)/gu)].map((match) => match[1]!)
]);
const NAMES: readonly string[] = [...new Set([...companyNames, ...modelNames, "ChatGPT"])];

/**
 * Names that are also ordinary words in some of the 35 languages, written with a small letter there ("mimo" means "outside"
 * in Czech and Slovak, "luna" is a month or the moon): only the Register's own spelling counts. Every other name counts in
 * any mix of capitals.
 */
const ALSO_A_WORD: ReadonlySet<string> = new Set(["MiMo", "Luna", "Perplexity", "Gemini", "Haiku", "Claude"]);
/** The languages in which a sentence or a table's cell can open with the ordinary word "Luna". */
const LUNA_OPENS_A_SENTENCE: ReadonlySet<string> = new Set(["ro", "es", "it"]);
const opensASentence = (before: string): boolean => /(?:^|[.!?:;|\n])[\s*„“"«(–—-]*$/u.test(before);

/**
 * The names a text carries. A name starts where no Latin letter or digit stands before it, since a word of another script
 * can touch it, and may be followed by an ending ("Anthropicin", "OpenAI의").
 */
const namesIn = (text: string, code: string): string[] => NAMES.filter((name) =>
  [...text.matchAll(new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, ALSO_A_WORD.has(name) ? "gu" : "giu"))]
    .some((match) => !(name === "Luna" && LUNA_OPENS_A_SENTENCE.has(code) && opensASentence(text.slice(0, match.index)))));

const KINDS: readonly LegalKind[] = ["PRIVACY", "TERMS"];

describe("the Privacy Policy and the Terms name no AI company and no AI model", () => {
  it("the names come from the Register: the AI companies, the web search company, the models and their makers", () => {
    expect(NAMES).toEqual(expect.arrayContaining(["Anthropic", "DeepInfra", "Deep Infra", "OpenAI", "NanoGPT", "Perplexity",
      "Claude", "Haiku", "GPT", "Luna", "ChatGPT", "GLM", "DeepSeek", "MiMo", "Z.AI", "Gemini", "Grok", "Qwen"]));
    for (const name of NAMES) expect(name.length, name).toBeGreaterThan(2);
    for (const word of ALSO_A_WORD) expect(NAMES, `${word} is still a name the Register uses`).toContain(word);
  });

  it("an ordinary word that looks like a name is let through, the name is not", () => {
    for (const [code, words] of [["cs", "údaje mimo EHP a **Mimosoudní řešení sporů**"], ["pl", "mimo że nigdy"], ["sk", "Prenosy mimo EHP"],
      ["ro", "pe luna în curs. Luna următoare începe | **Luna** | taxa lunară"], ["es", "Por cada llamada a la IA. Luna"]] as const) {
      expect(namesIn(words, code), words).toEqual([]);
    }
    for (const [code, words, name] of [["ro", "Folosim modelul Luna.", "Luna"], ["ro", "Luna. GPT-6 Luna", "GPT"], ["de", "Luna antwortet.", "Luna"],
      ["cs", "model MiMo odpovídá", "MiMo"], ["fi", "Anthropicin malli", "Anthropic"], ["ko", "OpenAI의 모델", "OpenAI"], ["ja", "当社はPerplexityに送信", "Perplexity"],
      ["en", "the app chatgpt", "ChatGPT"], ["en", "through nanogpt", "NanoGPT"]] as const) {
      expect(namesIn(words, code), words).toContain(name);
    }
  });

  it.each(LOCALES.flatMap(({ code }) => KINDS.map((kind) => [code, kind] as const)))("%s %s", (code, kind) => {
    const text = legalText(kind, code);
    expect(namesIn(text, code)).toEqual([]);
  });

  // The control: any one of the names, put into any of the texts, is found.
  it.each(LOCALES.flatMap(({ code }) => KINDS.map((kind) => [code, kind] as const)))("%s %s: a name put into the text is found", (code, kind) => {
    const text = legalText(kind, code);
    for (const name of NAMES) expect(namesIn(`${text} x ${name}`, code), name).toContain(name);
  });
});
