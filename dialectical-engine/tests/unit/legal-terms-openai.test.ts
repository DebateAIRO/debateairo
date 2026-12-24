import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * The Terms of Service say, in section 8, that one AI model reaches us from OpenAI, what it receives, that its terms do not
 * allow training and how long it keeps the text, in the Privacy Policy's own words. NanoGPT, which served that model
 * before, and Amazon, which serves none, are named nowhere.
 *
 * English is pinned word for word, and every one of the 35 languages carries the paragraph where English has it. No
 * language names the model, so the text stays true when the model changes.
 */

const draft = (code: string): string => legalText("TERMS", code);
const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");
/** Each sentence of a text: a full stop, question or exclamation mark, then a capital letter or a bold run. */
const sentences = (text: string): string[] => text.split("\n").flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z*])/u));

/** English, word for word: section 8's paragraph on OpenAI, the same as the Privacy Policy's. */
const OPENAI =
  "**A debate model through OpenAI.** OpenAI, run for customers in Europe by OpenAI Ireland Limited, serves one of the AI models that write and judge a debate. In debates that search the web it can also read the pages a search found: it then receives your question, the answer being examined, the text of those pages and, if the debate was asked for a particular thing, a line saying what that is. It can also run one of the checks described above when the AI that normally runs it does not answer. Under its terms OpenAI does not train models on the text. It keeps the text for up to 30 days to detect misuse, and longer only when the law requires it. Like every AI provider, OpenAI never receives your email address, your account or session identifiers, your IP address or your payment details.";
/** English, word for word: the other approved sentences. */
const SUMMARY = "Text you submit is sent to the AI providers listed in our Provider Register, mainly DeepInfra, in the United States, Anthropic and OpenAI. Their terms do not allow them to train models on what you write.";
const TRAINING = "**We do not train on your content.** The terms of DeepInfra, Anthropic and OpenAI do not allow them to use your content to train or improve their models either. We have checked this in the terms each of them publishes for its customers; the Provider Register shows the result for each provider, and when we checked. Web search is different; the paragraph on it below says how.";

describe("Terms of Service: one model reaches us from OpenAI", () => {
  it("English says it in the approved words, at the approved places", () => {
    const text = draft("en");
    for (const sentence of [OPENAI, SUMMARY, TRAINING]) {
      expect(text.split(sentence), sentence.slice(0, 60)).toHaveLength(2);
    }
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(SUMMARY);
    const eight = paragraphs(sectionBody(text, 8));
    expect(eight, "the training paragraph, in section 8").toContain(TRAINING);
    // The paragraph on OpenAI stands in section 8 after DeepInfra's and before Perplexity's.
    const leads = eight.map((line) => /^\*\*([^*]+)\*\*/u.exec(line)?.[1]);
    const at = leads.indexOf("A debate model through OpenAI.");
    expect(leads[at - 1]).toBe("Debate models through DeepInfra.");
    expect(leads[at + 1]).toBe("Web search through Perplexity.");
  });

  it("English names no Amazon at all", () => {
    expect(sentences(draft("en")).filter((sentence) => sentence.includes("Amazon"))).toEqual([]);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: one paragraph on OpenAI where English has it, no NanoGPT and no Amazon", (code) => {
    const text = draft(code);
    const eight = paragraphs(sectionBody(text, 8));
    const added = eight.filter((line) => line.includes("OpenAI Ireland Limited"));
    expect(added, `${code}: one paragraph names OpenAI Ireland Limited`).toHaveLength(1);
    expect(added[0]!.startsWith("**"), `${code}: a bold lead-in`).toBe(true);
    const at = eight.indexOf(added[0]!);
    expect(eight[at - 1], `${code}: after DeepInfra's`).toContain("Deep Infra Inc.");
    expect(eight[at + 1], `${code}: before Perplexity's`).toContain("Perplexity AI, Inc.");
    expect(text, `${code}: no NanoGPT`).not.toMatch(/nanogpt/iu);
    // Company names are not translated, so no language names Amazon, as English does not.
    expect(text, `${code}: no Amazon`).not.toContain("Amazon");
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: the Terms name no model, and not OpenAI's own app", (code) => {
    expect(draft(code), code).not.toMatch(/\bGPT|ChatGPT|Luna/u);
  });
});
