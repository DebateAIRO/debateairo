import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * Both texts' summaries name Anthropic and OpenAI beside DeepInfra, and neither DeepInfra paragraph says most of a debate's text
 * goes to DeepInfra (owner, 7 December 2026, still 1.0). A model made by Anthropic writes and judges debates, reads the
 * pages a search found and runs every check (Terms section 8 and Privacy section 5, "Debate models and our checks
 * through Anthropic"), so the share each company receives is not measured and no text claims one.
 */

const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");
const DOCS = [
  { kind: "TERMS" as const, section: 8, summary: "listed in our Provider Register, mainly DeepInfra, in the United States, Anthropic and OpenAI. ",
    deepInfra: "**Debate models through DeepInfra.** **DeepInfra** (Deep Infra Inc., United States) serves most of the AI models that write and judge a debate and is listed in the Provider Register. " },
  { kind: "PRIVACY" as const, section: 5, summary: "listed in our Register, mainly DeepInfra, in the United States, Anthropic and OpenAI. ",
    deepInfra: "**Debate models through DeepInfra.** DeepInfra, run by Deep Infra Inc. in the United States, serves most of the AI models that write and judge a debate. " }
];

describe("the summaries name Anthropic and OpenAI, and no text says most of a debate's text goes to DeepInfra", () => {
  it.each(DOCS.map((doc) => [doc.kind, doc] as const))("%s: English, word for word", (_kind, doc) => {
    const text = legalText(doc.kind, "en");
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(doc.summary);
    expect(paragraphs(sectionBody(text, doc.section)).find((line) => line.startsWith("**Debate models through DeepInfra.**"))!.startsWith(doc.deepInfra)).toBe(true);
    expect(text).not.toContain("Most of a debate's text");
  });

  it.each(LOCALES.flatMap(({ code }) => DOCS.map((doc) => [code, doc.kind, doc] as const)))("%s %s: the summary names DeepInfra, Anthropic and OpenAI together", (code, _kind, doc) => {
    const summary = paragraphs(legalText(doc.kind, code)).find((line) => line.startsWith("**In short.**"))!;
    // Named once each, in one list, in English's order: the sentence on training that follows says "their terms".
    expect(summary).toMatch(/DeepInfra[^.。।]{1,80}Anthropic[^.。।]{1,20}OpenAI/u);
    for (const company of ["DeepInfra", "Anthropic", "OpenAI"]) expect(summary.split(company), company).toHaveLength(2);
  });
});
