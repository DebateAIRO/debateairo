import { describe, expect, it } from "vitest";
import * as pages from "../../apps/ui/lib/legal/pages.js";
import { legalText, WORD_FOR_WORD, type LegalKind } from "../support/legalText.js";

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
/** A model's family name and, in brackets, its maker: "GLM-5.3-Flash (Z.AI)" gives GLM and Z.AI. */
const modelNames = ROWS.flatMap((row) => row.models.split(", ")).filter((model) => model !== "")
  .flatMap((model) => [/^\p{L}+/u.exec(model)![0], ...[...model.matchAll(/\(([^)]+)\)/gu)].map((match) => match[1]!)]);
const NAMES: readonly string[] = [...new Set([...companyNames, ...modelNames])];

/** The names a text carries, as words of their own, in any mix of capitals. */
const namesIn = (text: string): string[] => NAMES.filter((name) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text));

const KINDS: readonly LegalKind[] = ["PRIVACY", "TERMS"];
/** The languages whose texts are held to it. */
const LANGUAGES: readonly string[] = WORD_FOR_WORD;

describe("the Privacy Policy and the Terms name no AI company and no AI model", () => {
  it("the names come from the Register: the AI companies, the web search company, the models and their makers", () => {
    expect(NAMES).toEqual(expect.arrayContaining(["Anthropic", "DeepInfra", "Deep Infra", "OpenAI", "NanoGPT", "Perplexity", "Claude", "GPT", "GLM", "DeepSeek", "MiMo", "Z.AI"]));
    for (const name of NAMES) expect(name.length, name).toBeGreaterThan(2);
  });

  it.each(LANGUAGES.flatMap((code) => KINDS.map((kind) => [code, kind] as const)))("%s %s", (code, kind) => {
    const text = legalText(kind, code);
    expect(namesIn(text)).toEqual([]);
    // The control: any one of the names, put into the text, is found.
    for (const name of NAMES) expect(namesIn(`${text}\n${name}`), name).toContain(name);
  });
});
